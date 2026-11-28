import { Router, type IRouter, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import {
  CreateHouseholdBody, JoinHouseholdBody, DeleteHouseholdParams, CreateInviteParams, RevokeHouseholdInvitesParams, ListMembersParams,
  RemoveHouseholdMemberParams,
  GetSummaryParams, ListInventoryParams, CreateItemParams, CreateItemBody,
  UpdateItemParams, UpdateItemBody, DeleteItemParams, ConsumeItemParams, ConsumeItemBody,
  ListActivityParams, ListConsumptionEventsParams, ListConsumptionEventsResponse, GetConfigResponse, ListHouseholdsResponse, CreateHouseholdResponse,
  JoinHouseholdResponse, CreateInviteResponse, ListMembersResponse, GetSummaryResponse,
  ListInventoryResponse, CreateItemResponse, UpdateItemResponse, ConsumeItemResponse,
  ListActivityResponse, GetDemoResponse, RunInventoryReviewResponse, SearchProductOffersBody,
  SearchProductOffersParams, SearchProductOffersResponse,
} from "@workspace/api-zod";
import { authenticate, publicConfig, checkDb, requireMember, mapHousehold, mapItem, HttpError } from "../lib/supabase";
import { invokeHouseholdDeletion } from "../lib/household-deletion";
import { invokeHouseholdMemberRemoval } from "../lib/household-member-removal";
import { drainPhotoCleanup } from "../lib/photo-cleanup";
import { demoHome } from "../lib/demo";
import {
  buildHouseholdProductQuery,
  classifyProductOfferSearch,
  searchSerpApiShopping,
} from "../lib/serpapi";
import {
  getCachedProductOfferSearch,
  normalizeCalgaryOfferSearchInput,
} from "../lib/local-offer-search";
import { z } from "zod";

const router: IRouter = Router();
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
router.get("/config", (_req, res) => { res.json(GetConfigResponse.parse(publicConfig())); });
router.get("/demo", (_req, res) => { res.json(GetDemoResponse.parse(demoHome())); });

router.use(rateLimit({
  windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: "Too many requests. Please wait a minute and retry." },
}));
const sensitiveLimit = rateLimit({
  windowMs: 60_000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: "Too many invitation or household requests. Please wait a minute." },
});

function parse<T>(schema: { safeParse(v: unknown): { success: boolean; data?: T } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid request. Check your entries and try again.");
  return result.data as T;
}
function cleanItem<T extends { name: string; unit: string; quantity: number; lowThreshold: number; parLevel?: number }>(
  input: T,
): T & { parLevel: number } {
  const name = input.name.trim(), unit = input.unit.trim();
  if (!name || !unit) throw new HttpError(400, "Name and unit cannot be blank.");
  const parLevel = input.parLevel ?? Math.min(100000, Math.max(input.lowThreshold * 2, input.lowThreshold + 1));
  for (const n of [input.quantity, input.lowThreshold, parLevel]) {
    if (!Number.isFinite(n) || Math.abs(n * 1000 - Math.round(n * 1000)) > 0.00001) {
      throw new HttpError(400, "Use no more than three decimal places.");
    }
  }
  if (parLevel < 0 || parLevel > 100000) throw new HttpError(400, "Restock target must be between 0 and 100000.");
  return { ...input, name, unit, parLevel };
}
function isMissingPhotoColumn(error: { code?: string } | null): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}
async function rpc(req: Request, name: string, params: object) {
  const auth = await authenticate(req);
  const { data, error } = await auth.db.rpc(name, params);
  checkDb(error);
  return data;
}

router.get("/households", async (req, res): Promise<void> => {
  const auth = await authenticate(req);
  let { data, error } = await auth.db.from("household_members")
    .select("role,households(id,name,currency,created_at,owner_id,photo_path)").eq("user_id", auth.userId).order("joined_at");
  if (isMissingPhotoColumn(error)) {
    const fallback = await auth.db.from("household_members")
      .select("role,households(id,name,currency,created_at,owner_id)").eq("user_id", auth.userId).order("joined_at");
    error = fallback.error;
    data = (fallback.data ?? []).map((row: any) => ({
      ...row,
      households: row.households ? { ...row.households, photo_path: null } : null,
    })) as typeof data;
  }
  checkDb(error);
  res.json(ListHouseholdsResponse.parse((data ?? []).map((r: any) => mapHousehold(r.households, r.role, auth.userId))));
});
router.post("/households", sensitiveLimit, async (req, res): Promise<void> => {
  const body = parse(CreateHouseholdBody, req.body);
  const name = body.name.trim();
  if (name.length < 2) throw new HttpError(400, "Household name must contain 2 to 60 characters.");
  const row = await rpc(req, "homi_create_household", { p_name: name });
  res.status(201).json(CreateHouseholdResponse.parse(mapHousehold(row)));
});
router.post("/households/join", sensitiveLimit, async (req, res): Promise<void> => {
  const body = parse(JoinHouseholdBody, req.body);
  const row = await rpc(req, "homi_join_household", { p_token: body.token });
  res.json(JoinHouseholdResponse.parse(mapHousehold(row, "member")));
});
router.delete("/households/:householdId", sensitiveLimit, async (req, res): Promise<void> => {
  const { householdId } = parse(DeleteHouseholdParams, req.params);
  const auth = await authenticate(req);
  await invokeHouseholdDeletion(async (name, args) => {
    const { error } = await auth.db.rpc(name, args);
    return { error };
  }, householdId, { HttpError, checkDb });
  const photoCleanupComplete = await drainPhotoCleanup(auth.db);
  if (!photoCleanupComplete) {
    req.log.warn({ householdId }, "Household deleted; private photo cleanup remains queued for retry.");
  }
  res.status(204).send();
});
router.post("/households/:householdId/invites", sensitiveLimit, async (req, res): Promise<void> => {
  const { householdId } = parse(CreateInviteParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId, true);
  const { data, error } = await auth.db.rpc("homi_create_invite", { p_household_id: householdId });
  checkDb(error);
  res.status(201).json(CreateInviteResponse.parse({ token: data.token, expiresAt: data.expires_at }));
});
router.delete("/households/:householdId/invites", sensitiveLimit, async (req, res): Promise<void> => {
  const { householdId } = parse(RevokeHouseholdInvitesParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId, true);
  const { error } = await auth.db.rpc("homi_revoke_invites", { p_household_id: householdId });
  checkDb(error);
  res.status(204).send();
});
router.get("/households/:householdId/members", async (req, res): Promise<void> => {
  const { householdId } = parse(ListMembersParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  let { data, error } = await auth.db.from("household_members")
    .select("user_id,role,joined_at,profiles(display_name,photo_path)").eq("household_id", householdId).order("joined_at");
  if (isMissingPhotoColumn(error)) {
    const fallback = await auth.db.from("household_members")
      .select("user_id,role,joined_at,profiles(display_name)").eq("household_id", householdId).order("joined_at");
    error = fallback.error;
    data = (fallback.data ?? []).map((row: any) => ({
      ...row,
      profiles: row.profiles ? { ...row.profiles, photo_path: null } : null,
    })) as typeof data;
  }
  checkDb(error);
  res.json(ListMembersResponse.parse((data ?? []).map((r: any) => ({
    userId: r.user_id, role: r.role, displayName: r.profiles?.display_name ?? "Roommate",
    joinedAt: r.joined_at, photoPath: r.profiles?.photo_path ?? null,
  }))));
});
router.delete("/households/:householdId/members/:memberUserId", sensitiveLimit, async (req, res): Promise<void> => {
  const { householdId, memberUserId } = parse(RemoveHouseholdMemberParams, req.params);
  const auth = await authenticate(req);
  await invokeHouseholdMemberRemoval(
    (requestedHouseholdId) => requireMember(auth, requestedHouseholdId, true),
    async (name, args) => {
      const { error } = await auth.db.rpc(name, args);
      return { error };
    },
    householdId,
    memberUserId,
    checkDb,
  );
  res.status(204).send();
});
router.get("/households/:householdId/summary", async (req, res): Promise<void> => {
  const { householdId } = parse(GetSummaryParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const [items, members] = await Promise.all([
    auth.db.from("inventory_items").select("quantity,low_threshold,running_low").eq("household_id", householdId),
    auth.db.from("household_members").select("user_id", { count: "exact", head: true }).eq("household_id", householdId),
  ]);
  checkDb(items.error); checkDb(members.error);
  const rows = items.data ?? [];
  const outOfStock = rows.filter(r => Number(r.quantity) === 0).length;
  const lowStock = rows.filter(r => Number(r.quantity) > 0 && (r.running_low || Number(r.quantity) <= Number(r.low_threshold))).length;
  res.json(GetSummaryResponse.parse({ totalItems: rows.length, lowStock, outOfStock,
    healthyStock: rows.length - lowStock - outOfStock, memberCount: members.count ?? 0 }));
});
const RecommendationSchema = z.object({
  itemId: z.string().uuid(),
  explanation: z.string().min(1).max(320),
  recommendedAdd: z.number().min(0).max(100000).nullable(),
  reorderWithinDays: z.number().int().min(0).max(30).nullable(),
});
const ReviewSchema = z.object({
  recommendations: z.array(RecommendationSchema).max(200),
});

router.post("/households/:householdId/ai/inventory-review", async (req, res): Promise<void> => {
  const { householdId } = parse(GetSummaryParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw new HttpError(503, "Gemini is not configured yet.", "AI_NOT_CONFIGURED");

  const [{ data: rows, error: itemError }, { data: events, error: eventError }] = await Promise.all([
    auth.db.from("inventory_items").select("id,name,category,quantity,unit,low_threshold,running_low")
      .eq("household_id", householdId).order("name").limit(200),
    auth.db.from("inventory_events").select("item_id,delta,created_at")
      .eq("household_id", householdId).eq("event_type", "consumed")
      .gte("created_at", new Date(Date.now() - 30 * 86400000).toISOString())
      .order("created_at", { ascending: false }).limit(2000),
  ]);
  checkDb(itemError); checkDb(eventError);
  const items = rows ?? [];
  const lowItems = items.filter(item =>
    Number(item.quantity) === 0 || item.running_low || Number(item.quantity) <= Number(item.low_threshold)
  );
  if (!lowItems.length) {
    const { data: remaining, error: remainingError } = await auth.db.rpc(
      "homi_get_ai_requests_remaining", { p_household_id: householdId },
    );
    checkDb(remainingError);
    res.json(RunInventoryReviewResponse.parse({
      model: "gemini-3.5-flash-lite", generatedAt: new Date().toISOString(),
      remainingRequestsToday: Number(remaining), recommendations: [],
    }));
    return;
  }

  const { data: reserved, error: reserveError } = await auth.db.rpc(
    "homi_reserve_ai_request", { p_household_id: householdId },
  );
  checkDb(reserveError);
  const used = Number(reserved);
  if (!Number.isInteger(used) || used < 1) throw new HttpError(429, "Today's shared AI request limit has been reached.", "AI_DAILY_LIMIT");

  const recentUse = new Map<string, number>();
  for (const event of events ?? []) {
    recentUse.set(event.item_id, (recentUse.get(event.item_id) ?? 0) + Math.abs(Number(event.delta)));
  }
  const signals = lowItems.map(item => {
    const dailyUse = (recentUse.get(item.id) ?? 0) / 30;
    const quantity = Number(item.quantity), threshold = Number(item.low_threshold);
    return {
      itemId: item.id, name: item.name, category: item.category,
      quantity, unit: item.unit, lowThreshold: threshold, markedRunningLow: item.running_low,
      observedAverageUsePerDay: dailyUse ? Number(dailyUse.toFixed(3)) : null,
      estimatedDaysUntilThreshold: dailyUse ? Number(Math.max(0, (quantity - threshold) / dailyUse).toFixed(1)) : null,
    };
  });
  const prompt = `You are Homi's inventory analyst. Give practical, cautious replenishment guidance from the supplied JSON only. Do not invent household size, costs, schedules, or consumption. For each item, explain why stock needs attention. recommendedAdd is the additional amount to replenish, in the item's stated unit; use a non-negative number only when recent-use evidence supports it, otherwise null. reorderWithinDays is 0–30 only when evidence supports timing, otherwise null. Return JSON exactly as {"recommendations":[{"itemId":"...","explanation":"...","recommendedAdd":null,"reorderWithinDays":null}]}. Include each supplied itemId exactly once.\nInventory signals:\n${JSON.stringify(signals)}`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new HttpError(502, "Gemini could not be reached. The request counted toward today's cap.", "AI_UNAVAILABLE");
  }
  if (!providerResponse.ok) {
    throw new HttpError(502, "Gemini did not complete the request. The request counted toward today's cap.", "AI_UNAVAILABLE");
  }
  const payload: any = await providerResponse.json().catch(() => null);
  const text = payload?.candidates?.[0]?.content?.parts?.find((part: any) => typeof part.text === "string")?.text;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new HttpError(502, "Gemini returned an unreadable recommendation. Try again later.", "AI_INVALID_RESPONSE"); }
  const checked = ReviewSchema.safeParse(parsed);
  const validIds = new Set(lowItems.map(item => item.id));
  if (!checked.success || checked.data.recommendations.length !== validIds.size ||
    new Set(checked.data.recommendations.map(item => item.itemId)).size !== validIds.size ||
    checked.data.recommendations.some(item => !validIds.has(item.itemId))) {
    throw new HttpError(502, "Gemini returned incomplete inventory guidance. Try again later.", "AI_INVALID_RESPONSE");
  }
  const itemDetails = new Map(lowItems.map(item => [item.id, {
    name: item.name,
    unit: item.unit,
    quantity: Number(item.quantity),
    lowThreshold: Number(item.low_threshold),
  }]));
  res.json(RunInventoryReviewResponse.parse({
    model: "gemini-3.5-flash-lite", generatedAt: new Date().toISOString(),
    remainingRequestsToday: Math.max(0, 20 - used),
    recommendations: checked.data.recommendations.map(item => {
      const details = itemDetails.get(item.itemId)!;
      return {
        ...item,
        itemName: details.name,
        unit: details.unit,
        currentQuantity: details.quantity,
        lowThreshold: details.lowThreshold,
      };
    }),
  }));
});
router.get("/households/:householdId/inventory", async (req, res): Promise<void> => {
  const { householdId } = parse(ListInventoryParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const { data, error } = await auth.db.from("inventory_items").select("*").eq("household_id", householdId).order("name");
  checkDb(error);
  res.json(ListInventoryResponse.parse((data ?? []).map(mapItem)));
});
router.post("/households/:householdId/inventory", async (req, res): Promise<void> => {
  const { householdId } = parse(CreateItemParams, req.params);
  const b = cleanItem(parse(CreateItemBody, req.body));
  const row = await rpc(req, "homi_create_item", { p_household_id: householdId, p_name: b.name,
    p_category: b.category, p_quantity: b.quantity, p_unit: b.unit, p_low_threshold: b.lowThreshold,
    p_running_low: b.runningLow ?? false, p_idempotency_key: b.idempotencyKey, p_par_level: b.parLevel });
  res.status(201).json(CreateItemResponse.parse(mapItem(row)));
});
router.patch("/households/:householdId/inventory/:itemId", async (req, res): Promise<void> => {
  const { householdId, itemId } = parse(UpdateItemParams, req.params);
  const b = cleanItem(parse(UpdateItemBody, req.body));
  const row = await rpc(req, "homi_update_item", { p_household_id: householdId, p_item_id: itemId,
    p_name: b.name, p_category: b.category, p_quantity: b.quantity, p_unit: b.unit,
    p_low_threshold: b.lowThreshold, p_running_low: b.runningLow, p_version: b.version, p_par_level: b.parLevel });
  res.json(UpdateItemResponse.parse(mapItem(row)));
});
router.delete("/households/:householdId/inventory/:itemId", async (req, res): Promise<void> => {
  const { householdId, itemId } = parse(DeleteItemParams, req.params);
  await rpc(req, "homi_delete_item", { p_household_id: householdId, p_item_id: itemId });
  res.status(204).send();
});
router.post("/households/:householdId/inventory/:itemId/consume", async (req, res): Promise<void> => {
  const { householdId, itemId } = parse(ConsumeItemParams, req.params);
  const b = parse(ConsumeItemBody, req.body);
  if (b.amount <= 0 || Math.abs(b.amount * 1000 - Math.round(b.amount * 1000)) > 0.00001) {
    throw new HttpError(400, "Enter a positive quantity with no more than three decimal places.");
  }
  const row = await rpc(req, "homi_consume_item", { p_household_id: householdId,
    p_item_id: itemId, p_amount: b.amount, p_idempotency_key: b.idempotencyKey });
  res.json(ConsumeItemResponse.parse(mapItem(row)));
});
router.post("/households/:householdId/inventory/:itemId/offers/search", async (req, res): Promise<void> => {
  const { householdId, itemId } = parse(SearchProductOffersParams, req.params);
  const parsedSearchInput = SearchProductOffersBody.safeParse(req.body);
  if (!parsedSearchInput.success) {
    const input = req.body && typeof req.body === "object"
      ? req.body as Record<string, unknown>
      : {};
    if (typeof input.city === "string" && typeof input.province === "string") {
      try {
        normalizeCalgaryOfferSearchInput(
          input.city,
          input.province,
          typeof input.postalCode === "string" ? input.postalCode : null,
        );
      } catch (error) {
        throw new HttpError(
          400,
          error instanceof Error ? error.message : "Provide a valid Calgary search area.",
          "INVALID_LOCAL_SEARCH_AREA",
        );
      }
    }
    throw new HttpError(400, "Provide a valid Calgary search area.", "INVALID_LOCAL_SEARCH_AREA");
  }
  const searchInput = parsedSearchInput.data;
  const auth = await authenticate(req);
  await requireMember(auth, householdId);

  const { data: item, error: itemError } = await auth.db.from("inventory_items")
    .select("id,name,unit")
    .eq("household_id", householdId)
    .eq("id", itemId)
    .maybeSingle();
  checkDb(itemError);
  if (!item) throw new HttpError(404, "Inventory item not found.");

  let postalCode: string | null;
  try {
    postalCode = normalizeCalgaryOfferSearchInput(
      searchInput.city,
      searchInput.province,
      searchInput.postalCode,
    );
  } catch (error) {
    throw new HttpError(
      400,
      error instanceof Error ? error.message : "Provide a valid Calgary search area.",
      "INVALID_LOCAL_SEARCH_AREA",
    );
  }

  const apiKey = process.env.SERPAPI_API_KEY?.trim();
  if (!apiKey) throw new HttpError(503, "Product search is not configured yet.", "SERPAPI_NOT_CONFIGURED");

  const query = buildHouseholdProductQuery(item.name);
  const searchLocation = "Calgary, Alberta, Canada";
  const cacheKey = `offers-v3|${searchLocation.toLowerCase()}|${query.toLowerCase()}`;
  const cachedSearch = await getCachedProductOfferSearch(cacheKey, async () => {
    const { data: reserved, error: reserveError } = await auth.db.rpc(
      "homi_reserve_serpapi_search", { p_household_id: householdId },
    );
    checkDb(reserveError);
    const used = Number(reserved);
    if (!Number.isInteger(used) || used < 1) {
      throw new HttpError(
        429,
        "Homi's 100-search monthly limit has been reached. No paid upgrade is enabled.",
        "SERPAPI_MONTHLY_LIMIT",
      );
    }

    try {
      const providerResult = await searchSerpApiShopping(query, apiKey, {
        itemName: item.name,
        itemUnit: item.unit,
        location: searchLocation,
      });
      const classification = classifyProductOfferSearch(
        providerResult.offers,
        providerResult.rawResultCount,
      );
      req.log.info({
        rawResultCount: classification.debug.rawResultCount,
        normalizedResultCount: classification.debug.normalizedResultCount,
        tierOneCount: classification.debug.tierOneCount,
        tierTwoCount: classification.debug.tierTwoCount,
        droppedCount: classification.debug.droppedCount,
        droppedByReason: classification.debug.droppedByReason,
      }, "Classified Calgary product delivery offers");

      return {
        query,
        location: "Calgary, Alberta, Canada",
        postalCodeUsed: postalCode !== null,
        searchedAt: new Date().toISOString(),
        searchesRemainingThisMonth: Math.max(0, 100 - used),
        ...classification,
      };
    } catch (error) {
      // Failed provider attempts count toward the project cap. Never expose the
      // provider response or API key, and never retry automatically.
      const code = error instanceof Error &&
        /^SERPAPI_(?:NETWORK|INVALID_RESPONSE|PROVIDER_ERROR|AUTH_ERROR|QUOTA_ERROR|REQUEST_ERROR|HTTP_[1-5][0-9]{2})$/.test(error.message)
        ? error.message : "SERPAPI_UNAVAILABLE";
      throw new HttpError(503, "SerpApi could not return offers. No automatic retry was made.", code);
    }
  }, value => value.offers.length > 0);

  res.json(SearchProductOffersResponse.parse({
    ...cachedSearch.value,
    cacheHit: cachedSearch.cacheHit,
    postalCodeUsed: postalCode !== null,
    searchesRemainingThisMonth: cachedSearch.cacheHit
      ? null
      : cachedSearch.value.searchesRemainingThisMonth,
  }));
});
router.get("/households/:householdId/activity", async (req, res): Promise<void> => {
  const { householdId } = parse(ListActivityParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const { data, error } = await auth.db.from("inventory_events")
    .select("id,item_name,actor_name,event_type,delta,unit,created_at,result_snapshot")
    .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100);
  checkDb(error);
  res.json(ListActivityResponse.parse((data ?? []).map(r => ({
    id: r.id, itemName: r.item_name, actorName: r.actor_name,
    eventType: r.result_snapshot?.source === "simulated_purchase" ? "purchased" : r.event_type,
    delta: Number(r.delta), unit: r.unit, createdAt: r.created_at,
  }))));
});
router.get("/households/:householdId/consumption-events", async (req, res): Promise<void> => {
  const { householdId } = parse(ListConsumptionEventsParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);

  const windowEnd = new Date();
  const windowStart = new Date(windowEnd.getTime() - 90 * 24 * 60 * 60 * 1000);
  const pageSize = 500;
  const events: Array<{ id: string; itemId: string; delta: number; unit: string; createdAt: string }> = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await auth.db.from("inventory_events")
      .select("id,item_id,delta,unit,created_at")
      .eq("household_id", householdId)
      .eq("event_type", "consumed")
      .lt("delta", 0)
      .not("item_id", "is", null)
      .gte("created_at", windowStart.toISOString())
      .lte("created_at", windowEnd.toISOString())
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    checkDb(error);
    const page = data ?? [];
    events.push(...page.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      delta: Number(row.delta),
      unit: row.unit,
      createdAt: row.created_at,
    })));
    if (page.length < pageSize) break;
  }
  res.json(ListConsumptionEventsResponse.parse(events));
});
export default router;

import { Router, type IRouter, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import {
  CreateHouseholdBody, JoinHouseholdBody, CreateInviteParams, ListMembersParams,
  GetSummaryParams, ListInventoryParams, CreateItemParams, CreateItemBody,
  UpdateItemParams, UpdateItemBody, DeleteItemParams, ConsumeItemParams, ConsumeItemBody,
  ListActivityParams, GetConfigResponse, ListHouseholdsResponse, CreateHouseholdResponse,
  JoinHouseholdResponse, CreateInviteResponse, ListMembersResponse, GetSummaryResponse,
  ListInventoryResponse, CreateItemResponse, UpdateItemResponse, ConsumeItemResponse,
  ListActivityResponse, GetDemoResponse,
} from "@workspace/api-zod";
import { authenticate, publicConfig, checkDb, requireMember, mapHousehold, mapItem, HttpError } from "../lib/supabase";
import { demoHome } from "../lib/demo";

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
function cleanItem<T extends { name: string; unit: string; quantity: number; lowThreshold: number }>(input: T): T {
  const name = input.name.trim(), unit = input.unit.trim();
  if (!name || !unit) throw new HttpError(400, "Name and unit cannot be blank.");
  for (const n of [input.quantity, input.lowThreshold]) {
    if (!Number.isFinite(n) || Math.abs(n * 1000 - Math.round(n * 1000)) > 0.00001) {
      throw new HttpError(400, "Use no more than three decimal places.");
    }
  }
  return { ...input, name, unit };
}
async function rpc(req: Request, name: string, params: object) {
  const auth = await authenticate(req);
  const { data, error } = await auth.db.rpc(name, params);
  checkDb(error);
  return data;
}

router.get("/households", async (req, res): Promise<void> => {
  const auth = await authenticate(req);
  const { data, error } = await auth.db.from("household_members")
    .select("role,households(id,name,currency,created_at)").eq("user_id", auth.userId).order("joined_at");
  checkDb(error);
  res.json(ListHouseholdsResponse.parse((data ?? []).map((r: any) => mapHousehold(r.households, r.role))));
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
router.post("/households/:householdId/invites", sensitiveLimit, async (req, res): Promise<void> => {
  const { householdId } = parse(CreateInviteParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId, true);
  const { data, error } = await auth.db.rpc("homi_create_invite", { p_household_id: householdId });
  checkDb(error);
  res.status(201).json(CreateInviteResponse.parse({ token: data.token, expiresAt: data.expires_at }));
});
router.get("/households/:householdId/members", async (req, res): Promise<void> => {
  const { householdId } = parse(ListMembersParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const { data, error } = await auth.db.from("household_members")
    .select("user_id,role,joined_at,profiles(display_name)").eq("household_id", householdId).order("joined_at");
  checkDb(error);
  res.json(ListMembersResponse.parse((data ?? []).map((r: any) => ({
    userId: r.user_id, role: r.role, displayName: r.profiles?.display_name ?? "Roommate", joinedAt: r.joined_at,
  }))));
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
    p_running_low: b.runningLow ?? false, p_idempotency_key: b.idempotencyKey });
  res.status(201).json(CreateItemResponse.parse(mapItem(row)));
});
router.patch("/households/:householdId/inventory/:itemId", async (req, res): Promise<void> => {
  const { householdId, itemId } = parse(UpdateItemParams, req.params);
  const b = cleanItem(parse(UpdateItemBody, req.body));
  const row = await rpc(req, "homi_update_item", { p_household_id: householdId, p_item_id: itemId,
    p_name: b.name, p_category: b.category, p_quantity: b.quantity, p_unit: b.unit,
    p_low_threshold: b.lowThreshold, p_running_low: b.runningLow, p_version: b.version });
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
router.get("/households/:householdId/activity", async (req, res): Promise<void> => {
  const { householdId } = parse(ListActivityParams, req.params);
  const auth = await authenticate(req);
  await requireMember(auth, householdId);
  const { data, error } = await auth.db.from("inventory_events")
    .select("id,item_name,actor_name,event_type,delta,unit,created_at")
    .eq("household_id", householdId).order("created_at", { ascending: false }).limit(100);
  checkDb(error);
  res.json(ListActivityResponse.parse((data ?? []).map(r => ({
    id: r.id, itemName: r.item_name, actorName: r.actor_name, eventType: r.event_type,
    delta: Number(r.delta), unit: r.unit, createdAt: r.created_at,
  }))));
});
export default router;

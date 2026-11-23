import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Request } from "express";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function publicConfig() {
  const developmentUrl = process.env.HOMI_DEV_SUPABASE_URL?.trim() ?? "";
  const developmentKey = process.env.HOMI_DEV_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
  // Original Homi remains the default even when Development secrets are present.
  // Opt in to the isolated Development Supabase project explicitly.
  const hasDevelopmentConfig = process.env.NODE_ENV === "development"
    && process.env.HOMI_USE_DEVELOPMENT_BACKEND === "true"
    && Boolean(developmentUrl || developmentKey);
  const sharedUrl = process.env.SUPABASE_URL?.trim() ?? "";
  const supabaseUrl = hasDevelopmentConfig
    ? developmentUrl
    : sharedUrl;
  const key = hasDevelopmentConfig
    ? developmentKey
    : process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ?? "";
  // Never accidentally expose a secret/service key stored under the wrong name.
  let publishable = key.startsWith("sb_publishable_");
  if (!publishable && key.split(".").length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(key.split(".")[1]!, "base64url").toString());
      publishable = payload.role === "anon";
    } catch { /* Invalid public configuration: fail closed. */ }
  }
  const developmentProjectIsDistinct = !hasDevelopmentConfig
    || !sharedUrl
    || supabaseUrl !== sharedUrl;
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(supabaseUrl)
    && publishable
    && developmentProjectIsDistinct;
  return {
    supabaseUrl: configured ? supabaseUrl : "",
    supabasePublishableKey: configured ? key : "",
    configured,
    livePurchasingEnabled: false,
    milestone: "M2",
  };
}

/**
 * Server-only Supabase client for authenticated cron work. It selects the
 * service key for the same project as publicConfig and never falls back across
 * Original/Development projects.
 */
export function createCronSupabaseClient(): SupabaseClient | null {
  const useDevelopment = process.env.NODE_ENV === "development"
    && process.env.HOMI_USE_DEVELOPMENT_BACKEND === "true"
    && Boolean(process.env.HOMI_DEV_SUPABASE_URL?.trim());
  const url = (useDevelopment
    ? process.env.HOMI_DEV_SUPABASE_URL
    : process.env.SUPABASE_URL)?.trim() ?? "";
  const key = (useDevelopment
    ? process.env.HOMI_DEV_SUPABASE_SECRET_KEY
    : process.env.HOMI_ORIGINAL_SUPABASE_SECRET_KEY)?.trim() ?? "";
  let privilegedKey = key.startsWith("sb_secret_");
  if (!privilegedKey && key.split(".").length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(key.split(".")[1]!, "base64url").toString());
      privilegedKey = payload.role === "service_role";
    } catch { /* Invalid server configuration: fail closed. */ }
  }
  if (
    !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)
    || !privilegedKey
  ) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type AuthContext = { db: SupabaseClient; userId: string };
export async function authenticate(req: Request): Promise<AuthContext> {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || token.length > 8192) throw new HttpError(401, "Sign in to access your household.");
  const config = publicConfig();
  if (!config.configured) throw new HttpError(503, "Supabase configuration is missing or invalid.", "SETUP_REQUIRED");
  const db = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session expired. Please sign in again.");
  return { db, userId: data.user.id };
}

export function checkDb(error: { code?: string; message: string } | null): void {
  if (!error) return;
  if (["PGRST205", "PGRST202", "42P01", "42883"].includes(error.code ?? "")) {
    throw new HttpError(503, "Supabase needs the latest Homi development migration. Follow the setup instructions for this feature, then retry.", "SETUP_REQUIRED");
  }
  if (error.code === "42501") throw new HttpError(403, "You do not have access to this household or action.");
  if (error.code === "P0002") throw new HttpError(404, "This record is not available in your household.");
  if (["PT409", "40001"].includes(error.code ?? "")) throw new HttpError(409, "A roommate changed this item. Refresh and try again.");
  if (error.code === "23505") throw new HttpError(409, "This action has already been recorded.");
  if (error.code === "22023" && error.message === "Only an approved proposal can start a test contribution.") {
    throw new HttpError(409, "Only approved proposals can start a test contribution.");
  }
  if (["22023", "23514", "P0001"].includes(error.code ?? "")) {
    // SQL raises only these allowlisted user-safe validation messages.
    const safe = [
      "This invitation is invalid, expired, or already used.",
      "This household already has five members.",
      "This household has reached its maximum of 5 members.",
      "You already belong to this household.",
      "Household name must contain 2 to 60 characters.",
      "Quantity cannot be negative or exceed 100000.",
      "Not enough stock to record this consumption.",
      "Use no more than three decimal places.",
      "This request key was already used for a different action.",
      "A household can contain at most 200 inventory items.",
      "This household has too many active invitations. Wait for one to expire.",
      "Invalid purchase proposal details.",
      "Choose approve or reject.",
      "This proposal already has a decision.",
      "Household membership is not valid for an expense split.",
      "Only approved proposals can be recorded as simulated purchases.",
      "Request key required.",
      "This request key was already used for a different action.",
      "A proposal and request key are required.",
      "Choose between 1 and 100 packages.",
      "Inventory package quantity is outside the allowed range.",
      "Inventory package quantity does not match this household item.",
      "The estimated total must divide evenly across the selected packages.",
      "The listed CAD price must match the estimated total for the selected package count.",
      "The inventory item name or unit changed after this proposal. Create a new proposal before recording it.",
      "This inventory item is no longer available. Recreate it before proposing a purchase.",
      "This inventory item is no longer available. Recreate it before recording the purchase.",
      "This purchase would exceed the maximum inventory quantity.",
      "This saved share is below Stripe Checkout’s minimum of 50 CAD cents.",
      "The saved allocation changed; this request cannot be reused.",
      "Stripe returned an invalid test Checkout link.",
      "A different Checkout session is already attached.",
      "The proposed total exceeds the household per-order spending limit.",
      "The proposed total exceeds the remaining household monthly spending limit.",
      "The proposal exceeds the remaining household monthly spending limit.",
      "This proposal is no longer awaiting an administrator decision.",
      "Household spending limits are unavailable.",
      "A proposal detail changed; review the refreshed proposal before authorizing.",
    ];
    throw new HttpError(400, safe.includes(error.message) ? error.message : "Some item details are invalid. Check your entries.");
  }
  throw new HttpError(502, "Supabase could not complete this request. Please try again.", "DATABASE_ERROR");
}

export async function requireMember(auth: AuthContext, householdId: string, admin = false) {
  const { data, error } = await auth.db.from("household_members")
    .select("role").eq("household_id", householdId).eq("user_id", auth.userId).maybeSingle();
  checkDb(error);
  if (!data || (admin && data.role !== "admin")) throw new HttpError(403, "You do not have access to this household or action.");
  return data;
}

export function mapHousehold(row: any, role = "admin", userId?: string) {
  return {
    id: row.id,
    name: row.name,
    currency: row.currency,
    role,
    createdAt: row.created_at,
    canDelete: role === "admin" || (!!userId && row.owner_id === userId),
    photoPath: row.photo_path ?? null,
  };
}
export function mapItem(row: any) {
  return {
    id: row.id, householdId: row.household_id, name: row.name, category: row.category,
    quantity: Number(row.quantity), unit: row.unit, lowThreshold: Number(row.low_threshold),
    parLevel: Number(row.par_level ?? Math.min(100000, Math.max(Number(row.low_threshold) * 2, Number(row.low_threshold) + 1))),
    runningLow: row.running_low, updatedAt: row.updated_at, source: row.source, version: row.version,
  };
}

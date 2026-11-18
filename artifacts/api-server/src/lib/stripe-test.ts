import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import type { Request } from "express";
import { HttpError, publicConfig } from "./supabase";

export class StripeConfigurationError extends HttpError {
  constructor() {
    super(503, "Test-mode contributions are not configured.", "TEST_CHECKOUT_SETUP_REQUIRED");
    this.name = "StripeConfigurationError";
  }
}

export class StripeWebhookSignatureError extends Error {
  constructor() {
    super("Stripe webhook signature verification failed.");
    this.name = "StripeWebhookSignatureError";
  }
}

const isLegacyServiceRoleKey = (key: string): boolean => {
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString());
    return payload.role === "service_role";
  } catch {
    return false;
  }
};

export function getStripeTestClient(): Stripe {
  const key = process.env.HOMI_DEV_STRIPE_SECRET_KEY?.trim() ?? "";
  if (
    process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED !== "true"
    || process.env.NODE_ENV !== "development"
    || (!key.startsWith("sk_test_") && !key.startsWith("rk_test_"))
  ) {
    throw new StripeConfigurationError();
  }
  return new Stripe(key, { timeout: 10_000, maxNetworkRetries: 1 });
}

export function getStripeWebhookSecret(): string {
  const secret = process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  if (
    process.env.NODE_ENV !== "development"
    || process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED !== "true"
    || !secret.startsWith("whsec_")
  ) throw new StripeConfigurationError();
  return secret;
}

export function isTestCheckoutConfigured(): boolean {
  const stripeKey = process.env.HOMI_DEV_STRIPE_SECRET_KEY?.trim() ?? "";
  const webhookSecret = process.env.HOMI_DEV_STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  const supabaseUrl = process.env.HOMI_DEV_SUPABASE_URL?.trim() ?? "";
  const supabaseSecret = process.env.HOMI_DEV_SUPABASE_SECRET_KEY?.trim() ?? "";
  return process.env.NODE_ENV === "development"
    && process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED === "true"
    && (stripeKey.startsWith("sk_test_") || stripeKey.startsWith("rk_test_"))
    && webhookSecret.startsWith("whsec_")
    && Boolean(process.env.REPLIT_DEV_DOMAIN?.trim())
    && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(supabaseUrl)
    && publicConfig().supabaseUrl === supabaseUrl
    && (supabaseSecret.startsWith("sb_secret_") || isLegacyServiceRoleKey(supabaseSecret));
}

export function getDevelopmentAppOrigin(req: Request): string {
  const rawOrigin = req.get("origin");
  const developmentDomain = process.env.REPLIT_DEV_DOMAIN?.trim().toLowerCase();
  if (!rawOrigin || !developmentDomain) {
    throw new HttpError(503, "Open Homi from its Replit development preview to start test checkout.", "TEST_CHECKOUT_SETUP_REQUIRED");
  }

  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    throw new HttpError(400, "This test checkout origin is not allowed.");
  }
  if (origin.protocol !== "https:" || origin.host.toLowerCase() !== developmentDomain) {
    throw new HttpError(400, "This test checkout origin is not allowed.");
  }
  return origin.origin;
}

export function createServiceSupabaseClient() {
  const supabaseUrl = process.env.HOMI_DEV_SUPABASE_URL?.trim() ?? "";
  const secretKey = process.env.HOMI_DEV_SUPABASE_SECRET_KEY?.trim() ?? "";
  const validUrl = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(supabaseUrl);
  const validSecret = secretKey.startsWith("sb_secret_") || isLegacyServiceRoleKey(secretKey);
  if (
    process.env.NODE_ENV !== "development"
    || process.env.HOMI_DEV_TEST_CHECKOUT_ENABLED !== "true"
    || publicConfig().supabaseUrl !== supabaseUrl
    || !validUrl
    || !validSecret
  ) throw new StripeConfigurationError();

  return createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export const createWebhookSupabaseClient = createServiceSupabaseClient;

export function verifyStripeWebhook(rawBody: Buffer, signature: string): Stripe.Event {
  if (!Buffer.isBuffer(rawBody)) throw new StripeWebhookSignatureError();
  const stripe = getStripeTestClient();
  const secret = getStripeWebhookSecret();
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new StripeWebhookSignatureError();
  }
}

const HANDLED_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function processVerifiedStripeEvent(
  event: Stripe.Event,
  serviceDb?: ReturnType<typeof createWebhookSupabaseClient>,
): Promise<{ duplicate: boolean; status?: string }> {
  if (event.livemode !== false) {
    throw new HttpError(400, "Live-mode Stripe events are not accepted.");
  }
  if (!HANDLED_EVENTS.has(event.type)) return { duplicate: false };
  const db = serviceDb ?? createWebhookSupabaseClient();

  const session = event.data.object as Stripe.Checkout.Session;
  const contributionId = session.metadata?.homi_contribution_id ?? "";
  const proposalId = session.metadata?.homi_proposal_id ?? "";
  const householdId = session.metadata?.homi_household_id ?? "";
  const userId = session.metadata?.homi_user_id ?? "";
  if (
    session.object !== "checkout.session"
    || !UUID_PATTERN.test(contributionId)
    || !UUID_PATTERN.test(proposalId)
    || !UUID_PATTERN.test(householdId)
    || !UUID_PATTERN.test(userId)
    || session.client_reference_id !== contributionId
    || session.amount_total == null
    || session.currency !== "cad"
    || session.mode !== "payment"
    || !session.id.startsWith("cs_test_")
  ) {
    throw new HttpError(400, "The Stripe test event does not match a saved contribution.");
  }

  const { data, error } = await db.rpc("homi_process_stripe_contribution_event", {
    p_event_id: event.id,
    p_event_type: event.type,
    p_livemode: event.livemode,
    p_session_id: session.id,
    p_contribution_id: contributionId,
    p_proposal_id: proposalId,
    p_household_id: householdId,
    p_user_id: userId,
    p_amount_total: session.amount_total,
    p_currency: session.currency,
    p_mode: session.mode,
    p_payment_status: session.payment_status,
    p_session_status: session.status,
  });
  if (error) {
    if (error.code === "42501") throw new HttpError(400, "This Stripe event is not authorized.");
    if (["P0002", "22023"].includes(error.code ?? "")) {
      throw new HttpError(400, "The Stripe test event does not match a saved contribution.");
    }
    throw new HttpError(503, "The contribution status could not be saved. Stripe can retry this event.");
  }

  const result = data as { duplicate?: unknown; status?: unknown } | null;
  return {
    duplicate: result?.duplicate === true,
    ...(typeof result?.status === "string" ? { status: result.status } : {}),
  };
}

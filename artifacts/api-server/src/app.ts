import express, { type Express, type ErrorRequestHandler } from "express";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { HttpError } from "./lib/supabase";
import {
  processVerifiedStripeEvent,
  StripeConfigurationError,
  StripeWebhookSignatureError,
  verifyStripeWebhook,
} from "./lib/stripe-test";

const app: Express = express();

// Replit sends requests through one trusted ingress proxy. Trust that single
// hop so IP-based rate limits use the forwarded client address without
// accepting arbitrary proxy chains from the public request.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.disable("x-powered-by");

// Stripe must receive the untouched body for signature verification. Keep this
// endpoint before express.json(); only test-mode Checkout events are accepted.
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json", limit: "64kb" }),
  async (req, res): Promise<void> => {
    const signature = req.get("stripe-signature");
    if (!signature || !Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: "A signed Stripe event is required." });
      return;
    }

    let event;
    try {
      event = verifyStripeWebhook(req.body, signature);
    } catch (error) {
      if (error instanceof StripeConfigurationError) {
        res.status(503).json({ error: "Test-mode Stripe webhook configuration is incomplete." });
        return;
      }
      if (error instanceof StripeWebhookSignatureError) {
        req.log.warn("Rejected Stripe webhook with an invalid signature.");
        res.status(400).json({ error: "Invalid Stripe webhook signature." });
        return;
      }
      req.log.error({ errorType: error instanceof Error ? error.name : "Error" }, "Stripe webhook verification failed.");
      res.status(500).json({ error: "Stripe webhook verification failed." });
      return;
    }

    if (event.livemode !== false) {
      req.log.warn({ eventType: event.type }, "Rejected live-mode Stripe event.");
      res.status(400).json({ error: "Live-mode Stripe events are not accepted." });
      return;
    }

    try {
      const result = await processVerifiedStripeEvent(event);
      res.status(200).json({ received: true, duplicate: result.duplicate });
    } catch (error) {
      if (error instanceof StripeConfigurationError) {
        res.status(503).json({ error: "Test-mode Stripe webhook configuration is incomplete." });
        return;
      }
      if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
        req.log.warn({ status: error.status }, "Rejected Stripe contribution event.");
        res.status(error.status).json({ error: error.message });
        return;
      }
      req.log.error({ errorType: error instanceof Error ? error.name : "Error" }, "Could not persist Stripe contribution event.");
      res.status(503).json({ error: "Contribution status could not be saved. Stripe can retry this event." });
    }
  },
);
app.use(express.json({ limit: "24kb" }));

app.use("/api", router);
const handleError: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    return;
  }
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ error: "Invalid JSON request." });
    return;
  }
  req.log.error({ errorType: err?.name ?? "Error" }, "Request failed");
  res.status(500).json({ error: "Something went wrong. Please retry." });
};
app.use(handleError);

export default app;

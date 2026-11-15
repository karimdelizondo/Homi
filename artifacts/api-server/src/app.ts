import express, { type Express, type ErrorRequestHandler } from "express";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { HttpError } from "./lib/supabase";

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

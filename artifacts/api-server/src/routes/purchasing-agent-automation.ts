import { Router, type IRouter, type Request, type Response } from "express";
import {
  GetPurchasingAgentAutomationParams,
  GetPurchasingAgentAutomationResponse,
  RunPurchasingAgentLowStockScanResponse,
  type PurchasingAgentAutomationRun,
} from "@workspace/api-zod";
import { authenticate, checkDb, createCronSupabaseClient, HttpError, requireMember } from "../lib/supabase";
import { runPurchasingAgentCronWork } from "../lib/purchasing-agent-cron-jobs";
import {
  cronSecretMatches,
  PURCHASING_AGENT_CRON_JOBS,
  type PurchasingAgentCronJob,
} from "../lib/purchasing-agent-cron";

const router: IRouter = Router();
const activeRunIds = new Map<PurchasingAgentCronJob, string>();

function parse<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid request.");
  return result.data as T;
}

function authorizeCron(req: Request, res: Response): boolean {
  if (cronSecretMatches(req.get("x-cron-secret"), process.env.CRON_SECRET)) return true;
  req.log.warn({ path: req.path }, "Rejected internal Purchasing Agent cron request.");
  res.status(401).json({ error: "Unauthorized." });
  return false;
}

function reportErrorMessage(failures: number): string | null {
  if (failures === 0) return null;
  return `${failures} household${failures === 1 ? "" : "s"} could not be processed.`;
}

async function startCronRun(
  req: Request,
  res: Response,
  jobName: PurchasingAgentCronJob,
): Promise<void> {
  if (!authorizeCron(req, res)) return;

  const db = createCronSupabaseClient();
  if (!db) {
    req.log.error("Cron Supabase service configuration is missing or invalid.");
    res.status(503).json({ error: "Scheduled automation is not configured on this server." });
    return;
  }
  const alreadyRunning = activeRunIds.get(jobName);
  if (alreadyRunning) {
    res.status(202).json(RunPurchasingAgentLowStockScanResponse.parse({
      accepted: true,
      alreadyRunning: true,
      jobName,
      runId: alreadyRunning,
    }));
    return;
  }

  const { data, error } = await db.from("cron_runs").insert({
    job_name: jobName,
    started_at: new Date().toISOString(),
    finished_at: null,
    status: "partial",
    households_processed: 0,
    items_created: 0,
    error_message: null,
  }).select("id").single();
  if (error || !data?.id) {
    req.log.error({ databaseCode: error?.code ?? "unknown" }, "Could not create Purchasing Agent cron run.");
    res.status(503).json({ error: "Scheduled automation database setup is unavailable." });
    return;
  }

  const runId = String(data.id);
  activeRunIds.set(jobName, runId);
  res.status(202).json(RunPurchasingAgentLowStockScanResponse.parse({
    accepted: true,
    alreadyRunning: false,
    jobName,
    runId,
  }));

  void (async () => {
    try {
      const result = await runPurchasingAgentCronWork(
        db,
        jobName,
        runId,
        new Date(),
        (householdId, errorType) => {
          req.log.warn({ runId, jobName, householdId, errorType }, "Scheduled job skipped a household after an error.");
        },
      );
      const status = result.failures === 0
        ? "success"
        : result.householdsProcessed > 0 ? "partial" : "failed";
      const update = await db.from("cron_runs").update({
        finished_at: new Date().toISOString(),
        status,
        households_processed: result.householdsProcessed,
        items_created: jobName === "low-stock-scan" ? result.itemsCreated : 0,
        error_message: reportErrorMessage(result.failures),
      }).eq("id", runId);
      if (update.error) {
        req.log.error({ runId, databaseCode: update.error.code ?? "unknown" }, "Could not finish Purchasing Agent cron run.");
        return;
      }
      req.log.info({
        runId,
        jobName,
        status,
        householdsProcessed: result.householdsProcessed,
        itemsCreated: jobName === "low-stock-scan" ? result.itemsCreated : 0,
        failures: result.failures,
      }, "Purchasing Agent cron run finished.");
    } catch (error) {
      const update = await db.from("cron_runs").update({
        finished_at: new Date().toISOString(),
        status: "failed",
        error_message: "The scheduled job could not complete. Check the API server logs.",
      }).eq("id", runId);
      req.log.error({
        runId,
        jobName,
        errorType: error instanceof Error ? error.name : "Error",
        statusUpdateFailed: Boolean(update.error),
      }, "Purchasing Agent cron run failed.");
    } finally {
      if (activeRunIds.get(jobName) === runId) activeRunIds.delete(jobName);
    }
  })();
}

router.get(
  "/households/:householdId/purchasing-agent/automation",
  async (req, res): Promise<void> => {
    const { householdId } = parse(GetPurchasingAgentAutomationParams, req.params);
    const auth = await authenticate(req);
    await requireMember(auth, householdId, true);
    const { data, error } = await auth.db.from("cron_runs")
      .select("id,job_name,started_at,finished_at,status,households_processed,items_created,error_message")
      .order("started_at", { ascending: false })
      .limit(30);
    checkDb(error);
    const latest = new Map<string, PurchasingAgentAutomationRun>();
    for (const row of data ?? []) {
      const run = {
        id: row.id,
        jobName: row.job_name,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        status: row.status,
        householdsProcessed: Number(row.households_processed),
        itemsCreated: Number(row.items_created),
        errorMessage: row.error_message,
      };
      if (!latest.has(run.jobName)) latest.set(run.jobName, run as PurchasingAgentAutomationRun);
    }
    res.json(GetPurchasingAgentAutomationResponse.parse({
      lastRuns: PURCHASING_AGENT_CRON_JOBS.flatMap((job) => latest.has(job) ? [latest.get(job)] : []),
    }));
  },
);

router.post("/internal/cron/low-stock-scan", async (req, res): Promise<void> => {
  await startCronRun(req, res, "low-stock-scan");
});
router.post("/internal/cron/expire-stale", async (req, res): Promise<void> => {
  await startCronRun(req, res, "expire-stale");
});
router.post("/internal/cron/monthly-rollover", async (req, res): Promise<void> => {
  await startCronRun(req, res, "monthly-rollover");
});

export default router;

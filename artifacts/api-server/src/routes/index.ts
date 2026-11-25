import { Router, type IRouter } from "express";
import healthRouter from "./health";
import homiRouter from "./homi";
import notificationsRouter from "./notifications";
import purchasesRouter from "./purchases";
import purchasingAgentRouter from "./purchasing-agent";
import crossmintCheckoutsRouter from "./crossmint-checkouts";

const router: IRouter = Router();

router.use(healthRouter);
router.use(homiRouter);
router.use(notificationsRouter);
router.use(purchasesRouter);
router.use(purchasingAgentRouter);
router.use(crossmintCheckoutsRouter);

export default router;

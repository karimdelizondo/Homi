import { Router, type IRouter } from "express";
import healthRouter from "./health";
import homiRouter from "./homi";
import purchasesRouter from "./purchases";

const router: IRouter = Router();

router.use(healthRouter);
router.use(homiRouter);
router.use(purchasesRouter);

export default router;

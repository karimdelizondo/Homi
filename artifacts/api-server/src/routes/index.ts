import { Router, type IRouter } from "express";
import healthRouter from "./health";
import homiRouter from "./homi";

const router: IRouter = Router();

router.use(healthRouter);
router.use(homiRouter);

export default router;

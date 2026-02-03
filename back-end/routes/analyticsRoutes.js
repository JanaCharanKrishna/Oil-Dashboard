// routes/analyticsRoutes.js
import express from "express";
import { computeSummary, computeOutliers, computeWellDiagnostics } from "../controllers/analytics.js";

const router = express.Router();

router.get("/summary", async (req, res) => {
  const windowSec = Number(req.query.v ?? 300);
  res.json(await computeSummary({ windowSec }));
});

router.get("/outliers", async (req, res) => {
  const windowSec = Number(req.query.v ?? 300);
  res.json(await computeOutliers({ windowSec }));
});

router.get("/wells/:wellId/diagnostics", async (req, res) => {
  const windowSec = Number(req.query.v ?? 300);
  const result = await computeWellDiagnostics(req.params.wellId, { windowSec });
  if (!result) return res.status(404).json({ error: "Unknown wellId" });
  res.json(result);
});


export default router;

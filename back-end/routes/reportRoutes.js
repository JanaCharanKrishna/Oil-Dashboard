// back-end/routes/reportRoutes.js
import express from "express";
import { pgPool } from "../db/postgres.js";
import { generateReport } from "../controllers/reportController.js";
import { getPresignedDownloadUrl } from "../aws/s3.js";
import { reportTableHandler } from "../controllers/reportTable.js";
import { getReportArtifacts } from "../controllers/reportArtifacts.js";


const router = express.Router();

// POST /api/report/generate
router.post("/generate", generateReport);
router.get("/table", reportTableHandler);
router.get("/:reportId/artifacts", getReportArtifacts);

// GET /api/report/:reportId/download/:kind  (kind = csv|json|pdf)
router.get("/:reportId/download/:kind", async (req, res) => {
  try {
    const reportId = Number(req.params.reportId);
    const kind = String(req.params.kind || "").toLowerCase();

    if (!reportId) return res.status(400).json({ error: "Invalid reportId" });
    if (!["csv", "json", "pdf"].includes(kind)) {
      return res.status(400).json({ error: "kind must be csv|json|pdf" });
    }

    const col =
      kind === "csv" ? "s3_csv_key" : kind === "json" ? "s3_json_key" : "s3_pdf_key";

    const q = `SELECT ${col} AS key FROM reports WHERE id = $1 LIMIT 1`;
    const r = await pgPool.query(q, [reportId]);

    if (!r.rows.length) return res.status(404).json({ error: "Report not found" });

    const key = r.rows[0]?.key;
    if (!key) {
      return res.status(404).json({
        error: "Artifact not available",
        detail: `${col} is null for reportId=${reportId}`,
      });
    }

    const url = await getPresignedDownloadUrl({ key, expiresIn: 120 });
    return res.json({ url, key, expiresIn: 120 });
  } catch (e) {
    return res.status(500).json({ error: "download link failed", detail: String(e.message || e) });
  }
});

export default router;

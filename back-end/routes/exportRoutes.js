// routes/exportRoutes.js
import express from "express";
import { latestByWell, historyByWell } from "../controllers/mem_control.js";
import { computeOutliers } from "../controllers/analytics.js";
import { pgPool } from "../db/postgres.js";
import { getReportById } from "../controllers/reportReadController.js";
import { buildReportPdf } from "../controllers/reportPdf.js";

const router = express.Router();

// --------------------
// CSV helper
// --------------------
function toCSV(rows, headers) {
  const escape = (v) => {
    const s = String(v ?? "");
    if (s.includes('"') || s.includes(",") || s.includes("\n")) {
      return `"${s.replaceAll('"', '""')}"`;
    }
    return s;
  };

  const lines = [];
  lines.push(headers.map(escape).join(","));
  for (const r of rows) lines.push(headers.map((h) => escape(r[h])).join(","));
  return lines.join("\n");
}

function sendCSV(res, filename, rows) {
  const headers = Object.keys(rows[0] || { empty: "" });
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(toCSV(rows, headers));
}

// --------------------
// Existing exports (unchanged)
// --------------------
router.get("/latest.csv", (req, res) => {
  const rows = Array.from(latestByWell.values()).map((p) => ({
    wellId: p.well?.wellId,
    name: p.well?.name,
    type: p.well?.type,
    regime: p.device?.regime,
    online: p.device?.online,
    healthScore: p.device?.healthScore,
    casingPressurePsi: p.sensors?.casingPressurePsi,
    tubingPressurePsi: p.sensors?.tubingPressurePsi,
    flowRateBpd: p.sensors?.flowRateBpd,
    vibrationMmS: p.sensors?.pump?.vibrationMmS,
    h2s: p.sensors?.gas?.H2S,
    timestamp: p.timestamp,
  }));

  return sendCSV(res, "latest.csv", rows);
});

router.get("/outliers.csv", (req, res) => {
  const windowSec = Number(req.query.v ?? 300);
  const out = computeOutliers({ windowSec });

  const rows = (out.topVibrationSpikes || []).map((x) => ({
    wellId: x.wellId,
    name: x.name,
    vibNow: x.vibNow,
    vibMean: x.vibMean,
    vibStd: x.vibStd,
    vibZ: x.vibZ,
  }));

  return sendCSV(res, "outliers.csv", rows);
});

router.get("/history.csv", (req, res) => {
  const { wellId } = req.query;
  const windowSec = Number(req.query.v ?? 300);
  if (!wellId) return res.status(400).json({ error: "wellId is required" });

  const hist = (historyByWell.get(wellId) || []).slice(-windowSec);
  const rows = hist.map((p) => ({
    timestamp: p.timestamp,
    healthScore: p.device?.healthScore,
    regime: p.device?.regime,
    casingPressurePsi: p.sensors?.casingPressurePsi,
    tubingPressurePsi: p.sensors?.tubingPressurePsi,
    vibrationMmS: p.sensors?.pump?.vibrationMmS,
    h2s: p.sensors?.gas?.H2S,
    latencyMs: p.sensors?.comms?.latencyMs,
    packetLossPct: p.sensors?.comms?.packetLossPct,
    alertsCount: (p.alerts || []).length,
  }));

  return sendCSV(res, `${wellId}_history.csv`, rows);
});

// --------------------
// NEW: Export a GENERATED REPORT from Postgres
// --------------------
// GET /api/report/export/report/:reportId.csv
// GET /api/report/export/report/:reportId/wells.csv
async function exportReportCSV(req, res) {
  const reportId = Number(req.params.reportId);
  if (!Number.isFinite(reportId)) {
    return res.status(400).json({ error: "Invalid reportId" });
  }

  try {
    // 1) report meta
    const metaRes = await pgPool.query(
      `
      SELECT id, created_at, range_minutes, output_mode, wells_count, focus
      FROM reports
      WHERE id = $1
      `,
      [reportId]
    );

    if (!metaRes.rows.length) {
      return res.status(404).json({ error: `Report ${reportId} not found` });
    }

    const r = metaRes.rows[0];

    // focus may be jsonb
    let focusStr = "";
    try {
      if (Array.isArray(r.focus)) focusStr = r.focus.join(",");
      else if (typeof r.focus === "string") focusStr = r.focus;
      else if (r.focus && typeof r.focus === "object") focusStr = JSON.stringify(r.focus);
    } catch {
      focusStr = "";
    }

    // 2) wells in that report
    const wellsRes = await pgPool.query(
      `
      SELECT
        rw.well_id,
        w.name,
        w.type,
        rw.risk_score,
        rw.dominant_reason
      FROM report_wells rw
      JOIN wells w ON w.well_id = rw.well_id
      WHERE rw.report_id = $1
      ORDER BY rw.risk_score DESC, rw.well_id ASC
      `,
      [reportId]
    );

    const rows = wellsRes.rows.map((x) => ({
      reportId: r.id,
      createdAt: r.created_at,
      rangeMinutes: r.range_minutes,
      outputMode: r.output_mode,
      focus: focusStr,
      wellsCount: r.wells_count,

      wellId: x.well_id,
      name: x.name,
      type: x.type,
      riskScore: x.risk_score,
      dominantReason: x.dominant_reason,
    }));

    const filename = `report_${reportId}.csv`;
    return sendCSV(res, filename, rows.length ? rows : [{ reportId }]);
  } catch (e) {
    console.error("exportReportCSV failed:", e);
    return res.status(500).json({ error: "export failed", detail: String(e?.message || e) });
  }
}


router.get("/report/:reportId.pdf", async (req, res) => {
  try {
    const { reportId } = req.params;

    const reportObj = await getReportById(reportId);
    if (!reportObj) return res.status(404).json({ error: "Report not found" });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="report_${reportId}.pdf"`);

    const pdfStream = buildReportPdf(reportObj);
    pdfStream.pipe(res);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "pdf export failed", detail: String(e) });
  }
});





router.get("/report/:reportId.csv", exportReportCSV);
router.get("/report/:reportId/wells.csv", exportReportCSV);

// (Optional stub) Later: generate PDF and/or fetch S3 PDF
router.get("/report/:reportId.pdf", (req, res) => {
  res.status(501).json({
    ok: false,
    error: "PDF export not implemented yet",
    next: "We will generate HTML/PDF and upload to S3, then return a signed URL or stream it.",
  });
});

export default router;

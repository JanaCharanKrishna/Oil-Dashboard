// back-end/controllers/reportController.js
import { pgPool } from "../db/postgres.js";
import { uploadToS3, buildS3Key } from "../aws/s3.js";
import { renderReportPdfBuffer } from "./reportPdf.js";

// ---------- helpers ----------
function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function riskScoreRow(r) {
  const health = Number(r.health_score ?? 0);
  const crit = Number(r.critical_count ?? 0);
  const warn = Number(r.warning_count ?? 0);

  const base = 100 - health;
  const add = crit * 12 + warn * 6;
  return clamp(Math.round(base + add), 0, 100);
}

function dominantReasonRow(r) {
  if ((r.critical_count ?? 0) > 0) return "Critical alerts active";
  if ((r.warning_count ?? 0) > 0) return "Warnings active";

  const h2s = Number(r.h2s_pct ?? 0);
  const vib = Number(r.vibration_mms ?? 0);
  const casing = Number(r.casing_pressure_psi ?? 0);

  if (h2s > 1) return "Gas risk (H2S)";
  if (vib > 10) return "Pump vibration elevated";
  if (casing > 6500) return "High casing pressure";
  return "Low health score";
}

function toCSV(rows) {
  if (!rows?.length) return "";
  const cols = Object.keys(rows[0]);

  const esc = (v) => {
    const s = String(v ?? "");
    if (s.includes('"') || s.includes(",") || s.includes("\n")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const head = cols.map(esc).join(",");
  const body = rows.map((r) => cols.map((c) => esc(r[c])).join(",")).join("\n");
  return head + "\n" + body;
}

// ---------- controller ----------
export async function generateReport(req, res) {
  try {
    const body = req.body || {};

    const rangeMinutes = Number(body.rangeMinutes ?? 60);
    const outputMode = body.outputMode ?? "management";
    const focus = Array.isArray(body.focus)
      ? body.focus
      : ["pump", "process", "gas", "comms", "qc"];
    const typeFilter = body.typeFilter ?? "all";
    const topRiskOnly = Boolean(body.topRiskOnly);
    const wellIds = Array.isArray(body.wellIds) ? body.wellIds : [];

    // ---------- WHERE clause ----------
    const params = [];
    let where = `t.ts >= now() - ($1::int * interval '1 minute')`;
    params.push(rangeMinutes);

    if (typeFilter !== "all") {
      params.push(typeFilter);
      where += ` AND lower(w.type) LIKE '%' || lower($${params.length}) || '%'`;
    }

    if (wellIds.length) {
      params.push(wellIds);
      where += ` AND t.well_id = ANY($${params.length}::text[])`;
    }

    // ---------- SQL ----------
    const sql = `
      WITH latest AS (
        SELECT DISTINCT ON (t.well_id)
          t.well_id,
          t.ts,
          t.health_score,
          t.regime,
          t.casing_pressure_psi,
          t.tubing_pressure_psi,
          t.flow_rate_bpd,
          t.h2s_pct,
          t.co2_pct,
          t.ch4_pct,
          t.vibration_mms,
          t.motor_temp_c,
          t.latency_ms,
          t.packet_loss_pct,
          t.rssi_dbm,
          t.qc_pass
        FROM telemetry t
        JOIN wells w ON w.well_id = t.well_id
        WHERE ${where}
        ORDER BY t.well_id, t.ts DESC
      ),
      alerts_agg AS (
        SELECT
          a.well_id,
          COUNT(DISTINCT (a.category || ':' || COALESCE(a.metric,'')))
            FILTER (WHERE a.status = 'open' AND a.severity = 'critical') AS critical_count,
          COUNT(DISTINCT (a.category || ':' || COALESCE(a.metric,'')))
            FILTER (WHERE a.status = 'open' AND a.severity = 'warning') AS warning_count
        FROM alerts a
        WHERE a.last_seen >= now() - ($1::int * interval '1 minute')
        GROUP BY a.well_id
      )
      SELECT
        l.*,
        w.name,
        w.type,
        COALESCE(aa.critical_count, 0) AS critical_count,
        COALESCE(aa.warning_count, 0)  AS warning_count
      FROM latest l
      JOIN wells w ON w.well_id = l.well_id
      LEFT JOIN alerts_agg aa ON aa.well_id = l.well_id
      ORDER BY l.ts DESC;
    `;

    const { rows } = await pgPool.query(sql, params);

    // ---------- Build ranked wells ----------
    let ranked = rows.map((r) => ({
      wellId: r.well_id,
      name: r.name,
      type: r.type,
      regime: r.regime,
      healthScore: Number(r.health_score ?? 0),

      casingPressurePsi: r.casing_pressure_psi,
      tubingPressurePsi: r.tubing_pressure_psi,
      flowRateBpd: r.flow_rate_bpd,

      h2sPct: r.h2s_pct,
      co2Pct: r.co2_pct,
      ch4Pct: r.ch4_pct,

      vibrationMmS: r.vibration_mms,
      motorTempC: r.motor_temp_c,

      commsLatencyMs: r.latency_ms,
      packetLossPct: r.packet_loss_pct,
      rssiDbm: r.rssi_dbm,

      qcPass: r.qc_pass,

      warningCount: Number(r.warning_count ?? 0),
      criticalCount: Number(r.critical_count ?? 0),
      alertsCount: Number(r.warning_count ?? 0) + Number(r.critical_count ?? 0),

      latestSampleTime: r.ts,

      riskScore: riskScoreRow(r),
      dominantReason: dominantReasonRow(r),
    }));

    ranked.sort((a, b) => b.riskScore - a.riskScore);
    if (topRiskOnly) ranked = ranked.slice(0, 10);

    // ---------- KPIs ----------
    const avgHealth =
      ranked.length > 0
        ? Number(
            (
              ranked.reduce((s, x) => s + (x.healthScore ?? 0), 0) / ranked.length
            ).toFixed(1)
          )
        : 0;

    const kpis = {
      totalWellsOnline: ranked.length,
      avgHealth,
      wellsWithWarnings: ranked.filter((w) => (w.warningCount ?? 0) > 0).length,
      wellsWithCritical: ranked.filter((w) => (w.criticalCount ?? 0) > 0).length,
      lastSampleAt:
        ranked.length && ranked[0].latestSampleTime
          ? new Date(ranked[0].latestSampleTime).toISOString()
          : null,
    };

    const reportObj = {
      meta: {
        createdAt: new Date().toISOString(),
        rangeMinutes,
        outputMode,
        focus,
        wellsCount: ranked.length,
      },
      kpis,
      rankedWells: ranked,
    };

    // ---------- Store into DB + upload artifacts to S3 ----------
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");

      // 1) Create report row first -> get reportId
      const ins = await client.query(
        `
        INSERT INTO reports (range_minutes, output_mode, wells_count, focus)
        VALUES ($1, $2, $3, $4::jsonb)
        RETURNING id, created_at;
        `,
        [rangeMinutes, outputMode, ranked.length, JSON.stringify(focus)]
      );

      const reportId = ins.rows[0].id;

      // attach reportId now (useful for JSON/PDF)
      reportObj.meta.reportId = String(reportId);
      reportObj.meta.createdAt = ins.rows[0].created_at;

      // 2) Insert per-well ranking rows
      for (const w of ranked) {
        await client.query(
          `
          INSERT INTO report_wells (report_id, well_id, risk_score, dominant_reason)
          VALUES ($1, $2, $3, $4)
          `,
          [reportId, w.wellId, w.riskScore, w.dominantReason]
        );
      }

      // 3) Build artifacts
      const csvBody = toCSV(ranked);
      const jsonBody = JSON.stringify(reportObj, null, 2);

      // 4) Upload CSV + JSON
      const csvKey = buildS3Key({ reportId, filename: "report.csv" });
      const jsonKey = buildS3Key({ reportId, filename: "report.json" });

      await uploadToS3({ key: csvKey, body: csvBody, contentType: "text/csv" });
      await uploadToS3({ key: jsonKey, body: jsonBody, contentType: "application/json" });

      


      // 5) Try PDF (optional)
      let pdfKey = null;
      try {
        const pdfBuffer = await renderReportPdfBuffer(reportObj);
        pdfKey = buildS3Key({ reportId, filename: "report.pdf" });

        await uploadToS3({
          key: pdfKey,
          body: pdfBuffer,
          contentType: "application/pdf",
        });
      } catch (e) {
        console.error("PDF generation/upload failed:", e.message);
        pdfKey = null;
      }
      await client.query(
  `
  UPDATE reports
  SET s3_csv_key = $1,
      s3_json_key = $2,
      s3_pdf_key = $3
  WHERE id = $4
  `,
  [csvKey, jsonKey, pdfKey, reportId]
);

      // 6) Store keys in Postgres
      // If your table DOES NOT have s3_json_key, remove it from this query.
      await client.query(
        `
        UPDATE reports
        SET s3_csv_key = $1,
            s3_json_key = $2,
            s3_pdf_key = $3
        WHERE id = $4;
        `,
        [csvKey, jsonKey, pdfKey, reportId]
      );

      await client.query("COMMIT");

      // Return keys in API response
      reportObj.meta.s3CsvKey = csvKey;
      reportObj.meta.s3JsonKey = jsonKey;
      reportObj.meta.s3PdfKey = pdfKey;

    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    return res.json(reportObj);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "report generate failed", detail: String(e) });
  }
}

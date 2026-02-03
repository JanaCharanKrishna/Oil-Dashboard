import { pgPool } from "../db/postgres.js";

export async function getReportById(reportId) {
  // 1) report meta
  const r1 = await pgPool.query(
    `SELECT id, created_at, range_minutes, output_mode, wells_count, focus
     FROM reports
     WHERE id = $1`,
    [reportId]
  );

  if (!r1.rows.length) return null;
  const reportRow = r1.rows[0];

  // 2) ranked wells stored
  const r2 = await pgPool.query(
    `SELECT well_id, risk_score, dominant_reason
     FROM report_wells
     WHERE report_id = $1
     ORDER BY risk_score DESC`,
    [reportId]
  );

  // NOTE: We *can* enrich with latest telemetry too later, but MVP: stored rows are enough.
  const rankedWells = r2.rows.map((x) => ({
    wellId: x.well_id,
    riskScore: Number(x.risk_score ?? 0),
    dominantReason: x.dominant_reason ?? "",
  }));

  return {
    meta: {
      reportId: String(reportRow.id),
      createdAt: reportRow.created_at,
      rangeMinutes: reportRow.range_minutes,
      outputMode: reportRow.output_mode,
      focus: reportRow.focus || [],
      wellsCount: reportRow.wells_count,
    },
    rankedWells,
  };
}

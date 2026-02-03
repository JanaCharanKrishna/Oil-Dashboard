// back-end/controllers/analytics.js
import { pgPool } from "../db/postgres.js";

// ----------------- helpers -----------------
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

const safeNum = (x) => {
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
};

function minutesBetween(tsA, tsB) {
  if (!tsA || !tsB) return null;
  const a = new Date(tsA).getTime();
  const b = new Date(tsB).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const mins = Math.abs(b - a) / 60000;
  return mins > 0 ? mins : null;
}

function dominantReason(flags, last) {
  if (flags.gasRisk) return "Gas risk (H2S)";
  if (flags.pressureRocHigh || flags.pressureHigh) return "Pressure anomaly";
  if (flags.vibrationSpike || flags.vibrationHigh) return "Pump vibration anomaly";
  if (flags.commsBad) return "Comms degraded";
  if (flags.qcBad) return "QC/data issues";

  const h = safeNum(last.healthScore);
  if (h !== null && h < 70) return "Low health score";
  return "Normal";
}

function riskScoreFromSignals(flags, last) {
  const health = safeNum(last.healthScore);
  let score = health === null ? 30 : (100 - clamp(health, 0, 100));

  if (flags.gasRisk) score += 35;
  if (flags.pressureRocHigh) score += 18;
  if (flags.pressureHigh) score += 12;

  if (flags.vibrationSpike) score += 18;
  if (flags.vibrationHigh) score += 10;

  if (flags.commsBad) score += 12;
  if (flags.qcBad) score += 12;

  return clamp(Math.round(score), 0, 100);
}

function buildFlags(row) {
  // Tune these later
  const H2S_HIGH = 1.0;          // %
  const CASING_HIGH = 6500;      // psi
  const PRESSURE_ROC_HIGH = 30;  // psi/min
  const VIB_HIGH = 10;           // mm/s
  const VIB_SPIKE_DELTA = 6;     // max - median
  const LATENCY_BAD = 250;       // ms
  const LOSS_BAD = 2.0;          // %
  const QC_FAILS_ANY = 1;

  const lastH2S = safeNum(row.last_h2s_pct);
  const lastCasing = safeNum(row.last_casing_pressure_psi);
  const lastVib = safeNum(row.last_vibration_mms);

  const roc = safeNum(row.roc_casing_psi_per_min);
  const vibSpikeDelta = safeNum(row.vib_spike_delta);

  const avgLatency = safeNum(row.avg_latency_ms);
  const avgLoss = safeNum(row.avg_packet_loss_pct);

  const qcFails = safeNum(row.qc_fails) ?? 0;

  return {
    gasRisk: lastH2S !== null && lastH2S >= H2S_HIGH,
    pressureHigh: lastCasing !== null && lastCasing >= CASING_HIGH,
    pressureRocHigh: roc !== null && Math.abs(roc) >= PRESSURE_ROC_HIGH,
    vibrationHigh: lastVib !== null && lastVib >= VIB_HIGH,
    vibrationSpike: vibSpikeDelta !== null && vibSpikeDelta >= VIB_SPIKE_DELTA,
    commsBad:
      (avgLatency !== null && avgLatency >= LATENCY_BAD) ||
      (avgLoss !== null && avgLoss >= LOSS_BAD),
    qcBad: qcFails >= QC_FAILS_ANY,
  };
}

function clusterByDominantReason(leaderboard) {
  const buckets = new Map();
  for (const w of leaderboard) {
    const key = w.dominantReason || "Normal";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(w.wellId);
  }
  return Array.from(buckets.entries()).map(([pattern, wells]) => ({
    pattern,
    count: wells.length,
    wells,
  }));
}

// ----------------- core query builder -----------------
async function queryFleetWindow({ windowSec }) {
  const sec = Number.isFinite(windowSec) ? clamp(windowSec, 60, 24 * 3600) : 300;

  // NOTE: this assumes telemetry table has these snake_case columns.
  // If your columns differ, tell me `\d telemetry` column names and we’ll adjust quickly.
  const q = `
    WITH w AS (
      SELECT *
      FROM telemetry
      WHERE ts > now() - ($1::int * interval '1 second')
    ),
    agg AS (
      SELECT
        well_id,
        COUNT(*) AS points,

        AVG(health_score) AS avg_health_score,
        AVG(latency_ms) AS avg_latency_ms,
        AVG(packet_loss_pct) AS avg_packet_loss_pct,

        percentile_cont(0.5) WITHIN GROUP (ORDER BY vibration_mms) AS vib_median,
        MAX(vibration_mms) AS vib_max,
        (MAX(vibration_mms) - percentile_cont(0.5) WITHIN GROUP (ORDER BY vibration_mms)) AS vib_spike_delta
      FROM w
      GROUP BY well_id
    ),
    first_last AS (
      SELECT
        a.well_id,

        (SELECT t.ts FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_ts,
        (SELECT t.ts FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_ts,

        (SELECT t.casing_pressure_psi FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_casing_pressure_psi,
        (SELECT t.casing_pressure_psi FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_casing_pressure_psi,

        (SELECT t.h2s_pct FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_h2s_pct,
        (SELECT t.vibration_mms FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_vibration_mms,

        (SELECT t.latency_ms FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_latency_ms,
        (SELECT t.packet_loss_pct FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_packet_loss_pct,

        (SELECT t.health_score FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS health_score
      FROM agg a
    ),
    qc AS (
      SELECT
        well_id,
        SUM(CASE WHEN qc_pass = false THEN 1 ELSE 0 END)::int AS qc_fails
      FROM w
      GROUP BY well_id
    )
    SELECT
      a.well_id,
      a.points,
      fl.first_ts,
      fl.last_ts,

      fl.health_score,
      a.avg_health_score,

      fl.first_casing_pressure_psi,
      fl.last_casing_pressure_psi,

      fl.last_h2s_pct,
      fl.last_vibration_mms,

      fl.last_latency_ms,
      fl.last_packet_loss_pct,

      a.avg_latency_ms,
      a.avg_packet_loss_pct,

      a.vib_median,
      a.vib_max,
      a.vib_spike_delta,

      COALESCE(qc.qc_fails, 0) AS qc_fails
    FROM agg a
    JOIN first_last fl ON fl.well_id = a.well_id
    LEFT JOIN qc ON qc.well_id = a.well_id
    ORDER BY a.well_id;
  `;

  const { rows } = await pgPool.query(q, [sec]);
  return rows;
}

// ----------------- exported functions used by your routes -----------------

// GET /api/analytics/summary?v=300
export async function computeSummary({ windowSec }) {
  const rows = await queryFleetWindow({ windowSec });

  const computed = rows.map((r) => {
    const mins = minutesBetween(r.first_ts, r.last_ts);

    const firstC = safeNum(r.first_casing_pressure_psi);
    const lastC = safeNum(r.last_casing_pressure_psi);

    const rocCasing =
      mins && firstC !== null && lastC !== null ? (lastC - firstC) / mins : null;

    const flags = buildFlags({ ...r, roc_casing_psi_per_min: rocCasing });
    const last = {
      healthScore: safeNum(r.health_score) ?? safeNum(r.avg_health_score),
      casingPressurePsi: safeNum(r.last_casing_pressure_psi),
      h2sPct: safeNum(r.last_h2s_pct),
      vibrationMmS: safeNum(r.last_vibration_mms),
      latencyMs: safeNum(r.last_latency_ms),
      packetLossPct: safeNum(r.last_packet_loss_pct),
    };

    const dom = dominantReason(flags, last);
    const score = riskScoreFromSignals(flags, last);

    return {
      wellId: r.well_id,
      points: Number(r.points || 0),
      firstTs: r.first_ts,
      lastTs: r.last_ts,

      last,
      derived: {
        rocCasingPsiPerMin: rocCasing,
        vibSpikeDelta: safeNum(r.vib_spike_delta),
      },
      qc: { fails: Number(r.qc_fails || 0) },
      signals: flags,
      dominantReason: dom,
      riskScore: score,
    };
  });

  const leaderboard = [...computed].sort((a, b) => b.riskScore - a.riskScore);

  const avgHealthVals = leaderboard
    .map((x) => safeNum(x.last.healthScore))
    .filter((x) => x !== null);

  const avgHealth = avgHealthVals.length
    ? Number((avgHealthVals.reduce((s, v) => s + v, 0) / avgHealthVals.length).toFixed(1))
    : null;

  const warningWells = leaderboard.filter((w) => w.riskScore >= 70 && w.riskScore < 85).length;
  const criticalWells = leaderboard.filter((w) => w.riskScore >= 85).length;

  return {
    windowSec,
    fleet: {
      wellsInWindow: leaderboard.length,
      avgHealth,
      warningWells,
      criticalWells,
    },
    leaderboard,
    clusters: clusterByDominantReason(leaderboard),
  };
}

// GET /api/analytics/outliers?v=300
export async function computeOutliers({ windowSec }) {
  const summary = await computeSummary({ windowSec });

  // Outliers by category (simple MVP buckets)
  const topRisk = summary.leaderboard.slice(0, 10);

  const gas = [...summary.leaderboard]
    .filter((w) => w.signals.gasRisk)
    .slice(0, 10);

  const pressure = [...summary.leaderboard]
    .filter((w) => w.signals.pressureHigh || w.signals.pressureRocHigh)
    .slice(0, 10);

  const pump = [...summary.leaderboard]
    .filter((w) => w.signals.vibrationHigh || w.signals.vibrationSpike)
    .slice(0, 10);

  const comms = [...summary.leaderboard]
    .filter((w) => w.signals.commsBad)
    .slice(0, 10);

  const qc = [...summary.leaderboard]
    .filter((w) => w.signals.qcBad)
    .slice(0, 10);

  return {
    windowSec,
    topRisk,
    byCategory: {
      gas,
      pressure,
      pump,
      comms,
      qc,
    },
    clusters: summary.clusters,
  };
}

// GET /api/analytics/wells/:wellId/diagnostics?v=300
export async function computeWellDiagnostics(wellId, { windowSec }) {
  const sec = Number.isFinite(windowSec) ? clamp(windowSec, 60, 24 * 3600) : 300;

  const q = `
    SELECT
      ts,
      casing_pressure_psi,
      tubing_pressure_psi,
      flow_rate_bpd,
      vibration_mms,
      motor_temp_c,
      h2s_pct,
      co2_pct,
      ch4_pct,
      latency_ms,
      packet_loss_pct,
      rssi_dbm,
      qc_pass,
      health_score
    FROM telemetry
    WHERE well_id = $1
      AND ts > now() - ($2::int * interval '1 second')
    ORDER BY ts ASC
    LIMIT 5000;
  `;

  const { rows } = await pgPool.query(q, [wellId, sec]);

  if (!rows.length) return null;

  // Basic quick diagnostics
  const first = rows[0];
  const last = rows[rows.length - 1];

  const mins = minutesBetween(first.ts, last.ts);
  const rocCasing =
    mins && safeNum(first.casing_pressure_psi) !== null && safeNum(last.casing_pressure_psi) !== null
      ? (safeNum(last.casing_pressure_psi) - safeNum(first.casing_pressure_psi)) / mins
      : null;

  // vibration spike: max - median
  const vibVals = rows.map((r) => safeNum(r.vibration_mms)).filter((v) => v !== null).sort((a, b) => a - b);
  const median = vibVals.length ? vibVals[Math.floor(vibVals.length / 2)] : null;
  const maxV = vibVals.length ? vibVals[vibVals.length - 1] : null;

  const diagnostics = {
    windowSec: sec,
    points: rows.length,
    firstTs: first.ts,
    lastTs: last.ts,
    last: {
      casingPressurePsi: safeNum(last.casing_pressure_psi),
      h2sPct: safeNum(last.h2s_pct),
      vibrationMmS: safeNum(last.vibration_mms),
      latencyMs: safeNum(last.latency_ms),
      packetLossPct: safeNum(last.packet_loss_pct),
      healthScore: safeNum(last.health_score),
    },
    derived: {
      rocCasingPsiPerMin: rocCasing,
      vibMedian: median,
      vibMax: maxV,
      vibSpikeDelta: (maxV !== null && median !== null) ? (maxV - median) : null,
    },
    qc: {
      fails: rows.filter((r) => r.qc_pass === false).length,
    },
  };

  return { wellId, diagnostics, series: rows };
}

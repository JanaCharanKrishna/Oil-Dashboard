// back-end/controllers/analyticsController.js
import { pgPool } from "../db/postgres.js";

/**
 * Compute outlier + risk summary from Postgres telemetry for last N minutes.
 * Endpoint: GET /api/analytics/summary?range=60
 */

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function safeNum(x) {
  const v = Number(x);
  return Number.isFinite(v) ? v : null;
}

function minutesBetween(tsA, tsB) {
  if (!tsA || !tsB) return null;
  const a = new Date(tsA).getTime();
  const b = new Date(tsB).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const mins = Math.abs(b - a) / 60000;
  return mins > 0 ? mins : null;
}

function dominantReason(flags, last) {
  // Priority order: gas > pressure > pump > comms > qc > health
  if (flags.gasRisk) return "Gas risk (H2S)";
  if (flags.pressureRocHigh || flags.pressureHigh) return "Pressure anomaly";
  if (flags.vibrationSpike || flags.vibrationHigh) return "Pump vibration anomaly";
  if (flags.commsBad) return "Comms degraded";
  if (flags.qcBad) return "QC/data issues";
  if ((safeNum(last.health_score) ?? 100) < 70) return "Low health score";
  return "Normal";
}

function riskScoreFromSignals(flags, last) {
  // Base risk from health
  const health = safeNum(last.health_score);
  let score = health === null ? 30 : (100 - clamp(health, 0, 100)); // lower health => higher risk

  // Add weighted signals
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
  // thresholds (tune later)
  const H2S_HIGH = 1.0;               // %
  const CASING_HIGH = 6500;           // psi
  const PRESSURE_ROC_HIGH = 30;       // psi/min
  const VIB_HIGH = 10;                // mm/s
  const VIB_SPIKE_DELTA = 6;          // max - median
  const LATENCY_BAD = 250;            // ms
  const LOSS_BAD = 2.0;               // %
  const QC_FAILS_ANY = 1;

  const lastH2S = safeNum(row.last_h2s_pct);
  const lastCasing = safeNum(row.last_casing_pressure_psi);
  const lastVib = safeNum(row.last_vibration_mms);

  const pressureRoc = safeNum(row.roc_casing_psi_per_min);
  const vibSpikeDelta = safeNum(row.vib_spike_delta);

  const avgLatency = safeNum(row.avg_latency_ms);
  const avgLoss = safeNum(row.avg_packet_loss_pct);

  const qcFails = safeNum(row.qc_fails) ?? 0;

  return {
    gasRisk: lastH2S !== null && lastH2S >= H2S_HIGH,
    pressureHigh: lastCasing !== null && lastCasing >= CASING_HIGH,
    pressureRocHigh: pressureRoc !== null && Math.abs(pressureRoc) >= PRESSURE_ROC_HIGH,
    vibrationHigh: lastVib !== null && lastVib >= VIB_HIGH,
    vibrationSpike: vibSpikeDelta !== null && vibSpikeDelta >= VIB_SPIKE_DELTA,
    commsBad:
      (avgLatency !== null && avgLatency >= LATENCY_BAD) ||
      (avgLoss !== null && avgLoss >= LOSS_BAD),
    qcBad: qcFails >= QC_FAILS_ANY,
  };
}

/**
 * Very simple “clustering” (pattern buckets) for MVP:
 * - Group wells by dominant reason (gas/pressure/pump/comms/qc/normal)
 */
function clusterByDominantReason(leaderboard) {
  const buckets = new Map();
  for (const w of leaderboard) {
    const key = w.dominantReason || "Normal";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(w.wellId);
  }

  // Convert to array with counts
  return Array.from(buckets.entries()).map(([pattern, wells]) => ({
    pattern,
    count: wells.length,
    wells,
  }));
}

export async function analyticsSummary(req, res) {
  const rangeMinutes = Number(req.query.range || 60);
  const range = Number.isFinite(rangeMinutes) ? clamp(rangeMinutes, 5, 24 * 60) : 60;

  try {
    /**
     * Assumptions about telemetry schema (based on what you showed):
     * telemetry columns may include:
     * - well_id (text), ts (timestamptz)
     * - casing_pressure_psi, tubing_pressure_psi, flow_rate_bpd
     * - vibration_mms, motor_temp_c
     * - h2s_pct, co2_pct, ch4_pct
     * - latency_ms, packet_loss_pct, rssi_dbm
     * - qc_pass (bool) maybe
     * - health_score (double/int) maybe
     *
     * If some columns don’t exist, we can adjust queries.
     */
    const q = `
      WITH w AS (
        SELECT *
        FROM telemetry
        WHERE ts > now() - ($1::int * interval '1 minute')
      ),
      agg AS (
        SELECT
          well_id,
          COUNT(*) AS points,
          MIN(ts) AS first_ts,
          MAX(ts) AS last_ts,

          -- last values (using DISTINCT ON later)
          AVG(health_score) AS avg_health_score,

          -- metrics aggregates
          AVG(latency_ms) AS avg_latency_ms,
          AVG(packet_loss_pct) AS avg_packet_loss_pct,

          percentile_cont(0.5) WITHIN GROUP (ORDER BY vibration_mms) AS vib_median,
          MAX(vibration_mms) AS vib_max,
          (MAX(vibration_mms) - percentile_cont(0.5) WITHIN GROUP (ORDER BY vibration_mms)) AS vib_spike_delta,

          percentile_cont(0.5) WITHIN GROUP (ORDER BY casing_pressure_psi) AS casing_median,
          MAX(casing_pressure_psi) AS casing_max,

          MAX(h2s_pct) AS h2s_max
        FROM w
        GROUP BY well_id
      ),
      first_last AS (
        SELECT
          a.well_id,

          -- first row in window per well
          (SELECT t.ts FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_ts,
          (SELECT t.ts FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_ts,

          (SELECT t.casing_pressure_psi FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_casing_pressure_psi,
          (SELECT t.casing_pressure_psi FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_casing_pressure_psi,

          (SELECT t.h2s_pct FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_h2s_pct,
          (SELECT t.h2s_pct FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts DESC LIMIT 1) AS last_h2s_pct,

          (SELECT t.vibration_mms FROM w t WHERE t.well_id = a.well_id ORDER BY t.ts ASC LIMIT 1) AS first_vibration_mms,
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
        a.first_ts,
        a.last_ts,

        fl.health_score,
        a.avg_health_score,

        fl.first_casing_pressure_psi,
        fl.last_casing_pressure_psi,

        fl.first_h2s_pct,
        fl.last_h2s_pct,

        fl.first_vibration_mms,
        fl.last_vibration_mms,

        a.avg_latency_ms,
        a.avg_packet_loss_pct,

        a.vib_median,
        a.vib_max,
        a.vib_spike_delta,

        a.casing_median,
        a.casing_max,
        a.h2s_max,

        COALESCE(qc.qc_fails, 0) AS qc_fails
      FROM agg a
      JOIN first_last fl ON fl.well_id = a.well_id
      LEFT JOIN qc ON qc.well_id = a.well_id
      ORDER BY a.well_id;
    `;

    const { rows } = await pgPool.query(q, [range]);

    // compute ROC (psi/min) safely
    const computed = rows.map((r) => {
      const mins = minutesBetween(r.first_ts, r.last_ts);
      const firstC = safeNum(r.first_casing_pressure_psi);
      const lastC = safeNum(r.last_casing_pressure_psi);
      const rocCasing = mins && firstC !== null && lastC !== null ? (lastC - firstC) / mins : null;

      const flags = buildFlags({ ...r, roc_casing_psi_per_min: rocCasing });
      const dom = dominantReason(flags, { health_score: r.health_score });
      const score = riskScoreFromSignals(flags, { health_score: r.health_score });

      return {
        wellId: r.well_id,
        points: Number(r.points || 0),
        firstTs: r.first_ts,
        lastTs: r.last_ts,

        last: {
          healthScore: safeNum(r.health_score) ?? safeNum(r.avg_health_score),
          casingPressurePsi: safeNum(r.last_casing_pressure_psi),
          h2sPct: safeNum(r.last_h2s_pct),
          vibrationMmS: safeNum(r.last_vibration_mms),
          latencyMs: safeNum(r.last_latency_ms),
          packetLossPct: safeNum(r.last_packet_loss_pct),
        },

        derived: {
          rocCasingPsiPerMin: rocCasing,
          vibSpikeDelta: safeNum(r.vib_spike_delta),
        },

        qc: {
          fails: Number(r.qc_fails || 0),
        },

        signals: flags,
        dominantReason: dom,
        riskScore: score,
      };
    });

    // sort leaderboard by risk
    const leaderboard = [...computed].sort((a, b) => b.riskScore - a.riskScore);

    // fleet KPIs
    const avgHealthVals = leaderboard
      .map((x) => safeNum(x.last.healthScore))
      .filter((x) => x !== null);

    const avgHealth = avgHealthVals.length
      ? Number((avgHealthVals.reduce((s, v) => s + v, 0) / avgHealthVals.length).toFixed(1))
      : null;

    const criticalWells = leaderboard.filter((w) => w.riskScore >= 85).length;
    const warningWells = leaderboard.filter((w) => w.riskScore >= 70 && w.riskScore < 85).length;

    const clusters = clusterByDominantReason(leaderboard);

    res.json({
      rangeMinutes: range,
      fleet: {
        wellsInWindow: leaderboard.length,
        avgHealth,
        warningWells,
        criticalWells,
      },
      leaderboard,
      clusters,
    });
  } catch (e) {
    console.error("analyticsSummary failed:", e);
    res.status(500).json({ error: "analyticsSummary failed", detail: String(e.message || e) });
  }
}

export async function analyticsWell(req, res) {
  const wellId = req.params.wellId;
  const rangeMinutes = Number(req.query.range || 360);
  const range = Number.isFinite(rangeMinutes) ? clamp(rangeMinutes, 5, 24 * 60) : 360;

  try {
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
        AND ts > now() - ($2::int * interval '1 minute')
      ORDER BY ts ASC
      LIMIT 5000;
    `;
    const { rows } = await pgPool.query(q, [wellId, range]);
    res.json({ wellId, rangeMinutes: range, points: rows.length, series: rows });
  } catch (e) {
    console.error("analyticsWell failed:", e);
    res.status(500).json({ error: "analyticsWell failed", detail: String(e.message || e) });
  }
}

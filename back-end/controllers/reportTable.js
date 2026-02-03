// controllers/reportTable.js
import { latestByWell, historyByWell, alertLog } from "./mem_control.js";

const RANGE_TO_SEC = {
  "15m": 15 * 60,
  "1h": 60 * 60,
  "6h": 6 * 60 * 60,
  "24h": 24 * 60 * 60,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function mean(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const v = arr.reduce((acc, x) => acc + (x - m) ** 2, 0) / (arr.length - 1);
  return Math.sqrt(v);
}

function zscore(x, m, s) {
  if (!s || s === 0) return 0;
  return (x - m) / s;
}

// assumes ~1 sample/sec; your transmitter is close to this
function windowHistory(history, windowSec) {
  const n = clamp(Math.floor(windowSec), 60, 24 * 60 * 60);
  return history.slice(-n);
}

function rocPerMin(history, getValue, secondsBack = 30) {
  if (history.length < 2) return null;
  const now = history[history.length - 1];
  const idx = Math.max(0, history.length - 1 - secondsBack);
  const prev = history[idx];
  const vNow = getValue(now);
  const vPrev = getValue(prev);
  const dtSec = Math.max(1, history.length - 1 - idx);
  return ((vNow - vPrev) / dtSec) * 60;
}

function buildAlertsIndex() {
  // Use global alertLog (contains historical). We'll treat "open" only.
  const open = alertLog.filter((a) => a.status === "open");
  const byWell = new Map();
  for (const a of open) {
    const cur = byWell.get(a.wellId) || { total: 0, warning: 0, critical: 0 };
    cur.total += 1;
    if (a.severity === "critical") cur.critical += 1;
    else cur.warning += 1;
    byWell.set(a.wellId, cur);
  }
  return byWell;
}

function computeRisk(point, features, focusSet) {
  // Simple weighted risk score (0-100). TUNE LATER.
  // Only count signals included by focus toggles.
  let risk = 0;

  const P = point.sensors || {};
  const pump = P.pump || {};
  const gas = P.gas || {};
  const comms = P.comms || {};

  if (focusSet.has("pump")) {
    if (pump.vibrationMmS > 10) risk += (pump.vibrationMmS - 10) * 2.5;
    if (pump.motorTempC > 105) risk += (pump.motorTempC - 105) * 1.2;
    risk += Math.max(0, features.vibZ || 0) * 4;
  }

  if (focusSet.has("process")) {
    if (P.casingPressurePsi > 6500) risk += (P.casingPressurePsi - 6500) / 60;
    if (P.tubingPressurePsi > 4500) risk += (P.tubingPressurePsi - 4500) / 55;
    if ((features.casingRoc || 0) > 900) risk += (features.casingRoc - 900) / 30;
  }

  if (focusSet.has("gas")) {
    if (gas.H2S > 1.0) risk += (gas.H2S - 1.0) * 25;
    if (gas.CO2 > 35) risk += (gas.CO2 - 35) * 0.7;
  }

  if (focusSet.has("comms")) {
    if (comms.latencyMs > 800) risk += (comms.latencyMs - 800) / 60;
    if (comms.packetLossPct > 5) risk += (comms.packetLossPct - 5) * 6;
  }

  if (focusSet.has("qc")) {
    if (point.device?.qcPass === false) risk += 12;
  }

  return +clamp(risk, 0, 100).toFixed(1);
}

function shapeRow(point, alertsCounts, features, output) {
  const P = point.sensors || {};
  const pump = P.pump || {};
  const gas = P.gas || {};
  const comms = P.comms || {};
  const w = point.well || {};
  const d = point.device || {};

  // output styles decide how much detail you send
  if (output === "management") {
    return {
      wellId: w.wellId,
      name: w.name,
      type: w.type,
      timestamp: point.timestamp,
      healthScore: d.healthScore,
      regime: d.regime,
      alerts: alertsCounts,
      risk: features.risk,
    };
  }

  if (output === "incident") {
    return {
      wellId: w.wellId,
      name: w.name,
      type: w.type,
      timestamp: point.timestamp,
      healthScore: d.healthScore,
      regime: d.regime,
      alerts: alertsCounts,
      risk: features.risk,
      keyMetrics: {
        casingPressurePsi: P.casingPressurePsi,
        tubingPressurePsi: P.tubingPressurePsi,
        flowRateBpd: P.flowRateBpd,
        vibrationMmS: pump.vibrationMmS,
        motorTempC: pump.motorTempC,
        H2S: gas.H2S,
        CO2: gas.CO2,
        latencyMs: comms.latencyMs,
        packetLossPct: comms.packetLossPct,
        qcPass: d.qcPass,
      },
      trends: {
        casingRocPsiPerMin: features.casingRoc,
        vibZ: features.vibZ,
      },
    };
  }

  // technical (default)
  return {
    wellId: w.wellId,
    name: w.name,
    type: w.type,
    timestamp: point.timestamp,
    healthScore: d.healthScore,
    regime: d.regime,
    alerts: alertsCounts,
    risk: features.risk,
    keyMetrics: {
      casingPressurePsi: P.casingPressurePsi,
      tubingPressurePsi: P.tubingPressurePsi,
      flowRateBpd: P.flowRateBpd,
      vibrationMmS: pump.vibrationMmS,
      H2S: gas.H2S,
      latencyMs: comms.latencyMs,
      packetLossPct: comms.packetLossPct,
      qcPass: d.qcPass,
    },
    trends: {
      casingRocPsiPerMin: features.casingRoc,
      vibZ: features.vibZ,
    },
  };
}

export function reportTableHandler(req, res) {
  try {
    const range = (req.query.range || "15m").toString();
    const windowSec = RANGE_TO_SEC[range] ?? RANGE_TO_SEC["15m"];

    const wellsMode = (req.query.wells || "all").toString();
    const type = (req.query.type || "all").toString();
    const severity = (req.query.severity || "all").toString();
    const topRiskOnly = String(req.query.topRiskOnly || "false") === "true";
    const output = (req.query.output || "technical").toString();
    const sort = (req.query.sort || "risk_desc").toString();

    const focusRaw = (req.query.focus || "pump,process,gas,comms,qc").toString();
    const focusSet = new Set(
      focusRaw.split(",").map((s) => s.trim()).filter(Boolean)
    );

    const listIds =
      wellsMode === "list"
        ? new Set((req.query.wellIds || "").toString().split(",").map((x) => x.trim()).filter(Boolean))
        : null;

    const alertIndex = buildAlertsIndex();

    let rows = [];

    for (const point of latestByWell.values()) {
      const w = point?.well || {};
      const wellId = w.wellId;

      if (!wellId) continue;

      if (listIds && !listIds.has(wellId)) continue;

      if (type !== "all" && (w.type || "").toLowerCase() !== type.toLowerCase()) continue;

      const counts = alertIndex.get(wellId) || { total: 0, warning: 0, critical: 0 };
      if (severity === "critical" && counts.critical === 0) continue;
      if (severity === "warning" && counts.warning === 0 && counts.critical === 0) continue;

      const hist = windowHistory(historyByWell.get(wellId) || [], windowSec);

      const vibSeries = hist
        .map((p) => p?.sensors?.pump?.vibrationMmS)
        .filter((x) => typeof x === "number");

      const vibNow = point?.sensors?.pump?.vibrationMmS ?? 0;
      const vibM = mean(vibSeries) ?? 0;
      const vibS = std(vibSeries) ?? 0;
      const vibZ = +zscore(vibNow, vibM, vibS).toFixed(2);

      const casingRoc = rocPerMin(hist, (p) => p?.sensors?.casingPressurePsi ?? 0, 30);
      const casingRocRounded = casingRoc === null ? null : +casingRoc.toFixed(1);

      const features = { vibZ, casingRoc: casingRocRounded };
      features.risk = computeRisk(point, features, focusSet);

      // top risk only -> keep only top 20% (or score > threshold)
      if (topRiskOnly && features.risk < 25) continue;

      rows.push(shapeRow(point, counts, features, output));
    }

    // sorting
    if (sort === "health_asc") rows.sort((a, b) => (a.healthScore ?? 0) - (b.healthScore ?? 0));
    else if (sort === "pressure_desc") rows.sort((a, b) => (b.keyMetrics?.casingPressurePsi ?? 0) - (a.keyMetrics?.casingPressurePsi ?? 0));
    else rows.sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0)); // risk_desc default

    res.json({
      ok: true,
      meta: { range, windowSec, wellsMode, type, severity, topRiskOnly, focus: [...focusSet], output, sort },
      rows,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: "report table failed", detail: err?.message || String(err) });
  }
}

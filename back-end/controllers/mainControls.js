import { clamp, movingAvg, rateOfChange } from "./math.js";
import { latestByWell, historyByWell, bus, pushHistory, logAlert } from "./mem_control.js";
import { setLatestWell } from "./redisLatest.js";
import { redis } from "../db/redis.js";
import { persistAlert } from "./alertsStore.js";

import { upsertWell, insertTelemetry } from "./telemetryStore.js";




const TRANSMITTER_URL = process.env.TRANSMITTER_URL || "http://localhost:7000";
const TRANSMITTER_STREAM_URL = `${TRANSMITTER_URL}/api/stream`;

// Alerts
export function evaluateAlerts(point, history) {
  const a = [];
  const P = point.sensors;
  const G = point.sensors.gas;
  const pump = point.sensors.pump;
  const comms = point.sensors.comms;

  const add = (severity, code, message, value, threshold) => {
    a.push({
      id: `${point.well.wellId}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      timestamp: point.timestamp,
      wellId: point.well.wellId,
      severity,
      code,
      message,
      value,
      threshold,
      status: "open",
    });
  };

  if (P.casingPressurePsi > 8000) add("critical", "CASING_PRESSURE_HIGH", "Casing pressure too high", P.casingPressurePsi, "> 8000 psi");
  if (P.tubingPressurePsi > 6000) add("critical", "TUBING_PRESSURE_HIGH", "Tubing pressure too high", P.tubingPressurePsi, "> 6000 psi");
  if (P.wellheadTempC > 140) add("critical", "WELLHEAD_TEMP_HIGH", "Wellhead temperature too high", P.wellheadTempC, "> 140 C");

  if (P.waterCutPct > 85) add("warning", "WATERCUT_HIGH", "Water cut is high", P.waterCutPct, "> 85%");
  if (P.flowRateBpd < 50) add("warning", "FLOW_TOO_LOW", "Flow rate very low", P.flowRateBpd, "< 50 BPD");

  if (G.H2S > 2.0) add("critical", "H2S_HIGH", "H2S dangerously high", G.H2S, "> 2.0%");
  else if (G.H2S > 1.0) add("warning", "H2S_ELEVATED", "H2S elevated", G.H2S, "> 1.0%");
  if (G.CO2 > 35) add("warning", "CO2_HIGH", "CO2 high", G.CO2, "> 35%");

  if (pump.vibrationMmS > 18) add("critical", "VIBRATION_HIGH", "Pump vibration high", pump.vibrationMmS, "> 18 mm/s");
  else if (pump.vibrationMmS > 10) add("warning", "VIBRATION_ELEVATED", "Pump vibration elevated", pump.vibrationMmS, "> 10 mm/s");

  if (pump.motorTempC > 130) add("critical", "MOTOR_TEMP_HIGH", "Motor temperature high", pump.motorTempC, "> 130 C");
  else if (pump.motorTempC > 105) add("warning", "MOTOR_TEMP_ELEVATED", "Motor temperature elevated", pump.motorTempC, "> 105 C");

  if (comms.packetLossPct > 12) add("critical", "PACKET_LOSS_HIGH", "Packet loss high", comms.packetLossPct, "> 12%");
  else if (comms.packetLossPct > 5) add("warning", "PACKET_LOSS_ELEVATED", "Packet loss elevated", comms.packetLossPct, "> 5%");

  if (comms.latencyMs > 1800) add("critical", "LATENCY_HIGH", "Latency too high", comms.latencyMs, "> 1800 ms");
  else if (comms.latencyMs > 800) add("warning", "LATENCY_ELEVATED", "Latency elevated", comms.latencyMs, "> 800 ms");

  const rocCasing = rateOfChange(history, (p) => p.sensors.casingPressurePsi, 30);
  if (rocCasing !== null && rocCasing > 900) add("warning", "CASING_ROC", "Casing pressure rising fast", +rocCasing.toFixed(1), "> 900 psi/min");

  const rocCH4 = rateOfChange(history, (p) => p.sensors.gas.CH4, 30);
  if (rocCH4 !== null && rocCH4 < -12) add("warning", "CH4_DROP", "CH4 dropping fast", +rocCH4.toFixed(2), "< -12 %/min");

  if (!point.device.qcPass) add("warning", "QC_FAIL", "QC failed (data reliability issue)", 0, "qcPass=false");

  return a;
}

// Health
export function computeHealth(point, history) {
  const P = point.sensors;
  const pump = point.sensors.pump;
  const comms = point.sensors.comms;
  const G = point.sensors.gas;

  let score = 100;

  if (pump.vibrationMmS > 10) score -= (pump.vibrationMmS - 10) * 2.2;
  if (pump.motorTempC > 100) score -= (pump.motorTempC - 100) * 0.7;

  if (comms.latencyMs > 300) score -= (comms.latencyMs - 300) / 35;
  if (comms.packetLossPct > 2) score -= (comms.packetLossPct - 2) * 4.5;
  if (comms.rssiDbm < -85) score -= (-85 - comms.rssiDbm) * 0.6;

  if (P.casingPressurePsi > 6500) score -= (P.casingPressurePsi - 6500) / 70;
  if (P.tubingPressurePsi > 4500) score -= (P.tubingPressurePsi - 4500) / 60;
  if (P.wellheadTempC > 110) score -= (P.wellheadTempC - 110) * 0.7;

  if (G.H2S > 1.0) score -= (G.H2S - 1.0) * 12;
  if (!point.device.qcPass) score -= 8;

  const vibMA = movingAvg(history, (p) => p.sensors.pump.vibrationMmS, 20);
  if (vibMA !== null && Math.abs(pump.vibrationMmS - vibMA) > 6) score -= 6;

  return +clamp(score, 0, 100).toFixed(1);
}

// Enrich
export async function enrichPoint(rawPoint) {
  const wellId = rawPoint.well.wellId;
  const history = historyByWell.get(wellId) || [];

  const gas = rawPoint.sensors.gas;
  const derived = {
    ratios: {
      CH4_CO2: +(gas.CO2 > 0 ? gas.CH4 / gas.CO2 : 0).toFixed(3),
      N2_CH4: +(gas.CH4 > 0 ? gas.N2 / gas.CH4 : 0).toFixed(3),
    },
    movingAvg: {
      casingPressurePsi: +(movingAvg(history, (p) => p.sensors.casingPressurePsi, 20) || 0).toFixed(2),
      vibrationMmS: +(movingAvg(history, (p) => p.sensors.pump.vibrationMmS, 20) || 0).toFixed(3),
    },
    rocPerMin: {
      casingPressurePsi: +(rateOfChange(history, (p) => p.sensors.casingPressurePsi, 30) || 0).toFixed(2),
      CH4: +(rateOfChange(history, (p) => p.sensors.gas.CH4, 30) || 0).toFixed(2),
    },
  };

  const enriched = { ...rawPoint, derived, alerts: [] };

  pushHistory(wellId, enriched);
  const newHistory = historyByWell.get(wellId);

  const alerts = evaluateAlerts(enriched, newHistory);
  enriched.alerts = alerts;
  enriched.device.healthScore = computeHealth(enriched, newHistory);
// TEMPORARY TEST ALERT (ADD THIS)

alerts.push({
  wellId,
  severity: "critical",
  type: "test",
  message: "TEST ALERT – pipeline verification",
  createdAt: new Date().toISOString(),
});
  for (const al of alerts) {
  logAlert(al);           // keep memory for now
  await persistAlert(al); // ✅ mongo + redis cache
}
  // Store latest well state in Redis
  await setLatestWell(wellId, enriched);
  await upsertWell(enriched);
await insertTelemetry(enriched);

  // ✅ Redis: store latest with TTL + track well ids

try {
  await redis.sAdd("wells:ids", String(wellId));
  await redis.set(
    `latest:well:${wellId}`,
    JSON.stringify(enriched),
    { EX: 60 } // keep latest alive for 60s (tune later)
  );
} catch (e) {
  console.error("Redis latest write failed:", e.message);
}
  latestByWell.set(wellId, enriched);
  // persist well + telemetry to Postgres (fire and forget)
try {
  await upsertWell({
    wellId: enriched?.well?.wellId,
    name: enriched?.well?.name,
    type: enriched?.well?.type,
  });
  await insertTelemetry(enriched);
} catch (e) {
  console.error("Postgres telemetry insert failed:", e.message);
}

  return enriched;
}



// Consume raw transmitter SSE
export async function startTransmitterConsumer() {
  console.log("Connecting to RAW transmitter SSE:", TRANSMITTER_STREAM_URL);

  while (true) {
    try {
      const res = await fetch(TRANSMITTER_STREAM_URL, {
        headers: { Accept: "text/event-stream" },
      });

      if (!res.ok || !res.body) throw new Error(`Transmitter stream failed: ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      let currentEvent = "message";
      let dataLines = [];

      const flush = async () => {
        if (!dataLines.length) return;
        const dataStr = dataLines.join("\n");
        dataLines = [];

        let payload;
        try {
          payload = JSON.parse(dataStr);
        } catch {
          return;
        }

        if (currentEvent === "samples" && Array.isArray(payload)) {
          const enrichedBatch = await Promise.all(payload.map(enrichPoint));
;
          bus.emit("samples", enrichedBatch);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);

          currentEvent = "message";
          dataLines = [];

          const lines = chunk.split("\n");
          for (const line of lines) {
            const t = line.trim();
            if (t.startsWith("event:")) currentEvent = t.slice(6).trim() || "message";
            if (t.startsWith("data:")) dataLines.push(t.slice(5).trim());
          }

          flush();
        }
      }

      console.log("Transmitter disconnected. Reconnecting...");
    } catch (err) {
      console.log("Consumer error:", err.message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

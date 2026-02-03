const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// helpers
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function gaussianNoise(mean = 0, std = 1) {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return mean + std * z;
}
const isoNow = () => new Date().toISOString();

const TICK_MS = 1000;

// wells
const wells = [
  { wellId: "WELL-101", name: "Alpha-101", basin: "Nashville", type: "Petroleum" },
  { wellId: "WELL-202", name: "Beta-202", basin: "Permian-like", type: "Petroleum" },
  { wellId: "WELL-303", name: "Gamma-303", basin: "Geothermal Ridge", type: "Geothermal" },
];

// only internal simulation state (no history)
const stateByWell = new Map();
const latestRawByWell = new Map();

function normalizeGas(gas) {
  const keys = Object.keys(gas);
  const sum = keys.reduce((acc, k) => acc + Math.max(0, gas[k]), 0);
  if (sum <= 0) return gas;
  const out = {};
  for (const k of keys) out[k] = (Math.max(0, gas[k]) / sum) * 100;
  return out;
}

function createInitialWellState(meta) {
  const isGeo = meta.type.toLowerCase().includes("geo");
  return {
    chokePct: randInt(15, 65),
    tubingPressurePsi: isGeo ? rand(900, 1600) : rand(1200, 2800),
    casingPressurePsi: isGeo ? rand(1200, 2200) : rand(1800, 4200),
    wellheadTempC: isGeo ? rand(65, 120) : rand(35, 90),
    flowRateBpd: isGeo ? rand(400, 1500) : rand(800, 6000),
    waterCutPct: isGeo ? rand(30, 80) : rand(5, 60),
    gasOilRatio: isGeo ? rand(200, 1200) : rand(400, 3500),

    gas: {
      CH4: isGeo ? rand(25, 55) : rand(45, 80),
      CO2: isGeo ? rand(10, 35) : rand(5, 25),
      N2:  rand(3, 18),
      H2S: isGeo ? rand(0.01, 0.8) : rand(0.01, 1.5),
      He:  rand(0.0, 0.5),
      H2:  isGeo ? rand(0.0, 2.5) : rand(0.0, 0.8),
    },

    pump: {
      rpm: rand(1200, 3600),
      motorTempC: rand(45, 95),
      dischargePressurePsi: isGeo ? rand(800, 1500) : rand(900, 2400),
      vibrationMmS: rand(1.0, 6.5),
      currentA: rand(12, 60),
      voltageV: rand(380, 460),
    },

    comms: {
      rssiDbm: rand(-85, -45),
      latencyMs: rand(40, 160),
      packetLossPct: rand(0, 2),
    },

    drift: {
      pressureBiasPsi: rand(-5, 5),
      tempBiasC: rand(-0.2, 0.2),
      vibrationBias: rand(-0.05, 0.05),
    },

    qcPass: true,
    deviceOnline: true,
    missingData: false,

    regime: "normal",
    regimeTtl: randInt(30, 120),
  };
}

function maybeInjectAnomaly(s) {
  let p = 0.02;
  if (s.regime === "unstable") p = 0.06;
  if (s.regime === "maintenance") p = 0.03;
  if (s.regime === "comms_issue") p = 0.04;

  if (Math.random() > p) return s;

  const type = pick(["gas_spike", "pressure_spike", "vibration_spike", "comms_drop", "missing_data", "device_offline"]);
  if (type === "gas_spike") {
    const which = pick(["H2S", "CO2"]);
    s.gas[which] *= rand(1.4, 3.2);
  } else if (type === "pressure_spike") {
    s.casingPressurePsi *= rand(1.08, 1.25);
    s.tubingPressurePsi *= rand(1.05, 1.18);
  } else if (type === "vibration_spike") {
    s.pump.vibrationMmS *= rand(1.4, 2.8);
    s.pump.motorTempC += rand(3, 12);
  } else if (type === "comms_drop") {
    s.comms.rssiDbm -= rand(10, 25);
    s.comms.latencyMs += rand(80, 400);
    s.comms.packetLossPct += rand(2, 12);
  } else if (type === "missing_data") {
    s.missingData = true;
  } else if (type === "device_offline") {
    s.deviceOnline = false;
  }
  return s;
}

function updateRegime(s) {
  s.regimeTtl -= 1;
  if (s.regimeTtl > 0) return s;

  s.regime = pick(["normal", "normal", "normal", "unstable", "maintenance", "comms_issue"]);
  s.regimeTtl = randInt(30, 140);
  return s;
}

function tickWell(meta, prev) {
  let s = JSON.parse(JSON.stringify(prev));
  s = updateRegime(s);

  if (!s.deviceOnline) {
    if (Math.random() < 0.08) {
      s.deviceOnline = true;
      s.missingData = false;
    } else {
      return { s, emitted: null };
    }
  }

  if (s.missingData) {
    if (Math.random() < 0.25) s.missingData = false;
    if (Math.random() < 0.6) return { s, emitted: null };
  }

  // drift
  s.drift.pressureBiasPsi += gaussianNoise(0, 0.08);
  s.drift.tempBiasC += gaussianNoise(0, 0.005);
  s.drift.vibrationBias += gaussianNoise(0, 0.002);

  // update sensors
  s.chokePct = clamp(s.chokePct + (s.regime === "unstable" ? rand(-2.5, 2.5) : rand(-1.2, 1.2)), 5, 95);

  const chokeFactor = (50 - s.chokePct) / 50;
  s.tubingPressurePsi = clamp(s.tubingPressurePsi + gaussianNoise(0, 10) + chokeFactor * rand(8, 22), 300, 8000);
  s.casingPressurePsi = clamp(s.casingPressurePsi + gaussianNoise(0, 15) + chokeFactor * rand(12, 30), 500, 12000);

  s.flowRateBpd = clamp(s.flowRateBpd + gaussianNoise(0, 35) + (s.chokePct / 100) * rand(10, 55) - rand(0, 25), 0, 20000);

  s.wellheadTempC = clamp(s.wellheadTempC + gaussianNoise(0, s.regime === "unstable" ? 0.8 : 0.35), -10, 220);
  s.waterCutPct = clamp(s.waterCutPct + gaussianNoise(0, 0.25), 0, 98);

  // pump
  s.pump.rpm = clamp(s.pump.rpm + gaussianNoise(0, s.regime === "unstable" ? 25 : 12), 600, 4500);
  const vibBase = 0.0015 * s.pump.rpm;
  const vibNoise = Math.abs(gaussianNoise(0, s.regime === "unstable" ? 1.0 : 0.45));
  s.pump.vibrationMmS = clamp(vibBase + vibNoise + s.drift.vibrationBias, 0.3, 40);

  s.pump.currentA = clamp(s.pump.currentA + gaussianNoise(0, 1.2) + (s.pump.vibrationMmS > 10 ? rand(2, 6) : 0), 5, 250);
  s.pump.motorTempC = clamp(s.pump.motorTempC + gaussianNoise(0, 0.6) + (s.pump.currentA / 80) + (s.pump.vibrationMmS / 30), -5, 180);

  s.pump.voltageV = clamp(s.pump.voltageV + gaussianNoise(0, 1.2), 320, 520);
  s.pump.dischargePressurePsi = clamp(s.pump.dischargePressurePsi + gaussianNoise(0, 10) + (s.pump.rpm / 1000) * rand(3, 10), 200, 7000);

  // comms
  const commsPenalty = s.regime === "comms_issue" ? 1 : 0;
  s.comms.rssiDbm = clamp(s.comms.rssiDbm + gaussianNoise(0, 1.2) - commsPenalty * rand(1, 3), -120, -25);
  s.comms.latencyMs = clamp(s.comms.latencyMs + Math.abs(gaussianNoise(0, 10)) + commsPenalty * rand(10, 60), 10, 3000);
  s.comms.packetLossPct = clamp(s.comms.packetLossPct + Math.abs(gaussianNoise(0, 0.15)) + commsPenalty * rand(0.2, 1.5), 0, 100);

  // gas
  s.gas.CH4 += gaussianNoise(0, 0.25);
  s.gas.CO2 += gaussianNoise(0, 0.18);
  s.gas.N2 += gaussianNoise(0, 0.12);
  s.gas.H2S += gaussianNoise(0, 0.02);
  s.gas.He += gaussianNoise(0, 0.01);
  s.gas.H2 += gaussianNoise(0, 0.04);
  s.gas = normalizeGas(s.gas);

  // anomalies
  s = maybeInjectAnomaly(s);

  // simple QC flag only (optional)
  s.qcPass = !(
    s.comms.packetLossPct > 8 ||
    s.comms.latencyMs > 1200 ||
    s.pump.vibrationMmS > 25 ||
    s.gas.H2S > 4.0
  );

  // ✅ RAW emitted point (NO derived, NO alerts, NO healthScore)
  const raw = {
    timestamp: isoNow(),
    well: meta,
    device: {
      online: s.deviceOnline,
      regime: s.regime,
      qcPass: s.qcPass,
    },
    sensors: {
      chokePct: +s.chokePct.toFixed(2),
      tubingPressurePsi: +(s.tubingPressurePsi + s.drift.pressureBiasPsi).toFixed(2),
      casingPressurePsi: +(s.casingPressurePsi + s.drift.pressureBiasPsi).toFixed(2),
      wellheadTempC: +(s.wellheadTempC + s.drift.tempBiasC).toFixed(2),
      flowRateBpd: +s.flowRateBpd.toFixed(2),
      waterCutPct: +s.waterCutPct.toFixed(2),
      gasOilRatio: +s.gasOilRatio.toFixed(2),
      gas: Object.fromEntries(Object.entries(s.gas).map(([k, v]) => [k, +v.toFixed(3)])),
      pump: {
        rpm: +s.pump.rpm.toFixed(0),
        motorTempC: +(s.pump.motorTempC + s.drift.tempBiasC).toFixed(2),
        dischargePressurePsi: +(s.pump.dischargePressurePsi + s.drift.pressureBiasPsi).toFixed(2),
        vibrationMmS: +(s.pump.vibrationMmS + s.drift.vibrationBias).toFixed(3),
        currentA: +s.pump.currentA.toFixed(2),
        voltageV: +s.pump.voltageV.toFixed(2),
      },
      comms: {
        rssiDbm: +s.comms.rssiDbm.toFixed(1),
        latencyMs: +s.comms.latencyMs.toFixed(0),
        packetLossPct: +s.comms.packetLossPct.toFixed(2),
      },
    },
  };

  return { s, emitted: raw };
}

// init
for (const w of wells) stateByWell.set(w.wellId, createInitialWellState(w));

// tick loop: only update latest raw
setInterval(() => {
  for (const meta of wells) {
    const prev = stateByWell.get(meta.wellId);
    const { s, emitted } = tickWell(meta, prev);
    stateByWell.set(meta.wellId, s);
    if (emitted) latestRawByWell.set(meta.wellId, emitted);
  }
}, TICK_MS);

// SSE stream: raw batch
app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: isoNow() })}\n\n`);

  const timer = setInterval(() => {
    const batch = wells.map((w) => latestRawByWell.get(w.wellId)).filter(Boolean);
    res.write(`event: samples\ndata: ${JSON.stringify(batch)}\n\n`);
  }, 1000);

  req.on("close", () => {
    clearInterval(timer);
    res.end();
  });
});

// (optional) simple endpoint to see raw latest
app.get("/api/raw/latest", (req, res) => {
  const batch = wells.map((w) => latestRawByWell.get(w.wellId)).filter(Boolean);
  res.json(batch);
});
app.get("/", (req, res) => {
  res.send("Transmitter running ✅ Try /api/stream");
});
const PORT = 7000;
app.listen(PORT, () => console.log(`Transmitter RAW on http://localhost:${PORT}`));

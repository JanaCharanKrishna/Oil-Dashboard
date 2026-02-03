import express from "express";
import cors from "cors";
import "dotenv/config";

import analyticsRoutes from "./routes/analyticsRoutes.js";
import exportRoutes from "./routes/exportRoutes.js";
import reportRoutes from "./routes/reportRoutes.js";
import alertsRoutes from "./routes/alertsRoutes.js";

import { reportChatHandler } from "./controllers/reportChat.js";
import { startTransmitterConsumer } from "./controllers/mainControls.js";

import { pgPool } from "./db/postgres.js";
import { getMongoDb } from "./db/mongo.js";
import { initRedis, redis } from "./db/redis.js";

// OPTIONAL fallback if redis fails
import { latestByWell, historyByWell, alertLog, bus } from "./controllers/mem_control.js";
import { getAlerts } from "./controllers/alertsController.js";

const PORT = process.env.PORT || 5000;
const app = express();

app.use(cors());
app.use(express.json());

// ----------------------
// Core routes (no DB needed)
// ----------------------
app.get("/", (req, res) => res.send("Analytics backend running ✅"));
app.post("/api/report/chat", reportChatHandler);

// ----------------------
// Route groups
// ----------------------
app.use("/api/analytics", analyticsRoutes);
app.use("/api/report/export", exportRoutes);
app.use("/api/report", reportRoutes);
app.use("/api/alerts", alertsRoutes);

// Keep your existing /api/alerts (mem-based) if you still need it:
app.get("/api/alerts", getAlerts);

// ----------------------
// Live telemetry endpoints (redis-first fallback)
// ----------------------
app.get("/api/state/latest", async (req, res) => {
  try {
    // Redis version
    const ids = await redis.sMembers("wells:ids");
    if (!ids.length) return res.json([]);

    const keys = ids.map((id) => `latest:well:${id}`);
    const values = await redis.mGet(keys);

    const out = values
      .map((v) => {
        try {
          return v ? JSON.parse(v) : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return res.json(out);
  } catch (e) {
    console.error("Redis read failed in /api/state/latest:", e.message);
    return res.json(Array.from(latestByWell.values()));
  }
});

app.get("/api/history/:wellId", (req, res) => {
  // if you later store history in postgres, replace this
  res.json(historyByWell.get(req.params.wellId) || []);
});

// SSE stream (still uses in-memory bus)
app.get("/api/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  res.write(`event: hello\ndata: ${JSON.stringify({ ok: true })}\n\n`);

  const latestBatch = Array.from(latestByWell.values());
  if (latestBatch.length) {
    res.write(`event: samples\ndata: ${JSON.stringify(latestBatch)}\n\n`);
  }

  const onSamples = (batch) => {
    res.write(`event: samples\ndata: ${JSON.stringify(batch)}\n\n`);
  };

  bus.on("samples", onSamples);

  req.on("close", () => {
    bus.off("samples", onSamples);
    res.end();
  });
});

// ----------------------
// Boot sequence (DB init FIRST)
// ----------------------
async function boot() {
  try {
    // ✅ init redis once before any endpoint uses it
    await initRedis();

    // Debug endpoint
    app.get("/api/debug/redis", async (req, res) => {
      try {
        await redis.set("test:key", "hello-redis", { EX: 10 });
        const val = await redis.get("test:key");
        res.json({ ok: true, value: val });
      } catch (e) {
        res.status(500).json({ ok: false, error: String(e) });
      }
    });

    // Health check after redis init
    app.get("/api/health/db", async (req, res) => {
      try {
        const pgRes = await pgPool.query("select now() as now");
        const db = await getMongoDb();
        const mongoPing = await db.command({ ping: 1 });
        const r = await redis.ping();

        res.json({
          ok: true,
          postgres: pgRes.rows[0],
          mongo: mongoPing,
          redis: r,
        });
      } catch (e) {
        res.status(500).json({ ok: false, error: String(e) });
      }
    });

    // ✅ start ingestion AFTER redis is ready
    startTransmitterConsumer();

    app.listen(PORT, () => {
      console.log(`Analytics backend on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("Boot failed:", err);
    process.exit(1);
  }
}

boot();

import { getMongoDb } from "../db/mongo.js";
import { redis } from "../db/redis.js";

const RECENT_KEY = "alerts:recent";

export async function getAlerts(req, res) {
  const { wellId, severity, limit } = req.query;
  const lim = limit ? Math.min(parseInt(limit, 10), 500) : 100;

  // ✅ Try Redis first (fast)
  try {
    const raw = await redis.lRange(RECENT_KEY, 0, lim - 1);
    let out = raw
      .map((x) => {
        try { return JSON.parse(x); } catch { return null; }
      })
      .filter(Boolean);

    if (wellId) out = out.filter((a) => String(a.wellId) === String(wellId));
    if (severity) out = out.filter((a) => a.severity === severity);

    return res.json(out.slice(0, lim));
  } catch (e) {
    console.warn("Redis alerts read failed, fallback to Mongo:", e.message);
  }

  // ✅ fallback: Mongo
  try {
    const db = await getMongoDb();
    const q = {};
    if (wellId) q.wellId = String(wellId);
    if (severity) q.severity = severity;

    const out = await db
      .collection("alerts")
      .find(q)
      .sort({ createdAt: -1 })
      .limit(lim)
      .toArray();

    return res.json(out);
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e) });
  }
}

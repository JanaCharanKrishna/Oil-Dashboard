import express from "express";
import { getMongoDb } from "../db/mongo.js";
import { getCachedRecentAlerts } from "../cache/alertsCache.js";
import { pgPool } from "../db/postgres.js";

const router = express.Router();

/**
 * =========================
 * EVENT LOG (Mongo + Redis)
 * =========================
 * These endpoints show "recent alert events" (history stream).
 */

/**
 * GET /api/alerts/recent?limit=50&severity=critical|warning
 * Redis -> Mongo fallback
 */
router.get("/recent", async (req, res) => {
  const limit = Math.min(Number(req.query.limit || 50), 200);
  const severity = req.query.severity;

  try {
    // 1) Redis first
    const cached = await getCachedRecentAlerts(limit);

    console.log(cached ? "⚡ Redis HIT /api/alerts/recent" : "🐢 Mongo fallback /api/alerts/recent");

    if (Array.isArray(cached) && cached.length) {
      const filtered = severity ? cached.filter((a) => a.severity === severity) : cached;
      return res.json(filtered.slice(0, limit));
    }

    // 2) Mongo fallback
    const db = await getMongoDb();
    const q = severity ? { severity } : {};

    const alerts = await db
      .collection("alerts")
      .find(q)
      .sort({ createdAt: -1 }) // assumes createdAt exists in event docs
      .limit(limit)
      .toArray();

    return res.json(alerts);
  } catch (e) {
    return res.status(500).json({ error: "alerts recent failed", detail: String(e) });
  }
});

/**
 * GET /api/alerts/well/:wellId?limit=200
 * Mongo event history for one well
 */
router.get("/well/:wellId", async (req, res) => {
  try {
    const { wellId } = req.params;
    const limit = Math.min(Number(req.query.limit || 200), 500);

    const db = await getMongoDb();

    const alerts = await db
      .collection("alerts")
      .find({ wellId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    return res.json(alerts);
  } catch (e) {
    return res.status(500).json({ error: "alerts well failed", detail: String(e) });
  }
});

/**
 * GET /api/alerts/range?from=ISO&to=ISO&limit=500
 * Mongo event history within time window
 */
router.get("/range", async (req, res) => {
  try {
    const { from, to } = req.query;
    const limit = Math.min(Number(req.query.limit || 500), 1000);

    const db = await getMongoDb();

    const q = {};
    if (from || to) {
      q.createdAt = {};
      if (from) q.createdAt.$gte = new Date(from);
      if (to) q.createdAt.$lte = new Date(to);
    }

    const alerts = await db
      .collection("alerts")
      .find(q)
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    return res.json(alerts);
  } catch (e) {
    return res.status(500).json({ error: "alerts range failed", detail: String(e) });
  }
});

/**
 * =========================
 * STATE (Postgres)
 * =========================
 * This endpoint shows "active/open alerts" state table in Postgres.
 * (Used by reporting counts and current status)
 */

/**
 * GET /api/alerts/active?wellId=WELL-101&severity=critical&limit=50
 */
router.get("/active", async (req, res) => {
  try {
    const { wellId, severity } = req.query;
    const limit = Math.min(Number(req.query.limit ?? 50), 200);

    const params = [];
    let where = `a.status = 'open'`;

    if (wellId) {
      params.push(String(wellId));
      where += ` AND a.well_id = $${params.length}`;
    }

    if (severity) {
      params.push(String(severity));
      where += ` AND a.severity = $${params.length}`;
    }

    params.push(limit);

    const sql = `
      SELECT
        a.id,
        a.well_id,
        a.severity,
        a.category,
        a.metric,
        a.message,
        a.status,
        a.first_seen,
        a.last_seen
      FROM alerts a
      WHERE ${where}
      ORDER BY a.last_seen DESC
      LIMIT $${params.length};
    `;

    const { rows } = await pgPool.query(sql, params);
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ error: "alerts active failed", detail: String(e) });
  }
});

export default router;

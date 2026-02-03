import { pgPool } from "../db/postgres.js";
import { getMongoDb } from "../db/mongo.js";
import { cacheAlert } from "../cache/alertsCache.js";

export async function persistAlert(alertObj) {
  // normalize fields once
  const record = {
  wellId: alertObj.wellId,
  severity: alertObj.severity,
  category: alertObj.category ?? "process",   // ✅ default to something valid
  metric: alertObj.metric ?? "",
  message: alertObj.message ?? "",
  status: alertObj.status ?? "open",
  firstSeen: new Date(alertObj.firstSeen || alertObj.createdAt || Date.now()),
  lastSeen: new Date(alertObj.lastSeen || alertObj.createdAt || Date.now()),
};


  // ---- Postgres upsert (for report counts) ----
  try {
    await pgPool.query(
      `
      INSERT INTO alerts (well_id, severity, category, metric, message, status, first_seen, last_seen)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (well_id, severity, category, metric)
      DO UPDATE SET
        last_seen = EXCLUDED.last_seen,
        message   = EXCLUDED.message,
        status    = EXCLUDED.status
      `,
      [
        record.wellId,
        record.severity,
        record.category,
        record.metric,
        record.message,
        record.status,
        record.firstSeen,
        record.lastSeen,
      ]
    );
  } catch (e) {
    console.error("Postgres alert insert failed:", e.message);
  }

  // ---- MongoDB insert (optional: history/audit trail) ----
  try {
    const db = await getMongoDb();
    await db.collection("alerts").insertOne({
      ...record,
      createdAt: new Date(), // log time of insert
    });
  } catch (e) {
    console.error("Mongo alert insert failed:", e.message);
  }

  // ---- Redis hot cache ----
  try {
    await cacheAlert(record);
  } catch (e) {
    console.error("Redis alert cache failed:", e.message);
  }
}

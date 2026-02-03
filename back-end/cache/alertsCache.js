import { redis } from "../db/redis.js";

const RECENT_KEY = "alerts:recent";
const MAX_RECENT = 500;

/**
 * Push alert into Redis cache
 */
export async function cacheAlert(alert) {
  if (!redis.isOpen) return;

  await redis.lPush(RECENT_KEY, JSON.stringify(alert));
  await redis.lTrim(RECENT_KEY, 0, MAX_RECENT - 1);
}

/**
 * Read recent alerts from Redis
 */
export async function getCachedRecentAlerts(limit = 50) {
  if (!redis.isOpen) return null;

  const raw = await redis.lRange(RECENT_KEY, 0, limit - 1);
  if (!raw || !raw.length) return null;

  return raw.map((x) => JSON.parse(x));
}

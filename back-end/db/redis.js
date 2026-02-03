import { createClient } from "redis";

export const redis = createClient({
  url: process.env.REDIS_URL,
});

redis.on("error", (err) => {
  console.error("Redis error:", err);
});

export async function initRedis() {
  if (!redis.isOpen) {
    await redis.connect();
    console.log("Redis connected");
  }
}

export function getRedis() {
  if (!redis.isOpen) {
    throw new Error("Redis not initialized");
  }
  return redis;
}

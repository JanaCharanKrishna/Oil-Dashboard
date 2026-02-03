import { redis } from "../db/redis.js";

export async function setLatestWell(wellId, data) {
  await redis.set(
    `latest:well:${wellId}`,
    JSON.stringify(data)
  );

  await redis.sAdd("latest:wells", wellId);
}

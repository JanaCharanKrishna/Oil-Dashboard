import { pgPool } from "../postgres.js";

/**
 * Ensure the well exists in wells table so telemetry FK doesn't fail.
 */
export async function upsertWell(enriched) {
  const wellId = enriched?.well?.wellId;
  if (!wellId) return;

  const name = enriched?.well?.name ?? wellId;
  const type = enriched?.well?.type ?? "unknown";

  const sql = `
    insert into wells (well_id, name, type)
    values ($1, $2, $3)
    on conflict (well_id)
    do update set
      name = excluded.name,
      type = excluded.type;
  `;

  await pgPool.query(sql, [wellId, name, type]);
}

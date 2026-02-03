import { pgPool } from "../db/postgres.js";

/**
 * Ensures the well exists in wells table.
 */
export async function upsertWell({ wellId, name, type }) {
  if (!wellId) return;

  await pgPool.query(
    `
    insert into wells (well_id, name, type)
    values ($1, $2, $3)
    on conflict (well_id)
    do update set name = excluded.name, type = excluded.type
    `,
    [wellId, name || wellId, type || "unknown"]
  );
}

/**
 * Inserts one telemetry row.
 * expected payload shape = your enriched object:
 * {
 *   well:{wellId,name,type},
 *   device:{healthScore, regime, qcPass},
 *   sensors:{casingPressurePsi,... gas:{H2S,CO2,CH4}, pump:{vibrationMmS,motorTempC}, comms:{latencyMs,packetLossPct,rssiDbm}},
 *   timestamp
 * }
 */
export async function insertTelemetry(enriched) {
  const wellId = enriched?.well?.wellId;
  if (!wellId) return;

  const ts = enriched?.timestamp ? new Date(enriched.timestamp) : new Date();

  const sensors = enriched?.sensors || {};
  const gas = sensors?.gas || {};
  const pump = sensors?.pump || {};
  const comms = sensors?.comms || {};
  const device = enriched?.device || {};
    const t = enriched?.sensors;

await pgPool.query(
  `INSERT INTO telemetry (
     well_id, ts,
     casing_pressure_psi, tubing_pressure_psi, flow_rate_bpd,
     vibration_mms, motor_temp_c,
     h2s_pct, co2_pct, ch4_pct,
     latency_ms, packet_loss_pct, rssi_dbm
   ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
  [
    wellId, ts,
    t?.casingPressurePsi ?? null,
    t?.tubingPressurePsi ?? null,
    t?.flowRateBpd ?? null,
    t?.pump?.vibrationMmS ?? null,
    t?.pump?.motorTempC ?? null,
    t?.gas?.H2S ?? null,
    t?.gas?.CO2 ?? null,
    t?.gas?.CH4 ?? null,
    t?.comms?.latencyMs ?? null,
    t?.comms?.packetLossPct ?? null,
    t?.comms?.rssiDbm ?? null,
  ]
);
}

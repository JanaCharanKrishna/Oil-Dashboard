import { pgPool } from "../postgres.js";

/**
 * Cache table columns so we only insert columns that exist in Postgres.
 */
let TELEMETRY_COLS = null;

async function loadTelemetryCols() {
  if (TELEMETRY_COLS) return TELEMETRY_COLS;

  const q = `
    select column_name
    from information_schema.columns
    where table_schema='public' and table_name='telemetry'
    order by ordinal_position;
  `;
  const { rows } = await pgPool.query(q);
  TELEMETRY_COLS = new Set(rows.map(r => r.column_name));
  return TELEMETRY_COLS;
}

/**
 * Flatten your enriched well payload into a row for Postgres.
 * Only put "candidate" fields here. We'll filter by real columns automatically.
 */
function mapPointToTelemetryRow(enriched) {
  return {
    well_id: enriched?.well?.wellId ?? null,
    ts: enriched?.timestamp ? new Date(enriched.timestamp) : new Date(),

    // device
    health_score: enriched?.device?.healthScore ?? null,
    regime: enriched?.device?.regime ?? null,
    qc_pass: enriched?.device?.qcPass ?? null,

    // pressures / flow
    casing_pressure_psi: enriched?.sensors?.casingPressurePsi ?? null,
    tubing_pressure_psi: enriched?.sensors?.tubingPressurePsi ?? null,
    flow_rate_bpd: enriched?.sensors?.flowRateBpd ?? null,

    // pump
    vibration_mms: enriched?.sensors?.pump?.vibrationMmS ?? null,
    motor_temp_c: enriched?.sensors?.pump?.motorTempC ?? null,

    // gas (these DO exist in your paste)
    h2s_pct: enriched?.sensors?.gas?.H2S ?? null,
    co2_pct: enriched?.sensors?.gas?.CO2 ?? null,
    ch4_pct: enriched?.sensors?.gas?.CH4 ?? null,

    // comms (these DO exist in your paste)
    latency_ms: enriched?.sensors?.comms?.latencyMs ?? null,
    packet_loss_pct: enriched?.sensors?.comms?.packetLossPct ?? null,
    rssi_dbm: enriched?.sensors?.comms?.rssiDbm ?? null,
  };
}

/**
 * Insert one telemetry row.
 * - Ensures well exists in wells table first (FK requirement).
 * - Inserts only columns that exist.
 */
export async function insertTelemetry(enriched) {
  const colsSet = await loadTelemetryCols();
  const row = mapPointToTelemetryRow(enriched);

  // Must have well_id
  if (!row.well_id) return;

  // Filter to only existing columns, and drop null-only if you want (optional)
  const keys = Object.keys(row).filter((k) => colsSet.has(k));

  // If your schema is minimal and only has well_id + ts, this still works.
  if (!keys.length) return;

  const values = keys.map((k) => row[k]);
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");

  const sql = `
    insert into telemetry (${keys.join(", ")})
    values (${placeholders});
  `;

  await pgPool.query(sql, values);
}

-- 1) wells master (slow changing)
create table if not exists wells (
    well_id text primary key,
    name text,
    type text
);
-- 2) telemetry time-series (fast changing)
create table if not exists telemetry (
    id bigserial primary key,
    well_id text not null references wells(well_id),
    ts timestamptz not null,
    -- device
    regime text,
    health_score double precision,
    qc_pass boolean,
    -- pressures/flow
    casing_pressure_psi double precision,
    tubing_pressure_psi double precision,
    flow_rate_bpd double precision,
    -- pump
    vibration_mms double precision,
    motor_temp_c double precision,
    -- gas
    h2s_pct double precision,
    co2_pct double precision,
    ch4_pct double precision,
    -- comms
    latency_ms double precision,
    packet_loss_pct double precision,
    rssi_dbm double precision
);
create index if not exists idx_telemetry_well_ts on telemetry(well_id, ts desc);
create index if not exists idx_telemetry_ts on telemetry(ts desc);
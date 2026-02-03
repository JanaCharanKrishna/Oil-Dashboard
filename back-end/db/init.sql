-- Master wells
CREATE TABLE IF NOT EXISTS wells (
    id SERIAL PRIMARY KEY,
    well_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    -- petroleum | geothermal
    created_at TIMESTAMPTZ DEFAULT NOW()
);
-- Alerts (open/resolved)
CREATE TABLE IF NOT EXISTS alerts (
    id BIGSERIAL PRIMARY KEY,
    well_id TEXT NOT NULL,
    severity TEXT NOT NULL,
    -- warning | critical
    category TEXT NOT NULL,
    -- gas | pressure | pump | comms | qc
    metric TEXT,
    message TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    -- open | resolved
    first_seen TIMESTAMPTZ DEFAULT NOW(),
    last_seen TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_alerts_well_id ON alerts(well_id);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_alerts_severity ON alerts(severity);
-- Report metadata
CREATE TABLE IF NOT EXISTS reports (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    range_minutes INT NOT NULL,
    output_mode TEXT NOT NULL,
    focus JSONB NOT NULL,
    wells_count INT NOT NULL,
    s3_csv_key TEXT,
    s3_pdf_key TEXT
);
-- Which wells were in report (risk etc.)
CREATE TABLE IF NOT EXISTS report_wells (
    id BIGSERIAL PRIMARY KEY,
    report_id BIGINT REFERENCES reports(id) ON DELETE CASCADE,
    well_id TEXT NOT NULL,
    risk_score INT,
    dominant_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_report_wells_report ON report_wells(report_id);
-- Seed wells (edit names/types as you like)
INSERT INTO wells (well_id, name, type)
VALUES ('WELL_001', 'Well Alpha', 'petroleum'),
    ('WELL_002', 'Well Bravo', 'petroleum'),
    ('WELL_003', 'Well Charlie', 'geothermal') ON CONFLICT (well_id) DO NOTHING;
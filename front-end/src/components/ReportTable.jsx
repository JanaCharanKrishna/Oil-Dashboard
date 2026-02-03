"use client";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

function fmt(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(d);
}

function sevBadge({ warning = 0, critical = 0, total = 0 } = {}) {
  const cls =
    critical > 0
      ? "bg-red-500/10 text-red-600 border-red-500/25"
      : warning > 0
      ? "bg-yellow-500/10 text-yellow-700 border-yellow-500/25"
      : "bg-green-500/10 text-green-600 border-green-500/25";
  return (
    <Badge variant="outline" className={`${cls} min-w-[70px] justify-center`}>
      {critical}C / {warning}W
    </Badge>
  );
}

export default function ReportTable() {
  // controls
  const [range, setRange] = React.useState("15m");
  const [type, setType] = React.useState("all");
  const [severity, setSeverity] = React.useState("all");
  const [output, setOutput] = React.useState("technical");
  const [sort, setSort] = React.useState("risk_desc");
  const [topRiskOnly, setTopRiskOnly] = React.useState(false);

  const [focus, setFocus] = React.useState({
    pump: true,
    process: true,
    gas: true,
    comms: true,
    qc: true,
  });

  const [rows, setRows] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState(null);

  const focusParam = React.useMemo(() => {
    return Object.entries(focus)
      .filter(([, v]) => v)
      .map(([k]) => k)
      .join(",");
  }, [focus]);

  async function fetchTable(signal) {
    setErr(null);
    const qs = new URLSearchParams({
      range,
      type,
      severity,
      output,
      sort,
      topRiskOnly: String(topRiskOnly),
      focus: focusParam,
    });

    const r = await fetch(`http://localhost:5000/api/report/table?${qs.toString()}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    setRows(data.rows || []);
    setLoading(false);
  }

  // poll every 3s
  React.useEffect(() => {
    setLoading(true);
    const ac = new AbortController();

    fetchTable(ac.signal).catch((e) => {
      if (e.name !== "AbortError") setErr(e.message);
      setLoading(false);
    });

    const t = setInterval(() => {
      fetchTable(ac.signal).catch((e) => {
        if (e.name !== "AbortError") setErr(e.message);
      });
    }, 3000);

    return () => {
      clearInterval(t);
      ac.abort();
    };
  }, [range, type, severity, output, sort, topRiskOnly, focusParam]);

  return (
    <div className="rounded-lg border overflow-hidden">
      {/* Controls */}
      <div className="p-4 border-b flex flex-wrap gap-3 items-center">
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger className="w-28"><SelectValue placeholder="Range" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="15m">15m</SelectItem>
            <SelectItem value="1h">1h</SelectItem>
            <SelectItem value="6h">6h</SelectItem>
            <SelectItem value="24h">24h</SelectItem>
          </SelectContent>
        </Select>

        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Type" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="petroleum">Petroleum</SelectItem>
            <SelectItem value="geothermal">Geothermal</SelectItem>
          </SelectContent>
        </Select>

        <Select value={severity} onValueChange={setSeverity}>
          <SelectTrigger className="w-40"><SelectValue placeholder="Severity" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All</SelectItem>
            <SelectItem value="warning">Warning+</SelectItem>
            <SelectItem value="critical">Critical only</SelectItem>
          </SelectContent>
        </Select>

        <Select value={sort} onValueChange={setSort}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Sort" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="risk_desc">Risk (high→low)</SelectItem>
            <SelectItem value="health_asc">Health (low→high)</SelectItem>
            <SelectItem value="pressure_desc">Casing pressure (high→low)</SelectItem>
          </SelectContent>
        </Select>

        <Select value={output} onValueChange={setOutput}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Output" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="management">Management</SelectItem>
            <SelectItem value="technical">Technical</SelectItem>
            <SelectItem value="incident">Incident</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2">
          <Checkbox checked={topRiskOnly} onCheckedChange={(v) => setTopRiskOnly(!!v)} />
          <span className="text-sm">Top-risk only</span>
        </div>

        <div className="flex items-center gap-3">
          {(["pump", "process", "gas", "comms", "qc"]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={focus[k]}
                onCheckedChange={(v) => setFocus((s) => ({ ...s, [k]: !!v }))}
              />
              {k.toUpperCase()}
            </label>
          ))}
        </div>

        <Button variant="outline" size="sm" onClick={() => setLoading(true)}>
          Refresh
        </Button>

        {err && <span className="text-sm text-red-600">Error: {err}</span>}
      </div>

      {/* Table */}
      <Table>
        <TableHeader className="bg-muted">
          <TableRow>
            <TableHead>Well</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Health</TableHead>
            <TableHead>Regime</TableHead>
            <TableHead>Alerts</TableHead>
            <TableHead>Risk</TableHead>
            <TableHead>Casing</TableHead>
            <TableHead>H2S</TableHead>
            <TableHead>Vibration</TableHead>
            <TableHead>Latency</TableHead>
            <TableHead>QC</TableHead>
          </TableRow>
        </TableHeader>

        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={11} className="h-24 text-center">
                Loading report rows…
              </TableCell>
            </TableRow>
          ) : rows.length ? (
            rows.map((r) => (
              <TableRow key={r.wellId}>
                <TableCell className="font-medium">{r.name || r.wellId}</TableCell>
                <TableCell>{r.type || "—"}</TableCell>
                <TableCell>{fmt(r.healthScore, 1)}</TableCell>
                <TableCell>{r.regime || "—"}</TableCell>
                <TableCell>{sevBadge(r.alerts)}</TableCell>
                <TableCell>{fmt(r.risk, 1)}</TableCell>
                <TableCell>{fmt(r.keyMetrics?.casingPressurePsi, 0)}</TableCell>
                <TableCell>{fmt(r.keyMetrics?.H2S, 3)}</TableCell>
                <TableCell>{fmt(r.keyMetrics?.vibrationMmS, 2)}</TableCell>
                <TableCell>{fmt(r.keyMetrics?.latencyMs, 0)}</TableCell>
                <TableCell>{String(r.keyMetrics?.qcPass ?? "—")}</TableCell>
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={11} className="h-24 text-center">
                No rows match current filters.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

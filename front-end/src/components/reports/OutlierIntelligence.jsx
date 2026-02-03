"use client";

import * as React from "react";
import { toast } from "sonner";

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Separator } from "../ui/separator";
import { Label } from "../ui/label";
import { Input } from "../ui/input";

import { Tabs, TabsList, TabsTrigger, TabsContent } from "../ui/tabs";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../ui/select";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";

const API_BASE = "http://localhost:5000";

// ---------- helpers ----------
function secondsFromRange(range) {
  if (range === "15m") return 15 * 60;
  if (range === "1h") return 60 * 60;
  if (range === "6h") return 6 * 60 * 60;
  if (range === "24h") return 24 * 60 * 60;
  return 60 * 60;
}

function formatNum(v, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(digits);
}

function riskBadge(score) {
  const s = Number(score ?? 0);
  if (s >= 80) return "bg-red-500/10 text-red-700 border-red-500/25";
  if (s >= 60) return "bg-orange-500/10 text-orange-700 border-orange-500/25";
  if (s >= 40) return "bg-yellow-500/10 text-yellow-800 border-yellow-500/25";
  return "bg-green-500/10 text-green-700 border-green-500/25";
}

function categoryBadge(cat) {
  const c = String(cat || "other").toLowerCase();
  if (c.includes("pump")) return "bg-blue-500/10 text-blue-700 border-blue-500/25";
  if (c.includes("pressure") || c.includes("process")) return "bg-purple-500/10 text-purple-700 border-purple-500/25";
  if (c.includes("gas")) return "bg-orange-500/10 text-orange-700 border-orange-500/25";
  if (c.includes("comms")) return "bg-slate-500/10 text-slate-700 border-slate-500/25";
  if (c.includes("qc")) return "bg-teal-500/10 text-teal-700 border-teal-500/25";
  return "bg-muted text-muted-foreground";
}

/**
 * Your backend might return different shapes depending on how you wrote analytics.js.
 * This normalizer makes the UI robust.
 */
function normalizeOutliers(payload) {
  // Case A: payload = { leaderboard: [...] }
  if (payload && Array.isArray(payload.leaderboard)) {
    return {
      leaderboard: payload.leaderboard,
      meta: { ...payload.meta, windowSec: payload.windowSec ?? payload.meta?.windowSec },
      byCategory: payload.byCategory || payload.categories || null,
    };
  }

  // Case B: payload = [...]
  if (Array.isArray(payload)) {
    return { leaderboard: payload, meta: {}, byCategory: null };
  }

  // Case C: payload = { outliers: [...] }
  if (payload && Array.isArray(payload.outliers)) {
    return { leaderboard: payload.outliers, meta: payload.meta || {}, byCategory: payload.byCategory || null };
  }

  return { leaderboard: [], meta: {}, byCategory: null };
}

function filterByTab(rows, tab) {
  if (!Array.isArray(rows)) return [];

  if (tab === "all") return rows;

  return rows.filter((r) => {
    const cat = String(r.category || r.dominantCategory || r.group || "").toLowerCase();
    const reason = String(r.dominantReason || "").toLowerCase();

    if (tab === "pump") return cat.includes("pump") || reason.includes("vib") || reason.includes("pump");
    if (tab === "pressure") return cat.includes("pressure") || cat.includes("process") || reason.includes("pressure");
    if (tab === "gas") return cat.includes("gas") || reason.includes("h2s") || reason.includes("co2") || reason.includes("ch4");
    if (tab === "comms") return cat.includes("comms") || reason.includes("latency") || reason.includes("packet") || reason.includes("rssi");
    if (tab === "qc") return cat.includes("qc") || reason.includes("qc") || reason.includes("missing");
    return true;
  });
}

// ---------- main ----------
export default function OutlierIntelligence({ report }) {
  // controls
  const [range, setRange] = React.useState("1h");
  const [customMinutes, setCustomMinutes] = React.useState(90);

  const windowSec = React.useMemo(() => {
    if (range === "custom") return Math.max(60, Number(customMinutes || 60) * 60);
    return secondsFromRange(range);
  }, [range, customMinutes]);

  const [tab, setTab] = React.useState("all");

  // data
  const [loading, setLoading] = React.useState(false);
  const [summary, setSummary] = React.useState(null);
  const [leaderboard, setLeaderboard] = React.useState([]);

  // selection
  const [selectedWellId, setSelectedWellId] = React.useState(null);
  const [diagLoading, setDiagLoading] = React.useState(false);
  const [diagnostics, setDiagnostics] = React.useState(null);

  async function loadAll() {
    setLoading(true);
    try {
      const [sRes, oRes] = await Promise.all([
        fetch(`${API_BASE}/api/analytics/summary?v=${windowSec}`),
        fetch(`${API_BASE}/api/analytics/outliers?v=${windowSec}`),
      ]);

      const sJson = await sRes.json();
      const oJson = await oRes.json();

      setSummary(sJson);

      const norm = normalizeOutliers(oJson);
      setLeaderboard(norm.leaderboard || []);
    } catch (e) {
      console.error(e);
      toast.error("Failed to load analytics APIs");
    } finally {
      setLoading(false);
    }
  }

  async function loadDiagnostics(wellId) {
    if (!wellId) return;
    setDiagLoading(true);
    setDiagnostics(null);
    try {
      const res = await fetch(`${API_BASE}/api/analytics/wells/${wellId}/diagnostics?v=${windowSec}`);
      if (!res.ok) throw new Error(`Diagnostics failed (${res.status})`);
      const data = await res.json();
      setDiagnostics(data);
    } catch (e) {
      console.error(e);
      toast.error("Failed to load well diagnostics");
    } finally {
      setDiagLoading(false);
    }
  }

  React.useEffect(() => {
    loadAll();
    // refresh every 10s so it feels alive
    const t = setInterval(loadAll, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowSec]);

  const filtered = React.useMemo(() => filterByTab(leaderboard, tab), [leaderboard, tab]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Outlier Intelligence</CardTitle>
        <CardDescription>
          Backend-driven anomaly ranking + diagnostics (Postgres telemetry).
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-5">
        {/* Controls */}
        <div className="grid gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Label>Window</Label>
            <div className="flex gap-2">
              <Select value={range} onValueChange={setRange}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select window" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="15m">15 minutes</SelectItem>
                  <SelectItem value="1h">1 hour</SelectItem>
                  <SelectItem value="6h">6 hours</SelectItem>
                  <SelectItem value="24h">24 hours</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>

              {range === "custom" && (
                <Input
                  className="w-28"
                  type="number"
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Number(e.target.value || 60))}
                  min={1}
                />
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              v = {windowSec}s
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label>Refresh</Label>
            <div className="flex gap-2">
              <Button variant="outline" onClick={loadAll} disabled={loading}>
                {loading ? "Refreshing..." : "Refresh now"}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setSelectedWellId(null);
                  setDiagnostics(null);
                }}
              >
                Clear selection
              </Button>
            </div>
            <div className="text-xs text-muted-foreground">
              Auto refresh: every 10s
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label>Quick Summary</Label>
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">
                Wells: {summary?.wellsCount ?? summary?.totalWells ?? "—"}
              </Badge>
              <Badge variant="outline">
                Alerts: {summary?.alertsCount ?? summary?.totalAlerts ?? "—"}
              </Badge>
              <Badge variant="outline">
                Avg Health: {formatNum(summary?.avgHealth ?? summary?.fleetAvgHealth, 1)}
              </Badge>
            </div>
            <div className="text-xs text-muted-foreground">
              (This comes from /api/analytics/summary)
            </div>
          </div>
        </div>

        <Separator />

        {/* Tabs */}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="flex flex-wrap">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="pump">Pump</TabsTrigger>
            <TabsTrigger value="pressure">Pressure</TabsTrigger>
            <TabsTrigger value="gas">Gas</TabsTrigger>
            <TabsTrigger value="comms">Comms</TabsTrigger>
            <TabsTrigger value="qc">QC</TabsTrigger>
          </TabsList>

          <TabsContent value={tab} className="mt-4">
            {/* Leaderboard Table */}
            <div className="rounded-lg border overflow-hidden">
              <Table>
                <TableHeader className="bg-muted">
                  <TableRow>
                    <TableHead>Rank</TableHead>
                    <TableHead>Well</TableHead>
                    <TableHead>Risk</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Dominant Reason</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={6} className="h-20 text-center">
                        Loading outliers…
                      </TableCell>
                    </TableRow>
                  ) : filtered.length ? (
                    filtered.slice(0, 50).map((row, idx) => {
                      const wellId = row.wellId || row.well_id || row.id;
                      const risk = row.riskScore ?? row.risk_score ?? row.score ?? 0;
                      const reason = row.dominantReason || row.reason || row.dominant_reason || "—";
                      const category = row.category || row.dominantCategory || row.group || "other";

                      const isSelected = selectedWellId === wellId;

                      return (
                        <TableRow key={`${wellId}-${idx}`} className={isSelected ? "bg-muted/40" : ""}>
                          <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell>
                            <div className="flex flex-col">
                              <div className="font-medium">{row.name || wellId}</div>
                              <div className="text-xs text-muted-foreground">
                                {row.type ? String(row.type) : ""} {row.regime ? `• ${row.regime}` : ""}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`${riskBadge(risk)} min-w-[70px] justify-center`}>
                              {risk}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={categoryBadge(category)}>
                              {String(category)}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-[380px] truncate">
                            {String(reason)}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant={isSelected ? "default" : "outline"}
                              onClick={() => {
                                setSelectedWellId(wellId);
                                loadDiagnostics(wellId);
                              }}
                            >
                              {isSelected ? "Selected" : "View"}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="h-20 text-center">
                        No outliers in this window.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>
        </Tabs>

        {/* Diagnostics panel */}
        <div className="rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-semibold">Well Diagnostics</div>
              <div className="text-xs text-muted-foreground">
                Click a well in the leaderboard to load diagnostics.
              </div>
            </div>

            <div className="flex gap-2">
              <Badge variant="outline">
                Selected: {selectedWellId || "none"}
              </Badge>
              {selectedWellId && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadDiagnostics(selectedWellId)}
                  disabled={diagLoading}
                >
                  {diagLoading ? "Loading..." : "Refresh diagnostics"}
                </Button>
              )}
            </div>
          </div>

          <Separator className="my-3" />

          {!selectedWellId ? (
            <div className="text-sm text-muted-foreground">
              No well selected.
            </div>
          ) : diagLoading ? (
            <div className="text-sm text-muted-foreground">
              Loading diagnostics for {selectedWellId}…
            </div>
          ) : !diagnostics ? (
            <div className="text-sm text-muted-foreground">
              No diagnostics loaded yet.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-3">
              <Card className="p-3">
                <div className="text-xs text-muted-foreground">Risk</div>
                <div className="text-xl font-semibold">
                  {diagnostics?.riskScore ?? diagnostics?.risk_score ?? "—"}
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {diagnostics?.dominantReason ?? diagnostics?.dominant_reason ?? "—"}
                </div>
              </Card>

              <Card className="p-3">
                <div className="text-xs text-muted-foreground">Latest metrics</div>
                <div className="text-sm mt-1 space-y-1">
                  <div>Casing: {formatNum(diagnostics?.latest?.casing_pressure_psi ?? diagnostics?.latest?.casingPressurePsi, 0)} psi</div>
                  <div>Vibration: {formatNum(diagnostics?.latest?.vibration_mm_s ?? diagnostics?.latest?.vibrationMmS, 2)} mm/s</div>
                  <div>H2S: {formatNum(diagnostics?.latest?.h2s_pct ?? diagnostics?.latest?.h2sPct, 3)} %</div>
                </div>
              </Card>

              <Card className="p-3">
                <div className="text-xs text-muted-foreground">Trends</div>
                <div className="text-sm mt-1 space-y-1">
                  <div>Pressure ROC: {formatNum(diagnostics?.pressureRoc ?? diagnostics?.pressure_roc, 3)}</div>
                  <div>Vib spikes: {diagnostics?.vibrationSpikes ?? diagnostics?.vibration_spikes ?? "—"}</div>
                  <div>Comms issues: {diagnostics?.commsIssues ?? diagnostics?.comms_issues ?? "—"}</div>
                </div>
              </Card>

              <div className="md:col-span-3">
                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer font-medium">Raw diagnostics JSON</summary>
                  <pre className="mt-2 text-xs overflow-auto">{JSON.stringify(diagnostics, null, 2)}</pre>
                </details>
              </div>
            </div>
          )}
        </div>

        {/* Optional: show that it can work without report too */}
        {!report ? (
          <div className="text-xs text-muted-foreground">
            Note: This component works even without a generated report (it’s purely backend analytics).
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

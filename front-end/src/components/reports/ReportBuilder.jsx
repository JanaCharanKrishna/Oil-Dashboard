"use client";

import * as React from "react";
import { toast } from "sonner";
import ReportPreviewReal from "./ReportPreviewReal";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "../ui/card";
import { Separator } from "../ui/separator";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../ui/select";
import { Checkbox } from "../ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";

// ---------- helpers ----------
const API_BASE = "http://localhost:5000";

function minutesFromRange(range) {
  if (range === "15m") return 15;
  if (range === "1h") return 60;
  if (range === "6h") return 360;
  if (range === "24h") return 1440;
  return 60;
}

function formatNum(v, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(digits);
}

function toCSV(rows) {
  if (!rows?.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const head = cols.map(esc).join(",");
  const body = rows.map((r) => cols.map((c) => esc(r[c])).join(",")).join("\n");
  return head + "\n" + body;
}

function downloadText(filename, text, type = "text/plain") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- main ----------
export default function ReportBuilder({ report: externalReport, onReportGenerated }) {
  // UI state
  const [range, setRange] = React.useState("1h");
  const [customMinutes, setCustomMinutes] = React.useState(90);

  const [typeFilter, setTypeFilter] = React.useState("all");
  const [topRiskOnly, setTopRiskOnly] = React.useState(false);

  const [selectedWellIds, setSelectedWellIds] = React.useState([]);
  const [focus, setFocus] = React.useState(["pump", "process", "gas", "comms", "qc"]);
  const [outputMode, setOutputMode] = React.useState("management");

  // data
  const [latest, setLatest] = React.useState([]);
  const [loadingLatest, setLoadingLatest] = React.useState(true);

  // local report (do NOT name this "report" because prop exists)
  const [localReport, setLocalReport] = React.useState(null);

  // extra local state (optional for preview)
  const [reportWellsLive, setReportWellsLive] = React.useState([]);
  const [qualityByWell, setQualityByWell] = React.useState({});
  const [generating, setGenerating] = React.useState(false);

  // ✅ presigned artifact urls (csv/json/pdf)
  const [artifactUrls, setArtifactUrls] = React.useState(null);

  // Use parent report if passed, otherwise local one
  const activeReport = externalReport ?? localReport;

  // fetch latest wells
  React.useEffect(() => {
    let alive = true;

    async function load() {
      setLoadingLatest(true);
      try {
        const res = await fetch(`${API_BASE}/api/state/latest`);
        const data = await res.json();
        if (!alive) return;
        setLatest(Array.isArray(data) ? data : []);
      } catch {
        toast.error("Failed to load /api/state/latest");
      } finally {
        if (alive) setLoadingLatest(false);
      }
    }

    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const wellsFiltered = React.useMemo(() => {
    let arr = latest;

    if (typeFilter !== "all") {
      arr = arr.filter((w) =>
        (w?.well?.type || "").toLowerCase().includes(typeFilter)
      );
    }

    if (topRiskOnly) {
      arr = [...arr]
        .sort((a, b) => {
          const ha = a?.device?.healthScore ?? 0;
          const hb = b?.device?.healthScore ?? 0;
          const aa = a?.alerts?.length ?? 0;
          const ab = b?.alerts?.length ?? 0;
          return (ha - hb) || (ab - aa);
        })
        .slice(0, 5);
    }

    return arr;
  }, [latest, typeFilter, topRiskOnly]);

  const selectedWells = React.useMemo(() => {
    if (!selectedWellIds.length) return wellsFiltered;
    const set = new Set(selectedWellIds);
    return wellsFiltered.filter((w) => set.has(w?.well?.wellId));
  }, [wellsFiltered, selectedWellIds]);

  // ---------- artifacts ----------
  async function fetchArtifacts(reportId) {
    const res = await fetch(`${API_BASE}/api/report/${reportId}/artifacts`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async function refreshArtifactLinks() {
    const reportId = activeReport?.meta?.reportId;
    if (!reportId) {
      toast.error("No reportId available");
      return;
    }
    try {
      const artifacts = await fetchArtifacts(reportId);
      setArtifactUrls(artifacts?.urls || null);
      toast.success("Refreshed download links ✅");
    } catch (e) {
      console.error(e);
      toast.error("Could not refresh download links");
    }
  }

  // ✅ BACKEND report generation
  async function generateReportServerSide() {
    setGenerating(true);
    setLocalReport(null);
    setArtifactUrls(null);
    setReportWellsLive([]);
    setQualityByWell({});

    try {
      const mins = range === "custom" ? customMinutes : minutesFromRange(range);

      const res = await fetch(`${API_BASE}/api/report/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rangeMinutes: mins,
          outputMode,
          focus,
          typeFilter,
          topRiskOnly,
          wellIds: selectedWellIds, // [] = all
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.detail || data?.error || "Report generation failed");
      }

      setLocalReport(data);
      onReportGenerated?.(data);

      // optional fields if you add later
      setReportWellsLive(data?.reportWellsLive || selectedWells);
      setQualityByWell(data?.qualityByWell || {});

      // ✅ fetch presigned urls immediately (if reportId exists)
      const reportId = data?.meta?.reportId;
      if (reportId) {
        try {
          const artifacts = await fetchArtifacts(reportId);
          setArtifactUrls(artifacts?.urls || null);
        } catch (e) {
          console.error(e);
          toast.error("Report generated, but download links failed");
        }
      }

      toast.success("Report generated from backend ✅");
    } catch (e) {
      console.error(e);
      toast.error(String(e.message || e));
    } finally {
      setGenerating(false);
    }
  }

  function saveReport() {
    if (!activeReport) return;
    const key = "saved_reports_v2";
    const prev = JSON.parse(localStorage.getItem(key) || "[]");
    const next = [activeReport, ...prev].slice(0, 20);
    localStorage.setItem(key, JSON.stringify(next));
    toast.success("Saved report");
  }

  function downloadCSV() {
    const reportId = activeReport?.meta?.reportId;

    // 1) Prefer S3 presigned URL (best)
    if (artifactUrls?.csv) {
      window.open(artifactUrls.csv, "_blank");
      toast.success("Downloading CSV (S3) ✅");
      return;
    }

    // 2) Fallback: client-side CSV
    if (!activeReport?.rankedWells?.length) {
      toast.error("No report to export");
      return;
    }

    const csv = toCSV(activeReport.rankedWells);
    downloadText(`report_${reportId || Date.now()}.csv`, csv, "text/csv");
  }

  function downloadJSON() {
    if (artifactUrls?.json) {
      window.open(artifactUrls.json, "_blank");
      toast.success("Downloading JSON (S3) ✅");
      return;
    }
    if (!activeReport) {
      toast.error("No report available");
      return;
    }
    downloadText(`report_${activeReport?.meta?.reportId || Date.now()}.json`, JSON.stringify(activeReport, null, 2), "application/json");
  }

  function downloadPDF() {
    if (!artifactUrls?.pdf) {
      toast.error("PDF not available yet");
      return;
    }
    window.open(artifactUrls.pdf, "_blank");
    toast.success("Downloading PDF (S3) ✅");
  }

  return (
    <div className="flex flex-col gap-6 px-4 lg:px-6">
      <div>
        <div className="text-2xl font-semibold">Reports</div>
        <div className="text-muted-foreground text-sm">
          Generate an operator-style report from live telemetry (backend).
        </div>
      </div>

      {/* Builder controls */}
      <Card>
        <CardHeader>
          <CardTitle>Report Builder</CardTitle>
          <CardDescription>Choose range, wells, focus, and output type.</CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-5">
          {/* Row 1 */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label>Range</Label>
              <div className="flex flex-wrap gap-2">
                <ToggleGroup
                  type="single"
                  value={range}
                  onValueChange={(v) => v && setRange(v)}
                  variant="outline"
                >
                  <ToggleGroupItem value="15m">15m</ToggleGroupItem>
                  <ToggleGroupItem value="1h">1h</ToggleGroupItem>
                  <ToggleGroupItem value="6h">6h</ToggleGroupItem>
                  <ToggleGroupItem value="24h">24h</ToggleGroupItem>
                  <ToggleGroupItem value="custom">Custom</ToggleGroupItem>
                </ToggleGroup>

                {range === "custom" && (
                  <div className="flex items-center gap-2">
                    <Input
                      className="w-28"
                      type="number"
                      value={customMinutes}
                      onChange={(e) => setCustomMinutes(Number(e.target.value || 0))}
                    />
                    <span className="text-sm text-muted-foreground">minutes</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label>Output</Label>
              <Select value={outputMode} onValueChange={setOutputMode}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select output" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="management">Management</SelectItem>
                  <SelectItem value="technical">Technical</SelectItem>
                  <SelectItem value="incident">Incident</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <Separator />

          {/* Row 2 */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label>Well Type</Label>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="All types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All</SelectItem>
                  <SelectItem value="petroleum">Petroleum</SelectItem>
                  <SelectItem value="geothermal">Geothermal</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border p-3">
              <div className="flex flex-col">
                <div className="font-medium">Top-risk only</div>
                <div className="text-muted-foreground text-xs">
                  Restrict list to riskier wells
                </div>
              </div>
              <Checkbox checked={topRiskOnly} onCheckedChange={(v) => setTopRiskOnly(!!v)} />
            </div>

            <div className="flex flex-col gap-2">
              <Label>Selected wells</Label>
              <div className="text-sm text-muted-foreground">
                {selectedWellIds.length ? `${selectedWellIds.length} selected` : "All (filtered)"}
              </div>
            </div>
          </div>

          {/* Multi-select wells */}
          <div className="rounded-md border p-3">
            <div className="flex items-center justify-between">
              <div className="font-medium">Wells</div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedWellIds([])}
                disabled={!selectedWellIds.length}
              >
                Clear selection
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {loadingLatest ? (
                <div className="text-sm text-muted-foreground">Loading wells…</div>
              ) : wellsFiltered.length ? (
                wellsFiltered.map((w) => {
                  const id = w?.well?.wellId;
                  const selected = selectedWellIds.includes(id);
                  const health = w?.device?.healthScore ?? 0;
                  const alerts = w?.alerts?.length ?? 0;

                  return (
                    <Button
                      key={id}
                      variant={selected ? "default" : "outline"}
                      size="sm"
                      onClick={() => {
                        setSelectedWellIds((prev) => {
                          if (prev.includes(id)) return prev.filter((x) => x !== id);
                          return [...prev, id];
                        });
                      }}
                    >
                      {w?.well?.name || id}
                      <span className="ml-2">
                        <Badge variant="secondary">{formatNum(health, 0)}</Badge>
                      </span>
                      <span className="ml-1">
                        <Badge variant="outline">{alerts} alerts</Badge>
                      </span>
                    </Button>
                  );
                })
              ) : (
                <div className="text-sm text-muted-foreground">No wells available.</div>
              )}
            </div>
          </div>

          <Separator />

          {/* Focus */}
          <div className="flex flex-col gap-2">
            <Label>Focus</Label>
            <ToggleGroup
              type="multiple"
              value={focus}
              onValueChange={setFocus}
              variant="outline"
            >
              <ToggleGroupItem value="pump">Pump</ToggleGroupItem>
              <ToggleGroupItem value="process">Process</ToggleGroupItem>
              <ToggleGroupItem value="gas">Gas</ToggleGroupItem>
              <ToggleGroupItem value="comms">Comms</ToggleGroupItem>
              <ToggleGroupItem value="qc">QC</ToggleGroupItem>
            </ToggleGroup>
            <div className="text-xs text-muted-foreground">
              Preview sections follow these toggles.
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap gap-2">
            <Button onClick={generateReportServerSide} disabled={generating}>
              {generating ? "Generating…" : "Generate Report"}
            </Button>

            <Button variant="outline" onClick={saveReport} disabled={!activeReport}>
              Save report
            </Button>

            <Button variant="outline" onClick={downloadCSV} disabled={!activeReport}>
              Download CSV
            </Button>

            <Button variant="outline" onClick={downloadJSON} disabled={!activeReport}>
              Download JSON
            </Button>

            <Button variant="outline" onClick={downloadPDF} disabled={!activeReport}>
              Download PDF (S3)
            </Button>

            <Button
              variant="outline"
              onClick={refreshArtifactLinks}
              disabled={!activeReport?.meta?.reportId}
              title="Presigned URLs expire — refresh if needed"
            >
              Refresh links
            </Button>

            <Button
              variant="outline"
              onClick={() => window.print()}
              disabled={!activeReport}
              title="MVP: use browser print-to-PDF"
            >
              Print (local)
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Preview */}
      <Card>
        <CardHeader>
          <CardTitle>Report Preview</CardTitle>
          <CardDescription>Rendered like a real operator report.</CardDescription>
        </CardHeader>
        <CardContent>
          <ReportPreviewReal
            report={activeReport}
            reportWellsLive={reportWellsLive}
            qualityByWell={qualityByWell}
            onSave={saveReport}
            onDownloadCSV={downloadCSV}
            onPrint={() => window.print()}
          />
        </CardContent>
      </Card>
    </div>
  );
}

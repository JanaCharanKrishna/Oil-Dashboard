"use client";

import * as React from "react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Separator } from "../ui/separator";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "../ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";

function fmt(v, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(digits);
}

function timeStr(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso || "—";
  }
}

function healthTone(score) {
  const s = Number(score ?? 0);
  if (s >= 85) return "bg-green-500/10 text-green-600 border-green-500/25";
  if (s >= 70) return "bg-yellow-500/10 text-yellow-700 border-yellow-500/25";
  return "bg-red-500/10 text-red-600 border-red-500/25";
}

function sevTone(sev) {
  if (sev === "critical") return "bg-red-500/10 text-red-600 border-red-500/25";
  if (sev === "warning") return "bg-yellow-500/10 text-yellow-700 border-yellow-500/25";
  return "bg-muted text-muted-foreground";
}

// Create “grounded” executive bullets from existing stats (no AI)
function buildExecutiveBullets(report) {
  const k = report?.kpis || {};
  const top = (report?.rankedWells || []).slice(0, 3);
  const bullets = [];

  bullets.push(
    `Average health is ${fmt(k.avgHealth, 1)} across ${k.totalWellsOnline ?? 0} wells.`
  );

  if ((k.wellsWithCritical ?? 0) > 0) {
    bullets.push(`${k.wellsWithCritical} wells currently have CRITICAL alerts.`);
  } else {
    bullets.push("No wells are currently in CRITICAL status.");
  }

  if ((k.wellsWithWarnings ?? 0) > 0) {
    bullets.push(`${k.wellsWithWarnings} wells have WARNING conditions that need attention.`);
  } else {
    bullets.push("No wells are currently in WARNING status.");
  }

  if (top.length) {
    const worst = top[0];
    bullets.push(
      `Highest risk right now: ${worst.name || worst.wellId} (health ${fmt(
        worst.healthScore,
        1
      )}, alerts ${worst.alertsCount ?? 0}).`
    );
  }

  return bullets;
}

function buildFindings(report) {
  const focus = new Set(report?.meta?.focus || []);
  const rows = report?.rankedWells || [];

  // pick strongest signals from ranked wells (grounded)
  const top = rows.slice(0, 8);

  const findings = [];

  if (focus.has("gas")) {
    const gasHot = top
      .filter((w) => w.h2sPct !== null && w.h2sPct !== undefined)
      .sort((a, b) => (b.h2sPct ?? 0) - (a.h2sPct ?? 0))
      .slice(0, 3);

    if (gasHot.length) {
      findings.push({
        title: "Gas Risk",
        items: gasHot.map(
          (w) =>
            `${w.name || w.wellId}: H2S ${fmt(w.h2sPct, 3)}% (casing ${fmt(
              w.casingPressurePsi,
              0
            )} psi)`
        ),
      });
    } else {
      findings.push({
        title: "Gas Risk",
        items: ["No H2S signals available in the selected wells/range."],
      });
    }
  }

  if (focus.has("pump")) {
    const vibHot = top
      .filter((w) => w.vibrationMmS !== null && w.vibrationMmS !== undefined)
      .sort((a, b) => (b.vibrationMmS ?? 0) - (a.vibrationMmS ?? 0))
      .slice(0, 3);

    if (vibHot.length) {
      findings.push({
        title: "Pump Health",
        items: vibHot.map(
          (w) =>
            `${w.name || w.wellId}: vibration ${fmt(w.vibrationMmS, 2)} mm/s (health ${fmt(
              w.healthScore,
              1
            )})`
        ),
      });
    } else {
      findings.push({
        title: "Pump Health",
        items: ["No pump vibration signals available in the selected wells/range."],
      });
    }
  }

  if (focus.has("process")) {
    const pressureMove = top
      .filter((w) => w.deltaCasingPsi !== null && w.deltaCasingPsi !== undefined)
      .sort((a, b) => Math.abs(b.deltaCasingPsi ?? 0) - Math.abs(a.deltaCasingPsi ?? 0))
      .slice(0, 3);

    if (pressureMove.length) {
      findings.push({
        title: "Process / Pressure Shifts",
        items: pressureMove.map(
          (w) =>
            `${w.name || w.wellId}: casing Δ ${fmt(w.deltaCasingPsi, 0)} psi (now ${fmt(
              w.casingPressurePsi,
              0
            )} psi)`
        ),
      });
    } else {
      findings.push({
        title: "Process / Pressure Shifts",
        items: ["No pressure delta signals available in the selected wells/range."],
      });
    }
  }

  if (focus.has("comms")) {
    // You don’t store comms stats in reportObj currently; keep it honest
    findings.push({
      title: "Comms",
      items: ["Comms analysis will appear here once comms stats are included in the report JSON."],
    });
  }

  if (focus.has("qc")) {
    findings.push({
      title: "Data Quality (QC)",
      items: ["QC notes will appear here once qcPass / missing-sample stats are summarized in the report JSON."],
    });
  }

  return findings;
}

function buildRecommendations(report) {
  const mode = report?.meta?.outputMode || "management";
  const ranked = report?.rankedWells || [];
  const top = ranked.slice(0, 5);

  const recs = [];

  // grounded recommendations based on existing fields only
  if (top.length) {
    for (const w of top) {
      const name = w.name || w.wellId;
      const alerts = w.alertsCount ?? 0;
      const critical = w.criticalCount ?? 0;
      const h2s = w.h2sPct;
      const vib = w.vibrationMmS;

      if (critical > 0) {
        recs.push(`${name}: Treat as priority. Review critical alerts and consider temporary constraint / shutdown if required by SOP.`);
        continue;
      }

      if (alerts > 0) {
        recs.push(`${name}: Investigate active warnings, validate sensor readings, and check recent trend changes.`);
        continue;
      }

      if (h2s !== null && h2s !== undefined && h2s > 1.0) {
        recs.push(`${name}: Elevated H2S detected. Verify gas sensor calibration and check safety thresholds / venting procedures.`);
        continue;
      }

      if (vib !== null && vib !== undefined && vib > 10) {
        recs.push(`${name}: Pump vibration elevated. Inspect pump condition and verify motor temperature / lubrication.`);
        continue;
      }

      recs.push(`${name}: Stable. Continue monitoring and keep baseline updated.`);
    }
  } else {
    recs.push("No wells selected / no data yet. Generate report after telemetry arrives.");
  }

  // Adjust tone slightly for output mode
  if (mode === "incident") {
    recs.unshift("Incident-style guidance: prioritize containment, safety checks, and confirm telemetry validity before action.");
  } else if (mode === "technical") {
    recs.unshift("Technical guidance: validate sensors, inspect recent deltas, and correlate signals (pressure ↔ gas ↔ vibration).");
  } else {
    recs.unshift("Management summary: focus on top-risk wells, safety signals, and the fastest actions to reduce risk.");
  }

  return recs.slice(0, 8);
}

export default function ReportPreviewReal({ report, onDownloadCSV, onSave, onPrint }) {
  if (!report) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Report Preview</CardTitle>
          <CardDescription>No report yet. Use the Report Builder to generate one.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground">
            When you generate a report, it will appear here in a structured format (executive summary, priority wells, findings, and actions).
          </div>
        </CardContent>
      </Card>
    );
  }

  const meta = report.meta || {};
  const k = report.kpis || {};
  const bullets = buildExecutiveBullets(report);
  const findings = buildFindings(report);
  const recs = buildRecommendations(report);

  const top10 = (report.rankedWells || []).slice(0, 10);

  return (
    <Card className="overflow-hidden">
      <CardHeader className="space-y-3">
        <div className="flex flex-col gap-1">
          <CardTitle className="text-xl">Operations Report</CardTitle>
          <CardDescription>
            Generated from live telemetry • {timeStr(meta.createdAt)}
          </CardDescription>
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">Mode: {meta.outputMode}</Badge>
          <Badge variant="outline">Range: {meta.rangeMinutes}m</Badge>
          <Badge variant="outline">Wells: {meta.wellsCount}</Badge>
          <Badge variant="outline">Focus: {(meta.focus || []).join(", ") || "—"}</Badge>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onSave} disabled={!onSave}>
            Save report
          </Button>
          <Button size="sm" variant="outline" onClick={onDownloadCSV} disabled={!onDownloadCSV}>
            Download CSV
          </Button>
          <Button size="sm" variant="outline" onClick={onPrint} disabled={!onPrint}>
            Download PDF (print)
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-6">
        {/* KPI Strip */}
        <div className="grid gap-3 md:grid-cols-4">
          <div className="rounded-md border p-3">
            <div className="text-xs text-muted-foreground">Avg Health</div>
            <div className="text-2xl font-semibold">{fmt(k.avgHealth, 1)}</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-xs text-muted-foreground">Wells Online</div>
            <div className="text-2xl font-semibold">{k.totalWellsOnline ?? 0}</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-xs text-muted-foreground">Warnings</div>
            <div className="text-2xl font-semibold">{k.wellsWithWarnings ?? 0}</div>
          </div>
          <div className="rounded-md border p-3">
            <div className="text-xs text-muted-foreground">Critical</div>
            <div className="text-2xl font-semibold">{k.wellsWithCritical ?? 0}</div>
          </div>
        </div>

        <Separator />

        {/* Executive Summary */}
        <section className="space-y-2">
          <div className="text-base font-semibold">Executive Summary</div>
          <ul className="list-disc pl-5 text-sm space-y-1">
            {bullets.map((b, i) => (
              <li key={i} className="leading-5">{b}</li>
            ))}
          </ul>
          <div className="text-xs text-muted-foreground">
            Note: This summary is computed from current report stats (no AI).
          </div>
        </section>

        <Separator />

        {/* Priority Wells Table */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-base font-semibold">Priority Wells</div>
            <div className="text-xs text-muted-foreground">Top 10 by risk proxy (health low + alerts high)</div>
          </div>

          <div className="rounded-lg border overflow-hidden">
            <Table>
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead>Well</TableHead>
                  <TableHead className="text-right">Health</TableHead>
                  <TableHead className="text-right">Alerts</TableHead>
                  <TableHead className="text-right">Casing (psi)</TableHead>
                  <TableHead className="text-right">H2S (%)</TableHead>
                  <TableHead className="text-right">Vibration</TableHead>
                  <TableHead>Regime</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {top10.length ? (
                  top10.map((w) => (
                    <TableRow key={w.wellId}>
                      <TableCell>
                        <div className="font-medium">{w.name || w.wellId}</div>
                        <div className="text-xs text-muted-foreground">{w.type || "—"}</div>
                      </TableCell>

                      <TableCell className="text-right">
                        <Badge variant="outline" className={healthTone(w.healthScore)}>
                          {fmt(w.healthScore, 1)}
                        </Badge>
                      </TableCell>

                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Badge variant="outline" className={sevTone("warning")}>
                            W {w.warningCount ?? 0}
                          </Badge>
                          <Badge variant="outline" className={sevTone("critical")}>
                            C {w.criticalCount ?? 0}
                          </Badge>
                        </div>
                      </TableCell>

                      <TableCell className="text-right">{w.casingPressurePsi ?? "—"}</TableCell>
                      <TableCell className="text-right">{fmt(w.h2sPct, 3)}</TableCell>
                      <TableCell className="text-right">{fmt(w.vibrationMmS, 2)}</TableCell>

                      <TableCell>
                        <Badge variant="outline">{w.regime || "unknown"}</Badge>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-6">
                      No data available.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </section>

        <Separator />

        {/* Findings */}
        <section className="space-y-3">
          <div className="text-base font-semibold">Key Findings</div>
          <div className="grid gap-3 md:grid-cols-2">
            {findings.map((f) => (
              <div key={f.title} className="rounded-md border p-3">
                <div className="font-medium">{f.title}</div>
                <ul className="mt-2 list-disc pl-5 text-sm space-y-1">
                  {f.items.map((it, i) => (
                    <li key={i}>{it}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="text-xs text-muted-foreground">
            Findings are computed from your report JSON (top wells + metrics). No hallucinations.
          </div>
        </section>

        <Separator />

        {/* Recommendations */}
        <section className="space-y-2">
          <div className="text-base font-semibold">Recommended Actions</div>
          <ol className="list-decimal pl-5 text-sm space-y-1">
            {recs.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ol>
        </section>

        <Separator />

        {/* Appendix / Raw JSON */}
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer font-medium">Appendix: Raw report JSON</summary>
          <pre className="mt-2 text-xs overflow-auto">{JSON.stringify(report, null, 2)}</pre>
        </details>
      </CardContent>
    </Card>
  );
}

"use client";

import * as React from "react";
import { Card, CardHeader, CardTitle, CardContent } from "../ui/card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Badge } from "../ui/badge";

function answerFromReport(question, report) {
  const q = question.toLowerCase();

  if (!report) {
    return "No report is loaded yet. Generate a report first.";
  }

  const { kpis, rankedWells } = report;

  // ---- Intent: summary ----
  if (q.includes("summary") || q.includes("overview")) {
    return `This report covers ${kpis.totalWellsOnline} wells. 
Average health is ${kpis.avgHealth}. 
${kpis.wellsWithCritical} wells have critical alerts and ${kpis.wellsWithWarnings} have warnings.`;
  }

  // ---- Intent: top risk ----
  if (q.includes("risk") || q.includes("danger")) {
    const top = rankedWells.slice(0, 3);
    return `Top risk wells are ${top
      .map(w => w.name || w.wellId)
      .join(", ")} due to low health and alerts.`;
  }

  // ---- Intent: gas ----
  if (q.includes("gas") || q.includes("h2s")) {
    const gasWells = rankedWells.filter(
      w => w.h2sPct !== null && w.h2sPct > 0.01
    );
    if (!gasWells.length) return "No significant gas issues detected.";

    return `Gas-related concerns detected in wells: ${gasWells
      .slice(0, 3)
      .map(w => `${w.name || w.wellId} (H2S ${w.h2sPct})`)
      .join(", ")}`;
  }

  // ---- Intent: specific well ----
  const match = rankedWells.find(w =>
    q.includes((w.name || "").toLowerCase()) ||
    q.includes((w.wellId || "").toLowerCase())
  );

  if (match) {
    return `${match.name || match.wellId} has health ${match.healthScore}, 
${match.alertsCount} alerts, casing pressure ${match.casingPressurePsi ?? "N/A"} psi, 
and vibration ${match.vibrationMmS ?? "N/A"} mm/s.`;
  }

  // ---- Intent: action ----
  if (q.includes("action") || q.includes("do")) {
    return "Recommended action: Inspect top risk wells, review gas sensor trends, and verify pump vibration for abnormal increases.";
  }

  return "I can answer questions about risk, gas issues, summaries, or specific wells.";
}

export default function AskReportChat({ report }) {
  const [messages, setMessages] = React.useState([
    {
      role: "assistant",
      text: "Ask me about this report. I answer only from the generated data."
    }
  ]);

  const [input, setInput] = React.useState("");

  function send() {
    if (!input.trim()) return;

    const userMsg = { role: "user", text: input };
    const reply = answerFromReport(input, report);

    setMessages(prev => [
      ...prev,
      userMsg,
      { role: "assistant", text: reply }
    ]);

    setInput("");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ask the Report</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="h-64 overflow-y-auto border rounded-md p-3 space-y-2">
          {messages.map((m, i) => (
            <div
              key={i}
              className={`text-sm ${
                m.role === "assistant" ? "text-muted-foreground" : ""
              }`}
            >
              <Badge variant="outline" className="mr-2">
                {m.role}
              </Badge>
              {m.text}
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <Input
            placeholder="Ask about risk, gas, summary, actions…"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === "Enter" && send()}
          />
          <Button onClick={send}>Send</Button>
        </div>
      </CardContent>
    </Card>
  );
}

"use client";

import * as React from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { useIsMobile } from "@/hooks/use-mobile";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

// How many points to keep per well (1 sample/sec => 600 = 10 minutes)
const MAX_POINTS = 600;

const METRICS = [
  { key: "health", label: "Health Score" },
  { key: "casing", label: "Casing Pressure (psi)" },
  { key: "tubing", label: "Tubing Pressure (psi)" },
  { key: "temp", label: "Wellhead Temp (°C)" },
  { key: "flow", label: "Flow Rate (BPD)" },
  { key: "vib", label: "Vibration (mm/s)" },
  { key: "h2s", label: "H2S (%)" },
  { key: "co2", label: "CO2 (%)" },
  { key: "ch4", label: "CH4 (%)" },
  { key: "latency", label: "Latency (ms)" },
  { key: "loss", label: "Packet Loss (%)" },
  { key: "gas", label: "Gas Composition (stacked)" },
];

// Helps safely read nested values from your enriched point
function toPoint(p) {
  const ts = p?.timestamp ? new Date(p.timestamp).getTime() : Date.now();
  return {
    ts,
    health: p?.device?.healthScore ?? null,
    casing: p?.sensors?.casingPressurePsi ?? null,
    tubing: p?.sensors?.tubingPressurePsi ?? null,
    temp: p?.sensors?.wellheadTempC ?? null,
    flow: p?.sensors?.flowRateBpd ?? null,
    vib: p?.sensors?.pump?.vibrationMmS ?? null,
    h2s: p?.sensors?.gas?.H2S ?? null,
    co2: p?.sensors?.gas?.CO2 ?? null,
    ch4: p?.sensors?.gas?.CH4 ?? null,
    n2: p?.sensors?.gas?.N2 ?? null,
    latency: p?.sensors?.comms?.latencyMs ?? null,
    loss: p?.sensors?.comms?.packetLossPct ?? null,
  };
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour12: false });
}

export default function WellMetricChart() {
  const isMobile = useIsMobile();

  const [timeRange, setTimeRange] = React.useState(isMobile ? "2m" : "10m");
  const [metric, setMetric] = React.useState("h2s");
  const [selectedWellId, setSelectedWellId] = React.useState("");
  const [wellOptions, setWellOptions] = React.useState([]);
  const [, forceRender] = React.useState(0);

  // Store time-series without causing re-render per point
  const seriesByWellRef = React.useRef(new Map());

  React.useEffect(() => {
    if (isMobile) setTimeRange("2m");
  }, [isMobile]);

  React.useEffect(() => {
    let es;

    function connect() {
      es = new EventSource("http://localhost:5000/api/stream");

      es.addEventListener("samples", (e) => {
        let batch;
        try {
          batch = JSON.parse(e.data);
        } catch {
          return;
        }
        if (!Array.isArray(batch)) return;

        // Build well list once it appears
        const options = batch
          .map((p) => ({
            wellId: p?.well?.wellId,
            name: p?.well?.name || p?.well?.wellId,
          }))
          .filter((x) => x.wellId);

        if (options.length) {
          setWellOptions(options);
          setSelectedWellId((prev) => prev || options[0].wellId);
        }

        // Append one point per well into its ring buffer
        for (const p of batch) {
          const wid = p?.well?.wellId;
          if (!wid) continue;

          const mp = toPoint(p);
          const arr = seriesByWellRef.current.get(wid) || [];
          arr.push(mp);
          while (arr.length > MAX_POINTS) arr.shift();
          seriesByWellRef.current.set(wid, arr);
        }

        // Trigger a lightweight render (not storing all points in React state)
        forceRender((x) => x + 1);
      });

      es.onerror = () => {
        es?.close();
        setTimeout(connect, 1000);
      };
    }

    connect();
    return () => es?.close();
  }, []);

  const minutes =
    timeRange === "10m" ? 10 : timeRange === "5m" ? 5 : timeRange === "2m" ? 2 : 1;

  const rawSeries = seriesByWellRef.current.get(selectedWellId) || [];
  const cutoff = Date.now() - minutes * 60 * 1000;

  // Filter for time range and format for recharts
  const data = rawSeries
    .filter((p) => p.ts >= cutoff)
    .map((p) => ({
      ...p,
      timeLabel: formatTime(p.ts),
    }));

  // Chart config (shadcn ChartContainer needs labels; colors come from CSS vars)
  const chartConfig = React.useMemo(() => {
    if (metric === "gas") {
      return {
        CH4: { label: "CH4", color: "var(--primary)" },
        CO2: { label: "CO2", color: "var(--primary)" },
        N2: { label: "N2", color: "var(--primary)" },
        H2S: { label: "H2S", color: "var(--primary)" },
      };
    }
    const label = METRICS.find((m) => m.key === metric)?.label || "Metric";
    return { value: { label, color: "var(--primary)" } };
  }, [metric]);

  const title =
    metric === "gas"
      ? "Gas Composition"
      : METRICS.find((m) => m.key === metric)?.label || "Well Metric";

  const wellName =
    wellOptions.find((w) => w.wellId === selectedWellId)?.name || selectedWellId || "—";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>
          {wellName} • Live from analytics SSE (last {minutes} min)
        </CardDescription>

        <CardAction className="flex gap-2">
          {/* Well selector */}
          <Select value={selectedWellId} onValueChange={setSelectedWellId}>
            <SelectTrigger className="w-44" size="sm">
              <SelectValue placeholder="Select well" />
            </SelectTrigger>
            <SelectContent>
              {wellOptions.map((w) => (
                <SelectItem key={w.wellId} value={w.wellId}>
                  {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Metric selector */}
          <Select value={metric} onValueChange={setMetric}>
            <SelectTrigger className="w-44" size="sm">
              <SelectValue placeholder="Select metric" />
            </SelectTrigger>
            <SelectContent>
              {METRICS.map((m) => (
                <SelectItem key={m.key} value={m.key}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Time range */}
          <ToggleGroup
            type="single"
            value={timeRange}
            onValueChange={(v) => v && setTimeRange(v)}
            variant="outline"
            className="hidden @[767px]/card:flex"
          >
            <ToggleGroupItem value="10m">10m</ToggleGroupItem>
            <ToggleGroupItem value="5m">5m</ToggleGroupItem>
            <ToggleGroupItem value="2m">2m</ToggleGroupItem>
            <ToggleGroupItem value="1m">1m</ToggleGroupItem>
          </ToggleGroup>
        </CardAction>
      </CardHeader>

      <CardContent className="px-2 pt-4 sm:px-6 sm:pt-6">
        <ChartContainer config={chartConfig} className="h-72 w-full">
          <AreaChart data={data}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="timeLabel"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={24}
            />
            <YAxis tickLine={false} axisLine={false} tickMargin={8} width={40} />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  labelFormatter={(value, payload) => {
                    const ts = payload?.[0]?.payload?.ts;
                    return ts ? new Date(ts).toLocaleString() : value;
                  }}
                  indicator="dot"
                />
              }
            />

            {metric === "gas" ? (
              <>
                {/* stacked areas */}
                <Area
                  dataKey="ch4"
                  type="natural"
                  fill="var(--primary)"
                  fillOpacity={0.18}
                  stroke="var(--primary)"
                  stackId="gas"
                  name="CH4"
                />
                <Area
                  dataKey="co2"
                  type="natural"
                  fill="var(--primary)"
                  fillOpacity={0.14}
                  stroke="var(--primary)"
                  stackId="gas"
                  name="CO2"
                />
                <Area
                  dataKey="n2"
                  type="natural"
                  fill="var(--primary)"
                  fillOpacity={0.10}
                  stroke="var(--primary)"
                  stackId="gas"
                  name="N2"
                />
                <Area
                  dataKey="h2s"
                  type="natural"
                  fill="var(--primary)"
                  fillOpacity={0.22}
                  stroke="var(--primary)"
                  stackId="gas"
                  name="H2S"
                />
              </>
            ) : (
              <Area
                dataKey={metric}
                type="natural"
                fill="var(--primary)"
                fillOpacity={0.22}
                stroke="var(--primary)"
                name={title}
              />
            )}
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

// ---------- small UI helpers ----------
function healthBadge(score) {
  // thresholds you can tune
  if (score >= 85) return "bg-green-500/15 text-green-600 border-green-500/30";
  if (score >= 70) return "bg-yellow-500/15 text-yellow-700 border-yellow-500/30";
  return "bg-red-500/15 text-red-600 border-red-500/30";
}

function regimeBadge(regime) {
  const r = (regime || "unknown").toLowerCase();

  if (r === "normal") return "bg-green-500/10 text-green-600 border-green-500/25";
  if (r === "unstable") return "bg-red-500/10 text-red-600 border-red-500/25";
  if (r === "maintenance") return "bg-blue-500/10 text-blue-600 border-blue-500/25";
  if (r === "comms_issue") return "bg-orange-500/10 text-orange-600 border-orange-500/25";

  return "bg-muted text-muted-foreground";
}

function formatNum(v, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(digits);
}

export default function WellsTable() {
  const [rows, setRows] = React.useState([]);
  const [loading, setLoading] = React.useState(true);

  // Fetch latest enriched state (1 row per well)
React.useEffect(() => {
  let es;

  function connect() {
    es = new EventSource("http://localhost:5000/api/stream");

    es.addEventListener("hello", (e) => {
      // optional: handshake message
      // console.log("SSE hello:", e.data);
    });

    es.addEventListener("samples", (e) => {
      try {
        const batch = JSON.parse(e.data);
        // batch = latest state for all wells
        setRows(Array.isArray(batch) ? batch : []);
        setLoading(false);
      } catch (err) {
        console.error("Bad SSE JSON:", err);
      }
    });

    es.addEventListener("hello", () => setLoading(false));

    es.onerror = () => {
      console.log("SSE error, reconnecting...");
  setLoading(true); // ✅ optional but good UX
  es.close();
  setTimeout(connect, 1000);
    };
  }

  connect();

  return () => {
    if (es) es.close();
  };
}, []);


  const columns = React.useMemo(
    () => [
      // Well name + type
      {
        id: "well",
        header: "Well",
        cell: ({ row }) => {
          const w = row.original?.well;
          return (
            <div className="flex flex-col">
              <div className="font-medium">{w?.name || w?.wellId || "—"}</div>
              <div className="text-muted-foreground text-xs">
                {w?.type || "—"}
              </div>
            </div>
          );
        },
      },

      // Health score (color)
      {
        id: "health",
        header: "Health",
        cell: ({ row }) => {
          const score = row.original?.device?.healthScore ?? 0;
          return (
            <Badge
              variant="outline"
              className={`${healthBadge(score)} justify-center min-w-[70px]`}
            >
              {formatNum(score, 1)}
            </Badge>
          );
        },
      },

      // Regime
      {
        id: "regime",
        header: "Regime",
        cell: ({ row }) => {
          const regime = row.original?.device?.regime || "unknown";
          return (
            <Badge variant="outline" className={regimeBadge(regime)}>
              {regime}
            </Badge>
          );
        },
      },

      // Key metrics: casing pressure, H2S, vibration
      {
        id: "metrics",
        header: "Key Metrics",
        cell: ({ row }) => {
          const s = row.original?.sensors;
          const casing = s?.casingPressurePsi;
          const h2s = s?.gas?.H2S;
          const vib = s?.pump?.vibrationMmS;

          return (
            <div className="text-sm leading-5">
              <div>
                <span className="text-muted-foreground">Casing:</span>{" "}
                {formatNum(casing, 0)} <span className="text-muted-foreground">psi</span>
              </div>
              <div>
                <span className="text-muted-foreground">H2S:</span>{" "}
                {formatNum(h2s, 3)} <span className="text-muted-foreground">%</span>
              </div>
              <div>
                <span className="text-muted-foreground">Vib:</span>{" "}
                {formatNum(vib, 2)} <span className="text-muted-foreground">mm/s</span>
              </div>
            </div>
          );
        },
      },

      // Active alerts count
      {
        id: "alerts",
        header: "Alerts",
        cell: ({ row }) => {
          const count = row.original?.alerts?.length ?? 0;

          const cls =
            count === 0
              ? "bg-green-500/10 text-green-600 border-green-500/25"
              : count <= 2
              ? "bg-yellow-500/10 text-yellow-700 border-yellow-500/25"
              : "bg-red-500/10 text-red-600 border-red-500/25";

          return (
            <Badge variant="outline" className={`${cls} justify-center min-w-[60px]`}>
              {count}
            </Badge>
          );
        },
      },
    ],
    []
  );

  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className="rounded-lg border overflow-hidden">
      <Table>
        <TableHeader className="bg-muted">
          {table.getHeaderGroups().map((hg) => (
            <TableRow key={hg.id}>
              {hg.headers.map((h) => (
                <TableHead key={h.id}>
                  {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>

        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center">
                Loading wells…
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length ? (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center">
                No wells data yet.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

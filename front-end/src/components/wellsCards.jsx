import * as React from "react";
import { IconTrendingUp, IconTrendingDown } from "@tabler/icons-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function SectionCards() {
  const [stats, setStats] = React.useState({
    total: 0,
    online: 0,
    warning: 0,
    critical: 0,
    avgHealth: 0,
    lastSample: "—",
  });

  React.useEffect(() => {
    const es = new EventSource("http://localhost:5000/api/stream");

    es.addEventListener("samples", (e) => {
      const wells = JSON.parse(e.data);
      if (!Array.isArray(wells) || wells.length === 0) return;

      const total = wells.length;
      const onlineWells = wells.filter(w => w.device?.online);
      const online = onlineWells.length;

      const warning = wells.filter(w =>
        w.alerts?.some(a => a.severity === "warning")
      ).length;

      const critical = wells.filter(w =>
        w.alerts?.some(a => a.severity === "critical")
      ).length;

      const avgHealth =
        online > 0
          ? (
              onlineWells.reduce(
                (s, w) => s + (w.device?.healthScore ?? 0),
                0
              ) / online
            ).toFixed(1)
          : 0;

      const lastTs = wells
        .map(w => new Date(w.timestamp).getTime())
        .filter(Boolean)
        .sort((a, b) => b - a)[0];

      setStats({
        total,
        online,
        warning,
        critical,
        avgHealth,
        lastSample: lastTs
          ? new Date(lastTs).toLocaleTimeString()
          : "—",
      });
    });

    return () => es.close();
  }, []);

  return (
    <div className="grid grid-cols-1 gap-4 px-4 lg:grid-cols-4 lg:px-6">
      {/* Total wells online */}
      <Card>
        <CardHeader>
          <CardDescription>Total Wells Online</CardDescription>
          <CardTitle className="text-3xl">
            {stats.online}/{stats.total}
          </CardTitle>
        </CardHeader>
      </Card>

      {/* Wells with alerts */}
      <Card>
        <CardHeader>
          <CardDescription>Wells with Alerts</CardDescription>
          <CardTitle className="text-3xl">
            {stats.warning} W | {stats.critical} C
          </CardTitle>
        </CardHeader>
      </Card>

      {/* Avg health */}
      <Card>
        <CardHeader>
          <CardDescription>Avg Health Score</CardDescription>
          <CardTitle className="text-3xl">
            {stats.avgHealth}%
          </CardTitle>
        </CardHeader>
      </Card>

      {/* Last sample */}
      <Card>
        <CardHeader>
          <CardDescription>Last Sample Received</CardDescription>
          <CardTitle className="text-3xl">
            {stats.lastSample}
          </CardTitle>
        </CardHeader>
      </Card>
    </div>
  );
}

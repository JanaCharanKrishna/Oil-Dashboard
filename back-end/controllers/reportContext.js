import { latestByWell, alertLog } from "./mem_control.js";

export function buildContext({ wellId } = {}) {
  const wells = Array.from(latestByWell.values());

  const targetWells = wellId
    ? wells.filter(w => w.well.wellId === wellId)
    : wells;

  const worstHealth = [...targetWells]
    .sort((a, b) => a.device.healthScore - b.device.healthScore)
    .slice(0, 3)
    .map(w => ({
      well: w.well.wellId,
      health: w.device.healthScore,
      regime: w.device.regime,
    }));

  const activeAlerts = alertLog.slice(0, 10).map(a => ({
    well: a.wellId,
    severity: a.severity,
    code: a.code,
  }));

  return `
LIVE WELL CONTEXT
-----------------
Worst Health Wells:
${JSON.stringify(worstHealth, null, 2)}

Recent Alerts:
${JSON.stringify(activeAlerts, null, 2)}
`;
}

import { EventEmitter } from "events";

const HISTORY_POINTS = 300;
const ALERT_HISTORY = 500;

export const latestByWell = new Map();
export const historyByWell = new Map();
export let alertLog = [];

export const bus = new EventEmitter();

export function pushHistory(wellId, point) {
  const arr = historyByWell.get(wellId) || [];
  arr.push(point);
  while (arr.length > HISTORY_POINTS) arr.shift();
  historyByWell.set(wellId, arr);
}

export function logAlert(alert) {
  alertLog.unshift(alert);
  if (alertLog.length > ALERT_HISTORY) alertLog.pop();
}

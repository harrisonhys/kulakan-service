// Asia/Jakarta is fixed at UTC+7 with no DST (MVP only supports this zone).
const OFFSET = 7 * 3600;

export const toSec = (ms: number) => Math.floor(ms / 1000);
export const iso = (sec: number) => new Date(sec * 1000).toISOString();

export function localDate(sec: number): string {
  return new Date((sec + OFFSET) * 1000).toISOString().slice(0, 10);
}
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
export function isValidMonth(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}
/** Epoch seconds of 00:00 Asia/Jakarta on the given YYYY-MM-DD. */
export function dayStart(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 1000 - OFFSET;
}
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
export function monthRange(month: string): { first: string; last: string; nextFirst: string } {
  const first = `${month}-01`;
  const d = new Date(`${first}T00:00:00Z`);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return { first, last: addDays(next, -1), nextFirst: next };
}
/** SQL expression turning an epoch-seconds column into Jakarta local YYYY-MM-DD. */
export const localDateSql = (col: string) => `date(${col} + ${OFFSET}, 'unixepoch')`;

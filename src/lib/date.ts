/**
 * Pure UTC calendar date helpers (YYYY-MM-DD) for lease terms, proration,
 * due dates, and scheduler evaluations without timezone drift.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentYearMonth(): string {
  return todayIsoDate().slice(0, 7);
}

export function parseIsoDateUTC(isoDate: string): Date {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const d = parseIsoDateUTC(isoDate);
  d.setUTCDate(d.getUTCDate() + days);
  return formatIsoDateUTC(d);
}

export function addMonthsIso(isoDate: string, months: number): string {
  const d = parseIsoDateUTC(isoDate);
  const targetDay = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const maxDay = daysInMonthUTC(d.getUTCFullYear(), d.getUTCMonth());
  d.setUTCDate(Math.min(targetDay, maxDay));
  return formatIsoDateUTC(d);
}

export function daysInMonthUTC(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function diffDaysInclusive(startIso: string, endIso: string): number {
  const a = parseIsoDateUTC(startIso).getTime();
  const b = parseIsoDateUTC(endIso).getTime();
  return Math.floor((b - a) / DAY_MS) + 1;
}

export function diffDaysBetween(fromIso: string, toIso: string): number {
  const a = parseIsoDateUTC(fromIso).getTime();
  const b = parseIsoDateUTC(toIso).getTime();
  return Math.floor((b - a) / DAY_MS);
}

export function clampDayInMonth(year: number, monthIndex0: number, day: number): string {
  const max = daysInMonthUTC(year, monthIndex0);
  const clamped = Math.max(1, Math.min(day, max));
  return formatIsoDateUTC(new Date(Date.UTC(year, monthIndex0, clamped)));
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const d = parseIsoDateUTC(value);
  return formatIsoDateUTC(d) === value;
}

export function datesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string
): boolean {
  return startA <= endB && endA >= startB;
}

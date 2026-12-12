import type { DurationHours, Car } from '../types'

export const DURATION_OPTIONS: { value: DurationHours; label: string; hours: number }[] = [
  { value: 4, label: '4 jam', hours: 4 },
  { value: 6, label: '6 jam', hours: 6 },
  { value: 8, label: '8 jam', hours: 8 },
  { value: 10, label: '10 jam', hours: 10 },
  { value: 24, label: '1 hari', hours: 24 },
]

export function durationLabel(hours: number) {
  return hours === 24 ? '1 hari (24 jam)' : `${hours} jam`
}

export function getRateForDuration(car: Pick<Car, 'rate_4h'|'rate_6h'|'rate_8h'|'rate_10h'|'rate_24h'|'flat_rate_12h'>, hours: number): number {
  const map: Record<number, number | null | undefined> = {
    4: (car as any).rate_4h,
    6: (car as any).rate_6h,
    8: (car as any).rate_8h,
    10: (car as any).rate_10h,
    12: (car as any).flat_rate_12h,
    24: (car as any).rate_24h,
  }
  const v = map[hours]
  if (typeof v === 'number' && !Number.isNaN(v)) return Number(v)
  const legacy = Number((car as any).flat_rate_12h || 0)
  if (!legacy) return 0
  if (hours === 24) return Math.round(legacy * 1.8)
  if (hours === 10) return Math.round(legacy * 0.9)
  if (hours === 8) return Math.round(legacy * 0.75)
  if (hours === 6) return Math.round(legacy * 0.6)
  if (hours === 4) return Math.round(legacy * 0.45)
  if (hours === 12) return legacy
  return legacy
}

export const formatIDR = (n: number) =>
  new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);

export const pad2 = (n: number) => String(n).padStart(2, '0');

export const toDateStr = (d: Date) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Build a Date from YYYY-MM-DD and HH:MM in local time */
export function buildStartAt(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

export function calcSessionTimes(dateStr: string, pickupTime: string, durationHours: number) {
  const start_at = buildStartAt(dateStr, pickupTime);
  const end_at = addHours(start_at, durationHours);
  const buffer_end_at = addHours(end_at, 1); // end + 1h buffer
  return { start_at, end_at, buffer_end_at };
}

export function formatTime(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateLong(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
}
export function formatDateShort(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });
}
export function formatDateDay(dateStr: string) {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('id-ID', { weekday: 'short' });
}

export function isNextDay(start: Date, end: Date) {
  return end.getDate() !== start.getDate() || end.getMonth() !== start.getMonth() || end.getFullYear() !== start.getFullYear();
}

export function makeBookingCode() {
  const now = new Date();
  const ymd = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `RWC-${ymd}-${rand}`;
}

/** Overlap rule: new_start < existing_buffer_end AND new_buffer_end > existing_start */
export function overlaps(aStart: Date, aBufferEnd: Date, bStart: Date, bBufferEnd: Date) {
  return aStart < bBufferEnd && aBufferEnd > bStart;
}

export function minutesBetween(a: Date, b: Date) {
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
}

export function formatDurationMinutes(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m} menit`;
  if (m === 0) return `${h} jam`;
  return `${h} jam ${m} menit`;
}

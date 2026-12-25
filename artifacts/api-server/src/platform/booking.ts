// رزرو آنلاین نوبت: تنظیمات مطب (در app_settings همان مطب) و محاسبهٔ زمان‌های آزاد.
import { and, eq, gte, lt, notInArray } from "drizzle-orm";
import { appointmentsTable, db, servicesTable } from "@workspace/db";
import { getSetting, setSetting } from "../lib/backup-service";
import { tehranInstant, tehranParts } from "../lib/tehran-time";

export const BOOKING_KEY = "online_booking";

export interface BookingSettings {
  enabled: boolean;
  /** خدماتی که بیمار می‌تواند انتخاب کند */
  serviceIds: number[];
  /** روزهای کاری با شمارهٔ روز هفتهٔ میلادی (۰ = یکشنبه … ۶ = شنبه) */
  days: number[];
  start: string;
  end: string;
  /** فاصلهٔ زمان‌های پیشنهادی (دقیقه) */
  slotMinutes: number;
  /** چند نوبت هم‌زمان (مثلاً تعداد اتاق/پرسنل) */
  capacity: number;
  /** تا چند روز آینده قابل رزرو است */
  daysAhead: number;
  /** حداقل فاصله تا نوبت (ساعت) */
  minNoticeHours: number;
  /** متن کوتاه بالای صفحه */
  message: string;
  /** روزهای تعطیل خاص (YYYY-MM-DD) */
  closedDates: string[];
}

export const DEFAULT_BOOKING: BookingSettings = {
  enabled: false,
  serviceIds: [],
  days: [6, 0, 1, 2, 3], // شنبه تا چهارشنبه
  start: "10:00",
  end: "19:00",
  slotMinutes: 30,
  capacity: 1,
  daysAhead: 14,
  minNoticeHours: 2,
  message: "",
  closedDates: [],
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export function normalizeBooking(raw: unknown): BookingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = Array.isArray(r.serviceIds) ? r.serviceIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  const days = Array.isArray(r.days) ? r.days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : DEFAULT_BOOKING.days;
  const start = typeof r.start === "string" && TIME.test(r.start) ? r.start : DEFAULT_BOOKING.start;
  let end = typeof r.end === "string" && TIME.test(r.end) ? r.end : DEFAULT_BOOKING.end;
  if (minutes(end) <= minutes(start)) end = DEFAULT_BOOKING.end > start ? DEFAULT_BOOKING.end : "23:59";
  return {
    enabled: Boolean(r.enabled),
    serviceIds: [...new Set(ids)].slice(0, 100),
    days: [...new Set(days)].sort(),
    start,
    end,
    slotMinutes: [10, 15, 20, 30, 45, 60, 90, 120].includes(Number(r.slotMinutes)) ? Number(r.slotMinutes) : DEFAULT_BOOKING.slotMinutes,
    capacity: clamp(r.capacity, 1, 20, 1),
    daysAhead: clamp(r.daysAhead, 1, 60, 14),
    minNoticeHours: clamp(r.minNoticeHours, 0, 72, 2),
    message: typeof r.message === "string" ? r.message.trim().slice(0, 300) : "",
    closedDates: Array.isArray(r.closedDates) ? [...new Set(r.closedDates.filter((d): d is string => typeof d === "string" && DATE.test(d)))].slice(0, 100) : [],
  };
}

export async function getBooking(): Promise<BookingSettings> {
  const raw = await getSetting(BOOKING_KEY);
  try {
    return normalizeBooking(raw ? JSON.parse(raw) : {});
  } catch {
    return { ...DEFAULT_BOOKING };
  }
}

export async function saveBooking(raw: unknown): Promise<BookingSettings> {
  const s = normalizeBooking(raw);
  await setSetting(BOOKING_KEY, JSON.stringify(s));
  return s;
}

export async function bookableServices(s: BookingSettings) {
  if (!s.serviceIds.length) return [];
  const rows = await db
    .select({ id: servicesTable.id, name: servicesTable.name, price: servicesTable.price, durationMinutes: servicesTable.durationMinutes, isActive: servicesTable.isActive, category: servicesTable.category })
    .from(servicesTable)
    .all();
  const byId = new Map(rows.map((r) => [r.id, r]));
  return s.serviceIds.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => Boolean(r && r.isActive));
}

/** روزهای قابل رزرو از امروز (تاریخ میلادی تهران) */
export function bookableDates(s: BookingSettings, nowMs = Date.now()): string[] {
  const p = tehranParts(nowMs);
  const out: string[] = [];
  for (let i = 0; i <= s.daysAhead; i++) {
    const t = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    const iso = t.toISOString().slice(0, 10);
    if (s.days.includes(t.getUTCDay()) && !s.closedDates.includes(iso)) out.push(iso);
  }
  return out;
}

const BUSY_EXCLUDED = ["cancelled", "no_show"];

/** زمان‌های آزاد یک روز برای یک خدمت («HH:MM») */
export async function freeSlots(s: BookingSettings, service: { durationMinutes: number | null }, date: string, nowMs = Date.now()): Promise<string[]> {
  if (!DATE.test(date) || !bookableDates(s, nowMs).includes(date)) return [];
  const [y, m, d] = date.split("-").map(Number);
  const dayStart = tehranInstant(y, m, d);
  const dur = Math.max(5, service.durationMinutes || s.slotMinutes);
  const appts = await db
    .select({ at: appointmentsTable.scheduledAt, dur: servicesTable.durationMinutes })
    .from(appointmentsTable)
    .leftJoin(servicesTable, eq(servicesTable.id, appointmentsTable.serviceId))
    .where(and(gte(appointmentsTable.scheduledAt, dayStart - 6 * 3600_000), lt(appointmentsTable.scheduledAt, dayStart + 30 * 3600_000), notInArray(appointmentsTable.status, BUSY_EXCLUDED)))
    .all();
  const busy = appts.map((a) => ({ from: a.at, to: a.at + Math.max(5, a.dur || s.slotMinutes) * 60_000 }));
  const earliest = nowMs + s.minNoticeHours * 3600_000;
  const out: string[] = [];
  for (let t = minutes(s.start); t + dur <= minutes(s.end); t += s.slotMinutes) {
    const from = dayStart + t * 60_000;
    const to = from + dur * 60_000;
    if (from < earliest) continue;
    const overlapping = busy.filter((b) => b.from < to && b.to > from).length;
    if (overlapping < s.capacity) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
  }
  return out;
}

export function slotInstant(date: string, time: string): number | null {
  if (!DATE.test(date) || !TIME.test(time)) return null;
  const [y, m, d] = date.split("-").map(Number);
  return tehranInstant(y, m, d) + minutes(time) * 60_000;
}

import { gregorianToJalali } from "./shamsi";
import { SHAMSI_MONTHS, tehranInstant, tehranParts } from "./tehran-time";

const iso = (t: Date) => t.toISOString().slice(0, 10);

/** «1405/10» → اولین و آخرین روز میلادی آن ماه شمسی، و بازهٔ زمانی (میلی‌ثانیه، وقت تهران) */
export function shamsiMonthRange(month: string): { firstISO: string; lastISO: string; startMs: number; endMs: number } | null {
  const m = /^(\d{4})\/(\d{1,2})$/.exec(month.trim());
  if (!m) return null;
  const jy = Number(m[1]);
  const jm = Number(m[2]);
  if (jm < 1 || jm > 12 || jy < 1300 || jy > 1500) return null;
  // از حدود آغاز ماه چند روز عقب‌تر شروع می‌کنیم و روزبه‌روز جلو می‌رویم
  const approx = Date.UTC(jy + 621, 2, 21) + ((jm - 1) * 30.5 - 8) * 86400_000;
  let first: Date | null = null;
  let last: Date | null = null;
  for (let i = 0; i < 60; i++) {
    const t = new Date(approx + i * 86400_000);
    const [y, mm] = gregorianToJalali(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
    if (y === jy && mm === jm) {
      if (!first) first = t;
      last = t;
    } else if (first) break;
  }
  if (!first || !last) return null;
  const startMs = tehranInstant(first.getUTCFullYear(), first.getUTCMonth() + 1, first.getUTCDate());
  const endMs = tehranInstant(last.getUTCFullYear(), last.getUTCMonth() + 1, last.getUTCDate()) + 86400_000;
  return { firstISO: iso(first), lastISO: iso(last), startMs, endMs };
}

/** «1405/10» → «دی ۱۴۰۵» */
export function shamsiMonthLabel(month: string): string {
  const [y, m] = month.split("/").map(Number);
  return `${SHAMSI_MONTHS[m - 1] ?? ""} ${String(y).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)])}`;
}

/** ماه شمسی جاری به وقت تهران: «1405/10» */
export function currentShamsiMonth(nowMs = Date.now()): string {
  const p = tehranParts(nowMs);
  const [jy, jm] = gregorianToJalali(p.y, p.m, p.d);
  return `${jy}/${String(jm).padStart(2, "0")}`;
}

/** امروز (میلادی، وقت تهران) و ساعت «HH:MM» */
export function tehranTodayAndTime(nowMs = Date.now()): { date: string; time: string } {
  const p = tehranParts(nowMs);
  return {
    date: `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`,
    time: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
  };
}

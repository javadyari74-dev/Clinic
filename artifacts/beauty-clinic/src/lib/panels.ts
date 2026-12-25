// ابزارهای مشترک پنل‌های حضور و غیاب، مشتریان بالقوه و پیامک هدفمند.
export const SHAMSI_MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
export const faDigits = (v: string | number) => String(v).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
export const latinDigits = (s: string) => s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/** «1405/10» → «دی ۱۴۰۵» */
export function monthLabel(month: string): string {
  const [y, m] = month.split("/").map(Number);
  return `${SHAMSI_MONTHS[m - 1] ?? ""} ${faDigits(y)}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("/").map(Number);
  const i = y * 12 + (m - 1) + delta;
  return `${Math.floor(i / 12)}/${String((i % 12) + 1).padStart(2, "0")}`;
}

/** تاریخ میلادی «YYYY-MM-DD» → «پنجشنبه ۴ دی» */
export function dayTitle(iso: string, withYear = false): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", { weekday: "long", day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(d);
}

export function shiftDay(iso: string, delta: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export const minutesText = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${faDigits(h)} ساعت و ${faDigits(m)} دقیقه` : h ? `${faDigits(h)} ساعت` : `${faDigits(m)} دقیقه`;
};

// Plan length: stored in days on the server, written and shown in months
// when it is a whole number of months (1 month = 365/12 days, so 12 months = 365).
import { toPersianDigits } from "./format";

export const daysFromMonths = (months: number): number => Math.round((months * 365) / 12);

/** The whole number of months these days stand for, or null (e.g. a 7-day trial). */
export function monthsFromDays(days: number): number | null {
  const m = Math.round((days * 12) / 365);
  return m >= 1 && Math.abs(daysFromMonths(m) - days) <= 3 ? m : null;
}

/** «ماهانه»، «۷ ماهه»، «سالانه»، «۲ ساله» or «۱۰ روزه» */
export function periodLabel(days: number): string {
  const m = monthsFromDays(days);
  if (m === null) return `${toPersianDigits(days)} روزه`;
  if (m === 1) return "ماهانه";
  if (m === 12) return "سالانه";
  if (m % 12 === 0) return `${toPersianDigits(m / 12)} ساله`;
  return `${toPersianDigits(m)} ماهه`;
}

/** «۷ ماه» or «۱۰ روز» */
export function periodLength(days: number): string {
  const m = monthsFromDays(days);
  return m === null ? `${toPersianDigits(days)} روز` : `${toPersianDigits(m)} ماه`;
}

/** Price per month for a plan longer than one month, else null. */
export function pricePerMonth(priceToman: number, days: number): number | null {
  if (priceToman <= 0 || days <= 31) return null;
  return Math.round(priceToman / (days / (365 / 12)) / 1000) * 1000;
}

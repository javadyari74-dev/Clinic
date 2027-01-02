import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, appSettingsTable, paymentsTable, scheduledSmsTable } from "@workspace/db";
import { DEPOSIT_NOTE } from "./payment-effects";
import { computeAccountingSummary, computePaymentProfit, type AccountingSummary } from "./accounting-summary";
import { logger } from "./logger";
import { shamsiMonthBounds, tehranTodayBounds } from "./tehran-period";
import { SHAMSI_MONTHS, shamsiDateText, tehranParts, tehranShamsi } from "./tehran-time";
import { claimScheduledSms, finishScheduledSms } from "./scheduled-sms";
import { clampHour, formatToman, toPersianDigits, getSmsSettings, normalizePhone, renderTemplate, sendSms, type SmsSettings, usesCentralSmsPanel, centralPatternCode } from "./sms";

// ─────────────────────────────────────────────────────────────────────────────
// گزارش مالی روزانهٔ مدیر: هر روز از ساعت تعیین‌شده (به وقت تهران) یک پیامک به
// شمارهٔ مدیر با درآمد و سود امروز و ماه جاری. عددها همان صفحهٔ حسابداری است
// (computeAccountingSummary): درآمد = پرداخت‌های نقدی مطب (لیزر جدا)، سود = سود خالص.
//
// - روزی یک‌بار (کلید owner_report:سال-ماه-روز شمسی)؛ اگر برنامه سر ساعت باز نباشد
//   با باز شدن برنامه در همان روز فرستاده می‌شود، روز بعد دیگر نه.
// - تنظیماتش جدا از تنظیمات عمومی پیامک و فقط برای مدیر است (اطلاعات مالی).
// ─────────────────────────────────────────────────────────────────────────────

export const OWNER_REPORT_KEYS = {
  enabled: "sms_enabled_owner_report",
  phone: "sms_owner_report_phone",
  hour: "sms_owner_report_hour",
  template: "sms_template_owner_report",
  bodyId: "sms_bodyid_owner_report",
  // پیامک بعد از هر پرداخت (خدمت انجام‌شده)
  perPaymentEnabled: "sms_enabled_owner_report_per_payment",
  perPaymentTemplate: "sms_template_owner_report_payment",
  perPaymentBodyId: "sms_bodyid_owner_report_payment",
} as const;

export const OWNER_REPORT_DEFAULT_HOUR = 21;
export const OWNER_REPORT_KIND = "owner_report";

// {لیزر}: اگر این ماه درآمد لیزر بوده، یک خط درآمد لیزر امروز و ماه؛ وگرنه خالی
export const DEFAULT_OWNER_REPORT_TEMPLATE =
  "گزارش مطب - {تاریخ}\n" +
  "درآمد امروز: {درآمد_امروز} تومان\n" +
  "سود امروز: {سود_امروز} تومان\n" +
  "درآمد {ماه}: {درآمد_ماه} تومان\n" +
  "سود {ماه}: {سود_ماه} تومان{لیزر}";

// پیامک بعد از هر پرداخت: این خدمت + جمع امروز و ماه تا همین لحظه
export const DEFAULT_OWNER_PAYMENT_TEMPLATE =
  "خدمت {خدمت} ({مراجع}) با مبلغ {مبلغ} تومان انجام شد، سود {سود_خدمت} تومان\n" +
  "درآمد امروز تا الان: {درآمد_امروز} تومان، سود: {سود_امروز} تومان\n" +
  "درآمد {ماه} تا الان: {درآمد_ماه} تومان، سود: {سود_ماه} تومان";

// حالت خدماتی (پترن): ملی‌پیامک متغیر متنی آزاد (مثل نام خدمت) را تأیید نمی‌کند، پس همهٔ
// متغیرهای پترن فقط عددند (زیان با علامت منفی، تاریخ به‌صورت ۱۴۰۵/۰۹/۱۰).
// پترن پیامک پرداخت: {0}=مبلغ {1}=سود خدمت {2}=درآمد امروز {3}=سود امروز {4}=درآمد ماه {5}=سود ماه
// پترن گزارش روزانه: {0}=تاریخ {1}=درآمد امروز {2}=سود امروز {3}=درآمد ماه {4}=سود ماه

/** مبلغ برای متغیر پترن: فقط رقم و جداکننده؛ زیان با «-» */
export function patternAmount(amount: number): string {
  const n = Math.round(amount);
  return n < 0 ? `-${formatToman(-n)}` : formatToman(n);
}

function totalsPatternArgs(f: OwnerReportFigures): string[] {
  return [
    patternAmount(f.today.revenue), patternAmount(f.today.netProfit),
    patternAmount(f.month.revenue), patternAmount(f.month.netProfit),
  ];
}

function numericShamsiDate(nowMs: number): string {
  const [jy, jm, jd] = tehranShamsi(nowMs);
  return toPersianDigits(`${jy}/${String(jm).padStart(2, "0")}/${String(jd).padStart(2, "0")}`);
}

export interface OwnerReportSettings {
  enabled: boolean;
  phone: string;
  hour: number;
  template: string;
  bodyId: string;
  perPaymentEnabled: boolean;
  perPaymentTemplate: string;
  perPaymentBodyId: string;
}

export async function getOwnerReportSettings(): Promise<OwnerReportSettings> {
  const rows = await db
    .select()
    .from(appSettingsTable)
    .where(inArray(appSettingsTable.key, Object.values(OWNER_REPORT_KEYS)));
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const template = map.get(OWNER_REPORT_KEYS.template);
  const perPaymentTemplate = map.get(OWNER_REPORT_KEYS.perPaymentTemplate);
  return {
    enabled: map.get(OWNER_REPORT_KEYS.enabled) === "true",
    phone: (map.get(OWNER_REPORT_KEYS.phone) ?? "").trim(),
    hour: clampHour(map.get(OWNER_REPORT_KEYS.hour), OWNER_REPORT_DEFAULT_HOUR),
    template: template && template.trim() ? template : DEFAULT_OWNER_REPORT_TEMPLATE,
    bodyId: (map.get(OWNER_REPORT_KEYS.bodyId) ?? "").trim(),
    perPaymentEnabled: map.get(OWNER_REPORT_KEYS.perPaymentEnabled) === "true",
    perPaymentTemplate: perPaymentTemplate && perPaymentTemplate.trim() ? perPaymentTemplate : DEFAULT_OWNER_PAYMENT_TEMPLATE,
    perPaymentBodyId: (map.get(OWNER_REPORT_KEYS.perPaymentBodyId) ?? "").trim(),
    ...(usesCentralSmsPanel()
      ? {
          bodyId: (await centralPatternCode(OWNER_REPORT_KEYS.bodyId)) ?? "",
          perPaymentBodyId: (await centralPatternCode(OWNER_REPORT_KEYS.perPaymentBodyId)) ?? "",
        }
      : {}),
  };
}

/** مبلغ برای پیامک؛ زیان به‌صورت «منفی ...» تا علامت منفی در متن راست‌به‌چپ گم نشود */
export function formatSignedToman(amount: number): string {
  const n = Math.round(amount);
  return n < 0 ? `منفی ${formatToman(-n)}` : formatToman(n);
}

export interface OwnerReportFigures {
  today: AccountingSummary;
  month: AccountingSummary;
}

export async function computeOwnerReportFigures(nowMs: number): Promise<OwnerReportFigures> {
  const d = tehranTodayBounds(nowMs);
  const m = shamsiMonthBounds(nowMs);
  const [today, month] = await Promise.all([
    computeAccountingSummary(d.start, d.end),
    computeAccountingSummary(m.start, m.end),
  ]);
  return { today, month };
}

export function ownerReportVars(f: OwnerReportFigures, nowMs: number): Record<string, string> {
  const [, jm] = tehranShamsi(nowMs);
  const laser = f.month.laserRevenue > 0
    ? `\nدرآمد لیزر امروز: ${formatToman(f.today.laserRevenue)} تومان، این ماه: ${formatToman(f.month.laserRevenue)} تومان`
    : "";
  return {
    "تاریخ": shamsiDateText(nowMs),
    "ماه": SHAMSI_MONTHS[jm - 1],
    "درآمد_امروز": formatToman(f.today.revenue),
    "سود_امروز": formatSignedToman(f.today.netProfit),
    "درآمد_ماه": formatToman(f.month.revenue),
    "سود_ماه": formatSignedToman(f.month.netProfit),
    "لیزر": laser,
  };
}

export async function buildOwnerReportText(
  settings: OwnerReportSettings,
  nowMs: number,
): Promise<{ text: string; vars: Record<string, string>; patternArgs: string[] }> {
  const figures = await computeOwnerReportFigures(nowMs);
  const vars = ownerReportVars(figures, nowMs);
  return {
    text: renderTemplate(settings.template, vars),
    vars,
    patternArgs: [numericShamsiDate(nowMs), ...totalsPatternArgs(figures)],
  };
}

async function sendOwnerReport(settings: OwnerReportSettings, sms: SmsSettings, nowMs: number) {
  const { text, patternArgs } = await buildOwnerReportText(settings, nowMs);
  const result = await sendSms({
    to: settings.phone,
    text,
    eventType: "owner_report",
    recipientName: "گزارش مدیر",
    pattern: sms.sendMode === "pattern"
      ? { bodyId: settings.bodyId, args: patternArgs }
      : undefined,
  });
  return { ...result, text };
}

/** ارسال دستی «همین الان» (برای امتحان یا گرفتن گزارش در هر ساعت)؛ سهمیهٔ روزانه را مصرف نمی‌کند */
export async function sendOwnerReportNow(sms: SmsSettings, nowMs = Date.now()) {
  const settings = await getOwnerReportSettings();
  if (!normalizePhone(settings.phone)) {
    return { ok: false, error: "ابتدا شمارهٔ موبایل خود را ذخیره کنید", text: "" };
  }
  return sendOwnerReport(settings, sms, nowMs);
}

export const ownerReportKey = (nowMs: number) => {
  const [jy, jm, jd] = tehranShamsi(nowMs);
  return `${OWNER_REPORT_KIND}:${jy}-${jm}-${jd}`;
};

/** یک دور زمان‌بندی: اگر روشن است و ساعتش رسیده و امروز هنوز ارسال نشده، می‌فرستد */
export async function runOwnerReport(sms: SmsSettings, nowMs: number): Promise<number> {
  const settings = await getOwnerReportSettings();
  if (!settings.enabled || !normalizePhone(settings.phone)) return 0;
  if (tehranParts(nowMs).hour < settings.hour) return 0;
  const key = ownerReportKey(nowMs);
  if (!(await claimScheduledSms(key, OWNER_REPORT_KIND, Math.floor(nowMs / 1000)))) return 0;
  const result = await sendOwnerReport(settings, sms, nowMs);
  await finishScheduledSms(key, result.ok);
  return result.ok ? 1 : 0;
}

/** زمان آخرین ارسال موفق خودکار (ثانیه) */
export async function lastOwnerReportSentAt(): Promise<number | null> {
  const row = await db
    .select({ at: scheduledSmsTable.lastAttemptAt })
    .from(scheduledSmsTable)
    .where(and(eq(scheduledSmsTable.kind, OWNER_REPORT_KIND), eq(scheduledSmsTable.status, "sent")))
    .orderBy(desc(scheduledSmsTable.lastAttemptAt))
    .limit(1)
    .get();
  return row?.at ?? null;
}

// ── پیامک بعد از هر پرداخت ─────────────────────────────────────────────────────

export interface OwnerPaymentInfo {
  paymentId: number;
  serviceName: string | null;
  patientName: string | null;
}

export async function buildOwnerPaymentText(
  settings: OwnerReportSettings,
  info: OwnerPaymentInfo,
  nowMs: number,
): Promise<{ text: string; vars: Record<string, string>; patternArgs: string[] } | null> {
  const profit = await computePaymentProfit(info.paymentId);
  if (!profit) return null;
  const figures = await computeOwnerReportFigures(nowMs);
  const vars = {
    ...ownerReportVars(figures, nowMs),
    "خدمت": info.serviceName?.trim() || profit.serviceName?.trim() || "—",
    "مراجع": info.patientName?.trim() || profit.patientName?.trim() || "—",
    "مبلغ": formatToman(profit.amount),
    "سود_خدمت": formatSignedToman(profit.profit),
  };
  return {
    text: renderTemplate(settings.perPaymentTemplate, vars),
    vars,
    patternArgs: [patternAmount(profit.amount), patternAmount(profit.profit), ...totalsPatternArgs(figures)],
  };
}

/** بعد از ثبت هر پرداخت خدمت (نه بیعانه) صدا زده می‌شود؛ هرگز خطا پرتاب نمی‌کند */
export async function sendOwnerPaymentReport(info: OwnerPaymentInfo, nowMs = Date.now()): Promise<boolean> {
  try {
    const settings = await getOwnerReportSettings();
    if (!settings.perPaymentEnabled || !normalizePhone(settings.phone)) return false;
    const sms = await getSmsSettings();
    if (!sms.username || !sms.password) return false;
    const built = await buildOwnerPaymentText(settings, info, nowMs);
    if (!built) return false;
    const result = await sendSms({
      to: settings.phone,
      text: built.text,
      eventType: "owner_report",
      recipientName: "گزارش مدیر",
      pattern: sms.sendMode === "pattern"
        ? { bodyId: settings.perPaymentBodyId, args: built.patternArgs }
        : undefined,
    });
    return result.ok;
  } catch (err) {
    logger.warn({ err }, "owner payment report SMS failed");
    return false;
  }
}

export function fireOwnerPaymentReport(info: OwnerPaymentInfo): void {
  void sendOwnerPaymentReport(info);
}

/** پیش‌نمایش پیامک پرداخت: با آخرین پرداخت خدمت، وگرنه با یک خدمت نمونه */
export async function ownerPaymentPreview(settings: OwnerReportSettings, nowMs: number): Promise<string> {
  const last = await db
    .select({ id: paymentsTable.id, serviceName: paymentsTable.serviceName, patientName: paymentsTable.patientName })
    .from(paymentsTable)
    .where(sql`coalesce(${paymentsTable.notes}, '') <> ${DEPOSIT_NOTE}`)
    .orderBy(desc(paymentsTable.id))
    .limit(1)
    .get();
  if (last) {
    const built = await buildOwnerPaymentText(settings, { paymentId: last.id, serviceName: last.serviceName, patientName: last.patientName }, nowMs);
    if (built) return built.text;
  }
  const vars = {
    ...ownerReportVars(await computeOwnerReportFigures(nowMs), nowMs),
    "خدمت": "بوتاکس (نمونه)", "مراجع": "مراجع نمونه", "مبلغ": formatToman(8_000_000), "سود_خدمت": formatToman(2_500_000),
  };
  return renderTemplate(settings.perPaymentTemplate, vars);
}

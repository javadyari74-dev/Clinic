import { eq, and, gte, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, appSettingsTable, smsLogTable, surveysTable, appointmentsTable } from "@workspace/db";
import { logger } from "./logger";
import { shamsiDateText, timeText, toMs } from "./tehran-time";

// ─────────────────────────────────────────────────────────────────────────────
// سرویس پیامک ملی‌پیامک (Melipayamak)
//
// نکته مهم: برنامه باید کاملاً آفلاین هم کار کند. بنابراین ارسال پیامک همیشه
// «آتش و فراموش» است: اگر اینترنت یا پنل در دسترس نباشد، عملیات اصلی (ثبت نوبت،
// پرداخت، کمیسیون) بدون خطا ادامه می‌یابد و فقط یک ردیف «ناموفق» در تاریخچه
// پیامک ثبت می‌شود. هیچ تابعی در این ماژول نباید به جریان اصلی خطا پرتاب کند.
// ─────────────────────────────────────────────────────────────────────────────

const MELIPAYAMAK_BASE = "https://rest.payamak-panel.com/api/SendSMS";
const REQUEST_TIMEOUT_MS = 15_000;

// ── کلیدهای تنظیمات در جدول app_settings ─────────────────────────────────────
export const SMS_SETTING_KEYS = {
  username: "sms_username",
  password: "sms_password",
  from: "sms_from",
  enabledAppointment: "sms_enabled_appointment",
  enabledPayment: "sms_enabled_payment",
  enabledCommission: "sms_enabled_commission",
  // خوش‌آمد به معرف تازه‌ثبت‌شده (کمیسیون‌گیرنده)
  enabledRecipientWelcome: "sms_enabled_recipient_welcome",
  // نظرسنجی پس از مراجعه — برخلاف بقیه رویدادها پیش‌فرض «خاموش» است
  enabledSurvey: "sms_enabled_survey",
  // حداقل فاصله (روز) بین دو پیامک نظرسنجی برای یک بیمار
  surveyThrottleDays: "sms_survey_throttle_days",
  // حالت ارسال: "normal" (متن آزاد) یا "pattern" (خدماتی با متن پیش‌فرض)
  sendMode: "sms_send_mode",
  bodyIdAppointment: "sms_bodyid_appointment",
  bodyIdPayment: "sms_bodyid_payment",
  bodyIdCommission: "sms_bodyid_commission",
  bodyIdBirthday: "sms_bodyid_birthday",
  bodyIdSurvey: "sms_bodyid_survey",
  bodyIdRecipientWelcome: "sms_bodyid_recipient_welcome",
  // ── پیامک‌های زمان‌بندی‌شده (همه پیش‌فرض خاموش) ──
  // یادآوری نوبت: روز قبل از نوبت، از ساعت appointmentReminderHour به بعد
  enabledAppointmentReminder: "sms_enabled_appointment_reminder",
  // یادآوری برگشت: روزِ سررسید یادآوری «پیگیری» مراجع
  enabledFollowupReminder: "sms_enabled_followup_reminder",
  // تبریک تولد خودکار در روز تولد
  enabledBirthdayAuto: "sms_enabled_birthday_auto",
  appointmentReminderHour: "sms_appointment_reminder_hour",
  // ساعت ارسال روزانهٔ یادآوری برگشت و تبریک تولد
  dailyAutoHour: "sms_daily_auto_hour",
  bodyIdAppointmentReminder: "sms_bodyid_appointment_reminder",
  bodyIdFollowupReminder: "sms_bodyid_followup_reminder",
  // ── باشگاه مشتریان (فقط وقتی باشگاه فعال است؛ هر کدام جدا قابل خاموش کردن) ──
  enabledLoyaltyWelcome: "sms_enabled_loyalty_welcome",
  enabledLoyaltyTierUp: "sms_enabled_loyalty_tier_up",
  enabledLoyaltyExpiry: "sms_enabled_loyalty_expiry",
  enabledLoyaltyReferral: "sms_enabled_loyalty_referral",
  bodyIdLoyaltyWelcome: "sms_bodyid_loyalty_welcome",
  bodyIdLoyaltyTierUp: "sms_bodyid_loyalty_tier_up",
  bodyIdLoyaltyExpiry: "sms_bodyid_loyalty_expiry",
  bodyIdLoyaltyReferral: "sms_bodyid_loyalty_referral",
  // پترن پرداخت همراه با امتیاز (اختیاری): اگر خالی باشد پترن پرداخت عادی استفاده می‌شود
  bodyIdPaymentLoyalty: "sms_bodyid_payment_loyalty",
  // پیام دستی باشگاه (موجودی/انقضای کیف پول) در حالت خدماتی:
  // {0}=نام {1}=موجودی {2}=مبلغ در حال انقضا {3}=تاریخ انقضا
  bodyIdLoyaltyNotify: "sms_bodyid_loyalty_notify",
  // پیام دستی «موجودی کیف پول» در حالت خدماتی: {0}=نام {1}=موجودی
  bodyIdLoyaltyBalance: "sms_bodyid_loyalty_balance",
} as const;

export type SmsSendMode = "normal" | "pattern";

export const SMS_TEMPLATE_KEYS = {
  appointment: "sms_template_appointment",
  payment: "sms_template_payment",
  commission: "sms_template_commission",
  birthday: "sms_template_birthday",
  survey: "sms_template_survey",
  recipientWelcome: "sms_template_recipient_welcome",
  appointmentReminder: "sms_template_appointment_reminder",
  followupReminder: "sms_template_followup_reminder",
  loyaltyWelcome: "sms_template_loyalty_welcome",
  loyaltyTierUp: "sms_template_loyalty_tier_up",
  loyaltyExpiry: "sms_template_loyalty_expiry",
  loyaltyReferral: "sms_template_loyalty_referral",
} as const;

export type SmsTemplateName = keyof typeof SMS_TEMPLATE_KEYS;

// ── قالب‌های پیش‌فرض فارسی ────────────────────────────────────────────────────
export const DEFAULT_TEMPLATES: Record<SmsTemplateName, string> = {
  appointment:
    "{نام} عزیز، نوبت شما در مطب زیبایی دکتر یاری برای {تاریخ} ساعت {ساعت} ثبت شد. منتظر حضور شما هستیم.\nwww.drjavadyari.ir",
  // {باشگاه}: اگر باشگاه فعال باشد، اعتبار سودِ این خرید و موجودی کیف پول؛ وگرنه خالی
  payment:
    "{نام} عزیز، مبلغ {مبلغ} تومان بابت {خدمت} در مطب زیبایی دکتر یاری پرداخت شد. از اعتماد شما سپاسگزاریم.{باشگاه}\nwww.drjavadyari.ir",
  commission:
    "{نام} عزیز، بابت معرفی، مبلغ {پورسانت} تومان ({درصد}٪ از {مبلغ} تومان) به حساب شما در مطب زیبایی دکتر یاری منظور شد.\nwww.drjavadyari.ir",
  // {هدیه_باشگاه}: اگر امروز امتیاز هدیهٔ تولد داده شده، جملهٔ آن؛ وگرنه خالی
  birthday:
    "{نام} عزیز، تولدتان مبارک! 🎉 به همین مناسبت از طرف مطب زیبایی دکتر یاری تخفیف ویژه‌ای برای شما در نظر گرفته شده است.{هدیه_باشگاه}\nwww.drjavadyari.ir",
  survey:
    "{نام} عزیز، از مراجعه شما به مطب زیبایی دکتر یاری سپاسگزاریم. خوشحال می‌شویم میزان رضایت خود از {خدمت} را با عددی از ۱ تا ۵ در پاسخ به تماس همکاران ما اعلام کنید.\nwww.drjavadyari.ir",
  recipientWelcome:
    "{نام} عزیز، شما به عنوان معرف در مطب زیبایی دکتر یاری ثبت شدید. از این پس هر زمان فردی با معرفی شما مراجعه کند، درصدی از مبلغ پرداخت او به شما تعلق می‌گیرد.\nwww.drjavadyari.ir",
  appointmentReminder:
    "{نام} عزیز، یادآوری می‌کنیم نوبت شما در مطب زیبایی دکتر یاری {تاریخ} ساعت {ساعت} است. در صورت عدم امکان حضور، لطفاً به ما اطلاع دهید.\nwww.drjavadyari.ir",
  followupReminder:
    "{نام} عزیز، زمان جلسهٔ بعدی شما در مطب زیبایی دکتر یاری فرا رسیده است. برای رزرو نوبت با ما تماس بگیرید.\nwww.drjavadyari.ir",
  loyaltyWelcome:
    "{نام} عزیز، به باشگاه مشتریان مطب زیبایی دکتر یاری خوش آمدید! از این پس از هر خدمت، بخشی به‌صورت اعتبار به کیف پول شما برمی‌گردد و می‌توانید در مراجعه‌های بعدی از آن استفاده کنید. موجودی کیف پول شما: {موجودی} تومان.\nwww.drjavadyari.ir",
  loyaltyTierUp:
    "{نام} عزیز، تبریک! سطح شما در باشگاه مشتریان مطب زیبایی دکتر یاری به «{سطح}» ارتقا یافت و از این پس از هر خدمت اعتبار بیشتری به کیف پول شما برمی‌گردد.\nwww.drjavadyari.ir",
  loyaltyExpiry:
    "{نام} عزیز، {اعتبار} تومان از اعتبار کیف پول شما در مطب زیبایی دکتر یاری تا {تاریخ} منقضی می‌شود. برای استفاده از آن نوبت بگیرید.\nwww.drjavadyari.ir",
  loyaltyReferral:
    "{نام} عزیز، از معرفی دوستتان سپاسگزاریم! {اعتبار} تومان اعتبار هدیه به کیف پول شما در مطب زیبایی دکتر یاری اضافه شد. موجودی کیف پول: {موجودی} تومان.\nwww.drjavadyari.ir",
};

// ── ابزارهای قالب و قالب‌بندی ─────────────────────────────────────────────────

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function toPersianDigits(value: string | number): string {
  return String(value).replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

// مبلغ به تومان با جداکننده هزارگان و ارقام فارسی
export function formatToman(amount: number): string {
  return toPersianDigits(Math.round(amount).toLocaleString("en-US"));
}

// تاریخ و ساعت پیامک همیشه به وقت تهران است (مستقل از منطقهٔ زمانی سرور).
// ورودی میلی‌ثانیه یا ثانیه است؛ خودکار تشخیص داده می‌شود.
export function formatShamsiDateForSms(timestamp: number): string {
  return shamsiDateText(toMs(timestamp));
}

export function formatTimeForSms(timestamp: number): string {
  return timeText(toMs(timestamp));
}

// جایگذاری متغیرها در قالب: {نام}، {تاریخ}، {ساعت}، {مبلغ}، {خدمت}، {درصد}، {پورسانت}
export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([^{}]+)\}/g, (whole, key: string) => {
    const k = key.trim();
    return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : whole;
  });
}

// نرمال‌سازی شماره موبایل به شکل 09xxxxxxxxx (ارقام فارسی/عربی هم پذیرفته می‌شوند)
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = String(raw)
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[^0-9+]/g, "");
  if (s.startsWith("+98")) s = "0" + s.slice(3);
  else if (s.startsWith("0098")) s = "0" + s.slice(4);
  else if (s.startsWith("98") && s.length === 12) s = "0" + s.slice(2);
  else if (s.startsWith("9") && s.length === 10) s = "0" + s;
  if (/^09\d{9}$/.test(s)) return s;
  return null;
}

// ── خواندن/نوشتن تنظیمات ─────────────────────────────────────────────────────

export interface SmsSettings {
  username: string;
  password: string;
  from: string;
  enabledAppointment: boolean;
  enabledPayment: boolean;
  enabledCommission: boolean;
  enabledRecipientWelcome: boolean;
  enabledSurvey: boolean;
  surveyThrottleDays: number;
  sendMode: SmsSendMode;
  bodyIdAppointment: string;
  bodyIdPayment: string;
  bodyIdCommission: string;
  bodyIdBirthday: string;
  bodyIdSurvey: string;
  bodyIdRecipientWelcome: string;
  enabledAppointmentReminder: boolean;
  enabledFollowupReminder: boolean;
  enabledBirthdayAuto: boolean;
  appointmentReminderHour: number;
  dailyAutoHour: number;
  bodyIdAppointmentReminder: string;
  bodyIdFollowupReminder: string;
  enabledLoyaltyWelcome: boolean;
  enabledLoyaltyTierUp: boolean;
  enabledLoyaltyExpiry: boolean;
  enabledLoyaltyReferral: boolean;
  bodyIdLoyaltyWelcome: string;
  bodyIdLoyaltyTierUp: string;
  bodyIdLoyaltyExpiry: string;
  bodyIdLoyaltyReferral: string;
  bodyIdPaymentLoyalty: string;
  bodyIdLoyaltyNotify: string;
  bodyIdLoyaltyBalance: string;
}

// حداقل فاصله نظرسنجی: عدد صحیح بین ۰ تا ۳۶۵ روز (پیش‌فرض ۳۰)
export const SURVEY_THROTTLE_DEFAULT_DAYS = 30;
export const SURVEY_THROTTLE_MAX_DAYS = 365;

// ساعت ارسال پیامک‌های زمان‌بندی‌شده: عدد صحیح ۰ تا ۲۳ (به وقت تهران)
export const APPOINTMENT_REMINDER_DEFAULT_HOUR = 18;
export const DAILY_AUTO_DEFAULT_HOUR = 10;

export function clampHour(raw: string | number | null | undefined, fallback: number): number {
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), 0), 23);
}

export function clampSurveyThrottleDays(raw: string | number | null | undefined): number {
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return SURVEY_THROTTLE_DEFAULT_DAYS;
  return Math.min(Math.max(Math.trunc(n), 0), SURVEY_THROTTLE_MAX_DAYS);
}

async function readSettingsMap(keys: string[]): Promise<Map<string, string | null>> {
  const rows = await db
    .select()
    .from(appSettingsTable)
    .where(inArray(appSettingsTable.key, keys));
  const map = new Map<string, string | null>();
  for (const r of rows) map.set(r.key, r.value);
  return map;
}

// ── Online (multi-clinic) server: central SMS panel ─────────────────────────
// The platform module installs these hooks. They replace the clinic's own
// panel details with the platform's, refuse sends the clinic's plan doesn't
// include (or past its monthly quota), and count successful sends.
export interface SmsPlatformHooks {
  overrideSettings(settings: SmsSettings): Promise<SmsSettings>;
  /** Returns a reason to refuse this send, or null to allow it. */
  beforeSend(eventType: SendSmsInput["eventType"], parts: number): Promise<string | null>;
  /** Counts a sent message against the clinic's quota: `parts` = billable SMS parts. */
  afterSend(sent: boolean, parts: number): Promise<void>;
  /** The platform's pattern code stored under this setting key ("" if none). */
  patternCode(key: string): Promise<string>;
  /** This month's quota of the current clinic. */
  quotaStatus(): Promise<{ quota: number; used: number; extra?: number; reason?: string }>;
  /**
   * Name of the current clinic to add as the last variable of shared patterns,
   * or null when the platform's patterns don't take it (the owner's switch).
   */
  patternClinicName(): Promise<string | null>;
  /** Name of the current clinic, for the default message texts. */
  clinicName(): Promise<string>;
}

// پترن‌های پنل مرکزی بین همهٔ مطب‌ها مشترک‌اند؛ نام مطب آخرین متغیر هر پیامک خودکار به بیمار است.
// پیامک دستی (متغیرها را کاربر می‌دهد) و گزارش مدیر (برای خود مطب) جدا هستند.
const NO_CLINIC_VAR: ReadonlySet<SendSmsInput["eventType"]> = new Set(["manual", "owner_report"]);

let platformHooks: SmsPlatformHooks | null = null;

// نویسه‌های الفبای استاندارد پیامک (GSM-7)؛ هر نویسهٔ دیگر (مثل فارسی) پیامک را یونیکد می‌کند
const GSM7 = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const GSM7_EXT = new Set("^{}\\[~]|€");

/**
 * Billable parts of one SMS, as the operator counts them: Persian (Unicode)
 * fits 70 characters in one message and 67 in each part of a longer one;
 * Latin-only text fits 160 / 153 (extended characters such as € take two).
 */
export function smsParts(text: string): number {
  const chars = Array.from(text ?? "");
  if (chars.length === 0) return 1;
  let gsmLen = 0;
  let unicode = false;
  for (const ch of chars) {
    if (GSM7.has(ch)) gsmLen += 1;
    else if (GSM7_EXT.has(ch)) gsmLen += 2;
    else { unicode = true; break; }
  }
  if (unicode) return chars.length <= 70 ? 1 : Math.ceil(chars.length / 67);
  return gsmLen <= 160 ? 1 : Math.ceil(gsmLen / 153);
}

export function setSmsPlatformHooks(hooks: SmsPlatformHooks | null): void {
  platformHooks = hooks;
}

export function usesCentralSmsPanel(): boolean {
  return platformHooks !== null;
}

export async function centralQuotaStatus(): Promise<{ quota: number; used: number; extra?: number; reason?: string } | null> {
  return platformHooks ? platformHooks.quotaStatus() : null;
}

/** With the central panel, pattern codes come from the platform, not the clinic. */
export async function centralPatternCode(key: string): Promise<string | null> {
  return platformHooks ? platformHooks.patternCode(key) : null;
}

/** One message through a given panel account (used for sign-up codes). Never throws. */
export async function sendWithPanel(
  creds: { username: string; password: string; from: string },
  to: string,
  message: { text: string } | { bodyId: string; args: string[] },
): Promise<SendSmsResult> {
  try {
    if ("bodyId" in message) {
      const resp = await callMelipayamak("BaseServiceNumber", {
        username: creds.username,
        password: creds.password,
        text: buildPatternText(message.args),
        to,
        bodyId: Number(message.bodyId),
      });
      const value = String(resp.Value ?? "");
      if (resp.RetStatus === 1 && /^\d+$/.test(value) && value.length > 6) return { ok: true };
      return { ok: false, error: describePatternFailure(resp) };
    }
    const resp = await callMelipayamak("SendSMS", {
      username: creds.username,
      password: creds.password,
      to,
      from: creds.from,
      text: message.text,
      isflash: false,
    });
    const value = String(resp.Value ?? "");
    if (resp.RetStatus === 1 && value.length > 10) return { ok: true };
    return { ok: false, error: describeSendFailure(resp) };
  } catch {
    return { ok: false, error: "عدم دسترسی به اینترنت یا پنل پیامکی" };
  }
}

export async function getSmsSettings(): Promise<SmsSettings> {
  const own = await getClinicSmsSettings();
  return platformHooks ? platformHooks.overrideSettings(own) : own;
}

/** The clinic's own SMS settings, before any central-panel override. */
export async function getClinicSmsSettings(): Promise<SmsSettings> {
  const map = await readSettingsMap(Object.values(SMS_SETTING_KEYS));
  const flag = (key: string) => (map.get(key) ?? "true") !== "false";
  return {
    username: map.get(SMS_SETTING_KEYS.username) ?? "",
    password: map.get(SMS_SETTING_KEYS.password) ?? "",
    from: map.get(SMS_SETTING_KEYS.from) ?? "",
    enabledAppointment: flag(SMS_SETTING_KEYS.enabledAppointment),
    enabledPayment: flag(SMS_SETTING_KEYS.enabledPayment),
    enabledCommission: flag(SMS_SETTING_KEYS.enabledCommission),
    enabledRecipientWelcome: flag(SMS_SETTING_KEYS.enabledRecipientWelcome),
    // نظرسنجی باید صریحاً روشن شود (پیش‌فرض خاموش — برخلاف flag که پیش‌فرض روشن است)
    enabledSurvey: map.get(SMS_SETTING_KEYS.enabledSurvey) === "true",
    surveyThrottleDays: clampSurveyThrottleDays(map.get(SMS_SETTING_KEYS.surveyThrottleDays)),
    sendMode: map.get(SMS_SETTING_KEYS.sendMode) === "pattern" ? "pattern" : "normal",
    bodyIdAppointment: (map.get(SMS_SETTING_KEYS.bodyIdAppointment) ?? "").trim(),
    bodyIdPayment: (map.get(SMS_SETTING_KEYS.bodyIdPayment) ?? "").trim(),
    bodyIdCommission: (map.get(SMS_SETTING_KEYS.bodyIdCommission) ?? "").trim(),
    bodyIdBirthday: (map.get(SMS_SETTING_KEYS.bodyIdBirthday) ?? "").trim(),
    bodyIdSurvey: (map.get(SMS_SETTING_KEYS.bodyIdSurvey) ?? "").trim(),
    bodyIdRecipientWelcome: (map.get(SMS_SETTING_KEYS.bodyIdRecipientWelcome) ?? "").trim(),
    // پیامک‌های زمان‌بندی‌شده هزینه دارند؛ باید صریحاً روشن شوند (پیش‌فرض خاموش)
    enabledAppointmentReminder: map.get(SMS_SETTING_KEYS.enabledAppointmentReminder) === "true",
    enabledFollowupReminder: map.get(SMS_SETTING_KEYS.enabledFollowupReminder) === "true",
    enabledBirthdayAuto: map.get(SMS_SETTING_KEYS.enabledBirthdayAuto) === "true",
    appointmentReminderHour: clampHour(map.get(SMS_SETTING_KEYS.appointmentReminderHour), APPOINTMENT_REMINDER_DEFAULT_HOUR),
    dailyAutoHour: clampHour(map.get(SMS_SETTING_KEYS.dailyAutoHour), DAILY_AUTO_DEFAULT_HOUR),
    bodyIdAppointmentReminder: (map.get(SMS_SETTING_KEYS.bodyIdAppointmentReminder) ?? "").trim(),
    bodyIdFollowupReminder: (map.get(SMS_SETTING_KEYS.bodyIdFollowupReminder) ?? "").trim(),
    // پیامک‌های باشگاه فقط وقتی باشگاه روشن است فرستاده می‌شوند؛ خودشان پیش‌فرض روشن‌اند
    enabledLoyaltyWelcome: flag(SMS_SETTING_KEYS.enabledLoyaltyWelcome),
    enabledLoyaltyTierUp: flag(SMS_SETTING_KEYS.enabledLoyaltyTierUp),
    enabledLoyaltyExpiry: flag(SMS_SETTING_KEYS.enabledLoyaltyExpiry),
    enabledLoyaltyReferral: flag(SMS_SETTING_KEYS.enabledLoyaltyReferral),
    bodyIdLoyaltyWelcome: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyWelcome) ?? "").trim(),
    bodyIdLoyaltyTierUp: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyTierUp) ?? "").trim(),
    bodyIdLoyaltyExpiry: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyExpiry) ?? "").trim(),
    bodyIdLoyaltyReferral: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyReferral) ?? "").trim(),
    bodyIdPaymentLoyalty: (map.get(SMS_SETTING_KEYS.bodyIdPaymentLoyalty) ?? "").trim(),
    bodyIdLoyaltyNotify: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyNotify) ?? "").trim(),
    bodyIdLoyaltyBalance: (map.get(SMS_SETTING_KEYS.bodyIdLoyaltyBalance) ?? "").trim(),
  };
}

export async function setAppSetting(key: string, value: string | null): Promise<void> {
  await db
    .insert(appSettingsTable)
    .values({ key, value, updatedAt: Math.floor(Date.now() / 1000) })
    .onConflictDoUpdate({
      target: appSettingsTable.key,
      set: { value, updatedAt: Math.floor(Date.now() / 1000) },
    });
}

// متن‌های پیش‌فرض برای مطب دکتر یاری نوشته شده‌اند؛ در نسخهٔ آنلاین هر مطب نام خودش را
// می‌گیرد و نشانی سایت مطب دکتر یاری از آن‌ها حذف می‌شود.
const OWN_CLINIC_NAME = "مطب زیبایی دکتر یاری";
const OWN_SITE = /\s*www\.drjavadyari\.ir/g;

export async function localizeDefaultText(text: string): Promise<string> {
  if (!platformHooks) return text;
  const clinic = (await platformHooks.clinicName()).trim() || "مطب";
  return text.split(OWN_CLINIC_NAME).join(clinic).replace(OWN_SITE, "");
}

export async function getDefaultTemplates(): Promise<Record<SmsTemplateName, string>> {
  const result = {} as Record<SmsTemplateName, string>;
  for (const name of Object.keys(DEFAULT_TEMPLATES) as SmsTemplateName[]) result[name] = await localizeDefaultText(DEFAULT_TEMPLATES[name]);
  return result;
}

export async function getSmsTemplates(): Promise<Record<SmsTemplateName, string>> {
  const map = await readSettingsMap(Object.values(SMS_TEMPLATE_KEYS));
  const defaults = await getDefaultTemplates();
  const result = {} as Record<SmsTemplateName, string>;
  for (const name of Object.keys(SMS_TEMPLATE_KEYS) as SmsTemplateName[]) {
    const stored = map.get(SMS_TEMPLATE_KEYS[name]);
    result[name] = stored && stored.trim() ? stored : defaults[name];
  }
  return result;
}

// ── فراخوانی REST ملی‌پیامک ───────────────────────────────────────────────────

interface MelipayamakResponse {
  Value?: string;
  RetStatus?: number;
  StrRetStatus?: string;
}

async function callMelipayamak(
  endpoint: "SendSMS" | "GetCredit" | "BaseServiceNumber",
  body: Record<string, unknown>,
): Promise<MelipayamakResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${MELIPAYAMAK_BASE}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as MelipayamakResponse;
  } finally {
    clearTimeout(timer);
  }
}

// پیام خطای قابل‌فهم برای کاربر بر اساس پاسخ پنل
function describeSendFailure(resp: MelipayamakResponse): string {
  const code = String(resp.Value ?? "");
  const known: Record<string, string> = {
    "-110": "به‌جای رمز عبور پنل باید «کلید وب‌سرویس (API Key)» را وارد کنید — از پنل ملی‌پیامک، بخش تنظیمات ← وب‌سرویس",
    "0": "نام کاربری یا رمز عبور پنل اشتباه است",
    "2": "اعتبار پنل پیامکی کافی نیست",
    "6": "سامانه پنل در حال به‌روزرسانی است",
    "7": "متن پیام شامل کلمه فیلترشده است",
    "10": "کاربر پنل فعال نیست",
    "11": "ارسال از پنل مجاز نیست",
    "35": "شماره فرستنده معتبر نیست یا دسترسی ندارد",
  };
  return known[code] ?? `ارسال ناموفق (کد ${code || resp.StrRetStatus || "نامشخص"})`;
}

// پیام خطای قابل‌فهم برای ارسال خدماتی (پترن) — کدهای متد BaseServiceNumber
function describePatternFailure(resp: MelipayamakResponse): string {
  const code = String(resp.Value ?? "");
  const known: Record<string, string> = {
    "-110": "به‌جای رمز عبور پنل باید «کلید وب‌سرویس (API Key)» را وارد کنید — از پنل ملی‌پیامک، بخش تنظیمات ← وب‌سرویس",
    "-1": "نام کاربری یا کلید وب‌سرویس اشتباه است، یا دسترسی وب‌سرویس خدماتی فعال نیست",
    "-2": "تعداد گیرندگان یا متغیرهای پترن بیش از حد مجاز است",
    "-3": "خط خدماتی اشتراکی در دسترس نیست — با پشتیبانی ملی‌پیامک تماس بگیرید",
    "-4": "اعتبار پنل پیامکی کافی نیست",
    "-5": "کد پترن (bodyId) اشتباه است یا هنوز تأیید نشده است",
    "-6": "خطای داخلی سامانه ملی‌پیامک — بعداً دوباره تلاش کنید",
    "-7": "تعداد متغیرهای ارسالی با پترن ثبت‌شده همخوانی ندارد",
    "0": "ارسال پترن ناموفق بود — کد پترن و متغیرها را بررسی کنید",
  };
  return known[code] ?? `ارسال خدماتی ناموفق (کد ${code || resp.StrRetStatus || "نامشخص"})`;
}

// ── ارسال خدماتی (پترن) ──────────────────────────────────────────────────────
// ترتیب ثابت متغیرهای هر رویداد برای پترن — همین ترتیب باید هنگام ثبت پترن در
// پنل ملی‌پیامک ({0}، {1}، ...) رعایت شود:
//   appointment: {0}=نام  {1}=تاریخ  {2}=ساعت
//   payment:     {0}=نام  {1}=مبلغ   {2}=خدمت
//   commission:  {0}=نام  {1}=پورسانت {2}=درصد  {3}=مبلغ
//   birthday:    {0}=نام
//   survey:      {0}=نام  {1}=خدمت
//   recipientWelcome: {0}=نام
//   appointmentReminder: {0}=نام  {1}=تاریخ  {2}=ساعت
//   followupReminder: {0}=نام
//   (مبالغ باشگاه به تومان؛ «موجودی» = موجودی کیف پول)
//   loyaltyWelcome:  {0}=نام  {1}=موجودی
//   loyaltyTierUp:   {0}=نام  {1}=سطح
//   loyaltyExpiry:   {0}=نام  {1}=اعتبار  {2}=تاریخ
//   loyaltyReferral: {0}=نام  {1}=اعتبار  {2}=موجودی
//   پرداخت با اعتبار باشگاه (کد جدا): {0}=نام  {1}=مبلغ  {2}=خدمت  {3}=اعتبار این خرید  {4}=موجودی
export const PATTERN_VAR_ORDER: Record<SmsTemplateName, string[]> = {
  appointment: ["نام", "تاریخ", "ساعت"],
  payment: ["نام", "مبلغ", "خدمت"],
  commission: ["نام", "پورسانت", "درصد", "مبلغ"],
  birthday: ["نام"],
  survey: ["نام", "خدمت"],
  recipientWelcome: ["نام"],
  appointmentReminder: ["نام", "تاریخ", "ساعت"],
  followupReminder: ["نام"],
  loyaltyWelcome: ["نام", "موجودی"],
  loyaltyTierUp: ["نام", "سطح"],
  loyaltyExpiry: ["نام", "اعتبار", "تاریخ"],
  loyaltyReferral: ["نام", "اعتبار", "موجودی"],
};

// متغیرهای پترن با «;» جدا می‌شوند؛ پس «;» و خط جدید داخل مقادیر مجاز نیست.
export function sanitizePatternArg(value: string): string {
  return value.replace(/;/g, "،").replace(/[\r\n]+/g, " ").trim();
}

export function buildPatternText(args: string[]): string {
  return args.map(sanitizePatternArg).join(";");
}

// ── ارسال پیامک (هرگز خطا پرتاب نمی‌کند) ─────────────────────────────────────

export interface SendSmsInput {
  to: string;
  text: string;
  eventType:
    | "appointment" | "payment" | "commission" | "birthday" | "manual" | "waiting_list" | "survey" | "recipient_welcome"
    | "appointment_reminder" | "followup_reminder"
    | "loyalty_welcome" | "loyalty_tier_up" | "loyalty_expiry" | "loyalty_referral" | "loyalty_bulk"
    | "owner_report" | "campaign";
  recipientName?: string | null;
  patientId?: number | null;
  // در حالت خدماتی: به‌جای متن آزاد، با کد پترن و متغیرها ارسال می‌شود.
  // اگر bodyId خالی باشد، ارسال «ناموفق» با پیام راهنما ثبت می‌شود.
  pattern?: { bodyId: string; args: string[] };
}

export interface SendSmsResult {
  ok: boolean;
  error?: string;
}

export async function sendSms(input: SendSmsInput): Promise<SendSmsResult> {
  const phone = normalizePhone(input.to);
  let status = "failed";
  let error: string | null = null;
  // پیامک پترن را پنل با متن ثابت خودش می‌فرستد و ما متن نهایی‌اش را نداریم: یک پیامک حساب می‌شود
  const parts = input.pattern ? 1 : smsParts(input.text);

  try {
    const refusal = phone && platformHooks ? await platformHooks.beforeSend(input.eventType, parts) : null;
    if (!phone) {
      error = "شماره موبایل معتبر نیست";
    } else if (refusal) {
      error = refusal;
    } else {
      const settings = await getSmsSettings();
      if (input.pattern && platformHooks && !NO_CLINIC_VAR.has(input.eventType)) {
        const clinic = await platformHooks.patternClinicName();
        if (clinic !== null) input = { ...input, pattern: { ...input.pattern, args: [...input.pattern.args, clinic || "مطب"] } };
      }
      if (input.pattern) {
        // ── ارسال خدماتی با پترن ──
        if (!settings.username || !settings.password) {
          error = "تنظیمات پنل پیامکی کامل نیست";
        } else if (!input.pattern.bodyId) {
          error = "کد پترن این رویداد تنظیم نشده است — در تنظیمات پنل پیامکی، بخش ارسال خدماتی، کد پترن را وارد کنید";
        } else {
          const resp = await callMelipayamak("BaseServiceNumber", {
            username: settings.username,
            password: settings.password,
            text: buildPatternText(input.pattern.args),
            to: phone,
            bodyId: Number(input.pattern.bodyId),
          });
          // موفقیت: Value یک شناسه بلند مثبت (recId) است؛ اعداد کوچک/منفی خطا هستند
          const value = String(resp.Value ?? "");
          if (resp.RetStatus === 1 && /^\d+$/.test(value) && value.length > 6) {
            status = "sent";
          } else {
            error = describePatternFailure(resp);
          }
        }
      } else if (!settings.username || !settings.password || !settings.from) {
        error = "تنظیمات پنل پیامکی کامل نیست";
      } else {
        const resp = await callMelipayamak("SendSMS", {
          username: settings.username,
          password: settings.password,
          to: phone,
          from: settings.from,
          text: input.text,
          isflash: false,
        });
        // موفقیت: RetStatus=1 و Value یک شناسه بلند (recId) است
        const value = String(resp.Value ?? "");
        if (resp.RetStatus === 1 && value.length > 10) {
          status = "sent";
        } else {
          error = describeSendFailure(resp);
        }
      }
    }
  } catch (err) {
    error =
      err instanceof Error && err.name === "AbortError"
        ? "عدم دسترسی به اینترنت یا پنل پیامکی (مهلت تمام شد)"
        : "عدم دسترسی به اینترنت یا پنل پیامکی";
    logger.warn({ err }, "SMS send failed");
  }

  try {
    await db.insert(smsLogTable).values({
      recipientPhone: phone ?? String(input.to ?? ""),
      recipientName: input.recipientName ?? null,
      patientId: input.patientId ?? null,
      eventType: input.eventType,
      message: input.text,
      status,
      error,
    });
  } catch (err) {
    logger.error({ err }, "Failed to write sms_log");
  }

  if (platformHooks && status === "sent") {
    try {
      await platformHooks.afterSend(true, parts);
    } catch (err) {
      logger.error({ err }, "Failed to count SMS usage");
    }
  }

  return status === "sent" ? { ok: true } : { ok: false, error: error ?? "ارسال ناموفق" };
}

// ── استعلام اعتبار پنل (برای دکمه «تست اتصال») ───────────────────────────────

export async function getPanelCredit(): Promise<{ ok: boolean; credit?: number; error?: string }> {
  const settings = await getSmsSettings();
  return creditOfPanel(settings);
}

/** اعتبار باقی‌ماندهٔ یک پنل ملی‌پیامک (همان عددی که خود پنل نشان می‌دهد). */
export async function creditOfPanel(creds: { username: string; password: string }): Promise<{ ok: boolean; credit?: number; error?: string }> {
  try {
    if (!creds.username || !creds.password) {
      return { ok: false, error: "نام کاربری و رمز عبور پنل را وارد کنید" };
    }
    const resp = await callMelipayamak("GetCredit", {
      username: creds.username,
      password: creds.password,
    });
    if (resp.RetStatus === 1) {
      return { ok: true, credit: Number(resp.Value ?? 0) };
    }
    return { ok: false, error: describeSendFailure(resp) };
  } catch {
    return { ok: false, error: "عدم دسترسی به اینترنت یا پنل پیامکی" };
  }
}

// ── رویدادهای خودکار (آتش و فراموش) ──────────────────────────────────────────
// این توابع عمداً async را با void صدا می‌زنیم تا جریان اصلی معطل نماند.

export function fireAppointmentSms(args: {
  patientId: number;
  patientName: string | null;
  phone: string | null;
  scheduledAt: number;
  serviceName?: string | null;
}): void {
  void (async () => {
    try {
      const settings = await getSmsSettings();
      if (!settings.enabledAppointment) return;
      const templates = await getSmsTemplates();
      const name = args.patientName ?? "";
      const date = formatShamsiDateForSms(args.scheduledAt);
      const time = formatTimeForSms(args.scheduledAt);
      const text = renderTemplate(templates.appointment, {
        "نام": name,
        "تاریخ": date,
        "ساعت": time,
        "خدمت": args.serviceName ?? "",
      });
      // شماره خالی/نامعتبر هم به sendSms می‌رود تا در تاریخچه «ناموفق» ثبت شود
      await sendSms({
        to: args.phone ?? "",
        text,
        eventType: "appointment",
        recipientName: args.patientName,
        patientId: args.patientId,
        // ترتیب متغیرها: PATTERN_VAR_ORDER.appointment
        pattern:
          settings.sendMode === "pattern"
            ? { bodyId: settings.bodyIdAppointment, args: [name, date, time] }
            : undefined,
      });
    } catch (err) {
      logger.warn({ err }, "fireAppointmentSms failed");
    }
  })();
}

export interface PaymentSmsArgs {
  patientId?: number | null;
  patientName: string | null;
  phone: string | null;
  amount: number;
  serviceName?: string | null;
  /** اگر باشگاه فعال و مراجع عضو است: اعتبار سودِ این پرداخت و موجودی کیف پول (تومان) و سطح */
  loyalty?: { earned: number; balance: number; tierLabel: string } | null;
}

/**
 * ساخت و ارسال پیامک پرداخت (همان متن/پترن پیامک ثبت پرداخت) و برگرداندن نتیجه.
 * روشن‌بودن پیامک پرداخت این‌جا بررسی نمی‌شود (فراخوان بررسی می‌کند).
 */
export async function sendPaymentSms(args: PaymentSmsArgs, settingsArg?: SmsSettings): Promise<SendSmsResult> {
  const settings = settingsArg ?? (await getSmsSettings());
  const templates = await getSmsTemplates();
  const name = args.patientName ?? "";
  const amount = formatToman(args.amount);
  const service = args.serviceName || "خدمات";
  const loyalty = args.loyalty ?? null;
  const points = loyalty ? formatToman(loyalty.earned) : "";
  const balance = loyalty ? formatToman(loyalty.balance) : "";
  const text = renderTemplate(templates.payment, {
    "نام": name,
    "مبلغ": amount,
    "خدمت": service,
    "اعتبار": points,
    "امتیاز": points,
    "موجودی": balance,
    "سطح": loyalty?.tierLabel ?? "",
    "باشگاه": !loyalty
      ? ""
      : loyalty.earned > 0
        ? ` ${points} تومان اعتبار هدیه از سود این خدمت به کیف پول شما اضافه شد؛ موجودی کیف پول: ${balance} تومان.`
        : ` موجودی کیف پول شما: ${balance} تومان.`,
  });
  // پترن پرداختِ همراه با امتیاز فقط وقتی کدش تنظیم شده؛ وگرنه همان پترن پرداخت عادی
  const usePaymentLoyaltyPattern = !!loyalty && settings.bodyIdPaymentLoyalty !== "";
  return sendSms({
    to: args.phone ?? "",
    text,
    eventType: "payment",
    recipientName: args.patientName,
    patientId: args.patientId ?? null,
    // ترتیب متغیرها: PATTERN_VAR_ORDER.payment (+ امتیاز و موجودی در پترن باشگاهی)
    pattern:
      settings.sendMode === "pattern"
        ? usePaymentLoyaltyPattern
          ? { bodyId: settings.bodyIdPaymentLoyalty, args: [name, amount, service, points, balance] }
          : { bodyId: settings.bodyIdPayment, args: [name, amount, service] }
        : undefined,
  });
}

export function firePaymentSms(args: PaymentSmsArgs): void {
  void (async () => {
    try {
      const settings = await getSmsSettings();
      if (!settings.enabledPayment) return;
      if (args.amount <= 0) return;
      await sendPaymentSms(args, settings);
    } catch (err) {
      logger.warn({ err }, "firePaymentSms failed");
    }
  })();
}

export function fireCommissionSms(args: {
  referrerName: string | null;
  phone: string | null;
  commissionAmount: number;
  baseAmount?: number | null;
  rate?: number | null;
  referrerPatientId?: number | null;
}): void {
  void (async () => {
    try {
      const settings = await getSmsSettings();
      if (!settings.enabledCommission) return;
      if (args.commissionAmount <= 0) return;
      const templates = await getSmsTemplates();
      const name = args.referrerName ?? "";
      const commission = formatToman(args.commissionAmount);
      const rate = args.rate != null && args.rate > 0 ? toPersianDigits(args.rate) : "—";
      const base = args.baseAmount != null && args.baseAmount > 0 ? formatToman(args.baseAmount) : "—";
      const text = renderTemplate(templates.commission, {
        "نام": name,
        "پورسانت": commission,
        "درصد": rate,
        "مبلغ": base,
      });
      await sendSms({
        to: args.phone ?? "",
        text,
        eventType: "commission",
        recipientName: args.referrerName,
        patientId: args.referrerPatientId ?? null,
        // ترتیب متغیرها: PATTERN_VAR_ORDER.commission
        pattern:
          settings.sendMode === "pattern"
            ? { bodyId: settings.bodyIdCommission, args: [name, commission, rate, base] }
            : undefined,
      });
    } catch (err) {
      logger.warn({ err }, "fireCommissionSms failed");
    }
  })();
}

// خوش‌آمد به معرف (کمیسیون‌گیرنده) تازه‌ثبت‌شده — پس از ثبت نام او صدا زده می‌شود.
export function fireRecipientWelcomeSms(args: {
  name: string | null;
  phone: string | null;
}): void {
  void (async () => {
    try {
      const settings = await getSmsSettings();
      if (!settings.enabledRecipientWelcome) return;
      if (!args.phone) return;
      const templates = await getSmsTemplates();
      const name = args.name ?? "";
      const text = renderTemplate(templates.recipientWelcome, { "نام": name });
      await sendSms({
        to: args.phone,
        text,
        eventType: "recipient_welcome",
        recipientName: args.name,
        // ترتیب متغیرها: PATTERN_VAR_ORDER.recipientWelcome
        pattern:
          settings.sendMode === "pattern"
            ? { bodyId: settings.bodyIdRecipientWelcome, args: [name] }
            : undefined,
      });
    } catch (err) {
      logger.warn({ err }, "fireRecipientWelcomeSms failed");
    }
  })();
}

// ── نظرسنجی پس از مراجعه ──────────────────────────────────────────────────────

// آیا از آخرین نظرسنجی این بیمار کمتر از N روز گذشته است؟ (تابع خالص برای تست)
export function isSurveyThrottled(
  lastSentAt: number | null | undefined,
  nowSeconds: number,
  throttleDays: number,
): boolean {
  if (lastSentAt == null) return false;
  if (throttleDays <= 0) return false;
  return lastSentAt >= nowSeconds - throttleDays * 86_400;
}

// رزرو اتمی سهمیه نظرسنجی: بررسی محدودیت تکرار و درج ردیف در «یک» دستور
// INSERT ... SELECT ... WHERE NOT EXISTS انجام می‌شود تا دو پرداخت هم‌زمان
// برای یک بیمار نتوانند هر دو از بررسی عبور کنند (هر دستور منفرد SQLite
// اتمی است و درج دوم، ردیف درج‌شدهٔ اول را می‌بیند). خروجی: شناسه ردیف
// درج‌شده، یا null اگر داخل بازه محدودیت بود.
// توجه: چون SQL خام از $defaultFn های drizzle عبور نمی‌کند، uuid و
// created_at صریحاً مقداردهی می‌شوند (همان معناشناسی schema).
export async function reserveSurveySlot(args: {
  patientId: number;
  appointmentId: number | null;
  paymentId: number | null;
  serviceId: number | null;
  staffId: number | null;
  now: number;
  throttleDays: number;
}): Promise<number | null> {
  // بدون محدودیت (۰ روز): درج ساده — همان رفتار isSurveyThrottled برای <=0
  if (args.throttleDays <= 0) {
    const [row] = await db
      .insert(surveysTable)
      .values({
        patientId: args.patientId,
        appointmentId: args.appointmentId,
        paymentId: args.paymentId,
        serviceId: args.serviceId,
        staffId: args.staffId,
        sentAt: args.now,
        smsStatus: "pending",
      })
      .returning({ id: surveysTable.id });
    return row?.id ?? null;
  }

  // نکته: db.get درزیزل روی نتیجه خالی (حالت محدودشده) خطا می‌دهد؛ از all استفاده می‌کنیم
  const cutoff = args.now - args.throttleDays * 86_400;
  const rows = await db.all<{ id: number }>(sql`
    INSERT INTO surveys (uuid, patient_id, appointment_id, payment_id, service_id, staff_id, sent_at, sms_status, created_at)
    SELECT ${randomUUID()}, ${args.patientId}, ${args.appointmentId}, ${args.paymentId}, ${args.serviceId}, ${args.staffId}, ${args.now}, 'pending', ${args.now}
    WHERE NOT EXISTS (
      SELECT 1 FROM surveys WHERE patient_id = ${args.patientId} AND sent_at >= ${cutoff}
    )
    RETURNING id
  `);
  return rows[0]?.id ?? null;
}

// پس از ثبت پرداخت (پایان مراجعه) صدا زده می‌شود. ردیف نظرسنجی «قبل از» ارسال
// درج می‌شود تا سهمیه محدودیت تکرار همان لحظه گرفته شود (دو پرداخت پشت‌سرهم
// یا هم‌زمان برای یک بیمار باعث دو پیامک نمی‌شود)؛ سپس نتیجه ارسال روی همان
// ردیف به‌روزرسانی می‌شود. ردیف حتی با ارسال ناموفق هم می‌ماند تا منشی بتواند
// در تماس بعدی امتیاز را دستی ثبت کند.
export function fireSurveySms(args: {
  patientId: number;
  patientName: string | null;
  phone: string | null;
  paymentId?: number | null;
  appointmentId?: number | null;
  serviceName?: string | null;
}): void {
  void (async () => {
    try {
      // پیش از رزرو سهمیه بررسی می‌شود که اصلاً پیامکی قابل ارسال هست؛ وگرنه
      // سهمیهٔ محدودیت تکرار بی‌دلیل مصرف می‌شد و نظرسنجی بعدیِ واقعی جا می‌ماند.
      if (!normalizePhone(args.phone)) return;
      const settings = await getSmsSettings();
      if (!settings.enabledSurvey) return;
      if (!settings.username || !settings.password) return;
      if (settings.sendMode === "normal" && !settings.from) return;
      if (settings.sendMode === "pattern" && !settings.bodyIdSurvey) return;

      const now = Math.floor(Date.now() / 1000);

      // خدمت/کارمند از روی نوبتِ همان پرداخت در لحظه ارسال ذخیره می‌شود
      let serviceId: number | null = null;
      let staffId: number | null = null;
      if (args.appointmentId != null && args.appointmentId > 0) {
        const [appt] = await db
          .select({ serviceId: appointmentsTable.serviceId, staffId: appointmentsTable.staffId })
          .from(appointmentsTable)
          .where(eq(appointmentsTable.id, args.appointmentId))
          .limit(1);
        if (appt) {
          serviceId = appt.serviceId ?? null;
          staffId = appt.staffId ?? null;
        }
      }

      // محدودیت تکرار + درج ردیف به‌صورت اتمی (رزرو سهمیه) — null یعنی داخل بازه
      const rowId = await reserveSurveySlot({
        patientId: args.patientId,
        appointmentId: args.appointmentId ?? null,
        paymentId: args.paymentId ?? null,
        serviceId,
        staffId,
        now,
        throttleDays: settings.surveyThrottleDays,
      });
      if (rowId == null) return;

      const templates = await getSmsTemplates();
      const name = args.patientName ?? "";
      const service = args.serviceName || "خدمات";
      const text = renderTemplate(templates.survey, {
        "نام": name,
        "خدمت": service,
      });
      const result = await sendSms({
        to: args.phone ?? "",
        text,
        eventType: "survey",
        recipientName: args.patientName,
        patientId: args.patientId,
        // ترتیب متغیرها: PATTERN_VAR_ORDER.survey
        pattern:
          settings.sendMode === "pattern"
            ? { bodyId: settings.bodyIdSurvey, args: [name, service] }
            : undefined,
      });

      await db
        .update(surveysTable)
        .set({ smsStatus: result.ok ? "sent" : "failed" })
        .where(eq(surveysTable.id, rowId));
    } catch (err) {
      logger.warn({ err }, "fireSurveySms failed");
    }
  })();
}

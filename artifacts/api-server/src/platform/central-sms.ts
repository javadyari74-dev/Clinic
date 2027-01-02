// Central SMS panel for all clinics (online mode): every clinic's messages go
// through the platform owner's Melipayamak account, within the monthly
// quota of the clinic's plan.
import { currentTenantId } from "@workspace/db";
import { logger } from "../lib/logger";
import {
  creditOfPanel,
  normalizePhone,
  setSmsPlatformHooks,
  sendWithPanel,
  SMS_SETTING_KEYS,
  type SmsSettings,
  type SendSmsResult,
} from "../lib/sms";
import { tehranShamsi } from "../lib/tehran-time";
import { effectivePlan } from "./plans";
import { getTenant } from "./tenants";
import { exec, getPlatformSetting, q1, setPlatformSetting } from "./store";

export const PLATFORM_SMS_KEYS = {
  username: "sms_username",
  password: "sms_password",
  from: "sms_from",
  /** "normal" (free text from the clinic's templates) or "pattern" (codes below) */
  sendMode: "sms_send_mode",
  /** Pattern for sign-up/login codes: {0} = the code */
  otpBodyId: "sms_bodyid_otp",
  /** "1": patterns take the clinic's name as one more variable after the last one */
  patternClinicVar: "sms_pattern_clinic_var",
} as const;

/** Pattern codes the platform owner sets once for every clinic (pattern mode). */
export const CENTRAL_BODY_ID_FIELDS = (Object.keys(SMS_SETTING_KEYS) as (keyof typeof SMS_SETTING_KEYS)[]).filter((k) =>
  k.startsWith("bodyId"),
);

export async function platformPanel(): Promise<{ username: string; password: string; from: string } | null> {
  const username = (await getPlatformSetting(PLATFORM_SMS_KEYS.username)) ?? "";
  const password = (await getPlatformSetting(PLATFORM_SMS_KEYS.password)) ?? "";
  const from = (await getPlatformSetting(PLATFORM_SMS_KEYS.from)) ?? "";
  return username && password ? { username, password, from } : null;
}

/** Quota month: the Shamsi month in Tehran, e.g. "1405-10". */
export function currentMonth(nowMs = Date.now()): string {
  const [jy, jm] = tehranShamsi(nowMs);
  return `${jy}-${String(jm).padStart(2, "0")}`;
}

export async function smsUsedThisMonth(tenantId: number, nowMs = Date.now()): Promise<number> {
  const row = await q1<{ sent: number }>("SELECT sent FROM sms_usage WHERE tenant_id = ? AND month = ?", [tenantId, currentMonth(nowMs)]);
  return Number(row?.sent ?? 0);
}

/**
 * Whether the clinic may send now. `parts` is the size of the message about to
 * go out: a 3-part message is refused when only 2 are left. What is left is this
 * month's plan quota plus the SMS the clinic bought in packs (`extra`).
 */
export async function smsQuotaStatus(tenantId: number, parts = 1): Promise<{ allowed: boolean; quota: number; used: number; extra: number; reason?: string }> {
  const tenant = await getTenant(tenantId);
  if (!tenant) return { allowed: false, quota: 0, used: 0, extra: 0, reason: "مطب پیدا نشد" };
  const eff = await effectivePlan(tenant);
  const used = await smsUsedThisMonth(tenantId);
  const quota = eff.plan.smsMonthlyQuota;
  const extra = Math.max(0, Number(tenant.sms_extra ?? 0));
  if (!eff.features.has("sms")) {
    return { allowed: false, quota, used, extra, reason: "پیامک در اشتراک فعلی مطب فعال نیست" };
  }
  const left = Math.max(0, quota - used) + extra;
  if (left <= 0) {
    return {
      allowed: false, quota, used, extra,
      reason: quota > 0
        ? `سهمیهٔ پیامک این ماه (${quota} پیامک) تمام شده است؛ از بخش «اشتراک» بستهٔ پیامک بخرید`
        : "پیامک در این اشتراک جدا خریده می‌شود؛ از بخش «اشتراک» بستهٔ پیامک بخرید",
    };
  }
  if (parts > left) {
    return { allowed: false, quota, used, extra, reason: `این پیامک ${parts} بخشی است ولی فقط ${left} پیامک مانده است؛ متن را کوتاه‌تر کنید` };
  }
  return { allowed: true, quota, used, extra };
}

export function installCentralSmsHooks(): void {
  setSmsPlatformHooks({
    async overrideSettings(own: SmsSettings): Promise<SmsSettings> {
      const panel = await platformPanel();
      const mode = (await getPlatformSetting(PLATFORM_SMS_KEYS.sendMode)) === "pattern" ? "pattern" : "normal";
      const merged: SmsSettings = {
        ...own,
        username: panel?.username ?? "",
        password: panel?.password ?? "",
        from: panel?.from ?? "",
        sendMode: mode,
      };
      for (const field of CENTRAL_BODY_ID_FIELDS) {
        (merged[field] as string) = ((await getPlatformSetting(SMS_SETTING_KEYS[field])) ?? "").trim();
      }
      return merged;
    },
    async beforeSend(_eventType, parts) {
      const tenantId = currentTenantId();
      if (tenantId === null) return "مطب مشخص نیست";
      const status = await smsQuotaStatus(tenantId, Math.max(1, parts));
      return status.allowed ? null : status.reason ?? "ارسال پیامک مجاز نیست";
    },
    async quotaStatus() {
      const tenantId = currentTenantId();
      if (tenantId === null) return { quota: 0, used: 0, reason: "مطب مشخص نیست" };
      return smsQuotaStatus(tenantId);
    },
    async patternClinicName() {
      if ((await getPlatformSetting(PLATFORM_SMS_KEYS.patternClinicVar)) !== "1") return null;
      const tenantId = currentTenantId();
      return tenantId === null ? "" : ((await getTenant(tenantId))?.name ?? "").trim();
    },
    async clinicName() {
      const tenantId = currentTenantId();
      return tenantId === null ? "" : ((await getTenant(tenantId))?.name ?? "").trim();
    },
    async patternCode(key) {
      return ((await getPlatformSetting(key)) ?? "").trim();
    },
    async afterSend(sent, parts) {
      const tenantId = currentTenantId();
      if (!sent || tenantId === null) return;
      const n = Math.max(1, Math.floor(parts) || 1);
      // اول از سهمیهٔ ماه کم می‌شود، بقیه از پیامک‌های خریداری‌شده
      const tenant = await getTenant(tenantId);
      if (tenant) {
        const quota = (await effectivePlan(tenant)).plan.smsMonthlyQuota;
        const fromExtra = n - Math.max(0, Math.min(n, quota - (await smsUsedThisMonth(tenantId))));
        if (fromExtra > 0) await exec("UPDATE tenants SET sms_extra = MAX(0, COALESCE(sms_extra, 0) - ?) WHERE id = ?", [fromExtra, tenantId]);
      }
      await exec(
        `INSERT INTO sms_usage (tenant_id, month, sent) VALUES (?, ?, ?)
         ON CONFLICT(tenant_id, month) DO UPDATE SET sent = sent + excluded.sent`,
        [tenantId, currentMonth(), n],
      );
    },
  });
}

/**
 * How sign-up/login codes would go out right now: through the login-code
 * pattern, the panel's sender line, or not at all (nobody can sign up).
 */
export async function otpRoute(): Promise<{ via: "pattern" | "line" | "none"; reason: string | null }> {
  const panel = await platformPanel();
  if (!panel) return { via: "none", reason: "نام کاربری و کلید پنل ملی‌پیامک ذخیره نشده است" };
  if (((await getPlatformSetting(PLATFORM_SMS_KEYS.otpBodyId)) ?? "").trim()) return { via: "pattern", reason: null };
  if (panel.from) return { via: "line", reason: null };
  return { via: "none", reason: "نه کد پترن «کد ورود» گذاشته شده و نه شمارهٔ فرستنده" };
}

/** Sends a sign-up/login code through the platform panel. */
export async function sendOtpSms(phone: string, code: string, appName: string): Promise<SendSmsResult> {
  const panel = await platformPanel();
  if (!panel) return { ok: false, error: "پنل پیامک سامانه تنظیم نشده است" };
  const bodyId = ((await getPlatformSetting(PLATFORM_SMS_KEYS.otpBodyId)) ?? "").trim();
  if (bodyId) return sendWithPanel(panel, phone, { bodyId, args: [code] });
  if (!panel.from) return { ok: false, error: "شمارهٔ فرستندهٔ پنل سامانه تنظیم نشده است" };
  return sendWithPanel(panel, phone, { text: `کد ورود ${appName}: ${code}\nاین کد را به کسی ندهید.` });
}

// ── Low-credit alert for the platform panel ──────────────────────────────────
export const CREDIT_KEYS = {
  /** Alert when the panel's credit drops below this number (0/empty = off). */
  threshold: "sms_credit_alert_below",
  /** Mobile number that gets the alert SMS. */
  phone: "sms_credit_alert_phone",
  /** Last check: JSON { credit, checkedAt, error } */
  last: "sms_credit_last",
  /** Unix seconds of the last alert sent (cleared once the credit is back up). */
  alertedAt: "sms_credit_alerted_at",
} as const;

const ALERT_EVERY_SEC = 24 * 3600;

export interface CreditStatus {
  credit: number | null;
  checkedAt: number | null;
  error: string | null;
  threshold: number;
  low: boolean;
  alertedAt: number | null;
}

export async function creditStatus(): Promise<CreditStatus> {
  const threshold = Number((await getPlatformSetting(CREDIT_KEYS.threshold)) ?? 0) || 0;
  let last: { credit?: number | null; checkedAt?: number; error?: string | null } = {};
  try {
    last = JSON.parse((await getPlatformSetting(CREDIT_KEYS.last)) ?? "{}");
  } catch {
    last = {};
  }
  const credit = typeof last.credit === "number" ? last.credit : null;
  const alertedAt = Number((await getPlatformSetting(CREDIT_KEYS.alertedAt)) ?? 0) || null;
  return {
    credit,
    checkedAt: last.checkedAt ?? null,
    error: last.error ?? null,
    threshold,
    low: threshold > 0 && credit !== null && credit < threshold,
    alertedAt,
  };
}

/**
 * Reads the panel's credit and, when it is below the owner's threshold, texts
 * the owner once a day until it is topped up. `sendAlert` lets the test and
 * admin "check now" button skip the SMS.
 */
export async function checkPanelCredit(opts: { sendAlert?: boolean; nowSec?: number } = {}): Promise<CreditStatus> {
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const panel = await platformPanel();
  if (!panel) {
    await setPlatformSetting(CREDIT_KEYS.last, JSON.stringify({ credit: null, checkedAt: now, error: "پنل پیامک تنظیم نشده است" }));
    return creditStatus();
  }
  const r = await creditOfPanel(panel);
  await setPlatformSetting(
    CREDIT_KEYS.last,
    JSON.stringify(r.ok ? { credit: r.credit ?? 0, checkedAt: now, error: null } : { credit: null, checkedAt: now, error: r.error ?? "استعلام ناموفق" }),
  );
  const status = await creditStatus();
  if (!r.ok) return status;
  if (!status.low) {
    if (status.alertedAt) await setPlatformSetting(CREDIT_KEYS.alertedAt, null);
    return creditStatus();
  }
  if (opts.sendAlert === false) return status;
  if (status.alertedAt && now - status.alertedAt < ALERT_EVERY_SEC) return status;
  const phone = normalizePhone((await getPlatformSetting(CREDIT_KEYS.phone)) ?? "");
  if (!phone || !panel.from) return status;
  const appName = ((await getPlatformSetting("app_name")) ?? "").trim() || "سامانهٔ مطب";
  const credit = Math.floor(status.credit ?? 0).toLocaleString("en-US");
  const sent = await sendWithPanel(panel, phone, {
    text: `${appName}: اعتبار پنل ملی‌پیامک به ${credit} رسیده است (کمتر از ${status.threshold.toLocaleString("en-US")}). برای قطع نشدن پیامک مطب‌ها، پنل را شارژ کنید.`,
  });
  if (sent.ok) {
    await setPlatformSetting(CREDIT_KEYS.alertedAt, String(now));
    logger.warn({ credit: status.credit, threshold: status.threshold }, "SMS panel credit low: owner alerted");
  } else {
    logger.error({ error: sent.error }, "SMS panel credit low: alert SMS failed");
  }
  return creditStatus();
}

/** Checks the panel credit an hour after start and then every hour. */
export function startCreditWatch(): void {
  const tick = () => {
    checkPanelCredit().catch((err) => logger.error({ err }, "SMS credit check failed"));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}

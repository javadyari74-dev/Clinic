// Central SMS panel for all clinics (online mode): every clinic's messages go
// through the platform owner's Melipayamak account, within the monthly
// quota of the clinic's plan.
import { currentTenantId } from "@workspace/db";
import {
  setSmsPlatformHooks,
  sendWithPanel,
  SMS_SETTING_KEYS,
  type SmsSettings,
  type SendSmsResult,
} from "../lib/sms";
import { tehranShamsi } from "../lib/tehran-time";
import { effectivePlan } from "./plans";
import { getTenant } from "./tenants";
import { exec, getPlatformSetting, q1 } from "./store";

export const PLATFORM_SMS_KEYS = {
  username: "sms_username",
  password: "sms_password",
  from: "sms_from",
  /** "normal" (free text from the clinic's templates) or "pattern" (codes below) */
  sendMode: "sms_send_mode",
  /** Pattern for sign-up/login codes: {0} = the code */
  otpBodyId: "sms_bodyid_otp",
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

export async function smsQuotaStatus(tenantId: number): Promise<{ allowed: boolean; quota: number; used: number; reason?: string }> {
  const tenant = await getTenant(tenantId);
  if (!tenant) return { allowed: false, quota: 0, used: 0, reason: "مطب پیدا نشد" };
  const eff = await effectivePlan(tenant);
  const used = await smsUsedThisMonth(tenantId);
  const quota = eff.plan.smsMonthlyQuota;
  if (!eff.features.has("sms")) {
    return { allowed: false, quota, used, reason: "پیامک در اشتراک فعلی مطب فعال نیست" };
  }
  if (used >= quota) {
    return { allowed: false, quota, used, reason: `سهمیهٔ پیامک این ماه (${quota} پیامک) تمام شده است` };
  }
  return { allowed: true, quota, used };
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
    async beforeSend() {
      const tenantId = currentTenantId();
      if (tenantId === null) return "مطب مشخص نیست";
      const status = await smsQuotaStatus(tenantId);
      return status.allowed ? null : status.reason ?? "ارسال پیامک مجاز نیست";
    },
    async quotaStatus() {
      const tenantId = currentTenantId();
      if (tenantId === null) return { quota: 0, used: 0, reason: "مطب مشخص نیست" };
      return smsQuotaStatus(tenantId);
    },
    async patternCode(key) {
      return ((await getPlatformSetting(key)) ?? "").trim();
    },
    async afterSend(sent) {
      const tenantId = currentTenantId();
      if (!sent || tenantId === null) return;
      await exec(
        `INSERT INTO sms_usage (tenant_id, month, sent) VALUES (?, ?, 1)
         ON CONFLICT(tenant_id, month) DO UPDATE SET sent = sent + 1`,
        [tenantId, currentMonth()],
      );
    },
  });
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

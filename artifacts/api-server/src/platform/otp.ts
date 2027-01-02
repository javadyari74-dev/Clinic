// One-time SMS codes for clinic owners: sign-up and login by mobile number.
import crypto from "node:crypto";
import { logger } from "../lib/logger";
import { sendOtpSms } from "./central-sms";
import { exec, q1, setPlatformSetting } from "./store";

/** Last failed attempt to text a code (shown to the platform owner): JSON { at, error } */
export const OTP_LAST_ERROR_KEY = "otp_last_error";

const CODE_TTL_SEC = 180;
const RESEND_AFTER_SEC = 60;
const MAX_PER_PHONE_PER_HOUR = 5;
const MAX_PER_IP_PER_HOUR = 20;
const MAX_ATTEMPTS = 5;

const PEPPER = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "dev-only-insecure-secret";

function hashCode(phone: string, code: string): string {
  return crypto.createHmac("sha256", PEPPER).update(`${phone}:${code}`).digest("hex");
}

/** Last code generated, for automated tests only. */
export let lastOtpForTests: { phone: string; code: string } | null = null;

export type OtpRequestResult =
  | { ok: true; expiresIn: number; resendIn: number }
  | { ok: false; status: number; error: string; retryAfter?: number };

export async function requestOtp(phone: string, ip: string, appName: string): Promise<OtpRequestResult> {
  const now = Math.floor(Date.now() / 1000);
  const last = await q1<{ created_at: number }>(
    "SELECT created_at FROM otp_codes WHERE phone = ? ORDER BY created_at DESC LIMIT 1",
    [phone],
  );
  if (last && now - Number(last.created_at) < RESEND_AFTER_SEC) {
    const retryAfter = RESEND_AFTER_SEC - (now - Number(last.created_at));
    return { ok: false, status: 429, error: `لطفاً ${retryAfter} ثانیهٔ دیگر دوباره تلاش کنید`, retryAfter };
  }
  const perPhone = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM otp_codes WHERE phone = ? AND created_at > ?", [phone, now - 3600]);
  const perIp = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM otp_codes WHERE ip = ? AND created_at > ?", [ip, now - 3600]);
  if (Number(perPhone?.n ?? 0) >= MAX_PER_PHONE_PER_HOUR || Number(perIp?.n ?? 0) >= MAX_PER_IP_PER_HOUR) {
    return { ok: false, status: 429, error: "تعداد درخواست کد زیاد بوده است؛ یک ساعت دیگر تلاش کنید" };
  }

  const code = String(crypto.randomInt(10000, 100000));
  await exec("INSERT INTO otp_codes (phone, code_hash, expires_at, ip, created_at) VALUES (?, ?, ?, ?, ?)", [
    phone,
    hashCode(phone, code),
    now + CODE_TTL_SEC,
    ip,
    now,
  ]);
  if (process.env.NODE_ENV === "test") lastOtpForTests = { phone, code };

  const sent = await sendOtpSms(phone, code, appName);
  await setPlatformSetting(OTP_LAST_ERROR_KEY, sent.ok ? null : JSON.stringify({ at: now, error: sent.error ?? "ارسال ناموفق" })).catch(() => {});
  if (!sent.ok) {
    if (process.env.NODE_ENV !== "production") {
      // Development without an SMS panel: the code is in the server log.
      logger.warn({ phone, code, error: sent.error }, "OTP SMS not sent (development: code logged)");
    } else {
      logger.error({ error: sent.error }, "OTP SMS not sent");
      await exec("DELETE FROM otp_codes WHERE phone = ? AND created_at = ?", [phone, now]);
      return { ok: false, status: 503, error: "ارسال پیامک کد انجام نشد؛ کمی بعد دوباره تلاش کنید" };
    }
  }
  return { ok: true, expiresIn: CODE_TTL_SEC, resendIn: RESEND_AFTER_SEC };
}

/** Checks a code; each code works once and allows a few wrong attempts. */
export async function verifyOtp(phone: string, code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = Math.floor(Date.now() / 1000);
  const row = await q1<{ id: number; code_hash: string; expires_at: number; attempts: number }>(
    "SELECT id, code_hash, expires_at, attempts FROM otp_codes WHERE phone = ? AND used = 0 ORDER BY created_at DESC LIMIT 1",
    [phone],
  );
  if (!row || Number(row.expires_at) < now) return { ok: false, error: "کد منقضی شده است؛ کد جدید بگیرید" };
  if (Number(row.attempts) >= MAX_ATTEMPTS) return { ok: false, error: "تعداد تلاش‌ها زیاد بود؛ کد جدید بگیرید" };
  const expected = Buffer.from(row.code_hash, "hex");
  const got = Buffer.from(hashCode(phone, String(code).trim()), "hex");
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) {
    await exec("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?", [row.id]);
    return { ok: false, error: "کد اشتباه است" };
  }
  const claimed = await exec("UPDATE otp_codes SET used = 1 WHERE id = ? AND used = 0", [row.id]);
  if (claimed.changes !== 1) return { ok: false, error: "این کد قبلاً استفاده شده است" };
  return { ok: true };
}

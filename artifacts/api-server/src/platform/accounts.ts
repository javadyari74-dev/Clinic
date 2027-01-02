// Online version: each person's own account settings — their mobile number,
// two-step login by SMS code, and their password — plus the parts of login
// that use them (mobile number + password, and the second step).
import bcrypt from "bcryptjs";
import { Router, type IRouter, type Request } from "express";
import { eq } from "drizzle-orm";
import { currentTenantId, db, isMultiTenant, usersTable } from "@workspace/db";
import { requireAuth } from "../lib/auth";
import { normalizePhone } from "../lib/sms";
import { logger } from "../lib/logger";
import { applyWelcomeOffer } from "./extras";
import { requestOtp, verifyOtp } from "./otp";
import { exec, getPlatformSetting, q1 } from "./store";
import { getTenant, getTenantByOwnerPhone, withClinic, type TenantRow } from "./tenants";

const DEFAULT_APP_NAME = "نرم‌افزار مدیریت مطب زیبایی";
const DESKTOP_DEFAULT_PASSWORD = "admin123";

const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

const ip = (req: Request) => req.ip || req.socket?.remoteAddress || "unknown";

async function appName(): Promise<string> {
  return (await getPlatformSetting("app_name"))?.trim() || DEFAULT_APP_NAME;
}

/** «0912***4567» */
export function maskPhone(phone: string): string {
  return phone.length >= 11 ? `${phone.slice(0, 4)}***${phone.slice(-4)}` : phone;
}

/** A new account's password, or why it can't be used. */
export function passwordError(password: string): string | null {
  if (password.length < 8) return "رمز عبور باید دست‌کم ۸ حرف باشد";
  if (password.length > 64) return "رمز عبور حداکثر ۶۴ حرف باشد";
  if (password === DESKTOP_DEFAULT_PASSWORD) return "این رمز ساده است؛ رمز دیگری بگذارید";
  return null;
}

/** A sign-up username: English letters, digits, «_» or «.», starting with a letter (never a phone number). */
export function usernameError(username: string): string | null {
  if (!/^[a-z][a-z0-9_.]{2,29}$/.test(username)) return "نام کاربری ۳ تا ۳۰ حرف انگلیسی باشد، با حرف شروع شود و فقط حرف، عدد، «_» یا «.» داشته باشد";
  return null;
}

interface SecurityRow { phone: string | null; two_factor: number; username: string | null }

async function securityRow(tenantId: number, userId: number, username: string): Promise<SecurityRow | undefined> {
  const row = await q1<SecurityRow>("SELECT phone, two_factor, username FROM user_security WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]);
  // A deleted user's id given to someone new must not inherit the old person's settings
  return row && (!row.username || row.username === username) ? row : undefined;
}

async function saveSecurity(tenantId: number, userId: number, username: string, patch: { phone?: string | null; twoFactor?: boolean }) {
  const old = await securityRow(tenantId, userId, username);
  const phone = patch.phone !== undefined ? patch.phone : old?.phone ?? null;
  const twoFactor = patch.twoFactor !== undefined ? patch.twoFactor : Boolean(old?.two_factor);
  await exec(
    `INSERT INTO user_security (tenant_id, user_id, username, phone, two_factor, updated_at) VALUES (?, ?, ?, ?, ?, unixepoch())
     ON CONFLICT(tenant_id, user_id) DO UPDATE SET username = excluded.username, phone = excluded.phone,
       two_factor = excluded.two_factor, updated_at = excluded.updated_at`,
    [tenantId, userId, username, phone, twoFactor ? 1 : 0],
  );
}

/** The mobile number of this person: the clinic's owner number for its owner, their own for everyone else. */
function userPhone(tenant: TenantRow, userId: number, row: SecurityRow | undefined): string | null {
  if (Number(tenant.owner_user_id) === userId) return tenant.owner_phone ?? null;
  return row?.phone ?? null;
}

/** Turns off two-step login (after the owner or the platform admin sets a new password for someone who lost their phone). */
export async function clearTwoFactor(tenantId: number, userId: number): Promise<void> {
  await exec("UPDATE user_security SET two_factor = 0, updated_at = unixepoch() WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]);
}

export type SecondStep = { ok: true } | { ok: false; status: number; body: Record<string, unknown> };

/**
 * The second step of a password login, for people who turned it on:
 * without a code, a code is texted to their mobile; with one, it is checked.
 */
export async function loginSecondStep(tenantId: number, user: { id: number; username: string }, code: unknown, clientIp: string): Promise<SecondStep> {
  const tenant = await getTenant(tenantId);
  if (!tenant) return { ok: true };
  const row = await securityRow(tenantId, user.id, user.username);
  if (!row?.two_factor) return { ok: true };
  const phone = userPhone(tenant, user.id, row);
  if (!phone) return { ok: true };
  const phoneHint = maskPhone(phone);
  const typed = toLatinDigits(String(code ?? "")).trim();
  if (typed) {
    const v = await verifyOtp(phone, typed);
    if (v.ok) return { ok: true };
    return { ok: false, status: 401, body: { code: "two_factor_invalid", message: v.error, phoneHint } };
  }
  const sent = await requestOtp(phone, clientIp, await appName());
  if (sent.ok || sent.status === 429) {
    return {
      ok: false,
      status: 403,
      body: {
        code: "two_factor_required",
        phoneHint,
        resendIn: sent.ok ? sent.resendIn : sent.retryAfter ?? 60,
        message: sent.ok
          ? `کد ورود به \u2066${phoneHint}\u2069 پیامک شد؛ آن را وارد کنید.`
          : `کد ورود کمی پیش به \u2066${phoneHint}\u2069 پیامک شده است؛ اگر نرسیده یا استفاده شده، بعد از ${String(sent.retryAfter ?? 60).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)])} ثانیه «ارسال دوبارهٔ کد» را بزنید.`,
      },
    };
  }
  return { ok: false, status: sent.status, body: { message: sent.error } };
}

/**
 * Mobile number + password login: the clinic whose owner has this number, if
 * the password is the owner's. (Owners who signed up with an SMS code have their
 * first number as username; a number added or changed later still logs them in.)
 */
export async function ownerByPhone(phone: string, password: string): Promise<{ tenantId: number; username: string } | null> {
  const tenant = await getTenantByOwnerPhone(phone);
  if (!tenant?.owner_user_id || tenant.status !== "active") return null;
  const owner = await withClinic(tenant.id, () => db.select().from(usersTable).where(eq(usersTable.id, Number(tenant.owner_user_id))).get()).catch(() => undefined);
  if (!owner || !owner.isActive || !(await bcrypt.compare(password, owner.password))) return null;
  return { tenantId: tenant.id, username: owner.username };
}

/** The owner's username in this clinic, when `phone` is its owner's number. */
export async function ownerUsernameForPhone(tenant: TenantRow, phone: string): Promise<string | null> {
  if (!tenant.owner_user_id || tenant.owner_phone !== phone) return null;
  const owner = await withClinic(tenant.id, () => db.select({ username: usersTable.username }).from(usersTable).where(eq(usersTable.id, Number(tenant.owner_user_id))).get()).catch(() => undefined);
  return owner?.username ?? null;
}

// ── The account security page ─────────────────────────────────────────────────
export const accountRouter: IRouter = Router();

async function me(req: Request) {
  const tenantId = currentTenantId();
  if (!isMultiTenant() || tenantId === null) return null;
  const tenant = await getTenant(tenantId);
  const user = await db.select().from(usersTable).where(eq(usersTable.id, req.jwtUser!.sub)).get();
  if (!tenant || !user) return null;
  const row = await securityRow(tenantId, user.id, user.username);
  return { tenant, user, row, isOwner: Number(tenant.owner_user_id) === user.id, phone: userPhone(tenant, user.id, row) };
}

accountRouter.get("/clinic/security", requireAuth, async (req, res) => {
  const m = await me(req);
  if (!m) return void res.status(404).json({ message: "این بخش فقط در نسخهٔ آنلاین است" });
  res.json({
    username: m.user.username,
    isOwner: m.isOwner,
    phone: m.phone,
    twoFactor: Boolean(m.row?.two_factor) && Boolean(m.phone),
    welcomePending: m.isOwner && Number(m.tenant.welcome_pending ?? 0) === 1,
  });
});

accountRouter.post("/clinic/security/phone/request", requireAuth, async (req, res) => {
  const m = await me(req);
  if (!m) return void res.status(404).end();
  const phone = normalizePhone(toLatinDigits(String(req.body?.phone ?? "")));
  if (!phone) return void res.status(400).json({ message: "شمارهٔ موبایل معتبر نیست" });
  if (phone === m.phone) return void res.status(400).json({ message: "این شماره همین الان روی حساب شماست" });
  if (m.isOwner) {
    const other = await getTenantByOwnerPhone(phone);
    if (other && other.id !== m.tenant.id) return void res.status(409).json({ message: "این شماره برای مطب دیگری ثبت شده است" });
  }
  const r = await requestOtp(phone, ip(req), await appName());
  if (!r.ok) return void res.status(r.status).json({ message: r.error, retryAfter: r.retryAfter ?? null });
  res.json({ ok: true, resendIn: r.resendIn });
});

accountRouter.post("/clinic/security/phone/verify", requireAuth, async (req, res) => {
  const m = await me(req);
  if (!m) return void res.status(404).end();
  const phone = normalizePhone(toLatinDigits(String(req.body?.phone ?? "")));
  const code = toLatinDigits(String(req.body?.code ?? "")).trim();
  if (!phone || !/^\d{4,6}$/.test(code)) return void res.status(400).json({ message: "شماره یا کد معتبر نیست" });
  const v = await verifyOtp(phone, code);
  if (!v.ok) return void res.status(401).json({ message: v.error });
  let welcomeDays: number | null = null;
  if (m.isOwner) {
    const other = await getTenantByOwnerPhone(phone);
    if (other && other.id !== m.tenant.id) return void res.status(409).json({ message: "این شماره برای مطب دیگری ثبت شده است" });
    await exec("UPDATE tenants SET owner_phone = ? WHERE id = ?", [phone, m.tenant.id]);
    if (Number(m.tenant.welcome_pending ?? 0) === 1) {
      await exec("UPDATE tenants SET welcome_pending = 0 WHERE id = ?", [m.tenant.id]);
      welcomeDays = await giveWelcomeOnce((await getTenant(m.tenant.id))!, phone);
    }
  }
  await saveSecurity(m.tenant.id, m.user.id, m.user.username, { phone });
  res.json({ ok: true, phone, welcomeDays });
});

/**
 * The welcome free period, once per mobile number: a number that already had
 * it (on this or another clinic) doesn't get it again.
 */
export async function giveWelcomeOnce(tenant: TenantRow, phone: string): Promise<number | null> {
  const used = await exec("INSERT OR IGNORE INTO welcome_phones (phone, tenant_id) VALUES (?, ?)", [phone, tenant.id]);
  if (used.changes !== 1) return null;
  try {
    const expiresAt = await applyWelcomeOffer(tenant);
    if (expiresAt === null) return null;
    return Math.max(1, Math.round((expiresAt - Math.floor(Date.now() / 1000)) / 86400));
  } catch (err) {
    logger.error({ err, tenantId: tenant.id }, "Welcome free period was not given");
    return null;
  }
}

async function passwordMatches(user: typeof usersTable.$inferSelect, password: unknown): Promise<boolean> {
  return typeof password === "string" && password.length > 0 && bcrypt.compare(password, user.password);
}

accountRouter.put("/clinic/security/two-factor", requireAuth, async (req, res) => {
  const m = await me(req);
  if (!m) return void res.status(404).end();
  const enabled = req.body?.enabled === true;
  if (!(await passwordMatches(m.user, req.body?.password))) return void res.status(400).json({ message: "رمز فعلی اشتباه است" });
  if (enabled && !m.phone) return void res.status(400).json({ message: "اول شمارهٔ موبایل خود را اضافه و تأیید کنید" });
  await saveSecurity(m.tenant.id, m.user.id, m.user.username, { twoFactor: enabled });
  res.json({ ok: true, twoFactor: enabled });
});

accountRouter.put("/clinic/security/password", requireAuth, async (req, res) => {
  const m = await me(req);
  if (!m) return void res.status(404).end();
  if (!(await passwordMatches(m.user, req.body?.current))) return void res.status(400).json({ message: "رمز فعلی اشتباه است" });
  const next = String(req.body?.next ?? "");
  const error = passwordError(next);
  if (error) return void res.status(400).json({ message: error });
  await db.update(usersTable).set({ password: await bcrypt.hash(next, 10) }).where(eq(usersTable.id, m.user.id)).run();
  res.json({ ok: true });
});

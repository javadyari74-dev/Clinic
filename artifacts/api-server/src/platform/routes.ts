// Online-mode routes: clinic sign-up and owner login by SMS code, the
// clinic's plan, and resolving which clinic a request belongs to.
import fs from "node:fs";
import path from "node:path";
import { Router, type IRouter, type RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";
import { announcementsForTenant, getMenuLayout, getWelcomeOffer, listSmsPacks } from "./extras";
import { currentTenantId, db, isMultiTenant, runWithClinicDb, usersTable } from "@workspace/db";
import { signToken, verifyToken, requireAuth, requireAdmin } from "../lib/auth";
import { normalizePhone } from "../lib/sms";
import { logger } from "../lib/logger";
import { FEATURES, effectivePlan, isOnSale, listPlans } from "./plans";
import { accessClosed } from "./features";
import { findLoginTenant, refreshTenantLogins } from "./logins";
import { allow, blocked, clear, record } from "./throttle";
import { bazaarPayload, bazaarRouter } from "./bazaar";
import { accountRouter, giveWelcomeOnce, ownerByPhone, ownerUsernameForPhone, passwordError, usernameError } from "./accounts";
import { smsUsedThisMonth } from "./central-sms";
import { requestOtp, verifyOtp } from "./otp";
import { createTenant, getClinicDb, getTenant, getTenantByCode, getTenantByOwnerPhone, clinicDbPath, touchTenant, type TenantRow } from "./tenants";
import { exec, getPlatformSetting, q1 } from "./store";

const SECRET = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "dev-only-insecure-secret";
export const DEFAULT_APP_NAME = "نرم‌افزار مدیریت مطب زیبایی";

export async function appName(): Promise<string> {
  return (await getPlatformSetting("app_name"))?.trim() || DEFAULT_APP_NAME;
}

const toLatinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

function clientIp(req: Parameters<RequestHandler>[0]): string {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

// ── Which clinic does this request belong to? ───────────────────────────────
// From the clinic id in the token, or (for the staff login form) from the
// clinic code in the body. Everything after this runs against that clinic's
// database.
const NO_CLINIC_PATHS = [/^\/healthz/, /^\/platform\//, /^\/platform-admin(\/|$)/];

const LOGIN_FAILS = 8;
const LOGIN_WINDOW = 15 * 60_000;

export const resolveClinic: RequestHandler = (req, res, next) => {
  if (!isMultiTenant() || NO_CLINIC_PATHS.some((re) => re.test(req.path))) return next();
  (async () => {
    let tenantId: number | null = null;
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      try {
        const payload = verifyToken(header.slice(7));
        if (typeof payload.tid === "number") tenantId = payload.tid;
      } catch {
        /* requireAuth answers 401 */
      }
    }
    if (req.path === "/auth/login" && req.method === "POST") {
      // حدس زدن رمز: بعد از ۸ رمز اشتباه برای یک نام کاربری، ۱۵ دقیقه صبر
      const who = `login:${clientIp(req)}:${toLatinDigits(String(req.body?.username ?? "")).trim().toLowerCase()}`;
      if (blocked(who, LOGIN_FAILS)) {
        res.status(429).json({ message: "چند بار رمز اشتباه وارد شد؛ ۱۵ دقیقهٔ دیگر دوباره امتحان کنید" });
        return;
      }
      res.on("finish", () => {
        if (res.statusCode === 401) record(who, LOGIN_WINDOW);
        else if (res.statusCode === 200) clear(who);
      });
    }
    if (tenantId === null && req.path === "/auth/login" && req.method === "POST") {
      const code = toLatinDigits(String(req.body?.clinicCode ?? "")).trim();
      if (code) {
        const tenant = await getTenantByCode(code);
        if (!tenant) {
          res.status(401).json({ message: "کد مطب، نام کاربری یا رمز عبور اشتباه است" });
          return;
        }
        tenantId = tenant.id;
        // مدیر مطب با شمارهٔ موبایل فعلی‌اش (اگر نام کاربری‌اش چیز دیگری است)
        const phone = /^[0-9+۰-۹]{10,14}$/.test(String(req.body?.username ?? "").trim()) ? normalizePhone(String(req.body.username)) : null;
        const ownerName = phone ? await ownerUsernameForPhone(tenant, phone) : null;
        if (ownerName && req.body) req.body.username = ownerName;
      } else {
        // بدون کد مطب: مطب از روی نام کاربری و رمز پیدا می‌شود
        const username = toLatinDigits(String(req.body?.username ?? "")).trim();
        if (req.body) req.body.username = username;
        // شمارهٔ موبایل + رمز: مدیر مطبی که این شماره را دارد
        const phone = /^[0-9+]{10,14}$/.test(username) ? normalizePhone(username) : null;
        const owner = phone ? await ownerByPhone(phone, String(req.body?.password ?? "")) : null;
        if (owner && req.body) req.body.username = owner.username;
        const match = owner ? ({ kind: "one", tenantId: owner.tenantId } as const) : await findLoginTenant(username, String(req.body?.password ?? ""));
        if (match.kind === "none") {
          res.status(401).json({ message: "نام کاربری یا رمز عبور اشتباه است" });
          return;
        }
        if (match.kind === "many") {
          res.status(409).json({ code: "clinic_code_required", message: "این نام کاربری در بیش از یک مطب هست؛ کد مطب را هم وارد کنید" });
          return;
        }
        tenantId = match.tenantId;
      }
    }
    if (tenantId === null) return next();
    const tenant = await getTenant(tenantId);
    if (!tenant) {
      res.status(401).json({ message: "مطب پیدا نشد" });
      return;
    }
    if (tenant.status !== "active") {
      res.status(403).json({ code: "clinic_suspended", error: "حساب این مطب غیرفعال شده است؛ با پشتیبانی تماس بگیرید", message: "حساب این مطب غیرفعال شده است؛ با پشتیبانی تماس بگیرید" });
      return;
    }
    const clinicDb = await getClinicDb(tenantId);
    void touchTenant(tenantId).catch(() => {});
    runWithClinicDb({ db: clinicDb, dbPath: clinicDbPath(tenantId), tenantId }, next);
  })().catch(next);
};

// ── Public / clinic routes ─────────────────────────────────────────────────────
const router: IRouter = Router();

/** What the public pages read; the server also renders those pages with it for search engines. */
export async function publicPlatformInfo() {
  return {
    multiTenant: true as const,
    appName: await appName(),
    supportPhone: (await getPlatformSetting("support_phone")) ?? "",
    contactAddress: (await getPlatformSetting("contact_address")) ?? "",
    contactEmail: (await getPlatformSetting("contact_email")) ?? "",
    welcomeText: await welcomeText(),
  };
}

router.get("/platform/info", async (_req, res) => {
  if (!isMultiTenant()) {
    res.json({ multiTenant: false });
    return;
  }
  res.json(await publicPlatformInfo());
});

/**
 * صفحهٔ معرفی سایت (بدون ورود): پلن‌هایی که فروشی‌اند، با همان قیمتی که مدیر سامانه گذاشته.
 * Feature keys come as their Persian labels; nothing about clinics is exposed.
 */
export async function publicPlans() {
  const label = new Map(FEATURES.map((f) => [f.key, f.label]));
  const core = new Set(FEATURES.filter((f) => f.core).map((f) => f.key));
  const plans = (await listPlans()).filter(isOnSale);
  return {
    features: FEATURES.map((f) => f.label),
    plans: plans.map((p) => ({
      key: p.key,
      name: p.name,
      description: p.description,
      // ویژگی‌های متمایز اول، پایه‌ها (داشبورد، مراجعین…) آخر
      features: [...p.features.filter((k) => !core.has(k)), ...p.features.filter((k) => core.has(k))]
        .map((k) => label.get(k) ?? null)
        .filter((x): x is string => Boolean(x)),
      priceToman: p.priceToman,
      durationDays: p.durationDays,
      isFree: p.isFree,
      smsMonthlyQuota: p.smsMonthlyQuota,
      maxUsers: p.maxUsers,
    })),
  };
}

router.get("/platform/plans", async (_req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  res.json(await publicPlans());
});

// ── App downloads (Windows installer, Android APK) ─────────────────────────────
// Files in DOWNLOADS_DIR (deploy/downloads on the server) are served at /downloads/;
// the site shows a download button only for the apps that are there.
export function downloadsDir(): string | null {
  return process.env["DOWNLOADS_DIR"]?.trim() || null;
}

type DownloadInfo = { url: string; file: string; version: string | null; sizeMb: number };

function newestDownload(dir: string, ext: string): DownloadInfo | null {
  let best: { file: string; mtime: number; size: number } | null = null;
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.toLowerCase().endsWith(ext) || file.startsWith(".")) continue;
      const st = fs.statSync(path.join(dir, file));
      if (st.isFile() && (!best || st.mtimeMs > best.mtime)) best = { file, mtime: st.mtimeMs, size: st.size };
    }
  } catch {
    return null;
  }
  if (!best) return null;
  return {
    url: `/downloads/${encodeURIComponent(best.file)}`,
    file: best.file,
    version: best.file.match(/(\d+\.\d+\.\d+)/)?.[1] ?? null,
    sizeMb: Math.max(0.1, Math.round((best.size / 1048576) * 10) / 10),
  };
}

export function publicDownloads() {
  const dir = downloadsDir();
  return { windows: dir ? newestDownload(dir, ".exe") : null, android: dir ? newestDownload(dir, ".apk") : null };
}

router.get("/platform/downloads", (_req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  res.json(publicDownloads());
});

/** The sign-up page's line about the free period, only while it is on. */
async function welcomeText(): Promise<string> {
  const offer = await getWelcomeOffer();
  if (!offer.enabled || offer.days < 1) return "";
  return offer.text || `${lengthText(offer.days)} اول رایگان`;
}

/** «۲ ماه» when the days are about a whole number of months, else «۱۴ روز». */
function lengthText(days: number): string {
  const months = Math.round((days * 12) / 365);
  const fa = (n: number) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
  return months >= 1 && Math.abs(Math.round((months * 365) / 12) - days) <= 3 ? `${fa(months)} ماه` : `${fa(days)} روز`;
}

/**
 * صفحهٔ ورود: مطب با شمارهٔ موبایل مدیرش یا کد مطب پیدا می‌شود و فهرست افرادش
 * (نام کاربری و نقش) نشان داده می‌شود تا هر کس روی خودش بزند و فقط رمزش را بنویسد.
 */
router.post("/platform/clinic-lookup", async (req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  if (!allow(`lookup:${clientIp(req)}`, 30, 10 * 60_000)) {
    res.status(429).json({ message: "تعداد جست‌وجو زیاد بود؛ چند دقیقهٔ دیگر امتحان کنید" });
    return;
  }
  const raw = toLatinDigits(String(req.body?.clinic ?? "")).replace(/[\s-]/g, "");
  const phone = raw.length >= 10 ? normalizePhone(raw) : null;
  const tenant = phone ? await getTenantByOwnerPhone(phone) : raw ? await getTenantByCode(raw) : undefined;
  if (!tenant) {
    res.status(404).json({ message: "مطبی با این شماره یا کد پیدا نشد" });
    return;
  }
  if (tenant.status !== "active") {
    res.status(403).json({ message: "حساب این مطب غیرفعال شده است؛ با پشتیبانی تماس بگیرید" });
    return;
  }
  const clinicDb = await getClinicDb(tenant.id);
  const users = await runWithClinicDb({ db: clinicDb, dbPath: clinicDbPath(tenant.id), tenantId: tenant.id }, () =>
    db.select({ id: usersTable.id, username: usersTable.username, role: usersTable.role, isActive: usersTable.isActive }).from(usersTable).all(),
  );
  const rank = (u: { id: number; role: string }) => (u.id === tenant.owner_user_id ? 0 : u.role === "admin" ? 1 : u.role === "staff" ? 2 : 3);
  res.json({
    code: tenant.code,
    name: tenant.name,
    users: users
      .filter((u) => u.isActive)
      .sort((a, b) => rank(a) - rank(b) || a.id - b.id)
      .map((u) => ({ username: u.username, role: u.role, owner: u.id === tenant.owner_user_id })),
  });
});

router.post("/platform/otp/request", async (req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  const phone = normalizePhone(toLatinDigits(String(req.body?.phone ?? "")));
  if (!phone) {
    res.status(400).json({ message: "شمارهٔ موبایل معتبر نیست" });
    return;
  }
  const r = await requestOtp(phone, clientIp(req), await appName());
  if (!r.ok) {
    res.status(r.status).json({ message: r.error, retryAfter: r.retryAfter ?? null });
    return;
  }
  res.json({ ok: true, expiresIn: r.expiresIn, resendIn: r.resendIn });
});

function signupToken(phone: string): string {
  return jwt.sign({ phone, purpose: "signup" }, SECRET, { expiresIn: "30m" });
}

async function ownerLogin(tenant: TenantRow) {
  const clinicDb = await getClinicDb(tenant.id);
  return runWithClinicDb({ db: clinicDb, dbPath: clinicDbPath(tenant.id), tenantId: tenant.id }, async () => {
    const user = tenant.owner_user_id
      ? await db.select().from(usersTable).where(eq(usersTable.id, tenant.owner_user_id)).get()
      : undefined;
    if (!user || !user.isActive) return null;
    const permissions = JSON.parse(user.permissions ?? "[]");
    const token = signToken({ sub: user.id, username: user.username, role: user.role as "admin", permissions, tid: tenant.id });
    return { token, user: { id: user.id, username: user.username, role: user.role, permissions } };
  });
}

router.post("/platform/otp/verify", async (req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  const phone = normalizePhone(toLatinDigits(String(req.body?.phone ?? "")));
  const code = toLatinDigits(String(req.body?.code ?? ""));
  if (!phone || !/^\d{4,6}$/.test(code.trim())) {
    res.status(400).json({ message: "شماره یا کد معتبر نیست" });
    return;
  }
  const v = await verifyOtp(phone, code);
  if (!v.ok) {
    res.status(401).json({ message: v.error });
    return;
  }
  const tenant = await getTenantByOwnerPhone(phone);
  if (!tenant) {
    // New owner: proves the number is theirs; they name their clinic next.
    res.json({ needsSignup: true, signupToken: signupToken(phone) });
    return;
  }
  if (tenant.status !== "active") {
    res.status(403).json({ message: "حساب این مطب غیرفعال شده است؛ با پشتیبانی تماس بگیرید" });
    return;
  }
  const login = await ownerLogin(tenant);
  if (!login) {
    res.status(403).json({ message: "حساب مدیر مطب غیرفعال است" });
    return;
  }
  res.json({ needsSignup: false, ...login, clinic: { code: tenant.code, name: tenant.name } });
});

router.post("/platform/signup", async (req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  let phone: string;
  try {
    const payload = jwt.verify(String(req.body?.signupToken ?? ""), SECRET) as { phone?: string; purpose?: string };
    if (payload.purpose !== "signup" || !payload.phone) throw new Error("bad token");
    phone = payload.phone;
  } catch {
    res.status(401).json({ message: "مهلت ثبت‌نام تمام شده است؛ دوباره کد بگیرید" });
    return;
  }
  const name = String(req.body?.clinicName ?? "").trim();
  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ message: "نام مطب را وارد کنید (۲ تا ۸۰ حرف)" });
    return;
  }
  // رمز اختیاری: از این به بعد با شماره + رمز هم وارد می‌شود (بی‌پیامک)
  const password = String(req.body?.password ?? "");
  const pwError = password ? passwordError(password) : null;
  if (pwError) return void res.status(400).json({ message: pwError });
  const ownerName = String(req.body?.ownerName ?? "").trim().slice(0, 80) || null;
  if (await getTenantByOwnerPhone(phone)) {
    res.status(409).json({ message: "برای این شماره قبلاً مطب ثبت شده است؛ وارد شوید" });
    return;
  }
  let tenant: TenantRow;
  try {
    tenant = await createTenant({ name, ownerPhone: phone, ownerPassword: password || undefined, ownerName });
    await refreshTenantLogins(tenant.id).catch(() => {});
  } catch (err) {
    logger.error({ err }, "Clinic sign-up failed");
    res.status(500).json({ message: "ثبت مطب انجام نشد؛ دوباره تلاش کنید" });
    return;
  }
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, source, note) VALUES (?, NULL, 'signup', ?)", [
    tenant.id,
    password ? "ثبت‌نام با موبایل و رمز" : "ثبت‌نام با موبایل",
  ]);
  await giveWelcomeOnce(tenant, phone);
  const login = await ownerLogin(tenant);
  res.status(201).json({ ...login, clinic: { code: tenant.code, name: tenant.name } });
});

const SIGNUPS_PER_IP = 3;
const SIGNUP_WINDOW = 24 * 3600_000;

/**
 * Sign-up with a username and password, without a mobile number. The welcome
 * free period waits until they add and confirm a number (account security page),
 * so made-up accounts don't each get one.
 */
router.post("/platform/signup-username", async (req, res) => {
  if (!isMultiTenant()) return void res.status(404).end();
  const who = `signup-user:${clientIp(req)}`;
  if (blocked(who, SIGNUPS_PER_IP)) {
    res.status(429).json({ message: "از این اینترنت امروز چند حساب ساخته شده است؛ فردا دوباره امتحان کنید یا با شمارهٔ موبایل ثبت‌نام کنید" });
    return;
  }
  const username = toLatinDigits(String(req.body?.username ?? "")).trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  const name = String(req.body?.clinicName ?? "").trim();
  const ownerName = String(req.body?.ownerName ?? "").trim().slice(0, 80) || null;
  const error = usernameError(username) ?? passwordError(password) ?? (name.length < 2 || name.length > 80 ? "نام مطب را وارد کنید (۲ تا ۸۰ حرف)" : null);
  if (error) return void res.status(400).json({ message: error });
  if (await q1("SELECT 1 FROM user_logins WHERE username = ?", [username])) {
    res.status(409).json({ message: "این نام کاربری گرفته شده است؛ نام دیگری انتخاب کنید" });
    return;
  }
  let tenant: TenantRow;
  try {
    tenant = await createTenant({ name, ownerPhone: null, ownerUsername: username, ownerPassword: password, ownerName, welcomePending: true });
    await refreshTenantLogins(tenant.id);
  } catch (err) {
    logger.error({ err }, "Clinic sign-up with a username failed");
    res.status(500).json({ message: "ثبت مطب انجام نشد؛ دوباره تلاش کنید" });
    return;
  }
  record(who, SIGNUP_WINDOW);
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, source, note) VALUES (?, NULL, 'signup', 'ثبت‌نام با نام کاربری')", [tenant.id]);
  const login = await ownerLogin(tenant);
  res.status(201).json({ ...login, clinic: { code: tenant.code, name: tenant.name } });
});

router.use(accountRouter);
router.use(bazaarRouter);

// The clinic's plan, for the app's menu locks and the upgrade screen.
router.get("/clinic/me", requireAuth, async (_req, res) => {
  const tenantId = currentTenantId();
  if (!isMultiTenant() || tenantId === null) {
    res.json({ multiTenant: false });
    return;
  }
  const tenant = await getTenant(tenantId);
  if (!tenant) return void res.status(404).end();
  const eff = await effectivePlan(tenant);
  const plans = (await listPlans()).filter(isOnSale);
  res.json({
    multiTenant: true,
    appName: await appName(),
    clinic: { id: tenant.id, code: tenant.code, name: tenant.name, ownerPhone: tenant.owner_phone },
    /** Everything but buying a subscription is closed (no paid plan, and the owner chose to close) */
    accessClosed: await accessClosed(tenant),
    /** Signed up without a number: the free period starts once one is confirmed */
    welcomePending: Number(tenant.welcome_pending ?? 0) === 1 && (await getWelcomeOffer()).enabled,
    plan: {
      key: eff.plan.key,
      name: eff.plan.name,
      paid: eff.paid,
      expiresAt: eff.expiresAt,
      features: [...eff.features],
      smsMonthlyQuota: eff.plan.smsMonthlyQuota,
      smsUsedThisMonth: await smsUsedThisMonth(tenantId),
      smsExtra: Math.max(0, Number(tenant.sms_extra ?? 0)),
      maxUsers: eff.plan.maxUsers,
      /** A plan only the owner gives (the free period): the app shows days left instead of «renew» */
      forSale: eff.plan.forSale,
    },
    smsPacks: (await listSmsPacks()).filter((p) => p.active && p.priceToman > 0).map((p) => ({ key: p.key, name: p.name, count: p.count, priceToman: p.priceToman, bazaarSku: p.bazaarSku ?? null })),
    /** Payload of a purchase in the Bazaar app (ties it to this clinic) */
    bazaarPayload: bazaarPayload(tenant.id),
    features: FEATURES,
    supportPhone: (await getPlatformSetting("support_phone")) ?? "",
    paymentInfo: (await getPlatformSetting("payment_info")) ?? "",
    menu: await getMenuLayout(),
    announcements: (await announcementsForTenant(tenant)).map((a) => ({
      id: a.id, title: a.title, body: a.body, level: a.level, createdAt: a.createdAt,
    })),
    plans: plans.map((p) => ({
      key: p.key, name: p.name, description: p.description, features: p.features, priceToman: p.priceToman,
      durationDays: p.durationDays, isFree: p.isFree, smsMonthlyQuota: p.smsMonthlyQuota, maxUsers: p.maxUsers,
      bazaarSku: p.bazaarSku, myketSku: p.myketSku,
    })),
  });
});

router.put("/clinic/me", requireAdmin, async (req, res) => {
  const tenantId = currentTenantId();
  if (!isMultiTenant() || tenantId === null) return void res.status(404).end();
  const name = String(req.body?.name ?? "").trim();
  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ message: "نام مطب را وارد کنید (۲ تا ۸۰ حرف)" });
    return;
  }
  await exec("UPDATE tenants SET name = ? WHERE id = ?", [name, tenantId]);
  res.json({ ok: true, name });
});

export default router;

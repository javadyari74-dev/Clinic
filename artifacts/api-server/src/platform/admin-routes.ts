// The platform owner's panel (online mode): clinics, subscriptions, plans and
// the central SMS panel. Separate accounts from any clinic's users.
import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { db, patientsTable, appointmentsTable, usersTable } from "@workspace/db";
import { logger } from "../lib/logger";
import { SMS_SETTING_KEYS } from "../lib/sms";
import { OWNER_REPORT_KEYS } from "../lib/owner-report";
import { FEATURES, FEATURE_KEYS, deletePlan, effectivePlan, getPlan, listPlans, savePlan, type Plan } from "./plans";
import { CREDIT_KEYS, PLATFORM_SMS_KEYS, checkPanelCredit, creditStatus, otpRoute, platformPanel, smsUsedThisMonth } from "./central-sms";
import { OTP_LAST_ERROR_KEY } from "./otp";
import { createTenant, getTenant, getTenantByOwnerPhone, withClinic, type TenantRow } from "./tenants";
import { addSmsExtra, applyWelcomeOffer, listSmsPacks } from "./extras";
import { clearTwoFactor } from "./accounts";
import { refreshTenantLogins } from "./logins";
import { exec, getPlatformSetting, q, q1, setPlatformSetting } from "./store";
import { normalizePhone, sendWithPanel } from "../lib/sms";

const SECRET = process.env.JWT_SECRET ?? process.env.SESSION_SECRET ?? "dev-only-insecure-secret";

interface AdminToken {
  pa: true;
  sub: number;
  username: string;
}

/** Creates the first platform admin from PLATFORM_ADMIN_USERNAME / PLATFORM_ADMIN_PASSWORD. */
export async function ensurePlatformAdmin(): Promise<void> {
  const existing = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM platform_admins");
  if (Number(existing?.n ?? 0) > 0) return;
  const username = (process.env.PLATFORM_ADMIN_USERNAME ?? "").trim().toLowerCase();
  const password = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
  if (!username || password.length < 10) {
    logger.warn("No platform admin yet: set PLATFORM_ADMIN_USERNAME and PLATFORM_ADMIN_PASSWORD (10+ characters) and restart");
    return;
  }
  await exec("INSERT INTO platform_admins (username, password_hash) VALUES (?, ?)", [username, await bcrypt.hash(password, 12)]);
  logger.info({ username }, "Platform admin created");
}

export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const deny = () => void res.status(401).json({ message: "ورود مدیر سامانه لازم است" });
  let payload: Partial<AdminToken>;
  try {
    if (!header?.startsWith("Bearer ")) throw new Error("no token");
    payload = jwt.verify(header.slice(7), SECRET) as Partial<AdminToken>;
    if (payload.pa !== true) throw new Error("not an admin token");
  } catch {
    deny();
    return;
  }
  // A removed admin's token stops working at once, not when it expires.
  q1<{ username: string }>("SELECT username FROM platform_admins WHERE id = ?", [Number(payload.sub)])
    .then((admin) => {
      if (!admin) return deny();
      (req as Request & { platformAdmin?: string }).platformAdmin = admin.username;
      next();
    })
    .catch(next);
}

const router: IRouter = Router();

// Login attempts are slowed per IP to stop password guessing.
const failures = new Map<string, { count: number; until: number }>();

router.post("/platform-admin/login", async (req, res) => {
  const ip = req.ip || "unknown";
  const f = failures.get(ip);
  if (f && f.until > Date.now()) {
    res.status(429).json({ message: "چند بار اشتباه وارد شد؛ چند دقیقهٔ دیگر تلاش کنید" });
    return;
  }
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  const admin = await q1<{ id: number; username: string; password_hash: string }>(
    "SELECT * FROM platform_admins WHERE username = ?",
    [username],
  );
  if (!admin || !(await bcrypt.compare(password, admin.password_hash))) {
    const count = (f?.count ?? 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 10 * 60_000 : 0 });
    res.status(401).json({ message: "نام کاربری یا رمز عبور اشتباه است" });
    return;
  }
  failures.delete(ip);
  const token = jwt.sign({ pa: true, sub: admin.id, username: admin.username } satisfies AdminToken, SECRET, { expiresIn: "12h" });
  res.json({ token, username: admin.username });
});

router.use("/platform-admin", requirePlatformAdmin);

router.put("/platform-admin/password", async (req, res) => {
  const username = (req as Request & { platformAdmin?: string }).platformAdmin!;
  const current = String(req.body?.currentPassword ?? "");
  const next = String(req.body?.newPassword ?? "");
  const admin = await q1<{ id: number; password_hash: string }>("SELECT * FROM platform_admins WHERE username = ?", [username]);
  if (!admin || !(await bcrypt.compare(current, admin.password_hash))) {
    res.status(400).json({ message: "رمز فعلی اشتباه است" });
    return;
  }
  if (next.length < 10) {
    res.status(400).json({ message: "رمز جدید باید دست‌کم ۱۰ حرف باشد" });
    return;
  }
  await exec("UPDATE platform_admins SET password_hash = ? WHERE id = ?", [await bcrypt.hash(next, 12), admin.id]);
  res.json({ ok: true });
});

// ── Clinics ───────────────────────────────────────────────────────────────────
async function tenantSummary(t: TenantRow) {
  const eff = await effectivePlan(t);
  return {
    id: t.id,
    code: t.code,
    name: t.name,
    ownerPhone: t.owner_phone,
    ownerName: t.owner_name ?? null,
    status: t.status,
    planKey: t.plan_key,
    planExpiresAt: t.plan_expires_at,
    effectivePlan: eff.plan.key,
    effectivePlanName: eff.plan.name,
    paid: eff.paid,
    notes: t.notes,
    createdAt: t.created_at,
    lastSeenAt: t.last_seen_at,
    smsUsedThisMonth: await smsUsedThisMonth(t.id),
    smsExtra: Math.max(0, Number(t.sms_extra ?? 0)),
    trial: eff.paid && !eff.plan.forSale,
  };
}

router.get("/platform-admin/tenants", async (req, res) => {
  const search = String(req.query.q ?? "").trim();
  const rows = search
    ? await q<TenantRow>(
        "SELECT * FROM tenants WHERE name LIKE ? OR owner_phone LIKE ? OR code LIKE ? ORDER BY created_at DESC LIMIT 500",
        [`%${search}%`, `%${search}%`, `%${search}%`],
      )
    : await q<TenantRow>("SELECT * FROM tenants ORDER BY created_at DESC LIMIT 500");
  res.json(await Promise.all(rows.map(tenantSummary)));
});

// رمز ورود مدیر مطب را مالک سامانه تعیین می‌کند (وقتی پیامک کد نمی‌رسد، یا مشتری رمز را فراموش کرده).
// مدیر مطب در صفحهٔ ورود، تب «ورود با رمز»، با کد مطب + نام کاربری (موبایلش) + این رمز وارد می‌شود.
const DESKTOP_DEFAULT_PASSWORD = "admin123";
function ownerPasswordError(password: string): string | null {
  if (password.length < 8 || password.length > 64) return "رمز باید دست‌کم ۸ حرف باشد";
  if (password === DESKTOP_DEFAULT_PASSWORD) return "این رمز پیش‌فرض است و در نسخهٔ آنلاین پذیرفته نمی‌شود";
  return null;
}

async function setOwnerPassword(t: TenantRow, password: string): Promise<string> {
  const hash = await bcrypt.hash(password, 10);
  const username = await withClinic(t.id, async () => {
    let user = t.owner_user_id ? await db.select().from(usersTable).where(eq(usersTable.id, Number(t.owner_user_id))).get() : undefined;
    if (!user && t.owner_phone) user = await db.select().from(usersTable).where(eq(usersTable.username, t.owner_phone)).get();
    if (user) {
      await db.update(usersTable).set({ password: hash, isActive: true, role: "admin" }).where(eq(usersTable.id, user.id)).run();
      return { id: user.id, username: user.username };
    }
    const [created] = await db
      .insert(usersTable)
      .values({ username: t.owner_phone ?? `owner${t.id}`, password: hash, role: "admin", permissions: "[]", isActive: true })
      .returning();
    return { id: created.id, username: created.username };
  });
  if (Number(t.owner_user_id) !== username.id) await exec("UPDATE tenants SET owner_user_id = ? WHERE id = ?", [username.id, t.id]);
  return username.username;
}

router.post("/platform-admin/tenants/:id/owner-password", async (req, res) => {
  const t = await getTenant(Number(req.params.id));
  if (!t) return void res.status(404).json({ message: "مطب پیدا نشد" });
  const password = String(req.body?.password ?? "");
  const error = ownerPasswordError(password);
  if (error) return void res.status(400).json({ message: error });
  const username = await setOwnerPassword(t, password);
  await refreshTenantLogins(t.id).catch(() => {});
  const fresh = await getTenant(t.id);
  if (fresh?.owner_user_id) await clearTwoFactor(t.id, Number(fresh.owner_user_id));
  const admin = (req as Request & { platformAdmin?: string }).platformAdmin;
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, source, note) VALUES (?, ?, 'admin', ?)", [
    t.id, t.plan_key, `رمز مدیر مطب توسط ${admin} تعیین شد`,
  ]);
  res.json({ code: t.code, username });
});

// A clinic created for a customer: they log in with this mobile number and an SMS code,
// or, if a password is given here, with the clinic code + their mobile number + that password.
router.post("/platform-admin/tenants", async (req, res) => {
  const name = String(req.body?.name ?? "").trim();
  const phone = normalizePhone(String(req.body?.ownerPhone ?? "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))));
  if (name.length < 2 || name.length > 80) return void res.status(400).json({ message: "نام مطب را وارد کنید (۲ تا ۸۰ حرف)" });
  if (!phone) return void res.status(400).json({ message: "شمارهٔ موبایل مدیر مطب معتبر نیست" });
  if (await getTenantByOwnerPhone(phone)) return void res.status(409).json({ message: "برای این شماره قبلاً مطب ثبت شده است" });
  const password = req.body?.password ? String(req.body.password) : "";
  const passwordError = password ? ownerPasswordError(password) : null;
  if (passwordError) return void res.status(400).json({ message: passwordError });
  const admin = (req as Request & { platformAdmin?: string }).platformAdmin;
  let tenant: TenantRow;
  try {
    tenant = await createTenant({ name, ownerPhone: phone });
  } catch (err) {
    logger.error({ err }, "Creating a clinic from the admin panel failed");
    return void res.status(500).json({ message: "ساخت مطب انجام نشد" });
  }
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, source, note) VALUES (?, NULL, 'admin', ?)", [
    tenant.id,
    `ساخته‌شده توسط ${admin}`,
  ]);
  const ownerUsername = password ? await setOwnerPassword(tenant, password) : phone;
  await refreshTenantLogins(tenant.id).catch(() => {});
  // دورهٔ رایگان خوش‌آمد، مگر مدیر سامانه تیکش را برداشته باشد
  if (req.body?.welcomeOffer !== false) {
    await applyWelcomeOffer(tenant);
    await exec("INSERT OR IGNORE INTO welcome_phones (phone, tenant_id) VALUES (?, ?)", [phone, tenant.id]);
  }
  res.status(201).json({ ...(await tenantSummary((await getTenant(tenant.id))!)), ownerUsername });
});

router.get("/platform-admin/stats", async (_req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const total = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM tenants");
  const paid = await q1<{ n: number }>(
    "SELECT COUNT(*) AS n FROM tenants t JOIN plans p ON p.key = t.plan_key WHERE p.is_free = 0 AND p.for_sale = 1 AND p.active = 1 AND (t.plan_expires_at IS NULL OR t.plan_expires_at > ?)",
    [now],
  );
  const trial = await q1<{ n: number }>(
    "SELECT COUNT(*) AS n FROM tenants t JOIN plans p ON p.key = t.plan_key WHERE p.is_free = 0 AND p.for_sale = 0 AND p.active = 1 AND (t.plan_expires_at IS NULL OR t.plan_expires_at > ?)",
    [now],
  );
  const week = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM tenants WHERE created_at > ?", [now - 7 * 86400]);
  const active = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM tenants WHERE last_seen_at > ?", [now - 7 * 86400]);
  res.json({
    clinics: Number(total?.n ?? 0),
    paidClinics: Number(paid?.n ?? 0),
    trialClinics: Number(trial?.n ?? 0),
    newThisWeek: Number(week?.n ?? 0),
    activeThisWeek: Number(active?.n ?? 0),
    smsCredit: await creditStatus(),
    otp: await otpStatus(),
  });
});

router.get("/platform-admin/tenants/:id", async (req, res) => {
  const t = await getTenant(Number(req.params.id));
  if (!t) return void res.status(404).json({ message: "مطب پیدا نشد" });
  const counts = await withClinic(t.id, async () => {
    const patients = await db.select({ n: sql<number>`count(*)` }).from(patientsTable).get();
    const appointments = await db.select({ n: sql<number>`count(*)` }).from(appointmentsTable).get();
    return { patients: Number(patients?.n ?? 0), appointments: Number(appointments?.n ?? 0) };
  });
  const events = await q("SELECT * FROM subscription_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50", [t.id]);
  res.json({ ...(await tenantSummary(t)), ...counts, events });
});

// Grant/extend a plan by hand (e.g. bank transfer), suspend or re-activate.
router.put("/platform-admin/tenants/:id", async (req, res) => {
  const id = Number(req.params.id);
  const t = await getTenant(id);
  if (!t) return void res.status(404).json({ message: "مطب پیدا نشد" });
  const b = req.body ?? {};
  const admin = (req as Request & { platformAdmin?: string }).platformAdmin;

  if (b.status !== undefined) {
    if (b.status !== "active" && b.status !== "suspended") return void res.status(400).json({ message: "وضعیت نامعتبر" });
    await exec("UPDATE tenants SET status = ? WHERE id = ?", [b.status, id]);
  }
  if (b.notes !== undefined) await exec("UPDATE tenants SET notes = ? WHERE id = ?", [String(b.notes).slice(0, 2000), id]);
  if (b.addSms !== undefined) {
    const n = Math.round(Number(String(b.addSms).replace(/[,٬]/g, "")) || 0);
    if (!n) return void res.status(400).json({ message: "تعداد پیامک را وارد کنید" });
    await addSmsExtra(id, n, `${n > 0 ? "افزودن" : "کم کردن"} ${Math.abs(n)} پیامک توسط ${admin}${b.note ? `: ${String(b.note).slice(0, 200)}` : ""}`);
  }
  if (b.name !== undefined && String(b.name).trim().length >= 2) {
    await exec("UPDATE tenants SET name = ? WHERE id = ?", [String(b.name).trim().slice(0, 80), id]);
  }
  if (b.planKey !== undefined) {
    const planKey = b.planKey === null || b.planKey === "" ? null : String(b.planKey);
    if (planKey && !(await getPlan(planKey))) return void res.status(400).json({ message: "پلن پیدا نشد" });
    // expiresAt: unix seconds, or null = no end date; extendDays adds to the later of now / current end.
    let expiresAt: number | null = b.expiresAt === undefined ? t.plan_expires_at : b.expiresAt === null ? null : Number(b.expiresAt);
    if (b.extendDays !== undefined && planKey) {
      const now = Math.floor(Date.now() / 1000);
      const base = t.plan_key === planKey && t.plan_expires_at && t.plan_expires_at > now ? Number(t.plan_expires_at) : now;
      expiresAt = base + Math.round(Number(b.extendDays) * 86400);
    }
    await exec("UPDATE tenants SET plan_key = ?, plan_expires_at = ? WHERE id = ?", [planKey, planKey ? expiresAt : null, id]);
    await exec(
      "INSERT INTO subscription_events (tenant_id, plan_key, expires_at, source, note) VALUES (?, ?, ?, 'admin', ?)",
      [id, planKey, planKey ? expiresAt : null, `توسط ${admin}${b.note ? `: ${String(b.note).slice(0, 300)}` : ""}`],
    );
  }
  res.json(await tenantSummary((await getTenant(id))!));
});

// ── Platform admins (you and your support staff) ────────────────────────────────
router.get("/platform-admin/admins", async (req, res) => {
  const me = (req as Request & { platformAdmin?: string }).platformAdmin;
  const rows = await q<{ id: number; username: string; created_at: number }>(
    "SELECT id, username, created_at FROM platform_admins ORDER BY id",
  );
  res.json(rows.map((r) => ({ id: r.id, username: r.username, createdAt: r.created_at, isMe: r.username === me })));
});

router.post("/platform-admin/admins", async (req, res) => {
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  if (!/^[a-z0-9_.-]{3,40}$/.test(username)) {
    return void res.status(400).json({ message: "نام کاربری: ۳ تا ۴۰ حرف انگلیسی کوچک، عدد، نقطه، خط تیره یا _" });
  }
  if (password.length < 10) return void res.status(400).json({ message: "رمز باید دست‌کم ۱۰ حرف باشد" });
  if (await q1("SELECT id FROM platform_admins WHERE username = ?", [username])) {
    return void res.status(409).json({ message: "این نام کاربری وجود دارد" });
  }
  await exec("INSERT INTO platform_admins (username, password_hash) VALUES (?, ?)", [username, await bcrypt.hash(password, 12)]);
  logger.info({ username, by: (req as Request & { platformAdmin?: string }).platformAdmin }, "Platform admin added");
  res.status(201).json({ ok: true });
});

router.delete("/platform-admin/admins/:id", async (req, res) => {
  const me = (req as Request & { platformAdmin?: string }).platformAdmin;
  const target = await q1<{ id: number; username: string }>("SELECT id, username FROM platform_admins WHERE id = ?", [Number(req.params.id)]);
  if (!target) return void res.status(404).json({ message: "پیدا نشد" });
  if (target.username === me) return void res.status(400).json({ message: "حساب خودتان را نمی‌توانید حذف کنید" });
  await exec("DELETE FROM platform_admins WHERE id = ?", [target.id]);
  logger.info({ username: target.username, by: me }, "Platform admin removed");
  res.status(204).end();
});

// ── Plans ─────────────────────────────────────────────────────────────────────
router.get("/platform-admin/plans", async (_req, res) => {
  res.json({ plans: await listPlans(), features: FEATURES });
});

function planFromBody(key: string, b: Record<string, unknown>, existing?: Plan): Plan | string {
  const name = String(b.name ?? existing?.name ?? "").trim();
  if (!name) return "نام پلن را وارد کنید";
  const features = Array.isArray(b.features) ? b.features.map(String).filter((f) => FEATURE_KEYS.has(f)) : existing?.features ?? [];
  const int = (v: unknown, fallback: number) => (v === undefined || v === null || v === "" ? fallback : Math.max(0, Math.round(Number(v)) || 0));
  return {
    key,
    name,
    description: String(b.description ?? existing?.description ?? ""),
    features,
    smsMonthlyQuota: int(b.smsMonthlyQuota, existing?.smsMonthlyQuota ?? 0),
    maxUsers: Math.max(1, int(b.maxUsers, existing?.maxUsers ?? 1)),
    priceToman: int(b.priceToman, existing?.priceToman ?? 0),
    durationDays: int(b.durationDays, existing?.durationDays ?? 0),
    isFree: b.isFree === undefined ? existing?.isFree ?? false : Boolean(b.isFree),
    bazaarSku: b.bazaarSku === undefined ? existing?.bazaarSku ?? null : String(b.bazaarSku || "").trim() || null,
    myketSku: b.myketSku === undefined ? existing?.myketSku ?? null : String(b.myketSku || "") || null,
    sortOrder: int(b.sortOrder, existing?.sortOrder ?? 0),
    active: b.active === undefined ? existing?.active ?? true : Boolean(b.active),
    forSale: b.forSale === undefined ? existing?.forSale ?? true : Boolean(b.forSale),
  };
}

router.put("/platform-admin/plans/:key", async (req, res) => {
  const key = String(req.params.key).trim();
  if (!/^[a-z0-9_]{2,40}$/.test(key)) return void res.status(400).json({ message: "شناسهٔ پلن فقط حروف کوچک انگلیسی، عدد و _" });
  const existing = await getPlan(key);
  const plan = planFromBody(key, req.body ?? {}, existing);
  if (typeof plan === "string") return void res.status(400).json({ message: plan });
  if (key === "free") {
    plan.isFree = true;
    plan.forSale = true;
  }
  if (plan.bazaarSku) {
    const sku = plan.bazaarSku;
    const other = (await listPlans()).find((p) => p.key !== key && p.bazaarSku === sku);
    const pack = (await listSmsPacks()).find((p) => p.bazaarSku === sku);
    if (other || pack) {
      return void res.status(409).json({ message: `شناسهٔ بازار «${sku}» را ${other ? `پلن «${other.name}»` : `بستهٔ پیامک «${pack!.name}»`} دارد؛ هر محصول بازار شناسهٔ جدا می‌خواهد` });
    }
  }
  await savePlan(plan);
  res.json(await getPlan(key));
});

router.delete("/platform-admin/plans/:key", async (req, res) => {
  const key = String(req.params.key);
  const inUse = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM tenants WHERE plan_key = ?", [key]);
  if (Number(inUse?.n ?? 0) > 0) return void res.status(409).json({ message: "این پلن به مطب‌هایی داده شده؛ به‌جای حذف، غیرفعالش کنید" });
  try {
    await deletePlan(key);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  res.status(204).end();
});

// ── Platform settings (central SMS panel, app name) ─────────────────────────────
const CENTRAL_PATTERN_KEYS: Record<string, string> = {
  otp: PLATFORM_SMS_KEYS.otpBodyId,
  appointment: SMS_SETTING_KEYS.bodyIdAppointment,
  payment: SMS_SETTING_KEYS.bodyIdPayment,
  paymentLoyalty: SMS_SETTING_KEYS.bodyIdPaymentLoyalty,
  commission: SMS_SETTING_KEYS.bodyIdCommission,
  birthday: SMS_SETTING_KEYS.bodyIdBirthday,
  survey: SMS_SETTING_KEYS.bodyIdSurvey,
  recipientWelcome: SMS_SETTING_KEYS.bodyIdRecipientWelcome,
  appointmentReminder: SMS_SETTING_KEYS.bodyIdAppointmentReminder,
  followupReminder: SMS_SETTING_KEYS.bodyIdFollowupReminder,
  loyaltyWelcome: SMS_SETTING_KEYS.bodyIdLoyaltyWelcome,
  loyaltyTierUp: SMS_SETTING_KEYS.bodyIdLoyaltyTierUp,
  loyaltyExpiry: SMS_SETTING_KEYS.bodyIdLoyaltyExpiry,
  loyaltyReferral: SMS_SETTING_KEYS.bodyIdLoyaltyReferral,
  loyaltyNotify: SMS_SETTING_KEYS.bodyIdLoyaltyNotify,
  loyaltyBalance: SMS_SETTING_KEYS.bodyIdLoyaltyBalance,
  ownerReport: OWNER_REPORT_KEYS.bodyId,
  ownerPayment: OWNER_REPORT_KEYS.perPaymentBodyId,
};

async function otpStatus() {
  let lastError: { at: number; error: string } | null = null;
  try {
    lastError = JSON.parse((await getPlatformSetting(OTP_LAST_ERROR_KEY)) ?? "null");
  } catch {
    lastError = null;
  }
  return { ...(await otpRoute()), lastError };
}

async function settingsResponse() {
  const patterns: Record<string, string> = {};
  for (const [name, key] of Object.entries(CENTRAL_PATTERN_KEYS)) patterns[name] = (await getPlatformSetting(key)) ?? "";
  return {
    appName: (await getPlatformSetting("app_name")) ?? "",
    supportPhone: (await getPlatformSetting("support_phone")) ?? "",
    contactAddress: (await getPlatformSetting("contact_address")) ?? "",
    contactEmail: (await getPlatformSetting("contact_email")) ?? "",
    paymentInfo: (await getPlatformSetting("payment_info")) ?? "",
    smsUsername: (await getPlatformSetting(PLATFORM_SMS_KEYS.username)) ?? "",
    smsHasPassword: Boolean(await getPlatformSetting(PLATFORM_SMS_KEYS.password)),
    smsFrom: (await getPlatformSetting(PLATFORM_SMS_KEYS.from)) ?? "",
    smsSendMode: (await getPlatformSetting(PLATFORM_SMS_KEYS.sendMode)) === "pattern" ? "pattern" : "normal",
    smsPatternClinicVar: (await getPlatformSetting(PLATFORM_SMS_KEYS.patternClinicVar)) === "1",
    smsCreditAlertBelow: Number((await getPlatformSetting(CREDIT_KEYS.threshold)) ?? 0) || 0,
    smsCreditAlertPhone: (await getPlatformSetting(CREDIT_KEYS.phone)) ?? "",
    smsCredit: await creditStatus(),
    otp: await otpStatus(),
    patterns,
  };
}

router.get("/platform-admin/settings", async (_req, res) => {
  res.json(await settingsResponse());
});

router.put("/platform-admin/settings", async (req, res) => {
  const b = req.body ?? {};
  const str = (v: unknown) => String(v ?? "").trim();
  if (b.patterns && typeof b.patterns === "object") {
    for (const [name, value] of Object.entries(b.patterns as Record<string, unknown>)) {
      if (!(name in CENTRAL_PATTERN_KEYS)) continue;
      if (str(value) && !/^\d+$/.test(str(value))) return void res.status(400).json({ message: "کد پترن باید فقط رقم باشد" });
    }
  }
  if (b.appName !== undefined) await setPlatformSetting("app_name", str(b.appName).slice(0, 80) || null);
  if (b.supportPhone !== undefined) await setPlatformSetting("support_phone", str(b.supportPhone).slice(0, 40) || null);
  if (b.contactAddress !== undefined) await setPlatformSetting("contact_address", str(b.contactAddress).slice(0, 300) || null);
  if (b.contactEmail !== undefined) {
    const email = str(b.contactEmail);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return void res.status(400).json({ message: "ایمیل درست نیست" });
    await setPlatformSetting("contact_email", email.slice(0, 120) || null);
  }
  if (b.paymentInfo !== undefined) await setPlatformSetting("payment_info", str(b.paymentInfo).slice(0, 400) || null);
  if (b.smsUsername !== undefined) await setPlatformSetting(PLATFORM_SMS_KEYS.username, str(b.smsUsername) || null);
  if (b.smsPassword) await setPlatformSetting(PLATFORM_SMS_KEYS.password, String(b.smsPassword));
  if (b.smsFrom !== undefined) await setPlatformSetting(PLATFORM_SMS_KEYS.from, str(b.smsFrom) || null);
  if (b.smsSendMode !== undefined) await setPlatformSetting(PLATFORM_SMS_KEYS.sendMode, b.smsSendMode === "pattern" ? "pattern" : "normal");
  if (b.smsPatternClinicVar !== undefined) await setPlatformSetting(PLATFORM_SMS_KEYS.patternClinicVar, b.smsPatternClinicVar ? "1" : null);
  if (b.smsCreditAlertBelow !== undefined) {
    const digits = String(b.smsCreditAlertBelow).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const n = Math.round(Number(digits.replace(/[,٬\s]/g, "")) || 0);
    if (n < 0) return void res.status(400).json({ message: "حد هشدار نامعتبر است" });
    await setPlatformSetting(CREDIT_KEYS.threshold, n > 0 ? String(n) : null);
    await setPlatformSetting(CREDIT_KEYS.alertedAt, null);
  }
  if (b.smsCreditAlertPhone !== undefined) {
    const raw = str(b.smsCreditAlertPhone);
    const phone = raw ? normalizePhone(raw) : null;
    if (raw && !phone) return void res.status(400).json({ message: "شمارهٔ موبایل هشدار معتبر نیست" });
    await setPlatformSetting(CREDIT_KEYS.phone, phone);
  }
  if (b.patterns && typeof b.patterns === "object") {
    for (const [name, value] of Object.entries(b.patterns as Record<string, unknown>)) {
      const key = CENTRAL_PATTERN_KEYS[name];
      if (key) await setPlatformSetting(key, str(value) || null);
    }
  }
  res.json(await settingsResponse());
});

// استعلام فوری اعتبار پنل (بدون فرستادن پیامک هشدار)
router.post("/platform-admin/settings/check-credit", async (_req, res) => {
  res.json(await checkPanelCredit({ sendAlert: false }));
});

router.post("/platform-admin/settings/test-sms", async (req, res) => {
  const panel = await platformPanel();
  if (!panel) return void res.json({ ok: false, error: "نام کاربری و رمز پنل را ذخیره کنید" });
  const to = String(req.body?.phone ?? "").trim();
  res.json(await sendWithPanel(panel, to, { text: "پیامک آزمایشی پنل مرکزی سامانه" }));
});

export default router;

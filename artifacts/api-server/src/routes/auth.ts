import { Router } from "express";
import bcrypt from "bcryptjs";
import { and, eq, ne } from "drizzle-orm";
import { db, usersTable, currentTenantId, isMultiTenant } from "@workspace/db";
import { signToken, requireAuth, requireAdmin } from "../lib/auth";
import { clearTwoFactor, loginSecondStep } from "../platform/accounts";

const router = Router();

/** رمزی که نسخهٔ دسکتاپ بار اول برای کاربر admin می‌گذارد (lib/seed.ts) */
const DESKTOP_DEFAULT_PASSWORD = "admin123";

const ROLES = ["admin", "staff", "laser_operator"] as const;
type Role = (typeof ROLES)[number];
const isRole = (v: unknown): v is Role => typeof v === "string" && (ROLES as readonly string[]).includes(v);

router.post("/auth/login", async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!username || !password) {
    res.status(400).json({ message: "نام کاربری و رمز عبور الزامی است" });
    return;
  }
  const normalizedUsername = String(username).toLowerCase();
  const user = await db.select().from(usersTable).where(eq(usersTable.username, normalizedUsername)).get();
  if (!user || !user.isActive) {
    res.status(401).json({ message: "نام کاربری یا رمز عبور اشتباه است" });
    return;
  }
  const valid = await bcrypt.compare(password, user.password);
  if (!valid) {
    res.status(401).json({ message: "نام کاربری یا رمز عبور اشتباه است" });
    return;
  }
  // نسخهٔ آنلاین: رمز پیش‌فرض نسخهٔ دسکتاپ (که با بازیابی پشتیبان لپ‌تاپ می‌آید) برای ورود از اینترنت
  // پذیرفته نمی‌شود؛ هر کس کد مطب را بداند می‌توانست با آن وارد شود
  if (isMultiTenant() && password === DESKTOP_DEFAULT_PASSWORD) {
    res.status(403).json({ code: "default_password", message: "این کاربر هنوز رمز پیش‌فرض دارد و در نسخهٔ آنلاین با آن نمی‌شود وارد شد؛ مدیر مطب (با کد پیامکی) از بخش کاربران رمز این کاربر را عوض کند" });
    return;
  }
  // نسخهٔ آنلاین: ورود دو مرحله‌ای (اگر خود کاربر روشنش کرده): بعد از رمز، کد پیامکی
  const tenantId = currentTenantId();
  if (isMultiTenant() && tenantId !== null) {
    const step = await loginSecondStep(tenantId, user, req.body?.twoFactorCode, req.ip || "unknown");
    if (!step.ok) {
      res.status(step.status).json(step.body);
      return;
    }
  }
  const permissions = JSON.parse(user.permissions ?? "[]");
  const token = signToken({
    sub: user.id,
    username: user.username,
    role: user.role as "admin" | "staff" | "laser_operator",
    permissions,
    ...(currentTenantId() !== null ? { tid: currentTenantId()! } : {}),
  });
  res.json({ token, user: { id: user.id, username: user.username, role: user.role, permissions } });
});

router.get("/auth/me", requireAuth, async (req, res) => {
  const user = await db.select().from(usersTable).where(eq(usersTable.id, req.jwtUser!.sub)).get();
  if (!user) { res.status(404).json({ message: "کاربر یافت نشد" }); return; }
  res.json({ id: user.id, username: user.username, role: user.role, permissions: JSON.parse(user.permissions ?? "[]"), staffId: user.staffId, isActive: user.isActive });
});

router.get("/users", requireAdmin, async (_req, res) => {
  const users = await db.select({
    id: usersTable.id,
    username: usersTable.username,
    role: usersTable.role,
    staffId: usersTable.staffId,
    permissions: usersTable.permissions,
    isActive: usersTable.isActive,
    createdAt: usersTable.createdAt,
  }).from(usersTable).all();
  res.json(users.map(u => ({ ...u, permissions: JSON.parse(u.permissions ?? "[]") })));
});

router.post("/users", requireAdmin, async (req, res) => {
  const { username, password, role, staffId, permissions, isActive } = req.body ?? {};
  if (!username || !password) {
    res.status(400).json({ message: "نام کاربری و رمز عبور الزامی است" });
    return;
  }
  if (role !== undefined && !isRole(role)) {
    res.status(400).json({ message: "نقش کاربر نامعتبر است" });
    return;
  }
  const normalizedUsername = String(username).toLowerCase();
  const existing = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.username, normalizedUsername)).get();
  if (existing) { res.status(409).json({ message: "این نام کاربری قبلاً استفاده شده است" }); return; }
  const hashed = await bcrypt.hash(password, 10);
  const [user] = await db.insert(usersTable).values({
    username: normalizedUsername,
    password: hashed,
    role: role ?? "staff",
    staffId: staffId ?? null,
    permissions: JSON.stringify(permissions ?? []),
    isActive: isActive ?? true,
  }).returning();
  res.status(201).json({ id: user.id, username: user.username, role: user.role, permissions: JSON.parse(user.permissions ?? "[]"), isActive: user.isActive });
});

router.put("/users/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const { username, password, role, staffId, permissions, isActive } = req.body ?? {};
  const existing = await db.select().from(usersTable).where(eq(usersTable.id, id)).get();
  if (!existing) { res.status(404).json({ message: "کاربر یافت نشد" }); return; }
  if (role !== undefined && !isRole(role)) {
    res.status(400).json({ message: "نقش کاربر نامعتبر است" });
    return;
  }
  // مدیر نباید بتواند خودش را از دسترسی مدیریت خارج یا غیرفعال کند
  if (req.jwtUser!.sub === id && ((role !== undefined && role !== "admin") || isActive === false)) {
    res.status(400).json({ message: "نمی‌توانید نقش خود را تغییر دهید یا حساب خود را غیرفعال کنید" });
    return;
  }
  const updates: Partial<typeof usersTable.$inferInsert> = {};
  if (username !== undefined) {
    const normalizedUsername = String(username).toLowerCase();
    if (!normalizedUsername.trim()) { res.status(400).json({ message: "نام کاربری نمی‌تواند خالی باشد" }); return; }
    const taken = await db.select({ id: usersTable.id }).from(usersTable)
      .where(and(eq(usersTable.username, normalizedUsername), ne(usersTable.id, id))).get();
    if (taken) { res.status(409).json({ message: "این نام کاربری قبلاً استفاده شده است" }); return; }
    updates.username = normalizedUsername;
  }
  if (role !== undefined) updates.role = role;
  if (staffId !== undefined) updates.staffId = staffId;
  if (permissions !== undefined) updates.permissions = JSON.stringify(permissions);
  if (isActive !== undefined) updates.isActive = isActive;
  if (password) updates.password = await bcrypt.hash(password, 10);
  let user: typeof usersTable.$inferSelect;
  try {
    [user] = await db.update(usersTable).set(updates).where(eq(usersTable.id, id)).returning();
  } catch (err) {
    const text = err instanceof Error ? `${err.message} ${(err as { cause?: Error }).cause?.message ?? ""}` : "";
    if (/UNIQUE constraint failed: users\.username/.test(text)) {
      res.status(409).json({ message: "این نام کاربری قبلاً استفاده شده است" });
      return;
    }
    throw err;
  }
  // رمز تازه‌ای که مدیر برای کس دیگری می‌گذارد (مثلاً گوشی‌اش گم شده): ورود دو مرحله‌ای او خاموش می‌شود
  const tid = currentTenantId();
  if (password && isMultiTenant() && tid !== null && req.jwtUser!.sub !== id) await clearTwoFactor(tid, id);
  res.json({ id: user.id, username: user.username, role: user.role, permissions: JSON.parse(user.permissions ?? "[]"), isActive: user.isActive });
});

router.delete("/users/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (req.jwtUser!.sub === id) { res.status(400).json({ message: "نمی‌توانید حساب خود را حذف کنید" }); return; }
  await db.delete(usersTable).where(eq(usersTable.id, id));
  res.status(204).end();
});

export default router;

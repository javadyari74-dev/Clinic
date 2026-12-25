// ورود بدون کد مطب (نسخهٔ آنلاین): نام کاربری هر کاربر در کل سامانه یکتاست و این
// جدول می‌گوید هر نام کاربری مال کدام مطب است. خودِ رمز همیشه در پایگاه دادهٔ همان
// مطب بررسی می‌شود؛ این جدول فقط نشانی است و اگر کهنه باشد، ورود رد می‌شود نه باز.
import bcrypt from "bcryptjs";
import type { RequestHandler } from "express";
import { currentTenantId, db, isMultiTenant, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { verifyToken } from "../lib/auth";
import { logger } from "../lib/logger";
import { exec, getPlatformSetting, q, setPlatformSetting } from "./store";
import { getTenant, withClinic } from "./tenants";

export async function ensureLoginsSchema(): Promise<void> {
  await exec(`CREATE TABLE IF NOT EXISTS user_logins (
    username TEXT NOT NULL,
    tenant_id INTEGER NOT NULL,
    PRIMARY KEY (username, tenant_id)
  )`);
  await exec("CREATE INDEX IF NOT EXISTS user_logins_tenant ON user_logins (tenant_id)");
}

const norm = (u: string) => u.trim().toLowerCase();

/** Rewrites this clinic's usernames in the index from its own database. */
export async function refreshTenantLogins(tenantId: number): Promise<void> {
  const names = await withClinic(tenantId, async () =>
    (await db.select({ username: usersTable.username }).from(usersTable).all()).map((u) => norm(u.username)),
  );
  await exec("DELETE FROM user_logins WHERE tenant_id = ?", [tenantId]);
  for (const n of new Set(names)) {
    if (n) await exec("INSERT OR IGNORE INTO user_logins (username, tenant_id) VALUES (?, ?)", [n, tenantId]);
  }
}

/** Once: fills the index for the clinics made before it existed. */
export async function backfillLogins(): Promise<void> {
  if (await getPlatformSetting("user_logins_indexed")) return;
  for (const { id } of await q<{ id: number }>("SELECT id FROM tenants ORDER BY id")) {
    try {
      await refreshTenantLogins(Number(id));
    } catch (err) {
      logger.warn({ err, tenantId: id }, "Could not index clinic users");
    }
  }
  await setPlatformSetting("user_logins_indexed", "1");
}

export async function usernameTakenElsewhere(username: string, tenantId: number): Promise<boolean> {
  const rows = await q<{ tenant_id: number }>("SELECT tenant_id FROM user_logins WHERE username = ? AND tenant_id <> ?", [norm(username), tenantId]);
  return rows.length > 0;
}

export type LoginMatch = { kind: "none" } | { kind: "one"; tenantId: number } | { kind: "many" };

/** Which clinic this username + password belongs to (checked in each clinic's own database). */
export async function findLoginTenant(username: string, password: string): Promise<LoginMatch> {
  const u = norm(username);
  if (!u || !password) return { kind: "none" };
  const candidates = (await q<{ tenant_id: number }>("SELECT tenant_id FROM user_logins WHERE username = ?", [u])).map((r) => Number(r.tenant_id));
  const matches: number[] = [];
  for (const id of candidates) {
    if (!(await getTenant(id))) continue;
    const ok = await withClinic(id, async () => {
      const user = await db.select().from(usersTable).where(eq(usersTable.username, u)).get();
      return Boolean(user && user.isActive && (await bcrypt.compare(password, user.password)));
    }).catch(() => false);
    if (ok) matches.push(id);
  }
  if (matches.length === 1) return { kind: "one", tenantId: matches[0] };
  return matches.length ? { kind: "many" } : { kind: "none" };
}

const USER_PATHS = /^\/(users(\/|$)|backup\/(restore|merge)|reset(\/|$))/;

/**
 * Keeps the index right: a new or renamed user must not take a username
 * another clinic uses, and after any change to users the clinic is re-indexed.
 */
export const loginIndexGuard: RequestHandler = (req, res, next) => {
  if (!isMultiTenant() || req.method === "GET" || !USER_PATHS.test(req.path)) return next();
  const tenantId = currentTenantId();
  if (tenantId === null) return next();
  res.on("finish", () => {
    if (res.statusCode < 400) void refreshTenantLogins(tenantId).catch((err) => logger.warn({ err, tenantId }, "Could not index clinic users"));
  });
  const username = typeof req.body?.username === "string" ? req.body.username : "";
  const isUserWrite = (req.method === "POST" && req.path === "/users") || (req.method === "PUT" && /^\/users\/[^/]+$/.test(req.path));
  let admin = false;
  try {
    admin = verifyToken(String(req.headers.authorization ?? "").replace(/^Bearer /, "")).role === "admin";
  } catch {
    /* the route answers 401 itself */
  }
  if (!isUserWrite || !username.trim() || !admin) return next();
  usernameTakenElsewhere(username, tenantId)
    .then((taken) => {
      if (taken) {
        res.status(409).json({ message: "این نام کاربری را کاربر دیگری در سامانه گرفته است؛ نام دیگری انتخاب کنید (مثلاً با نام مطب: noor.reception)" });
        return;
      }
      next();
    })
    .catch(next);
};

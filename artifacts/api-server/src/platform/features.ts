// Which API paths belong to which plan feature (online mode). A request for a
// feature the clinic's plan doesn't include gets 402 with
// { code: "subscription_required", feature, error: <Persian message> }, which the app turns into an
// "upgrade" screen.
//
// Rules are matched in order, first match wins (same pattern syntax as the
// permission rules in routes/index.ts). A rule with feature null keeps that
// path free: reads that other, free pages need (pick lists, the dashboard
// chart, "is payment SMS on?") must keep working when a section is locked.
import type { Request, RequestHandler } from "express";
import { currentTenantId, db, isMultiTenant, runWithClinicDb, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { matchesPattern } from "../lib/path-pattern";
import { effectivePlan } from "./plans";
import { getWelcomeOffer } from "./extras";
import { getPreviewDb, getTenant, previewDbPath } from "./tenants";

type FeatureRule = { pattern: string; methods?: string[]; feature: string | null };

const READ = ["GET", "HEAD"];

export const FEATURE_RULES: FeatureRule[] = [
  { pattern: "/accounting/revenue-range", methods: READ, feature: null },
  { pattern: "/accounting", feature: "accounting" },
  { pattern: "/reports", feature: "reports" },
  { pattern: "/sms/settings", methods: READ, feature: null },
  { pattern: "/sms", feature: "sms" },
  { pattern: "/laser", feature: "laser" },
  { pattern: "/patients/:/loyalty", methods: READ, feature: null },
  { pattern: "/loyalty", feature: "loyalty" },
  { pattern: "/surveys", feature: "surveys" },
  { pattern: "/inventory", feature: "inventory" },
  { pattern: "/purchases/products", methods: READ, feature: null },
  { pattern: "/purchases", feature: "inventory" },
  { pattern: "/commission-recipients", methods: READ, feature: null },
  { pattern: "/commission-recipients", feature: "commissions" },
  { pattern: "/commissions", methods: READ, feature: null },
  { pattern: "/commissions", feature: "commissions" },
  { pattern: "/discounts", methods: READ, feature: null },
  { pattern: "/discounts", feature: "discounts" },
  { pattern: "/reminders", methods: [...READ, "POST"], feature: null },
  { pattern: "/reminders", feature: "reminders" },
  { pattern: "/backup/last", methods: READ, feature: null },
  { pattern: "/backup", feature: "backup" },
  { pattern: "/patients/export", feature: "backup" },
  { pattern: "/users", methods: ["POST"], feature: "multi_user" },
  { pattern: "/clinic-sections", feature: "section_builder" },
  { pattern: "/packages", feature: "packages" },
  { pattern: "/patient-packages", feature: "packages" },
  { pattern: "/online-booking", feature: "online_booking" },
  { pattern: "/attendance", feature: "payroll" },
  { pattern: "/payroll", feature: "payroll" },
  { pattern: "/staff-pay", feature: "payroll" },
  { pattern: "/staff-advances", feature: "payroll" },
  { pattern: "/leads", feature: "leads" },
  { pattern: "/campaigns", feature: "campaigns" },
];

export function featureFor(method: string, path: string): string | null {
  const p = path.toLowerCase();
  const m = method.toUpperCase();
  const rule = FEATURE_RULES.find((r) => (!r.methods || r.methods.includes(m)) && matchesPattern(r.pattern, p));
  return rule?.feature ?? null;
}

/** Sent by the app while it draws a locked page under its lock. */
export const PREVIEW_HEADER = "x-feature-preview";

/** A read made by a locked page's preview. */
export function isPreviewRead(req: Request): boolean {
  return READ.includes(req.method.toUpperCase()) && req.get(PREVIEW_HEADER) === "1";
}

/**
 * Reads of a locked page's preview run against the empty preview database
 * (mounted after the permission checks, which need the clinic's own users).
 */
export const featurePreviewDb: RequestHandler = (_req, res, next) => {
  if (!res.locals.featurePreview) return next();
  getPreviewDb()
    .then((pdb) => runWithClinicDb({ db: pdb, dbPath: previewDbPath(), tenantId: currentTenantId() }, next))
    .catch(next);
};

export const LOCKED_MESSAGE = "این امکان در اشتراک فعلی مطب فعال نیست";

export const CLOSED_MESSAGE = "اشتراک مطب فعال نیست؛ برای ادامهٔ کار، اشتراک بخرید";

/** What stays open while a clinic's access is closed: logging in and out, and the error report. */
const OPEN_WHEN_CLOSED = /^\/(auth\/|client-errors)/;

/** The clinic has no paid plan and the platform owner closes everything until one is bought. */
export async function accessClosed(tenant: { plan_key: string | null; plan_expires_at: number | null }): Promise<boolean> {
  if (!(await getWelcomeOffer()).closeWhenUnpaid) return false;
  return !(await effectivePlan(tenant)).paid;
}

export const featureGate: RequestHandler = (req, res, next) => {
  if (!isMultiTenant()) return next();
  const tenantId = currentTenantId();
  if (tenantId === null) return next();
  const feature = featureFor(req.method, req.path);
  const mayClose = !OPEN_WHEN_CLOSED.test(req.path);
  if (!feature && !mayClose) return next();
  (async () => {
    const tenant = await getTenant(tenantId);
    if (!tenant) {
      res.status(401).json({ message: "مطب پیدا نشد" });
      return;
    }
    if (mayClose && (await accessClosed(tenant))) {
      res.status(402).json({ code: "subscription_expired", error: CLOSED_MESSAGE, message: CLOSED_MESSAGE });
      return;
    }
    if (!feature) return next();
    const eff = await effectivePlan(tenant);
    if (!eff.features.has(feature)) {
      if (feature !== "multi_user" && isPreviewRead(req)) {
        res.locals.featurePreview = true;
        return next();
      }
      res.status(402).json({ code: "subscription_required", feature, error: LOCKED_MESSAGE, message: LOCKED_MESSAGE });
      return;
    }
    if (feature === "multi_user") {
      const users = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.isActive, true)).all();
      if (users.length >= eff.plan.maxUsers) {
        const message = `حداکثر تعداد کاربر در اشتراک فعلی ${eff.plan.maxUsers} نفر است`;
        res.status(402).json({ code: "subscription_required", feature, error: message, message });
        return;
      }
    }
    next();
  })().catch(next);
};

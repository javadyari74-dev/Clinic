// API «بخش‌های دلخواه» برای کاربران مطب (نسخهٔ آنلاین): فهرست بخش‌ها، رکوردها، عکس‌ها و
// خروجی اکسل. پس از requireAuth سوار می‌شود. دسترسی: مدیر مطب همه را دارد؛ کارمند فقط بخش‌هایی
// که مدیر در «مدیریت کاربران» به او داده (دسترسی cs:<کلید بخش>).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express, { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, gte, inArray, like, lte, or, sql } from "drizzle-orm";
import { appointmentsTable, currentDbPath, currentTenantId, customRecordsTable, db, expensesTable, inventoryTable, patientsTable, servicesTable, staffTable } from "@workspace/db";
import { logActivity } from "../lib/activity";
import { fireAppointmentSms, renderTemplate, sendSms } from "../lib/sms";
import { tehranInstant, tehranParts } from "../lib/tehran-time";
import { gregorianToJalali } from "../lib/shamsi";
import { effectivePlan } from "./plans";
import { generateUniqueAppointmentCode } from "../lib/appointment-code";
import { nextSessionNumber } from "../lib/appointment-details";
import { recordPayment, sendPaymentError } from "../routes/payments";
import { userAccess, userHasPermission } from "../lib/auth";
import { logger } from "../lib/logger";
import { LOCKED_MESSAGE, isPreviewRead } from "./features";
import {
  MAX_PHOTOS_PER_FIELD,
  PHOTO_NAME,
  SECTION_TEMPLATES,
  applyFormulas,
  deleteSection,
  getSection,
  listSections,
  normalizeSection,
  normalizeValues,
  saveSection,
  sectionAccess,
  sectionsForTenant,
  valueText,
  type CustomSection,
} from "./sections";
import { FORM_LINK_DAYS, createFormLink, publicBaseUrl, publicFields } from "./forms";
import { getTenant } from "./tenants";
import { recordSmsVars } from "./section-reminders";
import { hiddenService } from "../lib/hidden-service";

const router: IRouter = Router();

export const sectionPermission = (key: string) => `cs:${key}`;

export function filesDir(): string {
  return path.join(path.dirname(currentDbPath()), "files");
}

type Access = { role: string; permissions: string[] };

async function currentAccess(req: Request): Promise<Access | null> {
  return userAccess(req.jwtUser?.sub);
}

/** Loads the section for this clinic and checks the user may use it; answers the request itself when not. */
async function openSection(req: Request, res: Response): Promise<CustomSection | null> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) {
    res.status(404).json({ message: "پیدا نشد" });
    return null;
  }
  const section = await getSection(String(req.params.key));
  const access = await sectionAccess(section, tenant);
  if (access === "missing") {
    res.status(404).json({ message: "این بخش وجود ندارد" });
    return null;
  }
  if (access === "locked") {
    // پیش‌نمایش بخش قفل: صفحه با فهرست و آمار خالی کشیده می‌شود
    const tail = req.path.split("/").slice(3).join("/");
    if (isPreviewRead(req) && tail === "records") {
      res.json({ data: [], total: 0, page: 1, pageSize: 20 });
      return null;
    }
    if (isPreviewRead(req) && tail === "stats") {
      res.json(sectionStats(section!, []));
      return null;
    }
    if (!(isPreviewRead(req) && tail === "options")) {
      res.status(402).json({ code: "subscription_required", feature: `cs:${section!.key}`, error: LOCKED_MESSAGE, message: LOCKED_MESSAGE });
      return null;
    }
  }
  const user = await currentAccess(req);
  if (!user || !userHasPermission(user, sectionPermission(section!.key))) {
    res.status(403).json({ message: "شما به این بخش دسترسی ندارید" });
    return null;
  }
  return section!;
}

type RecordRow = typeof customRecordsTable.$inferSelect;

function present(r: RecordRow, patient?: { name: string; phone: string; fileNumber: string } | null) {
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(r.data);
  } catch {
    /* خراب = خالی */
  }
  return {
    id: r.id,
    sectionKey: r.sectionKey,
    patientId: r.patientId,
    patient: patient ? { id: r.patientId, name: patient.name, phone: patient.phone, fileNumber: patient.fileNumber } : null,
    data,
    status: r.status ?? null,
    assigneeId: r.assigneeId ?? null,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function patientsById(ids: number[]) {
  const map = new Map<number, { name: string; phone: string; fileNumber: string }>();
  const unique = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  for (let i = 0; i < unique.length; i += 500) {
    const rows = await db
      .select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone, fileNumber: patientsTable.fileNumber })
      .from(patientsTable)
      .where(inArray(patientsTable.id, unique.slice(i, i + 500)))
      .all();
    for (const r of rows) map.set(r.id, r);
  }
  return map;
}

function photosIn(section: CustomSection, data: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of section.fields) {
    if (f.type === "photo" && Array.isArray(data[f.key])) out.push(...(data[f.key] as string[]));
    if (f.type === "signature" && typeof data[f.key] === "string") out.push(data[f.key] as string);
  }
  return out;
}

function removeFiles(names: string[]): void {
  for (const n of names) {
    if (!PHOTO_NAME.test(n)) continue;
    fs.promises.unlink(path.join(filesDir(), n)).catch(() => undefined);
  }
}

async function checkPatient(section: CustomSection, raw: unknown): Promise<number | null> {
  if (section.patientLink === "none") return null;
  const id = raw === null || raw === undefined || raw === "" ? null : Math.round(Number(raw));
  if (id === null || !Number.isFinite(id)) {
    if (section.patientLink === "required") throw new Error("بیمار را انتخاب کنید");
    return null;
  }
  const p = await db.select({ id: patientsTable.id }).from(patientsTable).where(eq(patientsTable.id, id)).get();
  if (!p) throw new Error("بیمار پیدا نشد");
  return id;
}

// ── Links to the clinic's own data: services, staff, stock, appointments, صندوق ──────
class SaveError extends Error {}

type Svc = { id: number; name: string; price: number };
type Product = { id: number; name: string; unit: string | null; qty: number; price?: number | null };
type LinkedExpense = { amount: number; category: string; expenseId: number };

/** Products sold in this record (with price), as one line of the payment. */
function soldProducts(section: CustomSection, data: Record<string, unknown>): Product[] {
  const f = section.fields.find((x) => x.type === "product");
  return f?.sell ? asArray<Product>(data[f.key]).filter((p) => (p.price ?? 0) > 0) : [];
}

const SALE_SERVICE = "فروش محصول";
const saleService = () => hiddenService(SALE_SERVICE, "فروش", "برای فروش محصول از بخش‌های ویژه");
type LinkedPayment = {
  amount: number; method: string; paymentId: number; appointmentId: number; paidAt: number;
  paymentIds?: number[]; appointmentIds?: number[];
};
type LinkedAppointment = {
  date: string; time: string; appointmentId: number; code: string | null; scheduledAt: number;
  serviceId: number; serviceName: string; staffId: number | null; staffName: string | null;
};

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : v ? [v as T] : []);

/** All services chosen in the record (every service field, in order). */
function chosenServices(section: CustomSection, data: Record<string, unknown>): Svc[] {
  return section.fields.filter((f) => f.type === "service").flatMap((f) => asArray<Svc>(data[f.key]));
}

function productsOf(section: CustomSection, data: Record<string, unknown>): Product[] {
  const f = section.fields.find((x) => x.type === "product");
  return f ? asArray<Product>(data[f.key]) : [];
}

async function hasFeature(feature: string): Promise<boolean> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return false;
  return (await effectivePlan(tenant)).features.has(feature);
}

/** Changes stock by the difference between two product lists (old is given back, new is taken). */
async function applyStock(oldItems: Product[], newItems: Product[]): Promise<void> {
  const delta = new Map<number, number>();
  for (const p of newItems) delta.set(p.id, (delta.get(p.id) ?? 0) + p.qty);
  for (const p of oldItems) delta.set(p.id, (delta.get(p.id) ?? 0) - p.qty);
  const changes = [...delta].filter(([, d]) => d !== 0);
  if (changes.length === 0) return;
  await db.transaction(async (tx) => {
    for (const [id, d] of changes) {
      const item = await tx.select({ name: inventoryTable.name, quantity: inventoryTable.quantity, unit: inventoryTable.unit }).from(inventoryTable).where(eq(inventoryTable.id, id)).get();
      if (!item) {
        if (d > 0) throw new SaveError("کالا در انبار پیدا نشد");
        continue; // کالای حذف‌شده: چیزی برای برگرداندن نیست
      }
      if (d > 0 && item.quantity < d) {
        throw new SaveError(`موجودی «${item.name}» کافی نیست (موجود: ${item.quantity}${item.unit ? ` ${item.unit}` : ""})`);
      }
      await tx.update(inventoryTable)
        .set({ quantity: sql`${inventoryTable.quantity} - ${d}`, updatedAt: Math.floor(Date.now() / 1000) })
        .where(eq(inventoryTable.id, id));
    }
  });
}

export async function newAppointment(values: {
  patientId: number; serviceId: number; staffId: number | null; scheduledAt: number; price: number | null; notes: string;
}) {
  const appointmentCode = await generateUniqueAppointmentCode();
  return db.transaction(async (tx) => {
    const sessionNumber = await nextSessionNumber(tx, values.patientId, values.serviceId);
    const [created] = await tx
      .insert(appointmentsTable)
      .values({ ...values, status: "scheduled", originalPrice: values.price, sessionNumber, appointmentCode })
      .returning();
    return created;
  });
}

/**
 * Fills in names for linked fields, checks everything, and returns the steps that change the
 * clinic's data (stock, صندوق, appointments) to run just before the record is written. Each step
 * is undone if a later one fails. A payment or appointment already made for this record is kept
 * as it was: changing it is done in صندوق / نوبت‌ها.
 */
async function resolveLinks(
  section: CustomSection,
  data: Record<string, unknown>,
  oldData: Record<string, unknown>,
  patientId: number | null,
  user: Access | null,
): Promise<{ commit: () => Promise<void> }> {
  const svcCache = new Map<number, { id: number; name: string; price: number }>();
  const loadSvc = async (id: number, label: string) => {
    if (!svcCache.has(id)) {
      const svc = await db.select({ id: servicesTable.id, name: servicesTable.name, price: servicesTable.price }).from(servicesTable).where(eq(servicesTable.id, id)).get();
      if (!svc) throw new SaveError(`«${label}»: خدمت پیدا نشد`);
      svcCache.set(id, svc);
    }
    return svcCache.get(id)!;
  };
  const loadStaff = async (id: number, label: string) => {
    const st = await db.select({ id: staffTable.id, name: staffTable.name }).from(staffTable).where(eq(staffTable.id, id)).get();
    if (!st) throw new SaveError(`«${label}»: کارمند پیدا نشد`);
    return st;
  };

  for (const f of section.fields) {
    const v = data[f.key];
    if (v === undefined) continue;
    if (f.type === "service") {
      const items = asArray<{ id: number; price: number | null }>(v);
      const out: Svc[] = [];
      for (const it of items) {
        const svc = await loadSvc(Number(it.id), f.label);
        out.push({ id: svc.id, name: svc.name, price: it.price == null ? svc.price : Number(it.price) });
      }
      data[f.key] = f.multiple ? out : out[0];
    }
    if (f.type === "staff") data[f.key] = await loadStaff(Number((v as { id: number }).id), f.label);
    if (f.type === "product") {
      const out: Product[] = [];
      for (const it of asArray<{ id: number; qty: number }>(v)) {
        const item = await db.select({ id: inventoryTable.id, name: inventoryTable.name, unit: inventoryTable.unit, salePrice: inventoryTable.salePrice }).from(inventoryTable).where(eq(inventoryTable.id, Number(it.id))).get();
        const old = productsOf(section, oldData).find((p) => p.id === Number(it.id));
        if (!item && !old) throw new SaveError(`«${f.label}»: کالا در انبار پیدا نشد`);
        const p: Product = { id: Number(it.id), name: item?.name ?? old!.name, unit: item?.unit ?? old?.unit ?? null, qty: it.qty };
        // فروش: قیمت واحد واردشده، وگرنه قیمت فروش همان کالا در انبار
        if (f.sell) p.price = (it as { price?: number | null }).price ?? old?.price ?? item?.salePrice ?? 0;
        out.push(p);
      }
      data[f.key] = out;
    }
  }

  const steps: { run: () => Promise<void>; undo: () => Promise<void> }[] = [];
  // پرداخت برگشت‌پذیر نیست (پیامک رسید رفته است)، پس همیشه آخرین مرحله است
  let payStep: (typeof steps)[number] | null = null;

  // ── انبار ──
  const oldProducts = productsOf(section, oldData);
  const newProducts = productsOf(section, data);
  const stockChanged = JSON.stringify(oldProducts.map((p) => [p.id, p.qty])) !== JSON.stringify(newProducts.map((p) => [p.id, p.qty]));
  if (stockChanged) {
    if (newProducts.length && !(await hasFeature("inventory"))) throw new SaveError("انبار در اشتراک فعلی مطب فعال نیست");
    steps.push({ run: () => applyStock(oldProducts, newProducts), undo: () => applyStock(newProducts, oldProducts) });
  }

  // ── صندوق ──
  const payField = section.fields.find((f) => f.type === "payment");
  if (payField) {
    const old = oldData[payField.key] as LinkedPayment | undefined;
    const want = data[payField.key] as { record?: boolean; amount: number; method: string } | undefined;
    // فروش محصول با پرداخت ثبت‌شده: تغییر کالاها پس از ثبت در صندوق مجاز نیست
    if (old?.paymentId && JSON.stringify(soldProducts(section, oldData).map((p) => [p.id, p.qty, p.price])) !== JSON.stringify(soldProducts(section, data).map((p) => [p.id, p.qty, p.price]))) {
      throw new SaveError("پرداخت این فروش در صندوق ثبت شده؛ کالاها و قیمت‌ها دیگر تغییر نمی‌کنند");
    }
    if (old?.paymentId) {
      data[payField.key] = old; // already in صندوق: kept as it was
    } else if (!want?.record) {
      delete data[payField.key];
    } else {
      if (!user || !userHasPermission(user, "payments")) throw new SaveError("برای ثبت پرداخت در صندوق، دسترسی «صندوق» لازم است");
      if (!patientId) throw new SaveError("برای ثبت پرداخت، بیمار را انتخاب کنید");
      const services = chosenServices(section, data);
      const sold = soldProducts(section, data);
      if (sold.length) {
        const svc = await saleService();
        services.push({ id: svc.id, name: `${SALE_SERVICE}: ${sold.map((p) => `${p.name}×${p.qty}`).join("، ")}`.slice(0, 200), price: sold.reduce((a, p) => a + p.qty * (p.price ?? 0), 0) });
      }
      if (services.length === 0) throw new SaveError("برای ثبت پرداخت، خدمت یا محصول را انتخاب کنید");
      const total = services.reduce((a, x) => a + x.price, 0);
      if (want.amount > total) throw new SaveError("مبلغ پرداخت از جمع قیمت خدمات و محصولات بیشتر است");
      const staffField = section.fields.find((f) => f.type === "staff" && data[f.key]);
      const staffId = staffField ? (data[staffField.key] as { id: number }).id : null;
      const patient = await db.select({ name: patientsTable.name }).from(patientsTable).where(eq(patientsTable.id, patientId)).get();
      const made: { appointmentId: number; paymentId: number; amount: number; paidAt: number }[] = [];
      payStep = {
        run: async () => {
          // مبلغ دریافتی به ترتیب بین خدمات پخش می‌شود؛ باقی‌مانده، بدهی همان خدمت در صندوق است
          let left = want.amount;
          const now = Math.floor(Date.now() / 1000);
          for (const svc of services) {
            const appt = await newAppointment({ patientId, serviceId: svc.id, staffId, scheduledAt: Date.now(), price: svc.price, notes: `ثبت از بخش «${section.name}»` });
            const share = Math.min(left, svc.price);
            left -= share;
            try {
              const payment = await recordPayment(
                {
                  appointmentId: appt.id, originalAmount: svc.price, amount: share, method: want.method,
                  patientName: patient?.name, serviceName: svc.name, sessionNumber: appt.sessionNumber ?? undefined,
                  notes: `بخش «${section.name}»`,
                },
                now,
              );
              made.push({ appointmentId: appt.id, paymentId: payment.id, amount: payment.amount, paidAt: payment.paidAt });
            } catch (err) {
              await db.delete(appointmentsTable).where(eq(appointmentsTable.id, appt.id));
              throw err;
            }
          }
          data[payField.key] = {
            amount: made.reduce((a, x) => a + x.amount, 0), method: want.method, paymentId: made[0].paymentId,
            appointmentId: made[0].appointmentId, paidAt: made[0].paidAt,
            paymentIds: made.map((x) => x.paymentId), appointmentIds: made.map((x) => x.appointmentId),
          } satisfies LinkedPayment;
        },
        undo: async () => {},
      };
    }
  }

  // ── هزینه‌های حسابداری ──
  const expField = section.fields.find((f) => f.type === "expense");
  if (expField) {
    const old = oldData[expField.key] as LinkedExpense | undefined;
    const want = data[expField.key] as { amount: number; category: string } | undefined;
    const changed = (old?.amount ?? 0) !== (want?.amount ?? 0) || (old?.category ?? "") !== (want?.category ?? "");
    if (!changed) {
      if (old) data[expField.key] = old;
    } else {
      if (!user || !userHasPermission(user, "accounting")) throw new SaveError("برای ثبت هزینه در حسابداری، دسترسی «حسابداری» لازم است");
      const firstText = section.fields.find((f) => f.type === "text" && typeof data[f.key] === "string");
      const description = `${section.name}${firstText ? ` — ${String(data[firstText.key]).slice(0, 120)}` : ""}`;
      let createdId: number | null = null;
      steps.push({
        run: async () => {
          if (old?.expenseId && want) {
            await db.update(expensesTable).set({ amount: want.amount, category: want.category, description }).where(eq(expensesTable.id, old.expenseId));
            data[expField.key] = { ...want, expenseId: old.expenseId } satisfies LinkedExpense;
          } else if (want) {
            const [row] = await db.insert(expensesTable).values({ category: want.category, amount: want.amount, description, date: Math.floor(Date.now() / 1000) }).returning({ id: expensesTable.id });
            createdId = row.id;
            data[expField.key] = { ...want, expenseId: row.id } satisfies LinkedExpense;
          } else if (old?.expenseId) {
            await db.delete(expensesTable).where(eq(expensesTable.id, old.expenseId));
          }
        },
        undo: async () => {
          if (createdId) await db.delete(expensesTable).where(eq(expensesTable.id, createdId));
          else if (old?.expenseId && want) await db.update(expensesTable).set({ amount: old.amount, category: old.category }).where(eq(expensesTable.id, old.expenseId));
        },
      });
    }
  }

  // ── نوبت بعدی ──
  const apptField = section.fields.find((f) => f.type === "appointment");
  if (apptField) {
    const old = oldData[apptField.key] as LinkedAppointment | undefined;
    const want = data[apptField.key] as { record?: boolean; date: string; time: string; serviceId: number | null; staffId: number | null } | undefined;
    if (old?.appointmentId) {
      data[apptField.key] = old;
    } else if (!want?.record) {
      delete data[apptField.key];
    } else {
      if (!user || !userHasPermission(user, "appointments")) throw new SaveError("برای ثبت نوبت، دسترسی «نوبت‌ها» لازم است");
      if (!patientId) throw new SaveError("برای ثبت نوبت، بیمار را انتخاب کنید");
      const serviceId = want.serviceId ?? chosenServices(section, data)[0]?.id;
      if (!serviceId) throw new SaveError(`«${apptField.label}»: خدمت نوبت را انتخاب کنید`);
      const svc = await loadSvc(serviceId, apptField.label);
      const staffFieldVal = section.fields.filter((f) => f.type === "staff").map((f) => data[f.key] as { id: number } | undefined).find(Boolean);
      const staffId = want.staffId ?? staffFieldVal?.id ?? null;
      const staff = staffId ? await loadStaff(staffId, apptField.label) : null;
      const [y, m, d] = want.date.split("-").map(Number);
      const [hh, mm] = want.time.split(":").map(Number);
      const scheduledAt = tehranInstant(y, m, d) + (hh * 60 + mm) * 60_000;
      if (scheduledAt < Date.now() - 60_000) throw new SaveError(`«${apptField.label}»: زمان نوبت گذشته است`);
      let createdId: number | null = null;
      steps.push({
        run: async () => {
          const appt = await newAppointment({ patientId, serviceId: svc.id, staffId: staff?.id ?? null, scheduledAt, price: null, notes: `ثبت از بخش «${section.name}»` });
          createdId = appt.id;
          data[apptField.key] = {
            date: want.date, time: want.time, appointmentId: appt.id, code: appt.appointmentCode, scheduledAt,
            serviceId: svc.id, serviceName: svc.name, staffId: staff?.id ?? null, staffName: staff?.name ?? null,
          } satisfies LinkedAppointment;
          const p = await db.select({ name: patientsTable.name, phone: patientsTable.phone }).from(patientsTable).where(eq(patientsTable.id, patientId)).get();
          await logActivity("create", "appointment", appt.id, `نوبت جدید ${appt.appointmentCode} برای "${p?.name ?? ""}" از بخش «${section.name}» ثبت شد`);
          fireAppointmentSms({ patientId, patientName: p?.name ?? null, phone: p?.phone ?? null, scheduledAt, serviceName: svc.name });
        },
        undo: async () => {
          if (createdId) await db.delete(appointmentsTable).where(eq(appointmentsTable.id, createdId));
        },
      });
    }
  }

  if (payStep) steps.push(payStep);
  return {
    commit: async () => {
      const done: typeof steps = [];
      try {
        for (const st of steps) {
          await st.run();
          done.push(st);
        }
      } catch (err) {
        for (const st of done.reverse()) {
          try {
            await st.undo();
          } catch (undoErr) {
            logger.warn({ undoErr }, "Undoing a custom section step failed");
          }
        }
        throw err;
      }
    },
  };
}

function sendSaveError(err: unknown, res: Response): boolean {
  if (err instanceof SaveError) {
    res.status(400).json({ message: err.message });
    return true;
  }
  // خطاهای صندوق ({error}) را به شکل پیام این بخش برمی‌گرداند
  const fake = { status: (c: number) => ({ json: (b: { error?: string }) => void res.status(c).json({ message: b.error }) }) } as unknown as Response;
  return sendPaymentError(err, fake);
}

// خدمات، کارمندان و کالاهای فعال برای فرم‌های این بخش (کارمندی که دسترسی آن صفحه‌ها را ندارد هم بتواند انتخاب کند)
router.get("/custom-sections/:key/options", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const has = (...types: string[]) => section.fields.some((f) => types.includes(f.type));
  const services = has("service", "appointment")
    ? await db.select({ id: servicesTable.id, name: servicesTable.name, price: servicesTable.price, category: servicesTable.category })
        .from(servicesTable).where(eq(servicesTable.isActive, true)).orderBy(servicesTable.name).all()
    : [];
  const staff = has("staff", "appointment") || section.workflow?.assign
    ? await db.select({ id: staffTable.id, name: staffTable.name, role: staffTable.role })
        .from(staffTable).where(eq(staffTable.isActive, true)).orderBy(staffTable.name).all()
    : [];
  const inventory = has("product") ? await hasFeature("inventory") : false;
  const products = inventory
    ? await db.select({ id: inventoryTable.id, name: inventoryTable.name, unit: inventoryTable.unit, quantity: inventoryTable.quantity, salePrice: inventoryTable.salePrice })
        .from(inventoryTable).where(eq(inventoryTable.isActive, true)).orderBy(inventoryTable.name).all()
    : [];
  const user = await currentAccess(req);
  res.json({
    services, staff, products, inventory,
    canPay: !!user && userHasPermission(user, "payments"),
    canBook: !!user && userHasPermission(user, "appointments"),
    canExpense: !!user && userHasPermission(user, "accounting"),
    canSms: !!user && userHasPermission(user, "sms"),
  });
});

// ── Sections this user can open ─────────────────────────────────────────────────
router.get("/custom-sections", async (req, res) => {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return void res.json([]);
  const user = await currentAccess(req);
  const all = await sectionsForTenant(tenant);
  res.json(
    all.map((s) => ({
      key: s.key,
      name: s.name,
      icon: s.icon,
      color: s.color,
      description: s.description,
      fields: s.fields,
      patientLink: s.patientLink,
      workflow: s.workflow,
      dashboard: s.dashboard,
      smsTemplates: s.smsTemplates,
      aftercare: Boolean(s.aftercare),
      locked: s.locked,
      allowed: !!user && userHasPermission(user, sectionPermission(s.key)),
    })),
  );
});

// ── Records ────────────────────────────────────────────────────────────────────
function listFilters(section: CustomSection, req: Request) {
  const conds = [eq(customRecordsTable.sectionKey, section.key)];
  const patientId = Number(req.query.patientId);
  if (Number.isFinite(patientId) && patientId > 0) conds.push(eq(customRecordsTable.patientId, patientId));
  const from = Number(req.query.from);
  const to = Number(req.query.to);
  if (Number.isFinite(from) && from > 0) conds.push(gte(customRecordsTable.createdAt, from));
  if (Number.isFinite(to) && to > 0) conds.push(lte(customRecordsTable.createdAt, to));
  const status = String(req.query.status ?? "");
  if (status && section.workflow?.statuses.some((x) => x.key === status)) conds.push(eq(customRecordsTable.status, status));
  const assignee = Number(req.query.assigneeId);
  if (Number.isFinite(assignee) && assignee > 0) conds.push(eq(customRecordsTable.assigneeId, assignee));
  return conds;
}

/** Status and person in charge sent with a record (kept as they were when not sent). */
async function workflowValues(section: CustomSection, body: Record<string, unknown> | undefined, old?: RecordRow) {
  const wf = section.workflow;
  if (!wf) return { status: old?.status ?? null, assigneeId: old?.assigneeId ?? null };
  let status = old?.status ?? wf.statuses[0].key;
  if (body?.status !== undefined) {
    if (!wf.statuses.some((x) => x.key === body.status)) throw new SaveError("وضعیت نامعتبر است");
    status = String(body.status);
  }
  let assigneeId = old?.assigneeId ?? null;
  if (wf.assign && body?.assigneeId !== undefined) {
    const id = Math.round(Number(body.assigneeId));
    if (body.assigneeId === null || !(id > 0)) assigneeId = null;
    else {
      const st = await db.select({ id: staffTable.id }).from(staffTable).where(eq(staffTable.id, id)).get();
      if (!st) throw new SaveError("کارمند پیدا نشد");
      assigneeId = id;
    }
  }
  return { status, assigneeId };
}

async function searchConds(qRaw: unknown) {
  const qText = String(qRaw ?? "").trim().slice(0, 60);
  if (!qText) return null;
  const pat = `%${qText.replace(/[%_]/g, "")}%`;
  const matching = await db
    .select({ id: patientsTable.id })
    .from(patientsTable)
    .where(or(like(patientsTable.name, pat), like(patientsTable.phone, pat), like(patientsTable.fileNumber, pat)))
    .limit(500)
    .all();
  const ids = matching.map((m) => m.id);
  // مقدارها در JSON با escape یونیکد ذخیره نمی‌شوند (JSON.stringify متن فارسی را دست نمی‌زند)
  return ids.length > 0 ? or(like(customRecordsTable.data, pat), inArray(customRecordsTable.patientId, ids)) : like(customRecordsTable.data, pat);
}

router.get("/custom-sections/:key/records", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const conds = listFilters(section, req);
  const sc = await searchConds(req.query.q);
  if (sc) conds.push(sc);
  const pageSize = Math.min(req.query.board ? 300 : 100, Math.max(1, Math.round(Number(req.query.pageSize) || 20)));
  const page = Math.max(1, Math.round(Number(req.query.page) || 1));
  const where = and(...conds);
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(customRecordsTable).where(where).all();
  const rows = await db
    .select()
    .from(customRecordsTable)
    .where(where)
    .orderBy(desc(customRecordsTable.createdAt), desc(customRecordsTable.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .all();
  const pats = await patientsById(rows.map((r) => r.patientId ?? NaN));
  res.json({ data: rows.map((r) => present(r, r.patientId ? pats.get(r.patientId) : null)), total: Number(n), page, pageSize });
});

router.get("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const r = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!r) return void res.status(404).json({ message: "پیدا نشد" });
  const pats = await patientsById(r.patientId ? [r.patientId] : []);
  res.json(present(r, r.patientId ? pats.get(r.patientId) : null));
});

router.post("/custom-sections/:key/records", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  let data: Record<string, unknown>;
  let patientId: number | null;
  let wf: { status: string | null; assigneeId: number | null };
  try {
    data = normalizeValues(section, req.body?.data);
    patientId = await checkPatient(section, req.body?.patientId);
    wf = await workflowValues(section, req.body);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  try {
    await (await resolveLinks(section, data, {}, patientId, await currentAccess(req))).commit();
  } catch (err) {
    if (sendSaveError(err, res)) return;
    throw err;
  }
  applyFormulas(section, data);
  const now = Math.floor(Date.now() / 1000);
  const [row] = await db
    .insert(customRecordsTable)
    .values({ sectionKey: section.key, patientId, data: JSON.stringify(data), ...wf, createdBy: req.jwtUser?.username ?? null, createdAt: now, updatedAt: now })
    .returning();
  const pats = await patientsById(patientId ? [patientId] : []);
  res.status(201).json(present(row, patientId ? pats.get(patientId) : null));
});

router.put("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const id = Number(req.params.id);
  const old = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, id), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!old) return void res.status(404).json({ message: "پیدا نشد" });
  let data: Record<string, unknown>;
  let patientId: number | null;
  let wf: { status: string | null; assigneeId: number | null };
  try {
    data = normalizeValues(section, req.body?.data);
    patientId = await checkPatient(section, req.body?.patientId);
    wf = await workflowValues(section, req.body, old);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  // مقدار فیلدهایی که دیگر در تعریف بخش نیستند حفظ می‌شود (اگر فیلد برگردد، داده هم برمی‌گردد)
  let oldData: Record<string, unknown> = {};
  try {
    oldData = JSON.parse(old.data);
  } catch {
    /* empty */
  }
  try {
    await (await resolveLinks(section, data, oldData, patientId, await currentAccess(req))).commit();
  } catch (err) {
    if (sendSaveError(err, res)) return;
    throw err;
  }
  applyFormulas(section, data);
  const active = new Set(section.fields.map((f) => f.key));
  const kept = Object.fromEntries(Object.entries(oldData).filter(([k]) => !active.has(k)));
  const merged = { ...kept, ...data };
  const [row] = await db
    .update(customRecordsTable)
    .set({ data: JSON.stringify(merged), patientId, ...wf, updatedAt: Math.floor(Date.now() / 1000) })
    .where(eq(customRecordsTable.id, id))
    .returning();
  const stillUsed = new Set(photosIn(section, merged));
  removeFiles(photosIn(section, oldData).filter((n) => !stillUsed.has(n)));
  const pats = await patientsById(patientId ? [patientId] : []);
  res.json(present(row, patientId ? pats.get(patientId) : null));
});

router.delete("/custom-sections/:key/records/:id", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const old = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!old) return void res.status(404).json({ message: "پیدا نشد" });
  // مواد مصرفیِ ثبت‌شده به انبار برمی‌گردد؛ پرداخت و نوبتِ ساخته‌شده باقی می‌مانند
  try {
    await applyStock(productsOf(section, JSON.parse(old.data)), []);
  } catch (err) {
    logger.warn({ err }, "Returning stock of a deleted record failed");
  }
  const expField = section.fields.find((f) => f.type === "expense");
  const exp = expField ? (JSON.parse(old.data)[expField.key] as LinkedExpense | undefined) : undefined;
  if (exp?.expenseId) await db.delete(expensesTable).where(eq(expensesTable.id, exp.expenseId));
  await db.delete(customRecordsTable).where(eq(customRecordsTable.id, old.id));
  try {
    removeFiles(photosIn(section, JSON.parse(old.data)));
  } catch {
    /* empty */
  }
  res.status(204).end();
});

// پیامک دستی به بیمارِ یک رکورد (با متن آماده یا دلخواه)
router.post("/custom-sections/:key/records/:id/sms", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const user = await currentAccess(req);
  if (!user || !userHasPermission(user, "sms")) return void res.status(403).json({ message: "برای فرستادن پیامک، دسترسی «پیامک» لازم است" });
  const row = await db.select().from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key))).get();
  if (!row) return void res.status(404).json({ message: "پیدا نشد" });
  if (!row.patientId) return void res.status(400).json({ message: "این رکورد بیمار ندارد" });
  const p = await db.select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone }).from(patientsTable).where(eq(patientsTable.id, row.patientId)).get();
  if (!p?.phone) return void res.status(400).json({ message: "شمارهٔ موبایل بیمار ثبت نشده است" });
  const raw = String(req.body?.text ?? "").trim().slice(0, 500);
  if (!raw) return void res.status(400).json({ message: "متن پیامک خالی است" });
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  const text = renderTemplate(raw, recordSmsVars(section, JSON.parse(row.data), p.name, tenant?.name ?? ""));
  const result = await sendSms({ to: p.phone, text, eventType: "manual", recipientName: p.name, patientId: p.id });
  if (!result.ok) return void res.status(400).json({ message: result.error ?? "پیامک فرستاده نشد" });
  await logActivity("create", "sms", p.id, `پیامک از بخش «${section.name}» برای "${p.name}" فرستاده شد`);
  res.json({ ok: true, text });
});

// لینک فرم آنلاین برای یک بیمار (یک‌بارمصرف، ۷ روز)؛ با sms: true برایش پیامک هم می‌شود
router.post("/custom-sections/:key/form-links", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  if (section.patientLink === "none") return void res.status(400).json({ message: "فرم آنلاین فقط برای بخش‌هایی است که به بیمار وصل‌اند" });
  if (publicFields(section.fields).filter((f) => f.type !== "info" && f.type !== "formula").length === 0) {
    return void res.status(400).json({ message: "این بخش فیلدی ندارد که بیمار خودش پر کند" });
  }
  const patientId = Math.round(Number(req.body?.patientId));
  const p = patientId > 0
    ? await db.select({ id: patientsTable.id, name: patientsTable.name, phone: patientsTable.phone }).from(patientsTable).where(eq(patientsTable.id, patientId)).get()
    : undefined;
  if (!p) return void res.status(400).json({ message: "بیمار را انتخاب کنید" });
  const tenantId = currentTenantId()!;
  const tenant = await getTenant(tenantId);
  const link = await createFormLink(tenantId, section.key, p.id, req.jwtUser?.username ?? null);
  const url = `${await publicBaseUrl(req, req.body?.origin)}/f/${link.token}`;
  let sms: { ok: boolean; error?: string } | null = null;
  if (req.body?.sms) {
    const user = await currentAccess(req);
    if (!user || !userHasPermission(user, "sms")) sms = { ok: false, error: "برای فرستادن پیامک، دسترسی «پیامک» لازم است" };
    else if (!p.phone) sms = { ok: false, error: "شمارهٔ موبایل بیمار ثبت نشده است" };
    else {
      const text = `${p.name} عزیز، لطفاً فرم «${section.name}» را پر کنید:\n${url}\n${tenant?.name ?? ""}`;
      sms = await sendSms({ to: p.phone, text, eventType: "manual", recipientName: p.name, patientId: p.id });
    }
  }
  res.status(201).json({ url, expiresAt: link.expires_at, days: FORM_LINK_DAYS, sms });
});

// ── بخش‌هایی که خود مطب می‌سازد (مدیر مطب، با امکان «ساخت بخش» در اشتراک) ──
const MAX_CLINIC_SECTIONS = 15;

async function clinicOwnSections(tenantId: number): Promise<CustomSection[]> {
  return (await listSections()).filter((s) => s.ownerTenantId === tenantId);
}

function clinicAdmin(req: Request, res: Response): number | null {
  const tenantId = currentTenantId();
  if (tenantId === null || req.jwtUser?.role !== "admin") {
    res.status(403).json({ message: "فقط مدیر مطب می‌تواند بخش بسازد" });
    return null;
  }
  return tenantId;
}

/** A clinic's section always belongs to that clinic alone, whatever the form sent. */
function asClinicSection(body: Record<string, unknown>, tenantId: number, existing?: CustomSection) {
  const s = normalizeSection({ ...body, plans: null, tenantIds: [tenantId] }, existing);
  return { ...s, plans: null, tenantIds: [tenantId], ownerTenantId: tenantId };
}

router.get("/clinic-sections", async (req, res) => {
  const tenantId = clinicAdmin(req, res);
  if (tenantId === null) return;
  res.json({ sections: await clinicOwnSections(tenantId), templates: SECTION_TEMPLATES, max: MAX_CLINIC_SECTIONS });
});

router.post("/clinic-sections", async (req, res) => {
  const tenantId = clinicAdmin(req, res);
  if (tenantId === null) return;
  const own = await clinicOwnSections(tenantId);
  if (own.length >= MAX_CLINIC_SECTIONS) return void res.status(400).json({ message: `هر مطب حداکثر ${MAX_CLINIC_SECTIONS} بخش می‌تواند بسازد` });
  try {
    const s = asClinicSection({ ...(req.body ?? {}), sortOrder: 100 + own.length }, tenantId);
    await saveSection(s);
    res.status(201).json(await getSection(s.key));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

router.put("/clinic-sections/:key", async (req, res) => {
  const tenantId = clinicAdmin(req, res);
  if (tenantId === null) return;
  const existing = await getSection(String(req.params.key));
  if (!existing || existing.ownerTenantId !== tenantId) return void res.status(404).json({ message: "پیدا نشد" });
  try {
    const s = asClinicSection({ ...(req.body ?? {}), sortOrder: existing.sortOrder }, tenantId, existing);
    await saveSection(s);
    res.json(await getSection(s.key));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

router.delete("/clinic-sections/:key", async (req, res) => {
  const tenantId = clinicAdmin(req, res);
  if (tenantId === null) return;
  const existing = await getSection(String(req.params.key));
  if (!existing || existing.ownerTenantId !== tenantId) return void res.status(404).json({ message: "پیدا نشد" });
  // رکوردها و عکس‌های این بخش هم پاک می‌شوند (کالاهای مصرفی به انبار برنمی‌گردند)
  const rows = await db.select({ data: customRecordsTable.data }).from(customRecordsTable).where(eq(customRecordsTable.sectionKey, existing.key)).all();
  for (const r of rows) {
    try {
      removeFiles(photosIn(existing, JSON.parse(r.data)));
    } catch {
      /* empty */
    }
  }
  await db.delete(customRecordsTable).where(eq(customRecordsTable.sectionKey, existing.key));
  await deleteSection(existing.key);
  res.status(204).end();
});

// خروجی اکسل (CSV با BOM تا اکسل فارسی را درست نشان دهد)
// تغییر سریع وضعیت یا مسئول (از تابلو)
router.patch("/custom-sections/:key/records/:id/state", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  if (!section.workflow) return void res.status(400).json({ message: "این بخش گردش کار ندارد" });
  const old = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.id, Number(req.params.id)), eq(customRecordsTable.sectionKey, section.key)))
    .get();
  if (!old) return void res.status(404).json({ message: "پیدا نشد" });
  let wf;
  try {
    wf = await workflowValues(section, req.body, old);
  } catch (err) {
    return void res.status(400).json({ message: (err as Error).message });
  }
  const [row] = await db.update(customRecordsTable).set({ ...wf, updatedAt: Math.floor(Date.now() / 1000) }).where(eq(customRecordsTable.id, old.id)).returning();
  const pats = await patientsById(row.patientId ? [row.patientId] : []);
  res.json(present(row, row.patientId ? pats.get(row.patientId) : null));
});

function jalaliMonthLabel(sec: number): string {
  const t = tehranParts(sec * 1000);
  const [jy, jm] = gregorianToJalali(t.y, t.m, t.d);
  return `${jy}/${String(jm).padStart(2, "0")}`;
}

/** Start (unix seconds) of the current Jalali month in Tehran. */
function jalaliMonthStart(nowMs = Date.now()): number {
  const t = tehranParts(nowMs);
  const [, , jd] = gregorianToJalali(t.y, t.m, t.d);
  return Math.floor(tehranInstant(t.y, t.m, t.d - (jd - 1)) / 1000);
}

type StatItem = { label: string; count: number; sum?: number };
type FieldStat = { key: string; label: string; kind: "counts" | "sum"; items?: StatItem[]; sum?: number; avg?: number; count?: number; unit?: string };

function sectionStats(section: CustomSection, rows: RecordRow[]) {
  const months = new Map<string, number>();
  const statuses = new Map<string, number>();
  const parsed = rows.map((r) => {
    months.set(jalaliMonthLabel(r.createdAt), (months.get(jalaliMonthLabel(r.createdAt)) ?? 0) + 1);
    if (r.status) statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
    try {
      return JSON.parse(r.data) as Record<string, unknown>;
    } catch {
      return {};
    }
  });
  const fields: FieldStat[] = [];
  for (const f of section.fields) {
    const counts = new Map<string, StatItem>();
    const bump = (label: string, sum?: number) => {
      const it = counts.get(label) ?? { label, count: 0, ...(sum !== undefined ? { sum: 0 } : {}) };
      it.count++;
      if (sum !== undefined) it.sum = (it.sum ?? 0) + sum;
      counts.set(label, it);
    };
    if (f.type === "select" || f.type === "multiselect" || f.type === "checkbox" || f.type === "service" || f.type === "staff") {
      for (const d of parsed) {
        const v = d[f.key];
        if (v === undefined || v === null || v === "") continue;
        if (f.type === "select") bump(String(v));
        else if (f.type === "multiselect") (Array.isArray(v) ? v : []).forEach((o) => bump(String(o)));
        else if (f.type === "checkbox") bump(v === true ? "بله" : "خیر");
        else if (f.type === "staff") bump((v as { name?: string }).name ?? "—");
        else (Array.isArray(v) ? v : [v]).forEach((o) => bump((o as { name?: string }).name ?? "—", Number((o as { price?: number }).price) || 0));
      }
      const items = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 15);
      if (items.length) fields.push({ key: f.key, label: f.label, kind: "counts", items });
    } else if (f.type === "number" || f.type === "money" || f.type === "formula" || f.type === "payment") {
      let sum = 0;
      let n = 0;
      for (const d of parsed) {
        const v = d[f.key];
        const num = f.type === "payment" ? Number((v as { amount?: number } | undefined)?.amount) : Number(v);
        if (v === undefined || v === null || v === "" || !Number.isFinite(num)) continue;
        sum += num;
        n++;
      }
      if (n) fields.push({ key: f.key, label: f.label, kind: "sum", sum, avg: Math.round((sum / n) * 100) / 100, count: n, unit: f.type === "money" || f.type === "payment" ? "تومان" : f.unit });
    }
  }
  return {
    total: rows.length,
    months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([label, count]) => ({ label, count })),
    statuses: (section.workflow?.statuses ?? []).map((x) => ({ ...x, count: statuses.get(x.key) ?? 0 })),
    fields,
  };
}

router.get("/custom-sections/:key/stats", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const rows = await db.select().from(customRecordsTable).where(and(...listFilters(section, req))).orderBy(desc(customRecordsTable.createdAt)).limit(20000).all();
  res.json(sectionStats(section, rows));
});

// کارت‌های داشبورد: بخش‌هایی که مدیر سامانه «نمایش در داشبورد» را برایشان روشن کرده
router.get("/custom-dashboard", async (req, res) => {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return void res.json([]);
  const user = await currentAccess(req);
  const monthStart = jalaliMonthStart();
  const out = [];
  for (const s of await sectionsForTenant(tenant)) {
    if (!s.dashboard || s.locked || !user || !userHasPermission(user, sectionPermission(s.key))) continue;
    const [{ total, month }] = await db
      .select({ total: sql<number>`count(*)`, month: sql<number>`sum(case when ${customRecordsTable.createdAt} >= ${monthStart} then 1 else 0 end)` })
      .from(customRecordsTable)
      .where(eq(customRecordsTable.sectionKey, s.key))
      .all();
    let statuses: { key: string; label: string; color: string; count: number }[] = [];
    if (s.workflow) {
      const counts = await db
        .select({ status: customRecordsTable.status, n: sql<number>`count(*)` })
        .from(customRecordsTable)
        .where(eq(customRecordsTable.sectionKey, s.key))
        .groupBy(customRecordsTable.status)
        .all();
      statuses = s.workflow.statuses.map((x) => ({ ...x, count: Number(counts.find((c) => c.status === x.key)?.n ?? 0) }));
    }
    out.push({ key: s.key, name: s.name, icon: s.icon, color: s.color, total: Number(total), month: Number(month ?? 0), statuses });
  }
  res.json(out);
});

router.get("/custom-sections/:key/export", async (req, res) => {
  const section = await openSection(req, res);
  if (!section) return;
  const conds = listFilters(section, req);
  const sc = await searchConds(req.query.q);
  if (sc) conds.push(sc);
  const rows = await db.select().from(customRecordsTable).where(and(...conds)).orderBy(desc(customRecordsTable.createdAt)).limit(20000).all();
  const pats = await patientsById(rows.map((r) => r.patientId ?? NaN));
  const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = [
    ...(section.patientLink !== "none" ? ["بیمار", "شماره پرونده", "موبایل"] : []),
    ...section.fields.map((f) => f.label),
    "ثبت‌کننده",
    "زمان ثبت",
  ];
  const lines = [head.map(cell).join(",")];
  for (const r of rows) {
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data);
    } catch {
      /* empty */
    }
    const p = r.patientId ? pats.get(r.patientId) : undefined;
    lines.push(
      [
        ...(section.patientLink !== "none" ? [p?.name ?? "", p?.fileNumber ?? "", p?.phone ?? ""] : []),
        ...section.fields.map((f) => valueText(f, data[f.key])),
        r.createdBy ?? "",
        new Date(r.createdAt * 1000).toISOString().slice(0, 16).replace("T", " "),
      ]
        .map((v) => cell(String(v)))
        .join(","),
    );
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="section-${section.key}.csv"`);
  res.send("\uFEFF" + lines.join("\r\n"));
});

// همهٔ رکوردهای بخش‌های دلخواهِ یک بیمار (برای پروندهٔ بیمار)؛ فقط بخش‌هایی که کاربر به آن دسترسی دارد
router.get("/custom-records/by-patient/:patientId", async (req, res) => {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  if (!tenant) return void res.json([]);
  const user = await currentAccess(req);
  if (!user) return void res.status(401).end();
  const sections = (await sectionsForTenant(tenant)).filter(
    (s) => !s.locked && s.patientLink !== "none" && userHasPermission(user, sectionPermission(s.key)),
  );
  if (sections.length === 0) return void res.json([]);
  const rows = await db
    .select()
    .from(customRecordsTable)
    .where(and(eq(customRecordsTable.patientId, Number(req.params.patientId)), inArray(customRecordsTable.sectionKey, sections.map((s) => s.key))))
    .orderBy(desc(customRecordsTable.createdAt))
    .limit(500)
    .all();
  res.json(rows.map((r) => present(r, null)));
});

// ── Photos ─────────────────────────────────────────────────────────────────────
// عکس‌ها در مرورگر کوچک و فشرده می‌شوند (حدود ۲۰۰ کیلوبایت) و اینجا فقط نوع فایل بررسی می‌شود.
export function sniffImage(buf: Buffer): "jpg" | "png" | "webp" | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  return null;
}

async function mayUploadPhotos(req: Request): Promise<boolean> {
  const tenantId = currentTenantId();
  const tenant = tenantId === null ? undefined : await getTenant(tenantId);
  const user = await currentAccess(req);
  if (!tenant || !user) return false;
  const sections = await sectionsForTenant(tenant);
  return sections.some(
    (s) => !s.locked && s.fields.some((f) => f.type === "photo") && userHasPermission(user, sectionPermission(s.key)),
  );
}

router.post("/custom-files", express.raw({ type: () => true, limit: "4mb" }), async (req, res) => {
  if (!(await mayUploadPhotos(req))) return void res.status(403).json({ message: "شما به این بخش دسترسی ندارید" });
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || buf.length === 0) return void res.status(400).json({ message: "فایلی فرستاده نشد" });
  const ext = sniffImage(buf);
  if (!ext) return void res.status(400).json({ message: "فقط عکس (JPG، PNG یا WEBP) پذیرفته می‌شود" });
  const name = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  try {
    await fs.promises.mkdir(filesDir(), { recursive: true });
    await fs.promises.writeFile(path.join(filesDir(), name), buf);
  } catch (err) {
    logger.error({ err }, "Saving an uploaded photo failed");
    return void res.status(500).json({ message: "ذخیرهٔ عکس انجام نشد" });
  }
  res.status(201).json({ name, maxPerField: MAX_PHOTOS_PER_FIELD });
});

router.get("/custom-files/:name", async (req, res) => {
  const name = String(req.params.name);
  if (!PHOTO_NAME.test(name)) return void res.status(404).end();
  const file = path.join(filesDir(), name);
  try {
    await fs.promises.access(file);
  } catch {
    return void res.status(404).end();
  }
  res.setHeader("Cache-Control", "private, max-age=86400, immutable");
  res.sendFile(file);
});

export default router;

// مشتریان بالقوه: پیام‌ها و تماس‌های اینستاگرام، تلفن، واتساپ و … تا وقتی بیمار شوند.
import { Router, type IRouter } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { db, leadsTable, patientsTable, staffTable } from "@workspace/db";
import { logActivity } from "../lib/activity";
import { normalizePhone } from "../lib/sms";
import { tehranTodayAndTime } from "../lib/shamsi-month";

const router: IRouter = Router();
export const LEAD_STATUSES = ["new", "contacted", "consult", "won", "lost"] as const;
export const LEAD_SOURCES = ["instagram", "phone", "whatsapp", "telegram", "referral", "website", "walk_in", "other"] as const;
const STATUS_FA: Record<string, string> = { new: "جدید", contacted: "تماس گرفته شد", consult: "مشاوره / نوبت", won: "مراجعه کرد", lost: "منصرف شد" };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
type HistoryItem = { at: number; by: string | null; text: string };

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "") || null;

function fields(body: Record<string, unknown>, partial: boolean) {
  const out: Partial<typeof leadsTable.$inferInsert> = {};
  if (!partial || body.name !== undefined) {
    const name = clean(body.name, 80);
    if (!name || name.length < 2) throw new Error("نام را بنویسید");
    out.name = name;
  }
  if (body.phone !== undefined) {
    const raw = clean(body.phone, 30);
    out.phone = raw ? normalizePhone(raw) ?? raw : null;
  }
  if (body.source !== undefined) out.source = (LEAD_SOURCES as readonly string[]).includes(String(body.source)) ? String(body.source) : "other";
  if (body.status !== undefined) {
    if (!(LEAD_STATUSES as readonly string[]).includes(String(body.status))) throw new Error("وضعیت درست نیست");
    out.status = String(body.status);
  }
  if (body.interest !== undefined) out.interest = clean(body.interest, 120);
  if (body.notes !== undefined) out.notes = clean(body.notes, 1000);
  if (body.nextFollowUp !== undefined) out.nextFollowUp = typeof body.nextFollowUp === "string" && DATE.test(body.nextFollowUp) ? body.nextFollowUp : null;
  if (body.assigneeId !== undefined) out.assigneeId = Number(body.assigneeId) > 0 ? Number(body.assigneeId) : null;
  return out;
}

const withHistory = (row: typeof leadsTable.$inferSelect, item: HistoryItem) => {
  const h = JSON.parse(row.history || "[]") as HistoryItem[];
  return JSON.stringify([item, ...h].slice(0, 100));
};

function present(r: typeof leadsTable.$inferSelect & { assigneeName?: string | null }) {
  const today = tehranTodayAndTime().date;
  const open = r.status !== "won" && r.status !== "lost";
  return { ...r, history: JSON.parse(r.history || "[]") as HistoryItem[], overdue: open && !!r.nextFollowUp && r.nextFollowUp < today, dueToday: open && r.nextFollowUp === today };
}

router.get("/leads", async (_req, res) => {
  const rows = await db.select({ l: leadsTable, assigneeName: staffTable.name }).from(leadsTable)
    .leftJoin(staffTable, eq(staffTable.id, leadsTable.assigneeId))
    .orderBy(desc(leadsTable.updatedAt)).limit(1000).all();
  res.json(rows.map((r) => present({ ...r.l, assigneeName: r.assigneeName })));
});

router.get("/leads/stats", async (_req, res) => {
  const rows = await db.select({ status: leadsTable.status, source: leadsTable.source, n: sql<number>`count(*)` }).from(leadsTable).groupBy(leadsTable.status, leadsTable.source).all();
  const byStatus: Record<string, number> = {};
  const bySource: Record<string, { total: number; won: number }> = {};
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + Number(r.n);
    const s = (bySource[r.source] ??= { total: 0, won: 0 });
    s.total += Number(r.n);
    if (r.status === "won") s.won += Number(r.n);
  }
  res.json({ byStatus, bySource });
});

router.post("/leads", async (req, res) => {
  try {
    const v = fields(req.body ?? {}, false);
    const now = Math.floor(Date.now() / 1000);
    const by = req.jwtUser?.username ?? null;
    const [row] = await db.insert(leadsTable).values({ ...(v as typeof leadsTable.$inferInsert), createdBy: by, createdAt: now, updatedAt: now, history: JSON.stringify([{ at: now, by, text: "ثبت شد" }]) }).returning();
    res.status(201).json(present(row));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

router.put("/leads/:id", async (req, res) => {
  const row = await db.select().from(leadsTable).where(eq(leadsTable.id, Number(req.params.id))).get();
  if (!row) return void res.status(404).json({ message: "پیدا نشد" });
  try {
    const v = fields(req.body ?? {}, true);
    const now = Math.floor(Date.now() / 1000);
    const history = v.status && v.status !== row.status ? withHistory(row, { at: now, by: req.jwtUser?.username ?? null, text: `وضعیت: ${STATUS_FA[v.status]}` }) : row.history;
    const [out] = await db.update(leadsTable).set({ ...v, history, updatedAt: now }).where(eq(leadsTable.id, row.id)).returning();
    res.json(present(out));
  } catch (err) {
    res.status(400).json({ message: (err as Error).message });
  }
});

// یادداشت تماس/پیگیری: {text, nextFollowUp?}
router.post("/leads/:id/notes", async (req, res) => {
  const row = await db.select().from(leadsTable).where(eq(leadsTable.id, Number(req.params.id))).get();
  if (!row) return void res.status(404).json({ message: "پیدا نشد" });
  const text = clean(req.body?.text, 500);
  if (!text) return void res.status(400).json({ message: "متن یادداشت را بنویسید" });
  const now = Math.floor(Date.now() / 1000);
  const next = req.body?.nextFollowUp === undefined ? row.nextFollowUp : typeof req.body.nextFollowUp === "string" && DATE.test(req.body.nextFollowUp) ? req.body.nextFollowUp : null;
  const [out] = await db.update(leadsTable).set({
    history: withHistory(row, { at: now, by: req.jwtUser?.username ?? null, text }),
    status: row.status === "new" ? "contacted" : row.status,
    nextFollowUp: next,
    updatedAt: now,
  }).where(eq(leadsTable.id, row.id)).returning();
  res.json(present(out));
});

// تبدیل به بیمار: با همین شماره اگر پرونده دارد وصل می‌شود، وگرنه پرونده ساخته می‌شود ({fileNumber})
router.post("/leads/:id/convert", async (req, res) => {
  const row = await db.select().from(leadsTable).where(eq(leadsTable.id, Number(req.params.id))).get();
  if (!row) return void res.status(404).json({ message: "پیدا نشد" });
  let patientId = row.patientId;
  let created = false;
  if (!patientId) {
    const phone = row.phone ? normalizePhone(row.phone) : null;
    const found = phone ? await db.select({ id: patientsTable.id }).from(patientsTable).where(eq(patientsTable.phone, phone)).get() : undefined;
    if (found) patientId = found.id;
    else {
      if (!phone) return void res.status(400).json({ message: "برای ساخت پرونده، شمارهٔ موبایل درست لازم است" });
      const fileNumber = String(req.body?.fileNumber ?? "").trim() || String(Number((await db.get<{ n: number | null }>(sql`SELECT MAX(CAST(file_number AS INTEGER)) AS n FROM patients WHERE file_number NOT GLOB '*[^0-9]*'`))?.n ?? 0) + 1);
      const taken = await db.select({ id: patientsTable.id }).from(patientsTable).where(eq(patientsTable.fileNumber, fileNumber)).get();
      if (taken) return void res.status(409).json({ message: "این شمارهٔ پرونده قبلاً ثبت شده است" });
      const [p] = await db.insert(patientsTable).values({ fileNumber, name: row.name, phone, notes: row.interest ? `علاقه‌مند به: ${row.interest}` : null }).returning({ id: patientsTable.id });
      patientId = p.id;
      created = true;
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const [out] = await db.update(leadsTable).set({
    patientId, status: "won", updatedAt: now,
    history: withHistory(row, { at: now, by: req.jwtUser?.username ?? null, text: created ? "پرونده ساخته شد" : "به پروندهٔ بیمار وصل شد" }),
  }).where(eq(leadsTable.id, row.id)).returning();
  await logActivity("update", "lead", row.id, `"${row.name}" از مشتریان بالقوه بیمار شد`);
  res.json({ ...present(out), created });
});

router.delete("/leads/:id", async (req, res) => {
  await db.delete(leadsTable).where(eq(leadsTable.id, Number(req.params.id)));
  res.status(204).end();
});

export default router;

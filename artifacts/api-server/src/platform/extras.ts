// امکانات مدیریتی سامانه (نسخهٔ آنلاین): اطلاعیه به مطب‌ها، کد تخفیف، درخواست خرید اشتراک،
// ثبت پرداخت‌ها و چیدمان منو. همه در رجیستری سامانه (platform.db).
import { addColumn, exec, getPlatformSetting, q, q1, setPlatformSetting } from "./store";
import { effectivePlan, getPlan } from "./plans";
import type { TenantRow } from "./tenants";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT 'info',
    target TEXT NOT NULL DEFAULT 'all',
    tenant_ids TEXT,
    starts_at INTEGER,
    ends_at INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE TABLE IF NOT EXISTS discount_codes (
    code TEXT PRIMARY KEY,
    percent INTEGER,
    amount INTEGER,
    plans TEXT,
    max_uses INTEGER,
    used INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    method TEXT NOT NULL DEFAULT 'card',
    plan_key TEXT,
    discount_code TEXT,
    reference TEXT,
    note TEXT,
    paid_at INTEGER NOT NULL,
    created_by TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE INDEX IF NOT EXISTS payments_tenant ON payments(tenant_id, paid_at)`,
  `CREATE INDEX IF NOT EXISTS payments_paid_at ON payments(paid_at)`,
  `CREATE TABLE IF NOT EXISTS purchase_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL,
    plan_key TEXT NOT NULL,
    discount_code TEXT,
    price INTEGER NOT NULL,
    final_price INTEGER NOT NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT,
    decided_by TEXT,
    decided_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  )`,
  `CREATE INDEX IF NOT EXISTS purchase_requests_status ON purchase_requests(status, created_at)`,
];

export async function ensureExtrasSchema(): Promise<void> {
  for (const s of SCHEMA) await exec(s);
  // درخواست خرید بستهٔ پیامک: plan_key = "sms:<کلید بسته>" و تعداد پیامک همان لحظهٔ خرید
  await addColumn("purchase_requests", "sms_count", "INTEGER");
}

// ── Welcome free period for new clinics ─────────────────────────────────────────
// مدیر سامانه تعیین می‌کند هر مطب تازه چند روز روی کدام پلن (معمولاً «دورهٔ رایگان») باشد؛
// بعد از آن خودکار به پلن رایگان برمی‌گردد و برای بقیهٔ امکانات باید اشتراک بخرد.
export interface WelcomeOffer {
  enabled: boolean;
  planKey: string;
  days: number;
  /** Shown on the sign-up page, e.g. «۲ ماه اول رایگان؛ همهٔ امکانات به‌جز پیامک» */
  text: string;
  /**
   * A clinic without a paid plan (its free period or subscription over, or never had one):
   * false = it keeps the free plan's sections; true = everything is closed except buying a subscription.
   */
  closeWhenUnpaid: boolean;
}
const WELCOME_KEY = "welcome_offer";

export async function getWelcomeOffer(): Promise<WelcomeOffer> {
  const raw = parse<Partial<WelcomeOffer>>(await getPlatformSetting(WELCOME_KEY), {});
  return {
    enabled: Boolean(raw.enabled),
    planKey: str(raw.planKey, 40),
    days: Math.max(0, Math.min(3650, Math.round(Number(raw.days) || 0))),
    text: str(raw.text, 200),
    closeWhenUnpaid: Boolean(raw.closeWhenUnpaid),
  };
}

export async function saveWelcomeOffer(input: Partial<WelcomeOffer>): Promise<WelcomeOffer | string> {
  const current = await getWelcomeOffer();
  const next: WelcomeOffer = {
    enabled: input.enabled === undefined ? current.enabled : Boolean(input.enabled),
    planKey: input.planKey === undefined ? current.planKey : str(input.planKey, 40),
    days: input.days === undefined ? current.days : Math.max(0, Math.min(3650, Math.round(Number(input.days) || 0))),
    text: input.text === undefined ? current.text : str(input.text, 200),
    closeWhenUnpaid: input.closeWhenUnpaid === undefined ? current.closeWhenUnpaid : Boolean(input.closeWhenUnpaid),
  };
  if (next.enabled) {
    const plan = await getPlan(next.planKey);
    if (!plan || plan.isFree) return "پلن دورهٔ رایگان را انتخاب کنید (پلن رایگان پایه نمی‌شود)";
    if (next.days < 1) return "تعداد روزهای دورهٔ رایگان را وارد کنید";
  }
  await setPlatformSetting(WELCOME_KEY, JSON.stringify(next));
  return next;
}

/** On sign-up (and when the owner creates a clinic): start the welcome period, if one is on. */
export async function applyWelcomeOffer(tenant: TenantRow): Promise<number | null> {
  const offer = await getWelcomeOffer();
  if (!offer.enabled || offer.days < 1) return null;
  const plan = await getPlan(offer.planKey);
  if (!plan || plan.isFree) return null;
  return grantPlan(tenant, plan.key, offer.days, `دورهٔ رایگان خوش‌آمد (${offer.days} روز)`, "welcome");
}

// ── SMS packs (bought apart from the plan's monthly quota) ──────────────────────
export interface SmsPack {
  key: string;
  name: string;
  count: number;
  priceToman: number;
  active: boolean;
  /** The product id in Cafe Bazaar's panel, for buying it in the Bazaar app */
  bazaarSku?: string;
}
const SMS_PACKS_KEY = "sms_packs";
/** No ready-made packs: the platform owner decides every pack, its size and its price. */
const DEFAULT_SMS_PACKS: SmsPack[] = [];

export async function listSmsPacks(): Promise<SmsPack[]> {
  const raw = await getPlatformSetting(SMS_PACKS_KEY);
  const list = raw === null ? DEFAULT_SMS_PACKS : parse<unknown[]>(raw, []);
  return (Array.isArray(list) ? list : []).map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return {
      key: str(o.key, 30),
      name: str(o.name, 60),
      count: Math.max(0, Math.round(Number(o.count) || 0)),
      priceToman: Math.max(0, Math.round(Number(o.priceToman) || 0)),
      active: o.active !== false,
      bazaarSku: str(o.bazaarSku, 60) || undefined,
    };
  }).filter((p) => p.key && p.count > 0);
}

export async function saveSmsPacks(input: unknown): Promise<SmsPack[] | string> {
  if (!Array.isArray(input)) return "فهرست بسته‌ها درست نیست";
  const packs: SmsPack[] = [];
  const keys = new Set<string>();
  for (const [i, x] of input.entries()) {
    const o = (x ?? {}) as Record<string, unknown>;
    const count = Math.round(Number(String(o.count ?? "").replace(/[,٬]/g, "")) || 0);
    if (count < 1) return `تعداد پیامک بستهٔ ${i + 1} را وارد کنید`;
    let key = str(o.key, 30).replace(/[^a-z0-9_]/gi, "").toLowerCase() || `p${count}`;
    while (keys.has(key)) key = `${key}_${i}`;
    keys.add(key);
    packs.push({
      key,
      name: str(o.name, 60) || `بستهٔ ${count} پیامک`,
      count,
      priceToman: Math.max(0, Math.round(Number(String(o.priceToman ?? "").replace(/[,٬]/g, "")) || 0)),
      active: o.active !== false,
      bazaarSku: str(o.bazaarSku, 60).replace(/\s+/g, "") || undefined,
    });
  }
  await setPlatformSetting(SMS_PACKS_KEY, JSON.stringify(packs));
  return packs;
}

/** Adds (or, with a negative number, takes back) bought SMS; never below zero. */
export async function addSmsExtra(tenantId: number, count: number, note: string, source = "admin"): Promise<number> {
  await exec("UPDATE tenants SET sms_extra = MAX(0, COALESCE(sms_extra, 0) + ?) WHERE id = ?", [Math.round(count), tenantId]);
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, source, note) VALUES (?, NULL, ?, ?)", [tenantId, source, note.slice(0, 400)]);
  const row = await q1<{ n: number }>("SELECT sms_extra AS n FROM tenants WHERE id = ?", [tenantId]);
  return Number(row?.n ?? 0);
}

const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const parse = <T>(raw: unknown, fallback: T): T => {
  if (raw == null) return fallback;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
};
const now = () => Math.floor(Date.now() / 1000);

// ── Plans granted by hand (approved request, admin) ───────────────────────────────
/** Gives a plan for `days` days, added to the remaining time if the clinic already has the same plan. */
export async function grantPlan(tenant: TenantRow, planKey: string, days: number, note: string, source = "admin"): Promise<number | null> {
  const t = now();
  const base = tenant.plan_key === planKey && tenant.plan_expires_at && tenant.plan_expires_at > t ? Number(tenant.plan_expires_at) : t;
  const expiresAt = days > 0 ? base + Math.round(days * 86400) : null;
  await exec("UPDATE tenants SET plan_key = ?, plan_expires_at = ? WHERE id = ?", [planKey, expiresAt, tenant.id]);
  await exec("INSERT INTO subscription_events (tenant_id, plan_key, expires_at, source, note) VALUES (?, ?, ?, ?, ?)", [
    tenant.id, planKey, expiresAt, source, note.slice(0, 400),
  ]);
  return expiresAt;
}

// ── Announcements ───────────────────────────────────────────────────────────────
export type AnnouncementLevel = "info" | "success" | "warning";
export type AnnouncementTarget = "all" | "free" | "paid" | "tenants";
export interface Announcement {
  id: number;
  title: string;
  body: string;
  level: AnnouncementLevel;
  target: AnnouncementTarget;
  tenantIds: number[] | null;
  startsAt: number | null;
  endsAt: number | null;
  active: boolean;
  createdAt: number;
}

function annFromRow(r: Record<string, unknown>): Announcement {
  return {
    id: Number(r.id),
    title: String(r.title),
    body: String(r.body ?? ""),
    level: (["info", "success", "warning"].includes(String(r.level)) ? r.level : "info") as AnnouncementLevel,
    target: (["all", "free", "paid", "tenants"].includes(String(r.target)) ? r.target : "all") as AnnouncementTarget,
    tenantIds: parse<number[] | null>(r.tenant_ids, null),
    startsAt: r.starts_at == null ? null : Number(r.starts_at),
    endsAt: r.ends_at == null ? null : Number(r.ends_at),
    active: Number(r.active) === 1,
    createdAt: Number(r.created_at),
  };
}

export async function listAnnouncements(): Promise<Announcement[]> {
  return (await q("SELECT * FROM announcements ORDER BY created_at DESC")).map(annFromRow);
}

export async function saveAnnouncement(input: Record<string, unknown>, id?: number): Promise<Announcement> {
  const title = str(input.title, 120);
  if (title.length < 2) throw new Error("عنوان اطلاعیه را بنویسید");
  const level = ["info", "success", "warning"].includes(String(input.level)) ? String(input.level) : "info";
  const target = ["all", "free", "paid", "tenants"].includes(String(input.target)) ? String(input.target) : "all";
  const tenantIds = Array.isArray(input.tenantIds)
    ? [...new Set(input.tenantIds.map((n) => Math.round(Number(n))).filter((n) => n > 0))]
    : [];
  if (target === "tenants" && tenantIds.length === 0) throw new Error("دست‌کم یک مطب انتخاب کنید");
  const ts = (v: unknown) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v)) || null);
  const args = [
    title, str(input.body, 1000), level, target, target === "tenants" ? JSON.stringify(tenantIds) : null,
    ts(input.startsAt), ts(input.endsAt), input.active === false ? 0 : 1,
  ];
  if (id) {
    const { changes } = await exec(
      "UPDATE announcements SET title=?, body=?, level=?, target=?, tenant_ids=?, starts_at=?, ends_at=?, active=? WHERE id=?",
      [...args, id],
    );
    if (!changes) throw new Error("پیدا نشد");
  } else {
    const { lastId } = await exec(
      "INSERT INTO announcements (title, body, level, target, tenant_ids, starts_at, ends_at, active) VALUES (?,?,?,?,?,?,?,?)",
      args,
    );
    id = lastId;
  }
  return annFromRow((await q1("SELECT * FROM announcements WHERE id = ?", [id]))!);
}

export async function deleteAnnouncement(id: number): Promise<void> {
  await exec("DELETE FROM announcements WHERE id = ?", [id]);
}

export async function announcementsForTenant(tenant: TenantRow): Promise<Announcement[]> {
  const t = now();
  const eff = await effectivePlan(tenant);
  return (await listAnnouncements()).filter((a) => {
    if (!a.active) return false;
    if (a.startsAt && a.startsAt > t) return false;
    if (a.endsAt && a.endsAt < t) return false;
    if (a.target === "free") return !eff.paid;
    if (a.target === "paid") return eff.paid;
    if (a.target === "tenants") return !!a.tenantIds?.includes(tenant.id);
    return true;
  });
}

// ── Discount codes ──────────────────────────────────────────────────────────────
export interface DiscountCode {
  code: string;
  percent: number | null;
  amount: number | null;
  plans: string[] | null;
  maxUses: number | null;
  used: number;
  expiresAt: number | null;
  active: boolean;
  note: string;
  createdAt: number;
}

function dcFromRow(r: Record<string, unknown>): DiscountCode {
  return {
    code: String(r.code),
    percent: r.percent == null ? null : Number(r.percent),
    amount: r.amount == null ? null : Number(r.amount),
    plans: parse<string[] | null>(r.plans, null),
    maxUses: r.max_uses == null ? null : Number(r.max_uses),
    used: Number(r.used ?? 0),
    expiresAt: r.expires_at == null ? null : Number(r.expires_at),
    active: Number(r.active) === 1,
    note: String(r.note ?? ""),
    createdAt: Number(r.created_at),
  };
}

export const normalizeCode = (raw: unknown) =>
  String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .slice(0, 30);

export async function listDiscountCodes(): Promise<DiscountCode[]> {
  return (await q("SELECT * FROM discount_codes ORDER BY created_at DESC")).map(dcFromRow);
}

export async function getDiscountCode(code: string): Promise<DiscountCode | undefined> {
  const r = await q1("SELECT * FROM discount_codes WHERE code = ?", [normalizeCode(code)]);
  return r ? dcFromRow(r) : undefined;
}

export async function saveDiscountCode(input: Record<string, unknown>, existingCode?: string): Promise<DiscountCode> {
  const code = existingCode ?? normalizeCode(input.code);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new Error("کد تخفیف: ۳ تا ۳۰ حرف انگلیسی یا عدد");
  const percent = input.percent === null || input.percent === undefined || input.percent === "" ? null : Math.round(Number(input.percent));
  const amount = input.amount === null || input.amount === undefined || input.amount === "" ? null : Math.round(Number(input.amount));
  if ((percent === null) === (amount === null)) throw new Error("یا درصد تخفیف را بنویسید یا مبلغ تخفیف را");
  if (percent !== null && (!(percent > 0) || percent > 100)) throw new Error("درصد تخفیف بین ۱ تا ۱۰۰");
  if (amount !== null && !(amount > 0)) throw new Error("مبلغ تخفیف درست نیست");
  const plans = Array.isArray(input.plans) ? input.plans.map((p) => str(p, 40)).filter(Boolean) : [];
  const maxUses = input.maxUses === null || input.maxUses === undefined || input.maxUses === "" ? null : Math.max(1, Math.round(Number(input.maxUses)));
  const expiresAt = input.expiresAt === null || input.expiresAt === undefined || input.expiresAt === "" ? null : Math.round(Number(input.expiresAt));
  const args = [percent, amount, plans.length ? JSON.stringify(plans) : null, maxUses, expiresAt, input.active === false ? 0 : 1, str(input.note, 200)];
  if (existingCode) {
    const { changes } = await exec(
      "UPDATE discount_codes SET percent=?, amount=?, plans=?, max_uses=?, expires_at=?, active=?, note=? WHERE code=?",
      [...args, code],
    );
    if (!changes) throw new Error("پیدا نشد");
  } else {
    if (await getDiscountCode(code)) throw new Error("این کد وجود دارد");
    await exec("INSERT INTO discount_codes (percent, amount, plans, max_uses, expires_at, active, note, code) VALUES (?,?,?,?,?,?,?,?)", [
      ...args,
      code,
    ]);
  }
  return (await getDiscountCode(code))!;
}

export async function deleteDiscountCode(code: string): Promise<void> {
  await exec("DELETE FROM discount_codes WHERE code = ?", [normalizeCode(code)]);
}

/** Price after a discount code (rounded down to 1,000 toman), or a Persian reason it can't be used. */
export async function priceWithCode(
  planKey: string,
  rawCode: unknown,
): Promise<{ price: number; finalPrice: number; code: string | null; error?: string }> {
  const plan = await getPlan(planKey);
  const price = plan?.priceToman ?? 0;
  const code = normalizeCode(rawCode);
  if (!code) return { price, finalPrice: price, code: null };
  const dc = await getDiscountCode(code);
  const t = now();
  let error: string | undefined;
  if (!dc || !dc.active) error = "کد تخفیف معتبر نیست";
  else if (dc.expiresAt && dc.expiresAt < t) error = "مهلت این کد تخفیف تمام شده است";
  else if (dc.maxUses !== null && dc.used >= dc.maxUses) error = "ظرفیت این کد تخفیف تمام شده است";
  else if (dc.plans && !dc.plans.includes(planKey)) error = "این کد برای این اشتراک نیست";
  if (error || !dc) return { price, finalPrice: price, code: null, error };
  const off = dc.percent !== null ? (price * dc.percent) / 100 : (dc.amount ?? 0);
  const finalPrice = Math.max(0, Math.floor((price - off) / 1000) * 1000);
  return { price, finalPrice, code: dc.code };
}

// ── Payments ────────────────────────────────────────────────────────────────────
export const PAYMENT_METHODS: Record<string, string> = {
  card: "کارت‌به‌کارت",
  cash: "نقدی",
  pos: "کارت‌خوان",
  bazaar: "کافه‌بازار",
  myket: "مایکت",
  other: "سایر",
};

export async function addPayment(input: {
  tenantId: number;
  amount: number;
  method: string;
  planKey?: string | null;
  discountCode?: string | null;
  reference?: string | null;
  note?: string | null;
  paidAt?: number | null;
  createdBy?: string | null;
}): Promise<number> {
  if (!(input.amount >= 0)) throw new Error("مبلغ درست نیست");
  const method = PAYMENT_METHODS[input.method] ? input.method : "other";
  const { lastId } = await exec(
    "INSERT INTO payments (tenant_id, amount, method, plan_key, discount_code, reference, note, paid_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)",
    [
      input.tenantId, Math.round(input.amount), method, input.planKey ?? null, input.discountCode ?? null,
      input.reference ? str(input.reference, 80) : null, input.note ? str(input.note, 300) : null, input.paidAt ?? now(), input.createdBy ?? null,
    ],
  );
  return lastId;
}

// ── Menu layout (order, hide, rename) for every clinic ──────────────────────────
export interface MenuLayout {
  order: string[];
  hidden: string[];
  labels: Record<string, string>;
}

export async function getMenuLayout(): Promise<MenuLayout> {
  const m = parse<Partial<MenuLayout>>(await getPlatformSetting("menu_layout"), {});
  return {
    order: Array.isArray(m.order) ? m.order.map(String) : [],
    hidden: Array.isArray(m.hidden) ? m.hidden.map(String) : [],
    labels: m.labels && typeof m.labels === "object" ? (m.labels as Record<string, string>) : {},
  };
}

export async function setMenuLayout(input: Record<string, unknown>): Promise<MenuLayout> {
  const ok = (s: string) => /^(\/[a-z0-9-]*|cs:s_[0-9a-f]{8})$/.test(s);
  const order = (Array.isArray(input.order) ? input.order : []).map(String).filter(ok).slice(0, 80);
  // داشبورد همیشه دیده می‌شود
  const hidden = (Array.isArray(input.hidden) ? input.hidden : []).map(String).filter((s) => ok(s) && s !== "/").slice(0, 80);
  const labels: Record<string, string> = {};
  if (input.labels && typeof input.labels === "object") {
    for (const [k, v] of Object.entries(input.labels as Record<string, unknown>)) {
      const label = str(v, 40);
      if (ok(k) && label) labels[k] = label;
    }
  }
  const layout = { order: [...new Set(order)], hidden: [...new Set(hidden)], labels };
  await setPlatformSetting("menu_layout", JSON.stringify(layout));
  return layout;
}

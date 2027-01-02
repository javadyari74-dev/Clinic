// Plans and the features each one unlocks. The platform owner edits plans
// in the admin panel; these are only the starting values.
import { isMultiTenant } from "@workspace/db";
import { q, q1, exec, getPlatformSetting, setPlatformSetting } from "./store";

export interface FeatureDef {
  key: string;
  label: string;
  /** Core features every clinic always has; they cannot be locked. */
  core?: boolean;
}

export const FEATURES: FeatureDef[] = [
  { key: "dashboard", label: "داشبورد", core: true },
  { key: "patients", label: "مراجعین و پرونده‌ها", core: true },
  { key: "appointments", label: "نوبت‌دهی", core: true },
  { key: "payments", label: "صندوق و پرداخت‌ها", core: true },
  { key: "services", label: "خدمات", core: true },
  { key: "staff", label: "کارمندان", core: true },
  { key: "reminders", label: "یادآوری‌ها" },
  { key: "discounts", label: "تخفیف‌ها" },
  { key: "backup", label: "پشتیبان‌گیری و خروجی" },
  { key: "accounting", label: "حسابداری، سود و زیان" },
  { key: "reports", label: "گزارش‌ها و نمودارها" },
  { key: "sms", label: "پیامک (یادآوری، پرداخت، گزارش مدیر)" },
  { key: "laser", label: "بخش لیزر" },
  { key: "inventory", label: "انبار و خریدها" },
  { key: "commissions", label: "کمیسیون‌ها و معرف‌ها" },
  { key: "loyalty", label: "باشگاه مشتریان" },
  { key: "surveys", label: "نظرسنجی" },
  { key: "multi_user", label: "چند کاربر (حساب برای کارمندان)" },
  { key: "section_builder", label: "ساخت بخش ویژه توسط خود مطب" },
  { key: "online_booking", label: "نوبت‌دهی آنلاین (صفحهٔ رزرو)" },
  { key: "packages", label: "پکیج جلسات پیش‌پرداخت" },
  { key: "payroll", label: "حضور و غیاب و حقوق کارمندان" },
  { key: "leads", label: "پیگیری مشتریان بالقوه (اینستاگرام/تلفن)" },
  { key: "campaigns", label: "پیامک هدفمند (کمپین)" },
];

/** Features added after launch: switched on once in every paid plan that existed before them. */
const LATER_FEATURES = ["section_builder", "online_booking", "packages", "payroll", "leads", "campaigns"];

export const FEATURE_KEYS = new Set(FEATURES.map((f) => f.key));
export const CORE_FEATURES = FEATURES.filter((f) => f.core).map((f) => f.key);
const ALL_FEATURES = FEATURES.map((f) => f.key);

export interface Plan {
  key: string;
  name: string;
  description: string;
  features: string[];
  smsMonthlyQuota: number;
  maxUsers: number;
  priceToman: number;
  durationDays: number;
  isFree: boolean;
  bazaarSku: string | null;
  myketSku: string | null;
  sortOrder: number;
  active: boolean;
  /** Shown to clinics and buyable; off for plans only the owner gives (e.g. a free trial period) */
  forSale: boolean;
}

export const FREE_PLAN_KEY = "free";

const DEFAULT_PLANS: Plan[] = [
  {
    key: FREE_PLAN_KEY,
    name: "رایگان",
    description: "مراجعین، نوبت‌دهی، صندوق و امکانات پایه",
    features: [...CORE_FEATURES, "reminders", "discounts", "backup"],
    smsMonthlyQuota: 0,
    maxUsers: 1,
    priceToman: 0,
    durationDays: 0,
    isFree: true,
    bazaarSku: null,
    myketSku: null,
    sortOrder: 0,
    active: true,
    forSale: true,
  },
  {
    key: "pro_monthly",
    name: "حرفه‌ای ماهانه",
    description: "همهٔ امکانات، ۳۰ روز",
    features: ALL_FEATURES,
    smsMonthlyQuota: 300,
    maxUsers: 10,
    priceToman: 0,
    durationDays: 30,
    isFree: false,
    bazaarSku: "pro_monthly",
    myketSku: "pro_monthly",
    sortOrder: 1,
    active: true,
    forSale: true,
  },
  {
    key: "pro_yearly",
    name: "حرفه‌ای سالانه",
    description: "همهٔ امکانات، ۳۶۵ روز (دو ماه رایگان)",
    features: ALL_FEATURES,
    smsMonthlyQuota: 300,
    maxUsers: 10,
    priceToman: 0,
    durationDays: 365,
    isFree: false,
    bazaarSku: "pro_yearly",
    myketSku: "pro_yearly",
    sortOrder: 2,
    active: true,
    forSale: true,
  },
];

export const TRIAL_PLAN_KEY = "trial";
/** دورهٔ رایگان: همهٔ امکانات به‌جز پیامک (سهمیهٔ صفر؛ پیامک با بستهٔ جدا خریده می‌شود) */
const TRIAL_PLAN: Plan = {
  key: TRIAL_PLAN_KEY,
  name: "دورهٔ رایگان",
  description: "همهٔ امکانات به‌جز پیامک؛ پیامک را با بستهٔ پیامک جدا بخرید",
  features: ALL_FEATURES,
  smsMonthlyQuota: 0,
  maxUsers: 10,
  priceToman: 0,
  durationDays: 60,
  isFree: false,
  bazaarSku: null,
  myketSku: null,
  sortOrder: 9,
  active: true,
  forSale: false,
};

const OFFLINE_PLAN: Plan = { ...TRIAL_PLAN, key: "offline", name: "نسخهٔ مطب", description: "", smsMonthlyQuota: 0, maxUsers: 1000, durationDays: 0 };

type PlanRow = {
  key: string; name: string; description: string; features: string; sms_monthly_quota: number; max_users: number;
  price_toman: number; duration_days: number; is_free: number; bazaar_sku: string | null; myket_sku: string | null;
  sort_order: number; active: number; for_sale?: number | null;
};

function fromRow(r: PlanRow): Plan {
  let features: string[] = [];
  try {
    const parsed = JSON.parse(r.features);
    if (Array.isArray(parsed)) features = parsed.map(String).filter((k) => FEATURE_KEYS.has(k));
  } catch {
    /* treat as none */
  }
  for (const core of CORE_FEATURES) if (!features.includes(core)) features.push(core);
  return {
    key: r.key,
    name: r.name,
    description: r.description,
    features,
    smsMonthlyQuota: Number(r.sms_monthly_quota),
    maxUsers: Number(r.max_users),
    priceToman: Number(r.price_toman),
    durationDays: Number(r.duration_days),
    isFree: Number(r.is_free) === 1,
    bazaarSku: r.bazaar_sku,
    myketSku: r.myket_sku,
    sortOrder: Number(r.sort_order),
    active: Number(r.active) === 1,
    forSale: r.for_sale == null ? true : Number(r.for_sale) === 1,
  };
}

/** A plan clinics can see and buy now: a paid plan needs a price set by the owner first. */
export function isOnSale(p: Plan): boolean {
  return p.active && p.forSale && (p.isFree || p.priceToman > 0);
}

/** Prices the first versions filled in by themselves; the owner sets every price. */
const OLD_DEFAULT_PRICES: Record<string, number> = { pro_monthly: 490000, pro_yearly: 4900000 };

export async function seedDefaultPlans(): Promise<void> {
  const existing = await q1<{ n: number }>("SELECT COUNT(*) AS n FROM plans");
  // قیمت‌های پیش‌فرض قدیمی (اگر مدیر عوضشان نکرده) یک بار پاک می‌شوند تا خودش قیمت بگذارد
  if (!(await getPlatformSetting("default_prices_cleared"))) {
    for (const [key, price] of Object.entries(OLD_DEFAULT_PRICES)) {
      await exec("UPDATE plans SET price_toman = 0 WHERE key = ? AND price_toman = ?", [key, price]);
    }
    await setPlatformSetting("default_prices_cleared", "1");
  }
  // پلن «دورهٔ رایگان» یک بار ساخته می‌شود؛ بعد از آن مدیر سامانه ویرایش یا حذفش می‌کند
  if (!(await getPlatformSetting("trial_plan_seeded"))) {
    if (!(await getPlan(TRIAL_PLAN_KEY))) await savePlan(TRIAL_PLAN);
    await setPlatformSetting("trial_plan_seeded", "1");
  }
  if (Number(existing?.n ?? 0) === 0) {
    for (const p of DEFAULT_PLANS) await savePlan(p);
    await setPlatformSetting("features_added", JSON.stringify(LATER_FEATURES));
    return;
  }
  // امکانات تازه یک بار به پلن‌های پولی موجود اضافه می‌شوند (بعد از آن، مدیر سامانه تصمیم می‌گیرد)
  let done: string[] = [];
  try {
    done = JSON.parse((await getPlatformSetting("features_added")) ?? "[]");
  } catch {
    /* none yet */
  }
  const todo = LATER_FEATURES.filter((k) => !done.includes(k));
  if (todo.length === 0) return;
  for (const p of await listPlans()) {
    if (p.isFree) continue;
    await savePlan({ ...p, features: [...p.features, ...todo] });
  }
  await setPlatformSetting("features_added", JSON.stringify([...done, ...todo]));
}

export async function listPlans(): Promise<Plan[]> {
  return (await q<PlanRow>("SELECT * FROM plans ORDER BY sort_order, key")).map(fromRow);
}

export async function getPlan(key: string | null | undefined): Promise<Plan | undefined> {
  if (!key) return undefined;
  const r = await q1<PlanRow>("SELECT * FROM plans WHERE key = ?", [key]);
  return r ? fromRow(r) : undefined;
}

export async function getFreePlan(): Promise<Plan> {
  const free = (await getPlan(FREE_PLAN_KEY)) ?? (await listPlans()).find((p) => p.isFree);
  return free ?? { ...DEFAULT_PLANS[0] };
}

export async function savePlan(p: Plan): Promise<void> {
  const features = [...new Set([...CORE_FEATURES, ...p.features.filter((k) => FEATURE_KEYS.has(k))])];
  await exec(
    `INSERT INTO plans (key, name, description, features, sms_monthly_quota, max_users, price_toman, duration_days, is_free, bazaar_sku, myket_sku, sort_order, active, for_sale)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET name = excluded.name, description = excluded.description, features = excluded.features,
       sms_monthly_quota = excluded.sms_monthly_quota, max_users = excluded.max_users, price_toman = excluded.price_toman,
       duration_days = excluded.duration_days, is_free = excluded.is_free, bazaar_sku = excluded.bazaar_sku,
       myket_sku = excluded.myket_sku, sort_order = excluded.sort_order, active = excluded.active, for_sale = excluded.for_sale`,
    [
      p.key, p.name, p.description, JSON.stringify(features), p.smsMonthlyQuota, p.maxUsers, p.priceToman, p.durationDays,
      p.isFree ? 1 : 0, p.bazaarSku || null, p.myketSku || null, p.sortOrder, p.active ? 1 : 0, p.forSale === false ? 0 : 1,
    ],
  );
}

export async function deletePlan(key: string): Promise<void> {
  if (key === FREE_PLAN_KEY) throw new Error("پلن رایگان قابل حذف نیست");
  await exec("DELETE FROM plans WHERE key = ?", [key]);
}

export interface EffectivePlan {
  plan: Plan;
  /** The paid plan is in force (not expired). */
  paid: boolean;
  expiresAt: number | null;
  features: Set<string>;
}

/** The plan in force for a clinic right now: its paid plan until it expires, then the free plan. */
export async function effectivePlan(tenant: { plan_key: string | null; plan_expires_at: number | null }, nowSec = Math.floor(Date.now() / 1000)): Promise<EffectivePlan> {
  // نسخهٔ تک‌مطبی (مطب خود صاحب نرم‌افزار): اشتراکی در کار نیست و همهٔ امکانات باز است
  if (!isMultiTenant()) return { plan: OFFLINE_PLAN, paid: true, expiresAt: null, features: new Set(ALL_FEATURES) };
  const paidPlan = await getPlan(tenant.plan_key);
  const expiresAt = tenant.plan_expires_at == null ? null : Number(tenant.plan_expires_at);
  const active = paidPlan && paidPlan.active !== false && !paidPlan.isFree && (expiresAt === null || expiresAt > nowSec);
  const plan = active ? paidPlan! : await getFreePlan();
  return { plan, paid: Boolean(active), expiresAt: active ? expiresAt : null, features: new Set(plan.features) };
}

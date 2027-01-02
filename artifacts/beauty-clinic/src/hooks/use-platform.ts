import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { useAuth, type Permission } from "@/hooks/use-auth";

/** Name shown in the single-clinic (desktop / phone) version. */
export const DEFAULT_CLINIC_NAME = "مطب زیبایی دکتر یاری";

export const API_BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export interface PlatformInfo {
  multiTenant: boolean;
  appName?: string;
  supportPhone?: string;
  /** For the site's «تماس با ما» page */
  contactAddress?: string;
  contactEmail?: string;
  /** The owner's line about the free period for new clinics (empty when off) */
  welcomeText?: string;
}

export interface SmsPackSummary {
  key: string;
  name: string;
  count: number;
  priceToman: number;
  /** Product id in Cafe Bazaar, for buying it in the Bazaar app */
  bazaarSku?: string | null;
}

export interface PlanSummary {
  key: string;
  name: string;
  description: string;
  features: string[];
  priceToman: number;
  durationDays: number;
  isFree: boolean;
  smsMonthlyQuota: number;
  maxUsers: number;
  bazaarSku: string | null;
  myketSku: string | null;
}

export interface ClinicMe {
  multiTenant: boolean;
  appName?: string;
  clinic?: { id: number; code: string; name: string; ownerPhone: string | null };
  /** No paid plan and the platform owner closes such clinics: only buying a subscription stays open */
  accessClosed?: boolean;
  /** Signed up without a number: the free period starts once one is confirmed */
  welcomePending?: boolean;
  plan?: {
    key: string;
    name: string;
    paid: boolean;
    expiresAt: number | null;
    features: string[];
    smsMonthlyQuota: number;
    smsUsedThisMonth: number;
    /** SMS bought in packs, used after the monthly quota */
    smsExtra?: number;
    maxUsers: number;
    /** false for a plan only the owner gives (the free period) */
    forSale?: boolean;
  };
  smsPacks?: SmsPackSummary[];
  /** Payload of a purchase in the Bazaar app (ties it to this clinic) */
  bazaarPayload?: string;
  features?: { key: string; label: string; core: boolean }[];
  plans?: PlanSummary[];
  supportPhone?: string;
  paymentInfo?: string;
  menu?: { order: string[]; hidden: string[]; labels: Record<string, string> };
  announcements?: { id: number; title: string; body: string; level: "info" | "success" | "warning"; createdAt: number }[];
}

/** Which plan feature each menu section belongs to (online version). */
export const PERMISSION_FEATURE: Partial<Record<Permission, string>> = {
  laser: "laser",
  commissions: "commissions",
  discounts: "discounts",
  inventory: "inventory",
  purchases: "inventory",
  accounting: "accounting",
  reports: "reports",
  reminders: "reminders",
  sms: "sms",
  surveys: "surveys",
  loyalty: "loyalty",
  backup: "backup",
};

export const FEATURE_LABELS: Record<string, string> = {
  reminders: "یادآوری‌ها",
  discounts: "تخفیفات",
  backup: "پشتیبان‌گیری و خروجی",
  accounting: "حسابداری و سود/زیان",
  reports: "گزارشات",
  sms: "پیامک",
  laser: "لیزر",
  inventory: "انبار و خریدها",
  commissions: "کمیسیون",
  loyalty: "باشگاه مشتریان",
  surveys: "نظرسنجی",
  multi_user: "چند کاربر",
  section_builder: "ساخت بخش ویژه توسط مطب",
  online_booking: "رزرو آنلاین نوبت",
  packages: "پکیج جلسات",
  payroll: "حضور و غیاب و حقوق",
  leads: "مشتریان بالقوه",
  campaigns: "پیامک هدفمند",
};

export async function fetchJson<T>(path: string, init?: RequestInit & { token?: string | null }): Promise<T> {
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body) headers["Content-Type"] = "application/json";
  if (init?.token) headers.Authorization = `Bearer ${init.token}`;
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = new Error(String(data.message || data.error || "خطا در ارتباط با سرور")) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

/** Public: is this the online (multi-clinic) server? Its app name. */
export function usePlatformInfo() {
  return useQuery({
    queryKey: ["/api/platform/info"],
    queryFn: () => fetchJson<PlatformInfo>("/api/platform/info"),
    staleTime: Infinity,
    retry: 2,
  });
}

/** The logged-in clinic and its plan (online version only). */
export function useClinic() {
  const { user } = useAuth();
  const info = usePlatformInfo();
  return useQuery({
    queryKey: ["/api/clinic/me"],
    queryFn: () => customFetch<ClinicMe>("/api/clinic/me"),
    enabled: Boolean(user) && info.data?.multiTenant === true,
    staleTime: 5 * 60_000,
  });
}

export function useIsOnline(): boolean {
  return usePlatformInfo().data?.multiTenant === true;
}

export function useClinicName(): string {
  const info = usePlatformInfo();
  const clinic = useClinic();
  if (info.data?.multiTenant) return clinic.data?.clinic?.name ?? "";
  return DEFAULT_CLINIC_NAME;
}

/** Returns a function telling whether a plan feature is locked for this clinic. */
export function useFeatureLock(): (feature: string | undefined) => boolean {
  const info = usePlatformInfo();
  const clinic = useClinic();
  return (feature) => {
    if (!feature || !info.data?.multiTenant) return false;
    const features = clinic.data?.plan?.features;
    if (!features) return false; // still loading: the server still enforces it
    return !features.includes(feature);
  };
}

/** Custom sections the admin built that this clinic sees (online version). */
export function useCustomSections() {
  const { user } = useAuth();
  const info = usePlatformInfo();
  return useQuery({
    queryKey: ["/api/custom-sections"],
    queryFn: () => customFetch<import("@/lib/custom-sections").ClinicSection[]>("/api/custom-sections"),
    // نسخهٔ آفلاین هم بخش‌های ویژهٔ خود مطب را دارد
    enabled: Boolean(user) && info.isSuccess,
    staleTime: 5 * 60_000,
  });
}

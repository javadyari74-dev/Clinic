export const pageLoaders = {
  notFound: () => import("@/pages/not-found"),
  login: () => import("@/pages/login"),
  landing: () => import("@/pages/landing"),
  site: () => import("@/pages/site"),
  dashboard: () => import("@/pages/dashboard"),
  patients: () => import("@/pages/patients"),
  patientDetail: () => import("@/pages/patient-detail"),
  appointments: () => import("@/pages/appointments"),
  payments: () => import("@/pages/payments"),
  services: () => import("@/pages/services"),
  staff: () => import("@/pages/staff"),
  commissions: () => import("@/pages/commissions"),
  commissionRecipients: () => import("@/pages/commission-recipients"),
  discounts: () => import("@/pages/discounts"),
  inventory: () => import("@/pages/inventory"),
  purchases: () => import("@/pages/purchases"),
  reports: () => import("@/pages/reports"),
  reminders: () => import("@/pages/reminders"),
  sms: () => import("@/pages/sms"),
  surveys: () => import("@/pages/surveys"),
  loyalty: () => import("@/pages/loyalty"),
  backup: () => import("@/pages/backup"),
  onlineSync: () => import("@/pages/online-sync"),
  accounting: () => import("@/pages/accounting"),
  users: () => import("@/pages/users"),
  clinicSections: () => import("@/pages/clinic-sections"),
  packages: () => import("@/pages/packages"),
  onlineBooking: () => import("@/pages/online-booking"),
  staffPanel: () => import("@/pages/staff-panel"),
  leads: () => import("@/pages/leads"),
  campaigns: () => import("@/pages/campaigns"),
  laser: () => import("@/pages/laser"),
  clientErrors: () => import("@/pages/client-errors"),
  activityLog: () => import("@/pages/activity-log"),
  subscription: () => import("@/pages/subscription"),
  accountSecurity: () => import("@/pages/account-security"),
  platformAdmin: () => import("@/pages/platform-admin"),
  customSection: () => import("@/pages/custom-section"),
};

const routeLoaders: Record<string, () => Promise<unknown>> = {
  "/": pageLoaders.dashboard,
  "/patients": pageLoaders.patients,
  "/appointments": pageLoaders.appointments,
  "/payments": pageLoaders.payments,
  "/services": pageLoaders.services,
  "/laser": pageLoaders.laser,
  "/staff": pageLoaders.staff,
  "/commissions": pageLoaders.commissions,
  "/commission-recipients": pageLoaders.commissionRecipients,
  "/discounts": pageLoaders.discounts,
  "/inventory": pageLoaders.inventory,
  "/purchases": pageLoaders.purchases,
  "/accounting": pageLoaders.accounting,
  "/reports": pageLoaders.reports,
  "/reminders": pageLoaders.reminders,
  "/sms": pageLoaders.sms,
  "/surveys": pageLoaders.surveys,
  "/loyalty": pageLoaders.loyalty,
  "/backup": pageLoaders.backup,
  "/users": pageLoaders.users,
  "/my-sections": pageLoaders.clinicSections,
  "/packages": pageLoaders.packages,
  "/online-booking": pageLoaders.onlineBooking,
  "/attendance": pageLoaders.staffPanel,
  "/leads": pageLoaders.leads,
  "/campaigns": pageLoaders.campaigns,
  "/client-errors": pageLoaders.clientErrors,
  "/activity-log": pageLoaders.activityLog,
  "/subscription": pageLoaders.subscription,
  "/account-security": pageLoaders.accountSecurity,
};

const prefetched = new Set<string>();

export function prefetchRoute(href: string) {
  const loader = routeLoaders[href];
  if (!loader || prefetched.has(href)) return;
  prefetched.add(href);
  loader().catch(() => {
    prefetched.delete(href);
  });
}

function prefetchLoader(key: string, loader: () => Promise<unknown>) {
  if (prefetched.has(key)) return;
  prefetched.add(key);
  loader().catch(() => {
    prefetched.delete(key);
  });
}

export function prefetchPatientDetail() {
  prefetchLoader("patientDetail", pageLoaders.patientDetail);
}

const idlePrefetchOrder = ["/patients", "/appointments", "/payments"];

export function prefetchCommonRoutes() {
  const run = () => {
    for (const href of idlePrefetchOrder) {
      prefetchRoute(href);
    }
  };

  const w = window as typeof window & {
    requestIdleCallback?: (cb: () => void) => number;
  };

  if (typeof w.requestIdleCallback === "function") {
    w.requestIdleCallback(run);
  } else {
    setTimeout(run, 2000);
  }
}

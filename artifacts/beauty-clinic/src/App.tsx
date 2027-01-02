import { useEffect, lazy, Suspense, type ReactNode } from "react";
import {
  Switch,
  Route,
  Router as WouterRouter,
  Redirect,
  useLocation,
} from "wouter";
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { Layout, navItems, canAccessNavItem } from "@/components/layout";
import { ErrorBoundary } from "@/components/error-boundary";
import { AuthProvider, useAuth, type Permission } from "@/hooks/use-auth";
import { pageLoaders, prefetchCommonRoutes } from "@/lib/page-loaders";
import { PERMISSION_FEATURE, useClinic, useFeatureLock, useClinicName, usePlatformInfo } from "@/hooks/use-platform";
import { Lock } from "lucide-react";
import { LockedPreview } from "@/components/locked-feature";
import { siteRoute } from "@/site/content";

const NotFound = lazy(pageLoaders.notFound);
const Login = lazy(pageLoaders.login);
const Landing = lazy(pageLoaders.landing);
const SitePage = lazy(pageLoaders.site);
const Dashboard = lazy(pageLoaders.dashboard);
const Patients = lazy(pageLoaders.patients);
const PatientDetail = lazy(pageLoaders.patientDetail);
const Appointments = lazy(pageLoaders.appointments);
const Payments = lazy(pageLoaders.payments);
const Services = lazy(pageLoaders.services);
const Staff = lazy(pageLoaders.staff);
const Commissions = lazy(pageLoaders.commissions);
const CommissionRecipients = lazy(pageLoaders.commissionRecipients);
const Discounts = lazy(pageLoaders.discounts);
const Inventory = lazy(pageLoaders.inventory);
const Purchases = lazy(pageLoaders.purchases);
const Reports = lazy(pageLoaders.reports);
const Reminders = lazy(pageLoaders.reminders);
const Sms = lazy(pageLoaders.sms);
const Surveys = lazy(pageLoaders.surveys);
const Loyalty = lazy(pageLoaders.loyalty);
const Backup = lazy(pageLoaders.backup);
const OnlineSync = lazy(pageLoaders.onlineSync);
const Accounting = lazy(pageLoaders.accounting);
const Users = lazy(pageLoaders.users);
const Laser = lazy(pageLoaders.laser);
const ClientErrors = lazy(pageLoaders.clientErrors);
const ActivityLog = lazy(pageLoaders.activityLog);
const Subscription = lazy(pageLoaders.subscription);
const AccountSecurity = lazy(pageLoaders.accountSecurity);
const PlatformAdmin = lazy(pageLoaders.platformAdmin);
const PublicForm = lazy(() => import("@/pages/public-form"));
const PublicBooking = lazy(() => import("@/pages/public-booking"));
const ClinicSections = lazy(pageLoaders.clinicSections);
const Packages = lazy(pageLoaders.packages);
const OnlineBooking = lazy(pageLoaders.onlineBooking);
const StaffPanel = lazy(pageLoaders.staffPanel);
const Leads = lazy(pageLoaders.leads);
const Campaigns = lazy(pageLoaders.campaigns);
const CustomSection = lazy(pageLoaders.customSection);

function PageFallback() {
  return (
    <div data-page-fallback className="flex h-full w-full items-center justify-center py-24">
      <Spinner className="size-8 text-muted-foreground" />
    </div>
  );
}

// A stored token can become invalid (expired, or the server's signing secret
// changed). Every request then fails with 401 and, without this handler, the
// UI would just show generic "load failed" errors. Instead: drop the stale
// token and reload so the user lands on the login page.
function handleUnauthorized(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  // نسخهٔ آنلاین: دسترسی مطب همین الان بسته شد (دورهٔ رایگان/اشتراک تمام شد) → صفحهٔ اشتراک
  if (status === 402 && (error as { data?: { code?: string } | null }).data?.code === "subscription_expired") {
    void queryClient.invalidateQueries({ queryKey: ["/api/clinic/me"] });
    return;
  }
  if (status !== 401) return;
  if (!localStorage.getItem("clinic_auth_token")) return;
  localStorage.removeItem("clinic_auth_token");
  window.location.assign(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/login`);
}

// Exported so tests can reset the shared cache between renders; the app is the
// sole consumer at runtime.
export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleUnauthorized }),
  mutationCache: new MutationCache({ onError: handleUnauthorized }),
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RedirectToLogin() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation("/login");
  }, [setLocation]);
  return null;
}

// The first nav destination the current user is actually allowed to open. Used
// as the redirect target when someone lands (e.g. via a typed URL or the post
// login redirect to "/") on a route their role/permissions don't cover.
function useFirstAllowedPath(): string | null {
  const { user, hasPermission } = useAuth();
  const item = navItems.find((i) =>
    canAccessNavItem(i, user?.role, hasPermission),
  );
  return item?.href ?? null;
}

// Route-level access control mirroring the sidebar visibility rules. Without it
// the sidebar only *hides* links — the pages themselves stay reachable by URL.
function Protected({
  permission,
  adminOnly,
  feature: needs,
  children,
}: {
  permission?: Permission;
  adminOnly?: boolean;
  /** Plan feature the page needs when it isn't its permission's (online version) */
  feature?: string;
  children: ReactNode;
}) {
  const { user, hasPermission } = useAuth();
  const fallback = useFirstAllowedPath();
  const isLocked = useFeatureLock();
  const allowed = canAccessNavItem(
    { permission, adminOnly },
    user?.role,
    hasPermission,
  );
  // نسخهٔ آنلاین: بخشی که در اشتراک مطب نیست
  const feature = needs ?? (permission ? PERMISSION_FEATURE[permission] : undefined);
  if (allowed && feature && isLocked(feature)) return <LockedPreview feature={feature}>{children}</LockedPreview>;
  if (allowed) return <>{children}</>;
  if (fallback) return <Redirect to={fallback} />;
  return (
    <div className="flex h-full w-full items-center justify-center py-24 text-muted-foreground">
      شما به این بخش دسترسی ندارید
    </div>
  );
}

// برنامهٔ نصب‌شده (ویندوز، اندروید، یا وب‌اپ روی صفحهٔ اصلی آیفون): بدون صفحهٔ معرفی، مستقیم صفحهٔ ورود
function isInstalledApp(): boolean {
  if (/CosmeticDoctorsDesktop|DoctorYariClinicAndroid/.test(navigator.userAgent)) return true;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true;
}

// عنوان زبانهٔ مرورگر: نسخهٔ آنلاین نام همان مطب (یا نام برنامه پیش از ورود)
function useDocumentTitle(location: string, signedIn: boolean) {
  const info = usePlatformInfo();
  const clinicName = useClinicName();
  useEffect(() => {
    if (!info.data?.multiTenant) return;
    // صفحه‌های عمومی سایت: همان عنوانی که برای گوگل نوشته شده
    const site = siteRoute(location);
    if (site && (location !== "/" || !signedIn)) {
      document.title = site.title;
      return;
    }
    const title = clinicName || info.data.appName;
    if (title) document.title = title;
  }, [info.data, clinicName, location, signedIn]);
}

/** Pages that stay open while the clinic's access is closed (no paid plan). */
const OPEN_WHEN_CLOSED = ["/subscription", "/account-security"];

/**
 * Online version: the platform owner closes a clinic with no paid plan (its free period over).
 * The manager is sent to buy a subscription; other users see who to ask.
 */
function ClosedGate({ location, children }: { location: string; children: ReactNode }) {
  const { user } = useAuth();
  const clinic = useClinic();
  if (!clinic.data?.accessClosed || OPEN_WHEN_CLOSED.some((p) => location.startsWith(p))) return <>{children}</>;
  // بدون شماره ثبت‌نام کرده و دورهٔ رایگانش منتظر تأیید شماره است
  if (user?.role === "admin") return <Redirect to={clinic.data.welcomePending ? "/account-security" : "/subscription"} />;
  return (
    <div className="mx-auto mt-16 max-w-sm space-y-3 rounded-2xl border bg-card p-6 text-center" data-testid="access-closed">
      <Lock className="mx-auto size-8 text-primary" />
      <h2 className="text-lg font-bold">اشتراک مطب فعال نیست</h2>
      <p className="text-sm text-muted-foreground">
        برای ادامهٔ کار، مدیر مطب باید از صفحهٔ «اشتراک» یک اشتراک بخرد. اطلاعات مطب سر جایش محفوظ است.
      </p>
    </div>
  );
}

function Router() {
  const { user } = useAuth();
  const [location] = useLocation();
  const platform = usePlatformInfo();
  useDocumentTitle(location, Boolean(user));

  useEffect(() => {
    if (user) {
      prefetchCommonRoutes();
    } else {
      // خروج: دادهٔ کاربر/مطب قبلی در حافظه نماند (نسخهٔ آنلاین: مطب دیگری ممکن است وارد شود)
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "/api/platform/info" });
    }
  }, [user]);

  // فرم آنلاین بیمار: بدون ورود
  if (location.startsWith("/f/") || location.startsWith("/b/")) {
    return (
      <Suspense fallback={<PageFallback />}>
        <Switch>
          <Route path="/f/:token" component={PublicForm} />
          <Route path="/b/:code" component={PublicBooking} />
        </Switch>
      </Suspense>
    );
  }

  // صفحه‌های عمومی سایت (درباره، تماس، قوانین، معرفی بخش‌ها) — با یا بدون ورود
  if (location !== "/" && siteRoute(location)) {
    return (
      <Suspense fallback={<PageFallback />}>
        <SitePage />
      </Suspense>
    );
  }

  // پنل مدیر سامانه (نسخهٔ آنلاین): ورود جدا از کاربران مطب‌ها
  if (location === "/platform-admin" || location.startsWith("/platform-admin/")) {
    return (
      <Suspense fallback={<PageFallback />}>
        <PlatformAdmin />
      </Suspense>
    );
  }

  if (!user) {
    // نسخهٔ آنلاین: صفحهٔ معرفی سایت برای کسی که هنوز وارد نشده
    if (location === "/" && platform.isLoading) return <PageFallback />;
    return (
      <Suspense fallback={<PageFallback />}>
        <Switch>
          {platform.data?.multiTenant && !isInstalledApp() && <Route path="/" component={Landing} />}
          <Route path="/login" component={Login} />
          <Route component={RedirectToLogin} />
        </Switch>
      </Suspense>
    );
  }

  return (
    <Layout>
      <ErrorBoundary resetKey={location}>
        <Suspense fallback={<PageFallback />}>
          <ClosedGate location={location}>
          <Switch>
            <Route path="/">
              <Protected permission="dashboard">
                <Dashboard />
              </Protected>
            </Route>
            <Route path="/patients">
              <Protected permission="patients">
                <Patients />
              </Protected>
            </Route>
            <Route path="/patients/:id">
              <Protected permission="patients">
                <PatientDetail />
              </Protected>
            </Route>
            <Route path="/appointments">
              <Protected permission="appointments">
                <Appointments />
              </Protected>
            </Route>
            <Route path="/payments">
              <Protected permission="payments">
                <Payments />
              </Protected>
            </Route>
            <Route path="/services">
              <Protected permission="services">
                <Services />
              </Protected>
            </Route>
            <Route path="/laser">
              <Protected permission="laser">
                <Laser />
              </Protected>
            </Route>
            <Route path="/staff">
              <Protected permission="staff">
                <Staff />
              </Protected>
            </Route>
            <Route path="/commissions">
              <Protected permission="commissions">
                <Commissions />
              </Protected>
            </Route>
            <Route path="/commission-recipients">
              <Protected permission="commissions">
                <CommissionRecipients />
              </Protected>
            </Route>
            <Route path="/discounts">
              <Protected permission="discounts">
                <Discounts />
              </Protected>
            </Route>
            <Route path="/inventory">
              <Protected permission="inventory">
                <Inventory />
              </Protected>
            </Route>
            <Route path="/purchases">
              <Protected permission="purchases">
                <Purchases />
              </Protected>
            </Route>
            <Route path="/reports">
              <Protected permission="reports">
                <Reports />
              </Protected>
            </Route>
            <Route path="/reminders">
              <Protected permission="reminders">
                <Reminders />
              </Protected>
            </Route>
            <Route path="/sms">
              <Protected permission="sms">
                <Sms />
              </Protected>
            </Route>
            <Route path="/surveys">
              <Protected permission="surveys">
                <Surveys />
              </Protected>
            </Route>
            <Route path="/loyalty">
              <Protected permission="loyalty">
                <Loyalty />
              </Protected>
            </Route>
            <Route path="/backup">
              <Protected permission="backup">
                <Backup />
              </Protected>
            </Route>
            <Route path="/online-sync">
              <Protected adminOnly>
                <OnlineSync />
              </Protected>
            </Route>
            <Route path="/accounting">
              <Protected permission="accounting">
                <Accounting />
              </Protected>
            </Route>
            <Route path="/users">
              <Protected adminOnly>
                <Users />
              </Protected>
            </Route>
            <Route path="/packages">
              <Protected permission="payments" feature="packages">
                <Packages />
              </Protected>
            </Route>
            <Route path="/online-booking">
              <Protected adminOnly feature="online_booking">
                <OnlineBooking />
              </Protected>
            </Route>
            <Route path="/attendance">
              <Protected permission="staff" feature="payroll">
                <StaffPanel />
              </Protected>
            </Route>
            <Route path="/leads">
              <Protected permission="patients" feature="leads">
                <Leads />
              </Protected>
            </Route>
            <Route path="/campaigns">
              <Protected permission="sms" feature="campaigns">
                <Campaigns />
              </Protected>
            </Route>
            <Route path="/my-sections">
              <Protected adminOnly feature="section_builder">
                <ClinicSections />
              </Protected>
            </Route>
            <Route path="/client-errors">
              <Protected adminOnly>
                <ClientErrors />
              </Protected>
            </Route>
            <Route path="/activity-log">
              <Protected adminOnly>
                <ActivityLog />
              </Protected>
            </Route>
            <Route path="/subscription">
              <Protected adminOnly>
                <Subscription />
              </Protected>
            </Route>
            <Route path="/account-security">
              <AccountSecurity />
            </Route>
            {/* بخش‌های دلخواه مدیر سامانه؛ دسترسی را خود صفحه و سرور بررسی می‌کنند */}
            <Route path="/s/:key">
              <CustomSection />
            </Route>
            <Route component={NotFound} />
          </Switch>
          </ClosedGate>
        </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;

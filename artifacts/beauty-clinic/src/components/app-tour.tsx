import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { GraduationCap, X } from "lucide-react";

/**
 * آموزش قدم‌به‌قدم برنامه: صفحه به صفحه می‌رود، دکمهٔ واقعی هر کار را روشن نشان می‌دهد
 * و توضیح می‌دهد («برای ثبت خدمت روی این دکمه بزنید»). بار اول ورود هر کاربر خودکار باز
 * می‌شود و هر وقت از منو («آموزش برنامه») دوباره دیده می‌شود. فقط بخش‌هایی را نشان می‌دهد
 * که همین کاربر به آن‌ها دسترسی دارد.
 *
 * هدف هر قدم با data-tour در صفحه پیدا می‌شود: سرتیتر صفحه‌ها (PageHeader) خودش
 * «page-title» و «page-actions» دارد؛ منو، دکمهٔ منوی موبایل و جست‌وجو هم در Layout.
 */

export interface TourStep {
  id: string;
  /** صفحه‌ای که قدم در آن است (همان href منو؛ بدون آن، همان صفحهٔ فعلی) */
  path?: string;
  /** چه چیزی روشن شود؛ اولی که پیدا و دیده شود. بدون آن، کارت وسط صفحه */
  targets?: string[];
  title: string;
  body: string;
  /** وقتی بخش در اشتراک مطب قفل است */
  lockedNote?: boolean;
}

const ACTION = "[data-tour=page-actions] button";
const TITLE = "[data-tour=page-title]";

export const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "خوش آمدید! 🌸",
    body: "در چند قدم کوتاه نشانتان می‌دهیم هر کار را از کجا انجام دهید: ثبت خدمات، مراجع، نوبت، صندوق و بقیه. با «بعدی» جلو بروید؛ هر وقت خواستید از منو «آموزش برنامه» را بزنید و دوباره ببینید.",
  },
  {
    id: "menu",
    targets: ["[data-tour=sidebar]", "[data-tour=menu-button]"],
    title: "منوی برنامه",
    body: "همهٔ بخش‌ها از اینجا باز می‌شوند. در گوشی، این دکمه منو را باز می‌کند. بخش‌ها گروه‌بندی شده‌اند: کار روزانه، مالی، خدمات، مراجعین و مدیریت.",
  },
  {
    id: "search",
    targets: ["[data-tour=search]"],
    title: "جست‌وجوی سریع",
    body: "نام یا شمارهٔ موبایل مراجع را اینجا بنویسید تا پرونده‌اش فوری باز شود.",
  },
  {
    id: "services",
    path: "/services",
    targets: [ACTION, TITLE],
    title: "قدم اول: خدمات و تعرفه‌ها",
    body: "قبل از هر چیز خدمات مطب را ثبت کنید (مثلاً بوتاکس، فیلر، لیزر) با قیمت و هزینهٔ انجام. روی «خدمت جدید» بزنید، نام و قیمت را بنویسید و ذخیره کنید. بعداً در نوبت و صندوق از همین فهرست انتخاب می‌کنید.",
  },
  {
    id: "staff",
    path: "/staff",
    targets: [ACTION, TITLE],
    title: "کارمندان و پزشکان",
    body: "پزشک‌ها و کارمندانی که خدمت انجام می‌دهند را با «کارمند جدید» ثبت کنید تا در نوبت‌ها، کمیسیون و گزارش‌ها انتخاب شوند.",
  },
  {
    id: "patients",
    path: "/patients",
    targets: [ACTION, TITLE],
    title: "مراجعین",
    body: "برای هر مراجع با «مراجع جدید» پرونده بسازید: نام، موبایل و تاریخ تولد. با زدن روی هر مراجع، پرونده‌اش باز می‌شود: سابقهٔ خدمات، نوبت‌ها، پرداخت‌ها، عکس‌ها و یادداشت‌ها.",
  },
  {
    id: "appointments",
    path: "/appointments",
    targets: [ACTION, TITLE],
    title: "نوبت‌دهی",
    body: "با «نوبت جدید» مراجع، خدمت، پزشک، روز و ساعت را انتخاب کنید. نوبت‌های هر روز اینجا دیده می‌شوند و وضعیتشان (انجام شد، لغو، نیامد) را از همین‌جا عوض می‌کنید.",
  },
  {
    id: "payments",
    path: "/payments",
    targets: [ACTION, TITLE],
    title: "صندوق",
    body: "هر پولی که از مراجع می‌گیرید با «ثبت پرداخت» وارد کنید: نقد، کارت یا کارت‌به‌کارت، با تخفیف یا بیعانه. باقی‌ماندهٔ بدهی هر مراجع خودکار حساب می‌شود.",
  },
  {
    id: "dashboard",
    path: "/",
    targets: [TITLE],
    title: "داشبورد",
    body: "خلاصهٔ هر روز در یک نگاه: نوبت‌های امروز، درآمد ماه، بدهکارها و تولدها. از دکمهٔ خانه در بالای صفحه همیشه به اینجا برمی‌گردید.",
  },
  {
    id: "laser",
    path: "/laser",
    targets: [TITLE],
    title: "لیزر",
    body: "بخش جدای لیزر: مراجع، جلسه‌ها، ناحیه‌ها و شات‌ها، نوبت و پرداخت لیزر همه اینجاست.",
    lockedNote: true,
  },
  {
    id: "accounting",
    path: "/accounting",
    targets: [ACTION, TITLE],
    title: "حسابداری و سود و زیان",
    body: "هزینه‌های مطب (اجاره، حقوق، مواد) را با «ثبت هزینه» وارد کنید تا سود خالص واقعی هر ماه را ببینید.",
    lockedNote: true,
  },
  {
    id: "inventory",
    path: "/inventory",
    targets: [ACTION, TITLE],
    title: "انبار",
    body: "مواد و ملزومات (ویال، سرنگ، کرم) را با «آیتم جدید» ثبت کنید؛ موجودی کم که شود باخبر می‌شوید.",
    lockedNote: true,
  },
  {
    id: "discounts",
    path: "/discounts",
    targets: [ACTION, TITLE],
    title: "تخفیف‌ها",
    body: "کد تخفیف یا تخفیف درصدی بسازید و موقع ثبت پرداخت از آن استفاده کنید.",
    lockedNote: true,
  },
  {
    id: "reminders",
    path: "/reminders",
    targets: [TITLE],
    title: "یادآوری‌ها",
    body: "یادآوری نوبت و پیگیری بعد از خدمت (مثلاً تمدید بوتاکس بعد از ۴ ماه) را اینجا تنظیم کنید تا هیچ مراجعی فراموش نشود.",
    lockedNote: true,
  },
  {
    id: "sms",
    path: "/sms",
    targets: [TITLE],
    title: "پیامک",
    body: "پیامک یادآوری نوبت، تبریک تولد و پیامک بعد از پرداخت را از اینجا روشن کنید و متنشان را بنویسید. گزارش پیامک‌های فرستاده‌شده هم همین‌جاست.",
    lockedNote: true,
  },
  {
    id: "reports",
    path: "/reports",
    targets: [TITLE],
    title: "گزارش‌ها",
    body: "درآمد هر خدمت، هر پزشک و هر ماه؛ مراجعین پرتکرار و نوبت‌های لغوشده.",
    lockedNote: true,
  },
  {
    id: "users",
    path: "/users",
    targets: [ACTION, TITLE],
    title: "کاربران و دسترسی‌ها",
    body: "برای منشی و هر همکار با «کاربر جدید» حساب جدا بسازید و تعیین کنید به کدام بخش‌ها دسترسی داشته باشد (مثلاً منشی صندوق را ببیند ولی حسابداری را نه).",
  },
  {
    id: "backup",
    path: "/backup",
    targets: [TITLE],
    title: "پشتیبان‌گیری",
    body: "از اطلاعات مطب نسخهٔ پشتیبان بگیرید و جای امن نگه دارید.",
    lockedNote: true,
  },
  {
    id: "subscription",
    path: "/subscription",
    targets: [TITLE],
    title: "اشتراک و حساب مطب",
    body: "کد مطب، نام مطب، اشتراک فعلی و خرید یا تمدید اشتراک و بستهٔ پیامک اینجاست.",
  },
  {
    id: "account-security",
    path: "/account-security",
    targets: [TITLE],
    title: "امنیت حساب",
    body: "شمارهٔ موبایل خود را اینجا ثبت کنید، رمز را عوض کنید و اگر خواستید ورود دو مرحله‌ای با کد پیامکی را روشن کنید.",
  },
  {
    id: "done",
    title: "آماده‌اید! 🎉",
    body: "از «خدمات» شروع کنید، بعد اولین مراجع و نوبت را ثبت کنید. هر وقت لازم شد، «آموزش برنامه» در پایین منو این آموزش را دوباره نشان می‌دهد.",
  },
];

const DONE_KEY = "clinic_tour_done_v1";

interface TourApi {
  start: () => void;
}
const TourContext = createContext<TourApi>({ start: () => undefined });
export const useTour = () => useContext(TourContext);

function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const style = window.getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none";
}

function findTarget(targets: string[] | undefined): Element | null {
  for (const sel of targets ?? []) {
    for (const el of Array.from(document.querySelectorAll(sel))) if (isVisible(el)) return el;
  }
  return null;
}

/**
 * @param allowedPaths صفحه‌هایی که این کاربر در منو می‌بیند
 * @param isLockedPath صفحه در اشتراک مطب قفل است (نسخهٔ آنلاین)
 * @param userKey آموزش برای هر کاربر جدا یک بار خودکار باز می‌شود
 * @param autoStart باز شدن خودکار بار اول (مثلاً نه وقتی دسترسی مطب بسته است)
 */
export function TourProvider({
  children,
  allowedPaths,
  isLockedPath,
  userKey,
  autoStart,
}: {
  children: ReactNode;
  allowedPaths: Set<string>;
  isLockedPath: (path: string) => boolean;
  userKey: string;
  autoStart: boolean;
}) {
  const [open, setOpen] = useState(false);
  const steps = useMemo(() => TOUR_STEPS.filter((s) => !s.path || allowedPaths.has(s.path)), [allowedPaths]);
  const doneKey = `${DONE_KEY}:${userKey}`;

  useEffect(() => {
    if (!autoStart || !userKey) return;
    let done = false;
    try {
      done = localStorage.getItem(doneKey) === "1";
    } catch {
      done = true; // ذخیره‌سازی در دسترس نیست: هر بار باز نشود
    }
    if (done) return;
    const t = window.setTimeout(() => setOpen(true), 900);
    return () => window.clearTimeout(t);
  }, [autoStart, userKey, doneKey]);

  const finish = useCallback(() => {
    setOpen(false);
    try {
      localStorage.setItem(doneKey, "1");
    } catch {
      /* مهم نیست */
    }
  }, [doneKey]);

  const api = useMemo(() => ({ start: () => setOpen(true) }), []);
  return (
    <TourContext.Provider value={api}>
      {children}
      {open && <TourOverlay steps={steps} isLockedPath={isLockedPath} onClose={finish} />}
    </TourContext.Provider>
  );
}

interface Box { top: number; left: number; width: number; height: number }

function TourOverlay({ steps, isLockedPath, onClose }: { steps: TourStep[]; isLockedPath: (path: string) => boolean; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [location, setLocation] = useLocation();
  const [box, setBox] = useState<Box | null>(null);
  const [searching, setSearching] = useState(true);
  const startPath = useRef(location);
  const locationRef = useRef(location);
  locationRef.current = location;
  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;

  // صفحهٔ قدم را باز کن
  useEffect(() => {
    if (step.path && location !== step.path) setLocation(step.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.id]);

  // هدف را پیدا کن (صفحه‌ها تنبل بار می‌شوند) و جایش را دنبال کن
  useEffect(() => {
    setBox(null);
    setSearching(Boolean(step.targets?.length));
    if (!step.targets?.length) return;
    let el: Element | null = null;
    let tries = 0;
    let scrolled = false;
    const tick = () => {
      if (step.path && locationRef.current !== step.path) return; // هنوز صفحهٔ قبلی است
      if (!el || !el.isConnected || !isVisible(el)) {
        el = findTarget(step.targets);
        tries++;
        if (!el) {
          if (tries > 30) setSearching(false); // پیدا نشد: کارت وسط صفحه
          return;
        }
      }
      if (!scrolled) {
        el.scrollIntoView({ block: "center", inline: "nearest" });
        scrolled = true;
      }
      const r = el.getBoundingClientRect();
      setSearching(false);
      setBox((prev) =>
        prev && Math.abs(prev.top - r.top) < 1 && Math.abs(prev.left - r.left) < 1 && Math.abs(prev.width - r.width) < 1 && Math.abs(prev.height - r.height) < 1
          ? prev
          : { top: r.top, left: r.left, width: r.width, height: r.height },
      );
    };
    const first = window.setTimeout(tick, 150);
    const timer = window.setInterval(tick, 120);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [step.id, step.path, step.targets]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") setIndex((i) => Math.min(i + 1, steps.length - 1));
      else if (e.key === "ArrowRight") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, steps.length]);

  const close = () => {
    onClose();
    if (startPath.current && startPath.current !== location) setLocation(startPath.current);
  };

  const pad = 6;
  const hole = box ? { top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2 } : null;
  const card = useCardPosition(hole);
  const locked = step.lockedNote && step.path ? isLockedPath(step.path) : false;

  return createPortal(
    <div className="fixed inset-0 z-[100]" dir="rtl" role="dialog" aria-modal="true" aria-label="آموزش برنامه" data-testid="app-tour">
      {/* پس‌زمینهٔ تیره با سوراخ روی دکمه */}
      {hole ? (
        <div
          className="pointer-events-none fixed rounded-2xl ring-4 ring-pink-400/90 transition-all duration-300 ease-out animate-[pulse_2s_ease-in-out_infinite]"
          style={{ ...hole, boxShadow: "0 0 0 9999px rgba(15, 5, 10, 0.62)" }}
        />
      ) : (
        <div className="fixed inset-0 bg-[rgba(15,5,10,0.62)]" />
      )}
      {/* کلیک‌ها به صفحه نرسند */}
      <div className="fixed inset-0" onClick={(e) => e.stopPropagation()} />

      <div
        className={cn(
          "fixed w-[min(92vw,360px)] rounded-3xl border border-pink-200/60 bg-card p-4 text-card-foreground shadow-2xl transition-all duration-300",
          !hole && "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2",
        )}
        style={hole ? card : undefined}
        data-testid="tour-card"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary">
            <GraduationCap className="h-3.5 w-3.5" />
            قدم {toPersianDigits(index + 1)} از {toPersianDigits(steps.length)}
          </span>
          <button type="button" onClick={close} className="rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="بستن آموزش">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-3 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all duration-300" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
        </div>
        <h3 className="text-base font-extrabold">{step.title}</h3>
        <p className="mt-1.5 text-sm leading-7 text-muted-foreground">{step.body}</p>
        {locked && (
          <p className="mt-2 rounded-xl bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            این بخش در اشتراک فعلی مطب قفل است؛ با خرید اشتراک باز می‌شود.
          </p>
        )}
        {searching && <p className="mt-2 text-xs text-muted-foreground">در حال باز کردن صفحه…</p>}
        <div className="mt-4 flex items-center gap-2">
          {index > 0 && (
            <Button variant="outline" size="sm" onClick={() => setIndex((i) => i - 1)}>
              قبلی
            </Button>
          )}
          <Button size="sm" className="flex-1" onClick={() => (last ? close() : setIndex((i) => i + 1))} data-testid="tour-next">
            {index === 0 ? "شروع آموزش" : last ? "شروع کار" : "بعدی"}
          </Button>
          {!last && (
            <button type="button" onClick={close} className="px-1 text-xs text-muted-foreground underline-offset-4 hover:underline">
              رد کردن
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** کارت زیر دکمه، یا اگر جا نبود بالای آن؛ در عرض صفحه جا شود. */
function useCardPosition(hole: Box | null): React.CSSProperties {
  const [size, setSize] = useState({ w: typeof window === "undefined" ? 400 : window.innerWidth, h: typeof window === "undefined" ? 800 : window.innerHeight });
  useLayoutEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  if (!hole) return {};
  const cardW = Math.min(size.w * 0.92, 360);
  const gap = 14;
  const estH = 260;
  const below = hole.top + hole.height + gap;
  const top = below + estH < size.h ? below : Math.max(12, hole.top - gap - estH);
  // تا جای ممکن هم‌راستای لبهٔ راست دکمه (صفحه راست‌به‌چپ است)
  let left = hole.left + hole.width - cardW;
  left = Math.max(12, Math.min(left, size.w - cardW - 12));
  // دکمه‌ای که خودش خیلی بلند است (مثل منو): کارت کنارش
  if (hole.height > size.h * 0.6) {
    const side = hole.left > cardW + 24 ? hole.left - cardW - 16 : hole.left + hole.width + 16;
    return { top: Math.max(12, size.h / 2 - estH / 2), left: Math.max(12, Math.min(side, size.w - cardW - 12)) };
  }
  return { top, left };
}

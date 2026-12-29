import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Sparkles, CalendarClock, Wallet, Zap, MessageSquareText, Globe2, LayoutTemplate, ShieldCheck, Users,
  Package, HeartHandshake, ArrowLeft, Check, Smartphone, Crown, UserRound, Stethoscope, Gift, Phone, BellRing,
  TrendingUp, Database, Menu, X, Monitor, Apple, Download, Share, SquarePlus,
} from "lucide-react";
import { fetchJson, usePlatformInfo } from "@/hooks/use-platform";
import { ThemeToggle } from "@/components/theme-toggle";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import "@/styles/landing.css";

interface PublicPlan {
  key: string;
  name: string;
  description: string;
  features: string[];
  priceToman: number;
  durationDays: number;
  isFree: boolean;
  smsMonthlyQuota: number;
  maxUsers: number;
}

const fa = (n: number) => toPersianDigits(n.toLocaleString("en-US"));

function period(days: number): string {
  if (days >= 360 && days <= 370) return "سالانه";
  if (days >= 28 && days <= 31) return "ماهانه";
  if (days >= 88 && days <= 93) return "سه‌ماهه";
  if (days >= 178 && days <= 186) return "شش‌ماهه";
  return `${toPersianDigits(days)} روزه`;
}

/** Sections fade up as they scroll into view. */
function useReveal(): void {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>(".lp-reveal"));
    if (!("IntersectionObserver" in window)) {
      els.forEach((e) => e.classList.add("lp-in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            en.target.classList.add("lp-in");
            io.unobserve(en.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  });
}

function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  return (
    <div className={cn("lp-reveal", className)} style={{ "--lp-delay": `${delay}ms` } as CSSProperties}>
      {children}
    </div>
  );
}

/** A light that follows the pointer across a card. */
function spot(e: MouseEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
}

function CountUp({ to, suffix = "" }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setN(to);
      return;
    }
    let raf = 0;
    const io = new IntersectionObserver(([en]) => {
      if (!en.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const step = (t: number) => {
        const p = Math.min(1, (t - t0) / 1400);
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to]);
  return (
    <span ref={ref}>
      {toPersianDigits(n)}
      {suffix}
    </span>
  );
}

function Logo({ name }: { name: string }) {
  return (
    <Link href="/" className="flex items-center gap-2">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-[#be185d] to-[#7f1d1d] shadow-[0_8px_20px_-8px_rgba(127,29,29,0.7)]">
        <Sparkles className="h-4 w-4 text-white" />
      </span>
      <span className="hidden max-w-[14rem] truncate text-sm font-black min-[420px]:inline sm:text-base">{name}</span>
    </Link>
  );
}

const NAV = [
  { href: "#features", label: "امکانات" },
  { href: "#roles", label: "برای هر نفر" },
  { href: "#how", label: "شروع کار" },
  { href: "#pricing", label: "اشتراک‌ها" },
  { href: "#apps", label: "دانلود اپ" },
  { href: "#faq", label: "سؤالات" },
];

function NavBar({ name }: { name: string }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={cn("fixed inset-x-0 top-0 z-40 transition-all duration-300", scrolled ? "py-2" : "py-4")}>
      <div
        className={cn(
          "mx-auto flex max-w-6xl items-center gap-3 rounded-full px-4 py-2 transition-all duration-300 sm:px-5",
          scrolled ? "mx-3 border border-border/60 bg-background/75 shadow-lg backdrop-blur-xl sm:mx-auto" : "bg-transparent",
        )}
      >
        <Logo name={name} />
        <nav className="mr-6 hidden flex-1 items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="rounded-full px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="mr-auto flex items-center gap-1.5 md:mr-0">
          <ThemeToggle className="rounded-full" />
          <Link href="/login" className="hidden rounded-full px-4 py-2 text-sm font-bold text-foreground transition hover:bg-muted sm:inline-flex">
            ورود
          </Link>
          <Link href="/login?start=1" className="lp-ring inline-flex items-center gap-1 whitespace-nowrap rounded-full px-4 py-2 text-sm font-bold text-white shadow-[0_10px_30px_-10px_rgba(190,24,93,0.8)]">
            شروع رایگان
          </Link>
          <button type="button" className="rounded-full p-2 md:hidden" onClick={() => setOpen((v) => !v)} aria-label="منو">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>
      {open && (
        <div className="mx-3 mt-2 rounded-3xl border bg-background/95 p-2 shadow-xl backdrop-blur-xl md:hidden">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} onClick={() => setOpen(false)} className="block rounded-2xl px-4 py-3 text-sm hover:bg-muted">
              {n.label}
            </a>
          ))}
          <Link href="/login" className="block rounded-2xl px-4 py-3 text-sm font-bold hover:bg-muted">
            ورود به حساب
          </Link>
        </div>
      )}
    </header>
  );
}

/** Illustrative phone showing the app (sample data, drawn in HTML). */
function PhoneMockup() {
  const ref = useRef<HTMLDivElement>(null);
  function tilt(e: MouseEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(1100px) rotateY(${x * 14}deg) rotateX(${-y * 12}deg)`;
  }
  function reset() {
    if (ref.current) ref.current.style.transform = "perspective(1100px) rotateY(-8deg) rotateX(4deg)";
  }
  const bars = [38, 52, 44, 70, 58, 84, 96];
  return (
    <div className="relative mx-auto w-full max-w-[360px] py-6" onMouseMove={tilt} onMouseLeave={reset} aria-hidden>
      <div
        ref={ref}
        className="relative mx-auto w-[260px] transition-transform duration-300 ease-out sm:w-[290px]"
        style={{ transform: "perspective(1100px) rotateY(-8deg) rotateX(4deg)", transformStyle: "preserve-3d" }}
      >
        <div className="rounded-[2.6rem] border border-white/40 bg-gradient-to-b from-zinc-800 to-zinc-950 p-2.5 shadow-[0_40px_80px_-30px_rgba(127,29,29,0.75)]">
          <div className="overflow-hidden rounded-[2.1rem] bg-[#fbf7f8] text-[#1a1a1a] dark:bg-[#160d10] dark:text-zinc-100">
            <div className="mx-auto mt-2 h-5 w-24 rounded-full bg-black" />
            <div className="space-y-2.5 p-3.5">
              <div className="rounded-2xl bg-gradient-to-br from-[#be185d] to-[#7f1d1d] p-3 text-white">
                <p className="text-[10px] opacity-80">درآمد این ماه</p>
                <p className="mt-0.5 text-lg font-black">۱۲۸٬۴۰۰٬۰۰۰ <span className="text-[10px] font-normal">تومان</span></p>
                <div className="mt-2 flex h-10 items-end gap-1">
                  {bars.map((h, i) => (
                    <span key={i} className="lp-bar flex-1 rounded-t-[3px] bg-white/70 last:bg-white" style={{ height: `${h}%`, animationDelay: `${i * 90}ms` }} />
                  ))}
                </div>
              </div>
              <p className="pt-1 text-[11px] font-bold">نوبت‌های امروز</p>
              {[
                ["۱۰:۳۰", "سارا م.", "بوتاکس", "bg-pink-500"],
                ["۱۱:۱۵", "نگار ا.", "لیزر موهای زائد", "bg-amber-500"],
                ["۱۲:۰۰", "مینا ر.", "فیلر لب", "bg-emerald-500"],
              ].map(([t, n, s, c]) => (
                <div key={t} className="flex items-center gap-2 rounded-xl bg-white p-2 shadow-sm dark:bg-white/5">
                  <span className={cn("h-7 w-1 rounded-full", c)} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-bold">{n}</p>
                    <p className="truncate text-[10px] text-zinc-500 dark:text-zinc-400">{s}</p>
                  </div>
                  <span className="text-[10px] font-bold text-[#be185d] dark:text-pink-300">{t}</span>
                </div>
              ))}
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-white p-2 text-center shadow-sm dark:bg-white/5">
                  <p className="text-base font-black text-[#be185d] dark:text-pink-300">۱۴</p>
                  <p className="text-[9px] text-zinc-500 dark:text-zinc-400">نوبت امروز</p>
                </div>
                <div className="rounded-xl bg-white p-2 text-center shadow-sm dark:bg-white/5">
                  <p className="text-base font-black text-emerald-600 dark:text-emerald-300">۳</p>
                  <p className="text-[9px] text-zinc-500 dark:text-zinc-400">رزرو آنلاین</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* کارت‌های شناور */}
      <div className="lp-float absolute -right-2 top-16 flex items-center gap-2 rounded-2xl border border-white/60 bg-white/85 px-3 py-2 shadow-xl backdrop-blur-md dark:border-white/10 dark:bg-zinc-900/80 sm:-right-6">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
          <BellRing className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[11px] font-bold">یادآوری پیامکی رفت</p>
          <p className="text-[10px] text-muted-foreground">نوبت فردا ساعت ۱۰:۳۰</p>
        </div>
      </div>
      <div className="lp-float-slow absolute -left-2 bottom-20 flex items-center gap-2 rounded-2xl border border-white/60 bg-white/85 px-3 py-2 shadow-xl backdrop-blur-md dark:border-white/10 dark:bg-zinc-900/80 sm:-left-8">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-pink-500/15 text-pink-600 dark:text-pink-300">
          <TrendingUp className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[11px] font-bold">رزرو آنلاین جدید</p>
          <p className="text-[10px] text-muted-foreground">از لینک صفحهٔ اینستاگرام</p>
        </div>
      </div>
    </div>
  );
}

const FEATURES: { icon: typeof Sparkles; title: string; text: string; wide?: boolean; tone: string }[] = [
  { icon: CalendarClock, title: "پرونده و نوبت‌دهی", text: "پروندهٔ کامل هر مراجع، تقویم نوبت‌ها، لیست انتظار و سابقهٔ همهٔ جلسه‌ها در یک نگاه.", wide: true, tone: "from-pink-500 to-rose-600" },
  { icon: Wallet, title: "صندوق و حسابداری", text: "دریافت‌ها، بدهی‌ها، هزینه‌ها و سود و زیان؛ بدون دفتر و ماشین‌حساب.", tone: "from-amber-500 to-orange-600" },
  { icon: Zap, title: "بخش لیزر", text: "جلسه‌ها، شات‌ها، اپراتور و صندوق جدای لیزر.", tone: "from-fuchsia-500 to-purple-600" },
  { icon: Globe2, title: "رزرو آنلاین", text: "یک لینک برای اینستاگرام؛ مراجع خودش وقت می‌گیرد.", tone: "from-sky-500 to-blue-600" },
  { icon: LayoutTemplate, title: "بخش‌ساز اختصاصی", text: "فرم مشاوره، رضایت‌نامه با امضا و نقشهٔ صورت و بدن را خودتان بسازید.", tone: "from-violet-500 to-indigo-600" },
  { icon: MessageSquareText, title: "پیامک خودکار", text: "یادآوری نوبت، تبریک تولد، رسید پرداخت و گزارش روزانه برای مدیر — بی‌آنکه کاری بکنید.", wide: true, tone: "from-emerald-500 to-teal-600" },
  { icon: Package, title: "پکیج، انبار و کمیسیون", text: "فروش پکیج جلسات، موجودی مواد مصرفی، کمیسیون و حقوق کارمندان.", wide: true, tone: "from-rose-500 to-pink-700" },
  { icon: HeartHandshake, title: "باشگاه مشتریان", text: "امتیاز، کیف پول، نظرسنجی و کمپین پیامکی برای برگرداندن مراجعین.", wide: true, tone: "from-red-500 to-rose-700" },
];

const ROLES = [
  {
    key: "owner",
    icon: Crown,
    title: "مدیر مطب",
    lead: "همه‌چیز زیر دست شماست.",
    items: ["درآمد و سود هر روز و هر ماه", "گزارش پیامکی پایان روز", "تعیین دسترسی هر کارمند", "پشتیبان‌گیری و خروجی اکسل"],
  },
  {
    key: "secretary",
    icon: UserRound,
    title: "منشی",
    lead: "پذیرش سریع، بدون دسترسی به حساب‌ها.",
    items: ["ثبت مراجع و نوبت در چند ثانیه", "دریافت پرداخت و چاپ رسید", "ارسال یادآوری و پیامک", "بدون دیدن حسابداری و سود"],
  },
  {
    key: "doctor",
    icon: Stethoscope,
    title: "پزشک",
    lead: "فقط پرونده‌ها و نوبت‌های خودش.",
    items: ["پروندهٔ درمانی و عکس قبل و بعد", "فرم‌ها و رضایت‌نامه‌ها", "جلسه‌های لیزر", "بدون دیدن هیچ مبلغی"],
  },
];

function RoleTabs() {
  const [active, setActive] = useState(ROLES[0].key);
  const role = ROLES.find((r) => r.key === active) ?? ROLES[0];
  return (
    <div className="grid items-center gap-8 md:grid-cols-[1fr_1.1fr]">
      <div className="space-y-2" role="tablist">
        {ROLES.map((r) => (
          <button
            key={r.key}
            type="button"
            role="tab"
            aria-selected={r.key === active}
            onClick={() => setActive(r.key)}
            onMouseEnter={() => setActive(r.key)}
            className={cn(
              "flex w-full items-center gap-3 rounded-3xl border p-4 text-right transition-all duration-300",
              r.key === active ? "border-primary/40 bg-card shadow-[0_20px_40px_-24px_rgba(190,24,93,0.7)]" : "border-transparent hover:bg-card/60",
            )}
          >
            <span className={cn("grid h-11 w-11 place-items-center rounded-2xl transition", r.key === active ? "bg-gradient-to-br from-[#be185d] to-[#7f1d1d] text-white" : "bg-muted text-primary")}>
              <r.icon className="h-5 w-5" />
            </span>
            <span>
              <span className="block font-black">{r.title}</span>
              <span className="block text-sm text-muted-foreground">{r.lead}</span>
            </span>
          </button>
        ))}
      </div>
      <div key={role.key} className="animate-in fade-in slide-in-from-bottom-3 rounded-[2rem] border bg-card p-6 shadow-xl duration-500 sm:p-8">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <role.icon className="h-6 w-6" />
          </span>
          <div>
            <p className="text-xs text-muted-foreground">با نام کاربری و رمز خودش وارد می‌شود</p>
            <p className="text-xl font-black">{role.title} چه می‌بیند؟</p>
          </div>
        </div>
        <ul className="space-y-3">
          {role.items.map((it, i) => (
            <li key={it} className="animate-in fade-in slide-in-from-right-2 flex items-center gap-3 duration-500" style={{ animationDelay: `${i * 70}ms`, animationFillMode: "both" }}>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                <Check className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm">{it}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Pricing({ welcome }: { welcome?: string }) {
  const q = useQuery({
    queryKey: ["/api/platform/plans"],
    queryFn: () => fetchJson<{ features: string[]; plans: PublicPlan[] }>("/api/platform/plans"),
    staleTime: 5 * 60_000,
  });
  const plans = q.data?.plans ?? [];
  const best = plans.filter((p) => !p.isFree).sort((a, b) => b.features.length - a.features.length || a.priceToman - b.priceToman)[0]?.key;
  return (
    <div className="space-y-8">
      {welcome && (
        <Reveal className="mx-auto flex max-w-xl items-center justify-center gap-2 rounded-full border border-emerald-300 bg-emerald-50 px-4 py-2 text-center text-sm font-bold text-emerald-900">
          <Gift className="h-4 w-4 shrink-0" />
          {welcome}
        </Reveal>
      )}
      {plans.length === 0 ? (
        !q.isLoading && (
          <Reveal className="mx-auto max-w-md rounded-[2rem] border bg-card p-8 text-center">
            <p className="font-bold">اشتراک‌ها به‌زودی اعلام می‌شوند.</p>
            <p className="mt-2 text-sm text-muted-foreground">همین حالا ثبت‌نام کنید و نرم‌افزار را ببینید.</p>
          </Reveal>
        )
      ) : (
        <div className={cn("grid gap-5", plans.length === 1 ? "mx-auto max-w-sm" : plans.length === 2 ? "mx-auto max-w-3xl sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3")}>
          {plans.map((p, i) => {
            const hot = p.key === best && plans.length > 1;
            return (
              <Reveal key={p.key} delay={i * 90} className={cn(hot && "order-first sm:order-none")}>
                <div
                  onMouseMove={spot}
                  className={cn(
                    "lp-spot flex h-full flex-col rounded-[2rem] border p-6 transition duration-300 hover:-translate-y-1",
                    hot ? "border-transparent bg-gradient-to-br from-[#be185d] to-[#7f1d1d] text-white shadow-[0_30px_60px_-25px_rgba(190,24,93,0.9)]" : "bg-card hover:shadow-xl",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-black">{p.name}</p>
                    {hot && <span className="rounded-full bg-white/20 px-3 py-1 text-[11px] font-bold">پیشنهاد ما</span>}
                  </div>
                  {p.description && <p className={cn("mt-1 text-sm", hot ? "text-white/80" : "text-muted-foreground")}>{p.description}</p>}
                  <p className="mt-5">
                    {p.isFree ? (
                      <span className="text-3xl font-black">رایگان</span>
                    ) : (
                      <>
                        <span className="text-3xl font-black">{fa(p.priceToman)}</span>
                        <span className={cn("mr-1 text-sm", hot ? "text-white/80" : "text-muted-foreground")}>تومان · {period(p.durationDays)}</span>
                      </>
                    )}
                  </p>
                  <ul className="mt-5 flex-1 space-y-2.5 text-sm">
                    {p.maxUsers > 0 && <PlanLine hot={hot}>تا {toPersianDigits(p.maxUsers)} کاربر (مدیر و کارمندان)</PlanLine>}
                    {p.smsMonthlyQuota > 0 && <PlanLine hot={hot}>{fa(p.smsMonthlyQuota)} پیامک در ماه</PlanLine>}
                    {p.features.slice(0, 7).map((f) => (
                      <PlanLine key={f} hot={hot}>{f}</PlanLine>
                    ))}
                    {p.features.length > 7 && <PlanLine hot={hot}>و {toPersianDigits(p.features.length - 7)} امکان دیگر</PlanLine>}
                  </ul>
                  <Link
                    href="/login?start=1"
                    className={cn(
                      "mt-6 inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition",
                      hot ? "bg-white text-[#9d174d] hover:bg-white/90" : "bg-primary text-primary-foreground hover:opacity-90",
                    )}
                  >
                    شروع کنید
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                </div>
              </Reveal>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PlanLine({ hot, children }: { hot: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check className={cn("mt-0.5 h-4 w-4 shrink-0", hot ? "text-pink-200" : "text-primary")} />
      <span>{children}</span>
    </li>
  );
}

const FAQ = [
  { q: "باید چیزی نصب کنم؟", a: "نه. نرم‌افزار در مرورگر گوشی، تبلت و کامپیوتر باز می‌شود؛ هر جا اینترنت باشد، مطب‌تان همراه شماست." },
  { q: "اطلاعات مطب من امن است؟", a: "اطلاعات هر مطب در پایگاه دادهٔ جداگانهٔ خودش نگه داشته می‌شود، هر روز خودکار پشتیبان گرفته می‌شود و هر کارمند فقط بخش‌هایی را می‌بیند که شما اجازه داده‌اید." },
  { q: "منشی و پزشک چطور وارد می‌شوند؟", a: "از بخش «کاربران» برای هر نفر حساب می‌سازید و با یک دکمه دسترسی منشی، پزشک یا حسابدار را می‌دهید. هر کس روی اسم خودش می‌زند و فقط رمزش را می‌نویسد." },
  { q: "پیامک‌ها از کجا فرستاده می‌شوند؟", a: "از پنل پیامک سامانه؛ لازم نیست خودتان پنل بخرید یا تنظیم کنید. هر اشتراک سهمیهٔ ماهانه دارد و اگر بیشتر لازم شد، بستهٔ پیامک جدا می‌خرید." },
  { q: "اطلاعات قبلی‌ام را می‌توانم بیاورم؟", a: "اگر از نسخهٔ رومیزی همین نرم‌افزار استفاده می‌کردید، فایل پشتیبانش را در بخش «پشتیبان‌گیری» وارد کنید تا مراجعین، نوبت‌ها و پرداخت‌ها منتقل شوند." },
];

const ENAMAD_SEAL = `<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>`;

type AppFile = { url: string; file: string; version: string | null; sizeMb: number } | null;

/** Windows installer, Android APK (when the server has them) and the iPhone home-screen app. */
function AppDownloads() {
  const q = useQuery({
    queryKey: ["/api/platform/downloads"],
    queryFn: () => fetchJson<{ windows: AppFile; android: AppFile }>("/api/platform/downloads"),
    staleTime: 5 * 60_000,
  });
  const [iosHelp, setIosHelp] = useState(false);
  const fa = (f: NonNullable<AppFile>) => (
    <>
      {f.version && <>نسخهٔ <bdi dir="ltr">{toPersianDigits(f.version)}</bdi> · </>}
      <bdi dir="ltr">{toPersianDigits(String(f.sizeMb))}</bdi> مگابایت
    </>
  );
  const card = "flex flex-col rounded-[2rem] border bg-card p-6 shadow-[0_20px_50px_-30px_rgba(190,24,93,0.45)]";
  const btn = "mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-bold transition";
  const soon = <span className={cn(btn, "cursor-default bg-muted text-muted-foreground")}>به‌زودی</span>;
  return (
    <div className="grid gap-5 md:grid-cols-3">
      <Reveal className={card}>
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-sky-500 to-blue-700 text-white"><Monitor className="h-7 w-7" /></div>
        <h3 className="mt-4 text-xl font-black">ویندوز</h3>
        <p className="mt-2 flex-1 text-sm leading-7 text-muted-foreground">برنامهٔ نصبی برای کامپیوتر پذیرش و مطب، با آیکون روی دسکتاپ. ویندوز ۱۰ و ۱۱.</p>
        {q.data?.windows ? (
          <>
            <a href={q.data.windows.url} download className={cn(btn, "lp-ring text-white")}><Download className="h-4 w-4" />دانلود برای ویندوز</a>
            <p className="mt-2 text-center text-xs text-muted-foreground">{fa(q.data.windows)}</p>
            <p className="mt-3 rounded-2xl bg-muted/60 p-3 text-xs leading-6 text-muted-foreground">
              اگر ویندوز پیغام «Windows protected your PC» داد، روی «More info» و بعد «Run anyway» بزنید.
            </p>
          </>
        ) : soon}
      </Reveal>
      <Reveal className={card} delay={100}>
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white"><Smartphone className="h-7 w-7" /></div>
        <h3 className="mt-4 text-xl font-black">اندروید</h3>
        <p className="mt-2 flex-1 text-sm leading-7 text-muted-foreground">اپلیکیشن اندروید برای گوشی و تبلت؛ همان حساب و همان اطلاعات.</p>
        {q.data?.android ? (
          <>
            <a href={q.data.android.url} download className={cn(btn, "lp-ring text-white")}><Download className="h-4 w-4" />دانلود فایل APK</a>
            <p className="mt-2 text-center text-xs text-muted-foreground">{fa(q.data.android)}</p>
            <p className="mt-3 rounded-2xl bg-muted/60 p-3 text-xs leading-6 text-muted-foreground">
              بعد از دانلود فایل را باز کنید؛ اگر گوشی پرسید، اجازهٔ «نصب برنامه‌های ناشناس» را بدهید.
            </p>
          </>
        ) : soon}
      </Reveal>
      <Reveal className={card} delay={200}>
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-zinc-600 to-zinc-900 text-white"><Apple className="h-7 w-7" /></div>
        <h3 className="mt-4 text-xl font-black">آیفون و آیپد</h3>
        <p className="mt-2 flex-1 text-sm leading-7 text-muted-foreground">وب‌اپ روی صفحهٔ اصلی گوشی: با آیکون خودش، تمام‌صفحه و بدون نوار مرورگر باز می‌شود.</p>
        <button type="button" onClick={() => setIosHelp((v) => !v)} className={cn(btn, "border bg-background hover:bg-muted")}>
          <SquarePlus className="h-4 w-4" />{iosHelp ? "بستن راهنما" : "راهنمای نصب روی آیفون"}
        </button>
        {iosHelp && (
          <ol className="mt-4 space-y-3 text-sm leading-7">
            <li className="flex gap-2"><b className="text-primary">۱.</b><span>همین سایت را در <b>Safari</b> باز کنید.</span></li>
            <li className="flex gap-2"><b className="text-primary">۲.</b><span>دکمهٔ اشتراک‌گذاری <Share className="inline h-4 w-4 align-[-3px] text-sky-600" /> را پایین (یا بالای) صفحه بزنید.</span></li>
            <li className="flex gap-2"><b className="text-primary">۳.</b><span>گزینهٔ <b dir="ltr">Add to Home Screen</b> را بزنید (ممکن است با کمی پایین رفتن پیدا شود).</span></li>
            <li className="flex gap-2"><b className="text-primary">۴.</b><span>روی <b dir="ltr">Add</b> بزنید؛ آیکون «مدیریت مطب» روی صفحهٔ اصلی می‌آید.</span></li>
          </ol>
        )}
      </Reveal>
    </div>
  );
}

export default function Landing() {
  const info = usePlatformInfo();
  const name = info.data?.appName || "نرم‌افزار مدیریت مطب زیبایی";
  const welcome = info.data?.welcomeText;
  const support = info.data?.supportPhone;
  const plansCount = useQuery({
    queryKey: ["/api/platform/plans"],
    queryFn: () => fetchJson<{ features: string[]; plans: PublicPlan[] }>("/api/platform/plans"),
    staleTime: 5 * 60_000,
  }).data?.features.length;
  useReveal();

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-background text-foreground" dir="rtl">
      <NavBar name={name} />

      {/* ── Hero ───────────────────────────────────────────── */}
      <section className="lp-grain relative overflow-hidden pb-16 pt-28 sm:pt-36">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="lp-blob -right-24 -top-24 h-[28rem] w-[28rem] bg-[#ec4899]" />
          <div className="lp-blob left-[-6rem] top-40 h-[22rem] w-[22rem] bg-[#7f1d1d]" style={{ animationDelay: "-6s" }} />
          <div className="lp-blob bottom-[-8rem] right-1/3 h-[20rem] w-[20rem] bg-[#f9a8d4]" style={{ animationDelay: "-12s" }} />
          <div className="absolute inset-0 bg-[linear-gradient(to_bottom,transparent,hsl(var(--background))_92%)]" />
          <div className="absolute inset-0 opacity-[0.07] [background-image:linear-gradient(hsl(var(--foreground))_1px,transparent_1px),linear-gradient(90deg,hsl(var(--foreground))_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,#000_30%,transparent_70%)]" />
        </div>

        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 md:grid-cols-[1.15fr_1fr]">
          <div className="text-center md:text-right">
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-card/70 px-3 py-1.5 text-xs font-bold text-primary backdrop-blur">
                <Sparkles className="h-3.5 w-3.5" />
                ساخته‌شده برای مطب‌ها و کلینیک‌های زیبایی
              </span>
            </Reveal>
            <Reveal delay={80}>
              <h1 className="mt-5 text-4xl font-black leading-[1.35] sm:text-5xl lg:text-6xl lg:leading-[1.3]">
                مطب زیبایی‌تان را
                <br />
                <span className="lp-shine">با آرامش اداره کنید</span>
              </h1>
            </Reveal>
            <Reveal delay={160}>
              <p className="mx-auto mt-5 max-w-xl text-base leading-8 text-muted-foreground md:mx-0 sm:text-lg">
                نوبت، پرونده، صندوق، لیزر و پیامک — همه در یک جا. منشی، پزشک و شما هر کدام دقیقاً همان چیزی را می‌بینید که لازم است.
              </p>
            </Reveal>
            <Reveal delay={240}>
              <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center md:justify-start">
                <Link href="/login?start=1" className="lp-ring group inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-base font-bold text-white shadow-[0_18px_40px_-14px_rgba(190,24,93,0.9)] transition hover:scale-[1.03]">
                  ثبت‌نام رایگان مطب
                  <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-1" />
                </Link>
                <a href="#features" className="inline-flex items-center gap-2 rounded-full border bg-card/70 px-6 py-3.5 text-sm font-bold backdrop-blur transition hover:bg-card">
                  امکانات را ببینید
                </a>
              </div>
            </Reveal>
            <Reveal delay={320}>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground md:justify-start">
                <span className="flex items-center gap-1.5"><Smartphone className="h-3.5 w-3.5 text-primary" /> روی گوشی و کامپیوتر</span>
                <span className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> پشتیبان روزانهٔ خودکار</span>
                <span className="flex items-center gap-1.5"><Gift className="h-3.5 w-3.5 text-primary" /> {welcome ? "دورهٔ رایگان برای شروع" : "ثبت‌نام با یک پیامک"}</span>
              </div>
            </Reveal>
          </div>
          <Reveal delay={200}>
            <PhoneMockup />
          </Reveal>
        </div>
      </section>

      {/* ── Marquee ────────────────────────────────────────── */}
      <section className="lp-marquee-wrap relative overflow-hidden border-y bg-card/50 py-4" aria-label="فهرست امکانات">
        <div className="lp-marquee flex gap-3">
          {[0, 1].map((k) => (
            <div key={k} className="flex gap-3" aria-hidden={k === 1}>
              {["پرونده مراجع", "نوبت‌دهی", "لیزر", "صندوق", "حسابداری", "پیامک خودکار", "رزرو آنلاین", "رضایت‌نامه با امضا", "عکس قبل و بعد", "پکیج جلسات", "انبار", "کمیسیون", "حضور و غیاب", "باشگاه مشتریان", "نظرسنجی", "گزارش‌ها", "تقویم شمسی"].map((t) => (
                <span key={t} className="whitespace-nowrap rounded-full border bg-background px-4 py-2 text-sm font-medium">
                  <Sparkles className="ml-1.5 inline h-3.5 w-3.5 text-primary" />
                  {t}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      {/* ── Features (bento) ───────────────────────────────── */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-20 sm:py-28">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold text-primary">امکانات</p>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">هر کاری که مطب هر روز انجام می‌دهد</h2>
          <p className="mt-4 text-muted-foreground">بدون کاغذ، بدون اکسل‌های پراکنده، بدون فراموشی.</p>
        </Reveal>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 4) * 80} className={cn(f.wide && "lg:col-span-2")}>
              <div onMouseMove={spot} className="lp-spot group flex h-full gap-4 rounded-[1.75rem] border bg-card p-5 transition duration-300 hover:-translate-y-1 hover:shadow-[0_24px_50px_-30px_rgba(190,24,93,0.6)] sm:block sm:p-6">
                <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-lg transition duration-300 group-hover:rotate-[-6deg] group-hover:scale-110", f.tone)}>
                  <f.icon className="h-6 w-6" />
                </span>
                <div>
                  <h3 className="text-lg font-black sm:mt-5">{f.title}</h3>
                  <p className="mt-1.5 text-sm leading-7 text-muted-foreground sm:mt-2">{f.text}</p>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── Numbers ────────────────────────────────────────── */}
      <section className="relative mx-auto max-w-6xl px-5">
        <Reveal>
          <div className="lp-grain relative grid grid-cols-2 gap-6 overflow-hidden rounded-[2.25rem] bg-gradient-to-br from-[#be185d] via-[#9d174d] to-[#7f1d1d] p-8 text-center text-white sm:grid-cols-4 sm:p-10">
            <div aria-hidden className="lp-blob -left-10 -top-10 h-48 w-48 bg-white/40" />
            {[
              { v: <CountUp to={plansCount ?? 20} suffix="+" />, l: "بخش و امکان" },
              { v: <CountUp to={3} />, l: "قالب دسترسی آماده" },
              { v: <CountUp to={100} suffix="٪" />, l: "فارسی و تقویم شمسی" },
              { v: <span>صفر</span>, l: "نیاز به نصب" },
            ].map((s, i) => (
              <div key={i} className="relative">
                <p className="text-3xl font-black sm:text-4xl">{s.v}</p>
                <p className="mt-1 text-sm text-white/80">{s.l}</p>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ── Roles ──────────────────────────────────────────── */}
      <section id="roles" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-20 sm:py-28">
        <Reveal className="mx-auto mb-12 max-w-2xl text-center">
          <p className="text-sm font-bold text-primary">برای هر نفر</p>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">هر کس، فقط کار خودش</h2>
          <p className="mt-4 text-muted-foreground">با یک دکمه دسترسی منشی، پزشک یا حسابدار بدهید؛ هر تیک را هم می‌توانید کم و زیاد کنید.</p>
        </Reveal>
        <Reveal>
          <RoleTabs />
        </Reveal>
      </section>

      {/* ── How it works ───────────────────────────────────── */}
      <section id="how" className="scroll-mt-24 bg-muted/50 py-20 sm:py-28">
        <div className="mx-auto max-w-6xl px-5">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-bold text-primary">شروع کار</p>
            <h2 className="mt-2 text-3xl font-black sm:text-4xl">سه قدم تا اولین نوبت</h2>
          </Reveal>
          <div className="relative mt-14 grid gap-6 md:grid-cols-3">
            <div aria-hidden className="absolute inset-x-[16%] top-8 hidden h-0.5 bg-gradient-to-l from-primary/0 via-primary/40 to-primary/0 md:block" />
            {[
              { icon: Phone, t: "ثبت‌نام با موبایل", d: "شماره‌تان را بزنید، کد پیامکی را وارد کنید و اسم مطب را بنویسید. همین." },
              { icon: Users, t: "خدمات و کارمندان", d: "خدمات و قیمت‌ها را وارد کنید و برای منشی و پزشک حساب بسازید." },
              { icon: CalendarClock, t: "اولین نوبت", d: "مراجع را ثبت کنید و نوبت بدهید؛ یادآوری پیامکی خودش می‌رود." },
            ].map((s, i) => (
              <Reveal key={s.t} delay={i * 120}>
                <div className="relative text-center">
                  <div className="relative mx-auto grid h-16 w-16 place-items-center rounded-full bg-background shadow-[0_14px_30px_-14px_rgba(190,24,93,0.7)] ring-1 ring-border">
                    <s.icon className="h-6 w-6 text-primary" />
                    <span className="absolute -left-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-[#be185d] to-[#7f1d1d] text-xs font-black text-white">
                      {toPersianDigits(i + 1)}
                    </span>
                  </div>
                  <h3 className="mt-5 text-lg font-black">{s.t}</h3>
                  <p className="mx-auto mt-2 max-w-xs text-sm leading-7 text-muted-foreground">{s.d}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── Apps ───────────────────────────────────────────── */}
      <section id="apps" className="mx-auto max-w-6xl scroll-mt-24 px-5 pt-20 sm:pt-28">
        <Reveal className="mx-auto mb-10 max-w-2xl text-center">
          <p className="text-sm font-bold text-primary">دانلود اپلیکیشن</p>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">روی کامپیوتر، اندروید و آیفون</h2>
          <p className="mt-4 text-muted-foreground">با یک حساب روی همهٔ دستگاه‌ها وارد شوید؛ اطلاعات همه‌جا یکی است و همزمان به‌روز می‌شود.</p>
        </Reveal>
        <AppDownloads />
      </section>

      {/* ── Pricing ────────────────────────────────────────── */}
      <section id="pricing" className="mx-auto max-w-6xl scroll-mt-24 px-5 py-20 sm:py-28">
        <Reveal className="mx-auto mb-10 max-w-2xl text-center">
          <p className="text-sm font-bold text-primary">اشتراک‌ها</p>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">ساده و شفاف</h2>
          <p className="mt-4 text-muted-foreground">هر وقت خواستید اشتراک را تمدید یا عوض کنید؛ اطلاعات مطب همیشه سر جایش می‌ماند.</p>
        </Reveal>
        <Pricing welcome={welcome} />
      </section>

      {/* ── FAQ ────────────────────────────────────────────── */}
      <section id="faq" className="mx-auto max-w-3xl scroll-mt-24 px-5 pb-20 sm:pb-28">
        <Reveal className="mb-8 text-center">
          <p className="text-sm font-bold text-primary">سؤالات</p>
          <h2 className="mt-2 text-3xl font-black sm:text-4xl">پیش از شروع</h2>
        </Reveal>
        <Reveal>
          <Accordion type="single" collapsible className="space-y-3">
            {FAQ.map((f, i) => (
              <AccordionItem key={i} value={`q${i}`} className="rounded-3xl border bg-card px-5">
                <AccordionTrigger className="text-right font-bold hover:no-underline">{f.q}</AccordionTrigger>
                <AccordionContent className="leading-8 text-muted-foreground">{f.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Reveal>
      </section>

      {/* ── Final CTA ──────────────────────────────────────── */}
      <section className="px-5 pb-16">
        <Reveal>
          <div className="lp-grain relative mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-[#1a0f13] px-6 py-14 text-center text-white sm:py-20">
            <div aria-hidden className="lp-blob -right-16 -top-16 h-72 w-72 bg-[#be185d]" />
            <div aria-hidden className="lp-blob -bottom-20 -left-10 h-72 w-72 bg-[#ec4899]" style={{ animationDelay: "-8s" }} />
            <div className="relative">
              <Database className="mx-auto h-10 w-10 text-pink-300" />
              <h2 className="mx-auto mt-5 max-w-2xl text-3xl font-black leading-[1.5] sm:text-4xl">از فردا صبح، مطب‌تان مرتب‌تر از همیشه</h2>
              <p className="mx-auto mt-4 max-w-xl text-white/75">ثبت‌نام یک دقیقه طول می‌کشد و فقط شمارهٔ موبایل لازم دارد.</p>
              <Link href="/login?start=1" className="mt-8 inline-flex items-center gap-2 rounded-full bg-white px-8 py-4 font-bold text-[#9d174d] shadow-2xl transition hover:scale-[1.04]">
                ثبت‌نام رایگان مطب
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </Reveal>
      </section>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-5 py-8 text-sm text-muted-foreground sm:flex-row">
          <Logo name={name} />
          {support && (
            <a href={`tel:${support}`} className="flex items-center gap-1.5 hover:text-foreground">
              <Phone className="h-4 w-4" />
              پشتیبانی: <span dir="ltr">{toPersianDigits(support)}</span>
            </a>
          )}
          <Link href="/login" className="hover:text-foreground">ورود به حساب</Link>
          {/* نماد اعتماد الکترونیکی؛ عیناً همان کدی که اینماد داده */}
          <div className="rounded-2xl bg-white p-1" dangerouslySetInnerHTML={{ __html: ENAMAD_SEAL }} />
        </div>
      </footer>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Sparkles, Menu, X, Phone } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FEATURE_PAGES } from "@/site/content";

/** سربرگ و پانویس صفحه‌های عمومی سایت (صفحهٔ اصلی، معرفی بخش‌ها، درباره، تماس، قوانین) */

export const ENAMAD_SEAL = `<a referrerpolicy='origin' target='_blank' href='https://trustseal.enamad.ir/?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'><img referrerpolicy='origin' src='https://trustseal.enamad.ir/logo.aspx?id=9567870&Code=gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ' alt='' style='cursor:pointer' code='gISnFPQ9xxOX1Wa2mabQG73FaHqxxIWZ'></a>`;

export function Logo({ name }: { name: string }) {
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

export function NavBar({ name, home = false }: { name: string; home?: boolean }) {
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
            <a key={n.href} href={home ? n.href : `/${n.href}`} className="rounded-full px-3 py-1.5 text-sm text-muted-foreground transition hover:bg-muted hover:text-foreground">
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
            <a key={n.href} href={home ? n.href : `/${n.href}`} onClick={() => setOpen(false)} className="block rounded-2xl px-4 py-3 text-sm hover:bg-muted">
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


const SITE_LINKS = [
  { href: "/blog", label: "مقاله‌ها" },
  { href: "/about", label: "درباره ما" },
  { href: "/contact", label: "تماس با ما" },
  { href: "/terms", label: "قوانین و حریم خصوصی" },
  { href: "/login", label: "ورود به حساب" },
];

export function SiteFooter({ name, support }: { name: string; support?: string }) {
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-10 text-sm text-muted-foreground sm:grid-cols-[1.3fr_1fr_1fr]">
        <div className="space-y-3">
          <Logo name={name} />
          <p className="leading-7">نرم‌افزار آنلاین مدیریت مطب و کلینیک زیبایی؛ نوبت‌دهی، پرونده، حسابداری، لیزر و پیامک خودکار.</p>
          {support && (
            <a href={`tel:${support}`} className="flex items-center gap-1.5 hover:text-foreground">
              <Phone className="h-4 w-4" />
              پشتیبانی: <span dir="ltr">{toPersianDigits(support)}</span>
            </a>
          )}
        </div>
        <nav aria-label="امکانات">
          <p className="mb-3 font-bold text-foreground">امکانات</p>
          <ul className="space-y-2">
            {FEATURE_PAGES.map((p) => (
              <li key={p.path}><Link href={p.path} className="hover:text-foreground">{p.label}</Link></li>
            ))}
          </ul>
        </nav>
        <div className="flex flex-col gap-4">
          <nav aria-label="سایت">
            <p className="mb-3 font-bold text-foreground">{"سایت"}</p>
            <ul className="space-y-2">
              {SITE_LINKS.map((l) => (
                <li key={l.href}><Link href={l.href} className="hover:text-foreground">{l.label}</Link></li>
              ))}
            </ul>
          </nav>
          {/* نماد اعتماد الکترونیکی؛ عیناً همان کدی که اینماد داده */}
          <div className="w-fit rounded-2xl bg-white p-1" dangerouslySetInnerHTML={{ __html: ENAMAD_SEAL }} />
        </div>
      </div>
    </footer>
  );
}

import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, BookOpen, Check, Clock, Mail, MapPin, Phone, Sparkles } from "lucide-react";
import { usePlatformInfo } from "@/hooks/use-platform";
import { NavBar, SiteFooter } from "@/components/site-chrome";
import { BRAND, FEATURE_PAGES, featurePage, type FeaturePage } from "@/site/content";
import { ARTICLES, article as findArticle, type Article, type ArticleBlock } from "@/site/articles";
import { toPersianDigits } from "@/lib/format";
import "@/styles/landing.css";

/**
 * صفحه‌های عمومی سایت جز صفحهٔ اصلی: معرفی هر بخش (برای جستجوی گوگل)، درباره ما، تماس با ما و قوانین.
 * فقط در نسخهٔ آنلاین به آن‌ها لینک داده می‌شود.
 */
export default function SitePage() {
  const [location] = useLocation();
  const path = location.length > 1 ? location.replace(/\/+$/, "") : location;
  const feature = featurePage(path);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  if (feature) return <FeatureView page={feature} />;
  const post = findArticle(path);
  if (post) return <ArticleView post={post} />;
  if (path === "/blog") return <Blog />;
  if (path === "/about") return <About />;
  if (path === "/contact") return <Contact />;
  if (path === "/terms") return <Terms />;
  return null;
}

function Shell({ children }: { children: ReactNode }) {
  const info = usePlatformInfo();
  const name = info.data?.appName || BRAND;
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-background text-foreground" dir="rtl">
      <NavBar name={name} />
      <main className="mx-auto max-w-4xl px-5 pb-16 pt-28 sm:pt-32">{children}</main>
      <SiteFooter name={name} support={info.data?.supportPhone} />
    </div>
  );
}

function Hero({ kicker, title, intro }: { kicker: string; title: string; intro?: string }) {
  return (
    <header className="text-center">
      <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-card/70 px-3 py-1.5 text-xs font-bold text-primary">
        <Sparkles className="h-3.5 w-3.5" />
        {kicker}
      </span>
      <h1 className="mt-5 text-3xl font-black leading-[1.45] sm:text-5xl sm:leading-[1.35]">{title}</h1>
      {intro && <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">{intro}</p>}
    </header>
  );
}

function Cta() {
  return (
    <div className="lp-grain relative mt-14 overflow-hidden rounded-[2rem] bg-[#1a0f13] px-6 py-10 text-center text-white">
      <div aria-hidden className="lp-blob -right-16 -top-16 h-56 w-56 bg-[#be185d]" />
      <div className="relative">
        <h2 className="text-2xl font-black sm:text-3xl">همین امروز شروع کنید</h2>
        <p className="mx-auto mt-3 max-w-xl text-white/75">ثبت‌نام یک دقیقه طول می‌کشد و فقط شمارهٔ موبایل لازم دارد.</p>
        <Link href="/login?start=1" className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-7 py-3.5 font-bold text-[#9d174d] shadow-2xl transition hover:scale-[1.04]">
          ثبت‌نام رایگان مطب
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}

function FeatureView({ page }: { page: FeaturePage }) {
  const others = FEATURE_PAGES.filter((p) => p.path !== page.path);
  return (
    <Shell>
      <article>
        <Hero kicker={page.label} title={page.h1} intro={page.intro} />
        <div className="mt-8 flex justify-center">
          <Link href="/login?start=1" className="lp-ring inline-flex items-center gap-2 rounded-full px-7 py-3.5 font-bold text-white shadow-[0_18px_40px_-14px_rgba(190,24,93,0.9)]">
            ثبت‌نام رایگان مطب
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-12 space-y-4">
          {page.sections.map((s) => (
            <section key={s.h} className="rounded-[1.75rem] border bg-card p-6 sm:p-8">
              <h2 className="text-xl font-black sm:text-2xl">{s.h}</h2>
              <p className="mt-3 leading-8 text-muted-foreground">{s.p}</p>
              {s.items && (
                <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                  {s.items.map((it) => (
                    <li key={it} className="flex items-start gap-2 text-sm">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span>{it}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
        {page.faq && page.faq.length > 0 && (
          <section className="mt-12">
            <h2 className="text-2xl font-black">سؤالات متداول</h2>
            <dl className="mt-5 space-y-3">
              {page.faq.map((f) => (
                <div key={f.q} className="rounded-3xl border bg-card p-5">
                  <dt className="font-bold">{f.q}</dt>
                  <dd className="mt-2 leading-8 text-muted-foreground">{f.a}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <RelatedArticles posts={ARTICLES.filter((a) => a.related.includes(page.path))} />
        <Cta />
        <nav aria-label="امکانات دیگر" className="mt-12">
          <h2 className="text-lg font-black">امکانات دیگر</h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {others.map((p) => (
              <li key={p.path}>
                <Link href={p.path} className="inline-block rounded-full border bg-card px-4 py-2 text-sm hover:border-primary/40 hover:text-primary">{p.label}</Link>
              </li>
            ))}
            <li>
              <Link href="/" className="inline-block rounded-full border bg-card px-4 py-2 text-sm hover:border-primary/40 hover:text-primary">همهٔ امکانات</Link>
            </li>
          </ul>
        </nav>
      </article>
    </Shell>
  );
}

function RelatedArticles({ posts }: { posts: Article[] }) {
  if (posts.length === 0) return null;
  return (
    <section className="mt-12">
      <h2 className="text-2xl font-black">مقاله‌های مرتبط</h2>
      <div className="mt-5 space-y-3">{posts.map((a) => <ArticleCard key={a.path} post={a} />)}</div>
    </section>
  );
}

function ArticleCard({ post }: { post: Article }) {
  return (
    <Link href={post.path} className="block rounded-[1.75rem] border bg-card p-6 transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[0_24px_50px_-30px_rgba(190,24,93,0.6)]">
      <h3 className="text-lg font-black leading-8">{post.h1}</h3>
      <p className="mt-2 text-sm leading-7 text-muted-foreground">{post.description}</p>
      <p className="mt-3 flex items-center gap-3 text-xs text-muted-foreground">
        <span>{post.publishedFa}</span>
        <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {toPersianDigits(post.readMinutes)} دقیقه مطالعه</span>
      </p>
    </Link>
  );
}

function Blog() {
  return (
    <Shell>
      <Hero kicker="مقاله‌ها" title="مقاله‌های مدیریت مطب زیبایی" intro="راهنماهای کاربردی برای اداره و پیشرفت مطب: حساب سود و زیان، نوبت‌دهی، پیگیری بیماران و پیامک." />
      <div className="mt-12 space-y-4">{[...ARTICLES].reverse().map((a) => <ArticleCard key={a.path} post={a} />)}</div>
      <Cta />
    </Shell>
  );
}

function Block({ b }: { b: ArticleBlock }) {
  switch (b.t) {
    case "h2":
      return <h2 className="!mt-12 text-2xl font-black leading-[1.6] text-foreground">{b.text}</h2>;
    case "p":
      return <p>{b.text}</p>;
    case "ul":
      return <ul className="space-y-2 pr-5 [&>li]:list-disc">{b.items.map((i) => <li key={i}>{i}</li>)}</ul>;
    case "ol":
      return <ol className="space-y-2 pr-5 [&>li]:list-decimal">{b.items.map((i) => <li key={i}>{i}</li>)}</ol>;
    case "box":
      return (
        <div className="rounded-3xl border border-primary/25 bg-primary/5 p-5 text-foreground">
          {b.title && <p className="mb-2 text-sm font-bold text-primary">{b.title}</p>}
          {b.lines.map((l) => <p key={l} className="font-bold leading-8">{l}</p>)}
        </div>
      );
    case "table":
      return (
        <figure className="overflow-hidden rounded-3xl border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/60 text-foreground">{b.rows[0].map((c, j) => <th key={c} className={j === 0 ? "px-4 py-3 text-right font-bold" : "px-4 py-3 text-left font-bold"}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {b.rows.slice(1).map((r, i) => (
                <tr key={i} className={i === b.rows.length - 2 ? "border-t font-black text-foreground" : "border-t"}>
                  {r.map((c, j) => <td key={j} className={j === 0 ? "px-4 py-3" : "px-4 py-3 text-left tabular-nums"}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {b.caption && <figcaption className="border-t px-4 py-3 text-xs text-muted-foreground">{b.caption}</figcaption>}
        </figure>
      );
  }
}

function ArticleView({ post }: { post: Article }) {
  const related = FEATURE_PAGES.filter((p) => post.related.includes(p.path));
  const others = ARTICLES.filter((a) => a.path !== post.path);
  return (
    <Shell>
      <article>
        <nav aria-label="مسیر" className="text-xs text-muted-foreground">
          <Link href="/" className="hover:text-foreground">صفحهٔ اصلی</Link>
          <span className="mx-2">/</span>
          <Link href="/blog" className="hover:text-foreground">مقاله‌ها</Link>
        </nav>
        <header className="mt-6">
          <h1 className="text-3xl font-black leading-[1.5] sm:text-4xl sm:leading-[1.45]">{post.h1}</h1>
          <p className="mt-4 flex items-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5"><BookOpen className="h-4 w-4" /> {post.publishedFa}</span>
            <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" /> {toPersianDigits(post.readMinutes)} دقیقه مطالعه</span>
          </p>
          <p className="mt-6 text-lg leading-9 text-foreground/90">{post.intro}</p>
        </header>
        <div className="mt-8 space-y-5 text-base leading-9 text-muted-foreground">
          {post.blocks.map((b, i) => <Block key={i} b={b} />)}
        </div>
        {related.length > 0 && (
          <div className="mt-8 flex flex-wrap gap-2">
            {related.map((p) => (
              <Link key={p.path} href={p.path} className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-4 py-2 text-sm font-bold text-primary hover:bg-primary/10">
                {p.label}
                <ArrowLeft className="h-4 w-4" />
              </Link>
            ))}
          </div>
        )}
        <Cta />
        {others.length > 0 && (
          <section className="mt-12">
            <h2 className="text-lg font-black">مقاله‌های دیگر</h2>
            <div className="mt-4 space-y-3">{others.map((a) => <ArticleCard key={a.path} post={a} />)}</div>
          </section>
        )}
      </article>
    </Shell>
  );
}

function Prose({ children }: { children: ReactNode }) {
  return <div className="mt-10 space-y-8 leading-8 text-muted-foreground [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-black [&_h2]:text-foreground [&_li]:mr-5 [&_li]:list-disc [&_ul]:space-y-1">{children}</div>;
}

function About() {
  return (
    <Shell>
      <article>
        <Hero kicker="درباره ما" title="نرم‌افزاری که در یک مطب واقعی ساخته شد" />
        <Prose>
          <section>
            <h2>از کجا شروع شد</h2>
            <p>
              {BRAND} ابتدا برای کار روزانهٔ یک مطب زیبایی واقعی ساخته شد: نوبت‌هایی که باید مرتب می‌ماند، پرونده‌هایی که نباید گم می‌شد،
              صندوقی که باید آخر هر روز درست بسته می‌شد و پیامک‌هایی که باید سر وقت برای مراجعین فرستاده می‌شد. هر بخش آن از نیاز واقعی همان مطب
              بیرون آمد و در کار هر روز آزموده شد.
            </p>
          </section>
          <section>
            <h2>حالا برای همهٔ مطب‌ها</h2>
            <p>
              همان نرم‌افزار را آنلاین کرده‌ایم تا هر مطب و کلینیک زیبایی بتواند بدون نصب و بدون هزینهٔ راه‌اندازی، فقط با شمارهٔ موبایل ثبت‌نام کند و
              روی گوشی، تبلت و کامپیوتر از آن استفاده کند.
            </p>
          </section>
          <section>
            <h2>چه چیزی برایمان مهم است</h2>
            <ul>
              <li>سادگی: منشی باید بتواند در چند ثانیه نوبت بدهد و پرداخت بگیرد.</li>
              <li>دقت: پزشک و مدیر باید بدانند مطب واقعاً چقدر سود می‌کند.</li>
              <li>حفاظت از اطلاعات: اطلاعات هر مطب جدا نگه داشته می‌شود، هر روز پشتیبان گرفته می‌شود و هر کارمند فقط همان چیزی را می‌بیند که اجازه دارد.</li>
            </ul>
          </section>
          <section>
            <h2>با ما در تماس باشید</h2>
            <p>
              برای سؤال، پیشنهاد یا راهنمایی پیش از خرید، از <Link href="/contact" className="font-bold text-primary">صفحهٔ تماس با ما</Link> با ما در ارتباط باشید.
            </p>
          </section>
        </Prose>
        <Cta />
      </article>
    </Shell>
  );
}

function Contact() {
  const info = usePlatformInfo().data;
  const rows = [
    info?.supportPhone && { icon: Phone, label: "تلفن پشتیبانی و فروش", value: <a href={`tel:${info.supportPhone}`} dir="ltr" className="font-bold text-foreground hover:text-primary">{toPersianDigits(info.supportPhone)}</a> },
    info?.contactEmail && { icon: Mail, label: "ایمیل", value: <a href={`mailto:${info.contactEmail}`} dir="ltr" className="font-bold text-foreground hover:text-primary">{info.contactEmail}</a> },
    info?.contactAddress && { icon: MapPin, label: "نشانی", value: <span className="font-bold text-foreground">{toPersianDigits(info.contactAddress)}</span> },
  ].filter(Boolean) as { icon: typeof Phone; label: string; value: ReactNode }[];
  return (
    <Shell>
      <article>
        <Hero kicker="تماس با ما" title="با ما در تماس باشید" intro="برای راهنمایی پیش از خرید، پشتیبانی نرم‌افزار یا هر سؤال دیگر با ما تماس بگیرید." />
        <ul className="mx-auto mt-10 max-w-xl space-y-3">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-4 rounded-3xl border bg-card p-5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><r.icon className="h-5 w-5" /></span>
              <div>
                <p className="text-xs text-muted-foreground">{r.label}</p>
                <div className="mt-1">{r.value}</div>
              </div>
            </li>
          ))}
          <li className="rounded-3xl border border-dashed p-5 text-sm leading-7 text-muted-foreground">
            اگر مشترک هستید، پس از ورود به حساب مطب هم از صفحهٔ «اشتراک» می‌توانید با پشتیبانی در ارتباط باشید.
          </li>
        </ul>
        <Cta />
      </article>
    </Shell>
  );
}

function Terms() {
  return (
    <Shell>
      <article>
        <Hero kicker="قوانین" title="قوانین استفاده و حریم خصوصی" intro="استفاده از نرم‌افزار به معنی پذیرش این قوانین است. لطفاً پیش از ثبت‌نام آن‌ها را بخوانید." />
        <Prose>
          <section>
            <h2>۱. حساب کاربری</h2>
            <ul>
              <li>ثبت‌نام هر مطب با شمارهٔ موبایل مدیر مطب و تأیید پیامکی انجام می‌شود و مدیر مطب مسئول درستی اطلاعات ثبت‌نام است.</li>
              <li>مدیر مطب برای کارمندان حساب می‌سازد و دسترسی هر کدام را تعیین می‌کند؛ نگهداری رمزها و دسترسی‌هایی که داده می‌شود بر عهدهٔ مطب است.</li>
              <li>اگر گمان می‌کنید کسی بدون اجازه وارد حساب شده، رمزها را عوض کنید و به پشتیبانی خبر دهید.</li>
            </ul>
          </section>
          <section>
            <h2>۲. اشتراک و پرداخت</h2>
            <ul>
              <li>قیمت و امکانات هر اشتراک در صفحهٔ اصلی سایت و صفحهٔ «اشتراک» داخل نرم‌افزار نوشته شده است.</li>
              <li>اشتراک پس از تأیید پرداخت فعال می‌شود و در پایان مدت آن، بخش‌های اشتراکی قفل می‌شوند؛ اطلاعات مطب حذف نمی‌شود و با تمدید دوباره در دسترس است.</li>
              <li>برای هر مشکل در پرداخت یا درخواست لغو اشتراک با پشتیبانی تماس بگیرید.</li>
            </ul>
          </section>
          <section>
            <h2>۳. پیامک</h2>
            <ul>
              <li>پیامک‌ها فقط برای اطلاع‌رسانی به مراجعین خود مطب (یادآوری نوبت، پیگیری، رسید و مانند آن) فرستاده می‌شوند.</li>
              <li>مسئولیت متن پیامک‌هایی که مطب می‌نویسد و رعایت قوانین ارسال پیامک با مطب است؛ ارسال پیامک تبلیغاتی ناخواسته مجاز نیست.</li>
            </ul>
          </section>
          <section>
            <h2>۴. اطلاعات مراجعین و حریم خصوصی</h2>
            <ul>
              <li>اطلاعاتی که هر مطب ثبت می‌کند متعلق به همان مطب است.</li>
              <li>اطلاعات هر مطب در پایگاه دادهٔ جداگانهٔ خودش نگه داشته می‌شود و مطب‌های دیگر به آن دسترسی ندارند.</li>
              <li>رمزهای عبور به‌صورت یک‌طرفه (هش‌شده) ذخیره می‌شوند و هیچ‌کس، از جمله ما، رمز شما را نمی‌بیند.</li>
              <li>هر شب از اطلاعات پشتیبان گرفته می‌شود و هفت نسخهٔ آخر نگه داشته می‌شود. مدیر مطب هر وقت بخواهد می‌تواند فایل پشتیبان کامل مطب خود را دانلود کند.</li>
              <li>اطلاعات مراجعین مطب‌ها را به کسی نمی‌فروشیم، در اختیار دیگران نمی‌گذاریم و برای تبلیغات خودمان به کار نمی‌بریم، مگر به حکم مرجع قانونی.</li>
              <li>مدیر فنی سامانه برای نگهداری سرور و رفع مشکلات به سرور دسترسی فنی دارد و از آن فقط برای همین کار استفاده می‌کند.</li>
              <li>مدیر مطب می‌تواند حذف حساب و اطلاعات مطب را از پشتیبانی درخواست کند.</li>
            </ul>
          </section>
          <section>
            <h2>۵. مسئولیت‌ها</h2>
            <ul>
              <li>نرم‌افزار ابزار ثبت و مدیریت کارهای مطب است؛ تصمیم‌های درمانی و درستی اطلاعات ثبت‌شده بر عهدهٔ مطب است.</li>
              <li>تلاش می‌کنیم سامانه همیشه در دسترس باشد؛ قطعی‌های ناشی از اینترنت یا عوامل خارج از اختیار ما ممکن است پیش بیاید.</li>
            </ul>
          </section>
          <section>
            <h2>۶. تغییر قوانین</h2>
            <p>هر تغییری در این قوانین در همین صفحه منتشر می‌شود. برای پرسش دربارهٔ آن‌ها از <Link href="/contact" className="font-bold text-primary">صفحهٔ تماس با ما</Link> استفاده کنید.</p>
          </section>
        </Prose>
      </article>
    </Shell>
  );
}

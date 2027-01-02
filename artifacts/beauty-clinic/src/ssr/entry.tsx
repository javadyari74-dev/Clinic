/**
 * رندر سمت سرور صفحه‌های عمومی سایت (نسخهٔ آنلاین) برای موتورهای جستجو:
 * سرور متن کامل صفحه را در HTML می‌گذارد؛ بعد از بارگذاری، برنامهٔ React همان صفحه را جایگزین می‌کند.
 * ساخت: pnpm run build:ssr  →  dist/ssr/entry.js
 */
import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Landing from "@/pages/landing";
import SitePage from "@/pages/site";
import { FAQ, FEATURE_PAGES, SITE_ROUTES, siteRoute } from "@/site/content";

export { FAQ, FEATURE_PAGES, SITE_ROUTES, siteRoute };

/** Query results the page reads (platform info, plans, downloads), keyed by URL. */
export function render(path: string, data: Record<string, unknown>): string {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, enabled: false } } });
  for (const [key, value] of Object.entries(data)) if (value !== undefined) client.setQueryData([key], value);
  return renderToString(
    <QueryClientProvider client={client}>
      <Router ssrPath={path}>{path === "/" ? <Landing /> : <SitePage />}</Router>
    </QueryClientProvider>,
  );
}

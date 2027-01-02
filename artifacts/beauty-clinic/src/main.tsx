import { applyTheme } from "@/lib/theme";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./fonts.css";
import "./index.css";
import "react-multi-date-picker/styles/layouts/mobile.css";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { installFeaturePreviewFetch } from "@/lib/feature-preview";

installFeaturePreviewFetch();

setAuthTokenGetter(() => localStorage.getItem("clinic_auth_token"));

applyTheme();
keepServerPageUntilReady();
createRoot(document.getElementById("root")!).render(<App />);

/**
 * نسخهٔ آنلاین: سرور متن صفحه‌های عمومی را از قبل در #ssr می‌گذارد (برای موتورهای جستجو).
 * همان دیده می‌شود تا وقتی برنامه صفحهٔ واقعی را ساخت (نه چرخک بارگذاری)؛ بعد برداشته می‌شود.
 */
function keepServerPageUntilReady(): void {
  const ssr = document.getElementById("ssr");
  const root = document.getElementById("root");
  if (!ssr || !root) return;
  (window as { __SSR_SHOWN__?: boolean }).__SSR_SHOWN__ = true;
  const done = () => {
    observer.disconnect();
    clearTimeout(timer);
    ssr.remove();
  };
  const observer = new MutationObserver(() => {
    if (root.childElementCount > 0 && !root.querySelector("[data-page-fallback]")) done();
  });
  observer.observe(root, { childList: true, subtree: true });
  const timer = setTimeout(done, 10_000);
}

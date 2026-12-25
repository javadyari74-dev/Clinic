import { useSyncExternalStore } from "react";

/** روشن / تیره / مثل گوشی — انتخاب هر دستگاه، در localStorage */
export type ThemeChoice = "light" | "dark" | "system";
export const THEME_KEY = "clinic_theme";

const listeners = new Set<() => void>();
const media = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export function getThemeChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

function isDark(choice: ThemeChoice): boolean {
  return choice === "dark" || (choice === "system" && Boolean(media?.matches));
}

/** Puts the class on <html>; index.html does the same before React loads (no flash). */
export function applyTheme(choice: ThemeChoice = getThemeChoice()): void {
  const dark = isDark(choice);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#1a0f13" : "#fbf7f8");
}

export function setThemeChoice(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* private mode */
  }
  applyTheme(choice);
  listeners.forEach((l) => l());
}

media?.addEventListener?.("change", () => {
  if (getThemeChoice() === "system") {
    applyTheme("system");
    listeners.forEach((l) => l());
  }
});

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTheme(): { choice: ThemeChoice; dark: boolean; setChoice: (c: ThemeChoice) => void } {
  const choice = useSyncExternalStore(subscribe, getThemeChoice, () => "light" as ThemeChoice);
  return { choice, dark: isDark(choice), setChoice: setThemeChoice };
}

import { describe, it, expect, beforeEach } from "vitest";
import { applyTheme, getThemeChoice, setThemeChoice } from "@/lib/theme";

describe("dark mode switch", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  it("is light by default and remembers the choice", () => {
    expect(getThemeChoice()).toBe("light");
    applyTheme();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    setThemeChoice("dark");
    expect(localStorage.getItem("clinic_theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    setThemeChoice("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});

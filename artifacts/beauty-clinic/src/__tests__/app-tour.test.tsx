import { describe, expect, it, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { TourProvider, TOUR_STEPS, useTour } from "@/components/app-tour";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";

// آموزش قدم‌به‌قدم: بار اول خودکار، فقط صفحه‌های مجاز، دکمهٔ واقعی صفحه را پیدا می‌کند،
// «رد کردن» دیگر خودکار بازش نمی‌کند و از منو دوباره باز می‌شود.

function ServicesPage() {
  return <PageHeader title="خدمات" actions={<Button>خدمت جدید</Button>} />;
}
function StartButton() {
  const tour = useTour();
  return <button onClick={tour.start}>آموزش برنامه</button>;
}

function renderTour(allowed: string[], path = "/") {
  const mem = memoryLocation({ path, record: true });
  const ui = render(
    <Router hook={mem.hook}>
      <TourProvider allowedPaths={new Set(allowed)} isLockedPath={(p) => p === "/accounting"} userKey="7:sara" autoStart>
        <StartButton />
        <ServicesPage />
      </TourProvider>
    </Router>,
  );
  return { ...ui, mem };
}

describe("app tour", () => {
  beforeEach(() => localStorage.clear());

  it("opens by itself the first time, with only the user's pages, and goes to the page of a step", async () => {
    const { mem } = renderTour(["/services", "/accounting"]);
    const card = await screen.findByTestId("tour-card", {}, { timeout: 3000 });
    const total = TOUR_STEPS.filter((s) => !s.path || ["/services", "/accounting"].includes(s.path)).length;
    expect(card.textContent).toContain(`قدم ۱ از ${total.toLocaleString("fa-IR")}`);

    // welcome → menu → search → services
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByTestId("tour-next"));
    await waitFor(() => expect(mem.history.at(-1)).toBe("/services"));
    expect(screen.getByTestId("tour-card").textContent).toContain("خدمات و تعرفه‌ها");

    // accounting is locked for this clinic: the step says so
    fireEvent.click(screen.getByTestId("tour-next"));
    await waitFor(() => expect(mem.history.at(-1)).toBe("/accounting"));
    expect(screen.getByTestId("tour-card").textContent).toContain("قفل است");
  });

  it("does not open again after it was skipped; the menu button opens it", async () => {
    const first = renderTour(["/services"]);
    await screen.findByTestId("tour-card", {}, { timeout: 3000 });
    fireEvent.click(screen.getByText("رد کردن"));
    expect(screen.queryByTestId("tour-card")).toBeNull();
    first.unmount();

    renderTour(["/services"]);
    await act(() => new Promise((r) => setTimeout(r, 1300)));
    expect(screen.queryByTestId("tour-card")).toBeNull();
    fireEvent.click(screen.getByText("آموزش برنامه"));
    expect(await screen.findByTestId("tour-card")).toBeTruthy();
  });
});

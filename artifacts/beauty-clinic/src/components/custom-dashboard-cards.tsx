// کارت‌های داشبورد برای بخش‌های دلخواهی که مدیر سامانه «نمایش در داشبورد» را برایشان روشن کرده.
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { customFetch } from "@workspace/api-client-react";
import { usePlatformInfo } from "@/hooks/use-platform";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { sectionHref, sectionIcon, statusStyle } from "@/lib/custom-sections";

interface Card {
  key: string;
  name: string;
  icon: string;
  color: string;
  total: number;
  month: number;
  statuses: { key: string; label: string; color: string; count: number }[];
}

export function CustomDashboardCards() {
  const info = usePlatformInfo();
  const cards = useQuery({
    queryKey: ["custom-dashboard"],
    queryFn: () => customFetch<Card[]>("/api/custom-dashboard"),
    enabled: info.data?.multiTenant === true,
    staleTime: 60_000,
  });
  if (!cards.data?.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
      {cards.data.map((c) => {
        const Icon = sectionIcon(c.icon);
        return (
          <Link key={c.key} href={sectionHref(c.key)} className="block rounded-2xl border bg-card p-4 transition-colors hover:bg-muted/40">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary" style={c.color ? { color: c.color, backgroundColor: `${c.color}1a` } : undefined}>
                <Icon className="h-4 w-4" />
              </span>
              <span className="flex-1 truncate font-bold">{c.name}</span>
              <span className="text-left">
                <span className="block text-lg font-bold leading-none">{toPersianDigits(c.month)}</span>
                <span className="text-[10px] text-muted-foreground">این ماه</span>
              </span>
            </div>
            {c.statuses.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {c.statuses.map((st) => (
                  <span key={st.key} className={cn("rounded-full border px-2 py-0.5 text-[11px]", statusStyle(st.color).chip)}>
                    {st.label} {toPersianDigits(st.count)}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">کل: {toPersianDigits(c.total)} مورد</p>
            )}
          </Link>
        );
      })}
    </div>
  );
}

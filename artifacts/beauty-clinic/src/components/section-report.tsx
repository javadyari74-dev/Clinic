// گزارش هر بخش دلخواه: تعداد کل، تعداد در هر ماه، شمار هر گزینه و جمع فیلدهای عددی.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Spinner } from "@/components/ui/spinner";
import { toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { statusStyle, type ClinicSection } from "@/lib/custom-sections";

interface StatItem { label: string; count: number; sum?: number }
interface FieldStat { key: string; label: string; kind: "counts" | "sum"; items?: StatItem[]; sum?: number; avg?: number; count?: number; unit?: string }
interface Stats {
  total: number;
  months: { label: string; count: number }[];
  statuses: { key: string; label: string; color: string; count: number }[];
  fields: FieldStat[];
}

const fa = (n: number) => toPersianDigits(n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const RANGES = [
  { key: "30", label: "۳۰ روز", days: 30 },
  { key: "90", label: "۳ ماه", days: 90 },
  { key: "365", label: "یک سال", days: 365 },
  { key: "all", label: "همه", days: 0 },
] as const;
const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const monthName = (label: string) => {
  const [y, m] = label.split("/");
  return `${MONTHS[Number(m) - 1] ?? m} ${toPersianDigits(y.slice(2))}`;
};

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-bold">{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** Records per month: one series, vertical bars anchored to the baseline. */
function MonthBars({ months }: { months: Stats["months"] }) {
  const [hover, setHover] = useState<number | null>(null);
  const last = months.slice(-12);
  const max = Math.max(1, ...last.map((m) => m.count));
  return (
    <div className="rounded-2xl border bg-card p-3">
      <div className="mb-2 text-sm font-bold">تعداد در هر ماه</div>
      <div className="relative flex h-40 items-end gap-1 border-b border-border/70">
        {last.map((m, i) => (
          <div
            key={m.label}
            className="relative flex h-full flex-1 items-end justify-center"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onClick={() => setHover(hover === i ? null : i)}
          >
            <div
              className={cn("w-full max-w-8 rounded-t bg-primary transition-opacity", hover !== null && hover !== i && "opacity-50")}
              style={{ height: `${(m.count / max) * 100}%`, minHeight: m.count ? 3 : 0 }}
            />
            {hover === i && (
              <div className="absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-lg border bg-popover px-2 py-1 text-[11px] shadow" >
                {monthName(m.label)}: <b>{fa(m.count)}</b>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-[10px] text-muted-foreground">
        {last.map((m, i) => (
          <div key={m.label} className="flex-1 truncate text-center">{i % Math.ceil(last.length / 6) === 0 || i === last.length - 1 ? monthName(m.label) : ""}</div>
        ))}
      </div>
    </div>
  );
}

/** Counts per option: horizontal bars, value labels in text color. */
function CountBars({ stat }: { stat: FieldStat }) {
  const items = stat.items ?? [];
  const max = Math.max(1, ...items.map((x) => x.count));
  const total = items.reduce((a, x) => a + x.count, 0);
  return (
    <div className="rounded-2xl border bg-card p-3">
      <div className="mb-2 text-sm font-bold">{stat.label}</div>
      <div className="space-y-1.5">
        {items.map((it) => (
          <div key={it.label} className="group" title={`${it.label}: ${it.count}${it.sum !== undefined ? ` — ${it.sum.toLocaleString("en-US")} تومان` : ""}`}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate">{it.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {fa(it.count)} <span className="text-[10px]">({toPersianDigits(Math.round((it.count / total) * 100))}٪)</span>
                {it.sum !== undefined && it.sum > 0 && <span className="mr-1">· {fa(it.sum)} ت</span>}
              </span>
            </div>
            <div className="mt-0.5 h-2 rounded-full bg-muted">
              <div className="h-2 rounded-full bg-primary group-hover:opacity-80" style={{ width: `${(it.count / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SectionReport({ section }: { section: ClinicSection }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["key"]>("90");
  const days = RANGES.find((r) => r.key === range)!.days;
  const from = days ? Math.floor(Date.now() / 1000) - days * 86400 : 0;
  const stats = useQuery({
    queryKey: ["custom-stats", section.key, range],
    queryFn: () => customFetch<Stats>(`/api/custom-sections/${section.key}/stats${from ? `?from=${from}` : ""}`),
  });
  const s = stats.data;
  const sums = s?.fields.filter((f) => f.kind === "sum") ?? [];
  const counts = s?.fields.filter((f) => f.kind === "counts") ?? [];
  return (
    <div className="space-y-3">
      <div className="flex gap-1 rounded-full bg-muted p-1">
        {RANGES.map((r) => (
          <button key={r.key} type="button" onClick={() => setRange(r.key)} className={cn("flex-1 rounded-full py-1 text-xs", range === r.key ? "bg-background font-bold shadow" : "text-muted-foreground")}>
            {r.label}
          </button>
        ))}
      </div>
      {stats.isLoading || !s ? (
        <Spinner className="mx-auto mt-10 size-6" />
      ) : s.total === 0 ? (
        <div className="rounded-3xl border border-dashed p-10 text-center text-muted-foreground">در این بازه چیزی ثبت نشده است</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Tile label="تعداد ثبت" value={fa(s.total)} />
            {sums.slice(0, 3).map((f) => (
              <Tile key={f.key} label={`جمع ${f.label}`} value={`${fa(f.sum ?? 0)}${f.unit ? ` ${f.unit}` : ""}`} sub={`میانگین ${fa(f.avg ?? 0)} — ${fa(f.count ?? 0)} مورد`} />
            ))}
          </div>
          {s.statuses.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {s.statuses.map((st) => (
                <span key={st.key} className={cn("rounded-full border px-3 py-1 text-xs", statusStyle(st.color).chip)}>
                  {st.label}: <b>{fa(st.count)}</b>
                </span>
              ))}
            </div>
          )}
          {s.months.length > 1 && <MonthBars months={s.months} />}
          <div className="grid gap-3 md:grid-cols-2">
            {counts.map((f) => <CountBars key={f.key} stat={f} />)}
          </div>
          {sums.length > 3 && (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {sums.slice(3).map((f) => <Tile key={f.key} label={`جمع ${f.label}`} value={`${fa(f.sum ?? 0)}${f.unit ? ` ${f.unit}` : ""}`} sub={`میانگین ${fa(f.avg ?? 0)}`} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

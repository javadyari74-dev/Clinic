import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { daysFromMonths, monthsFromDays } from "@/lib/plan-period";

const latin = (v: string) =>
  v.replace(/[۰-۹]/g, (c) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(c))).replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/\D/g, "");

/** A plan's length: a number of months (any number) or of days; the value is always in days. */
export function DurationInput({
  days,
  onChange,
  disabled,
  className,
  label = "مدت",
}: {
  days: number;
  onChange: (days: number) => void;
  disabled?: boolean;
  className?: string;
  label?: string;
}) {
  const [unit, setUnit] = useState<"month" | "day">(() => (days > 0 && monthsFromDays(days) === null ? "day" : "month"));
  const [text, setText] = useState(() => (unit === "month" ? String(monthsFromDays(days) ?? "") : String(days || "")));

  // A new value from outside (another plan picked, saved data reloaded)
  useEffect(() => {
    const shown = text === "" ? 0 : unit === "month" ? daysFromMonths(Number(text)) : Number(text);
    if (shown === days) return;
    const m = monthsFromDays(days);
    if (days > 0 && m === null) {
      setUnit("day");
      setText(String(days));
    } else {
      setUnit("month");
      setText(days > 0 ? String(m) : "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  function setValue(v: string, u = unit) {
    setText(v);
    const n = Number(v || 0);
    onChange(u === "month" ? daysFromMonths(n) : n);
  }

  return (
    <div className={cn("flex items-stretch gap-1", className)}>
      <Input
        className="h-9 min-w-[3.25rem] flex-1 px-1.5 text-center"
        value={text}
        onChange={(e) => setValue(latin(e.target.value).slice(0, 4))}
        dir="ltr"
        inputMode="numeric"
        disabled={disabled}
        aria-label={label}
      />
      <div className="flex shrink-0 overflow-hidden rounded-md border text-xs" role="group" aria-label="واحد مدت">
        {(["month", "day"] as const).map((u) => (
          <button
            key={u}
            type="button"
            disabled={disabled}
            onClick={() => {
              if (u === unit) return;
              setUnit(u);
              setValue(text, u);
            }}
            className={cn("px-2", unit === u ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground")}
            aria-pressed={unit === u}
          >
            {u === "month" ? "ماه" : "روز"}
          </button>
        ))}
      </div>
    </div>
  );
}

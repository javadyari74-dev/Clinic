// نمای «تابلو» بخش‌های دلخواهِ دارای گردش کار: هر وضعیت یک ستون. جابه‌جایی با دکمه (گوشی) یا کشیدن (دسکتاپ).
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { ChevronLeft, ChevronRight, UserRound } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";
import { statusStyle, valueText, type ClinicSection, type CustomRecord } from "@/lib/custom-sections";
import { visibleFields } from "@/lib/section-logic";

export function recordTitle(section: ClinicSection, r: CustomRecord): string {
  const first = section.fields.find((f) => f.showInList && f.type !== "info") ?? section.fields[0];
  const firstText = first ? valueText(first, r.data[first.key]) : "";
  return r.patient?.name ?? (firstText || "—");
}

export function SectionBoard({
  section,
  search,
  staff,
  onOpen,
}: {
  section: ClinicSection;
  search: string;
  staff: { id: number; name: string }[];
  onOpen: (r: CustomRecord) => void;
}) {
  const wf = section.workflow!;
  const { toast } = useToast();
  const qc = useQueryClient();
  const [dragging, setDragging] = useState<number | null>(null);
  const records = useQuery({
    queryKey: ["custom-records", section.key, "board", search],
    queryFn: () =>
      customFetch<{ data: CustomRecord[]; total: number }>(
        `/api/custom-sections/${section.key}/records?board=1&pageSize=300${search ? `&q=${encodeURIComponent(search)}` : ""}`,
      ),
  });
  const move = async (r: CustomRecord, status: string) => {
    if (r.status === status) return;
    qc.setQueryData<{ data: CustomRecord[]; total: number }>(["custom-records", section.key, "board", search], (d) =>
      d ? { ...d, data: d.data.map((x) => (x.id === r.id ? { ...x, status } : x)) } : d,
    );
    try {
      await customFetch(`/api/custom-sections/${section.key}/records/${r.id}/state`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
        headers: { "Content-Type": "application/json" },
      });
      void qc.invalidateQueries({ queryKey: ["custom-records", section.key] });
      void qc.invalidateQueries({ queryKey: ["custom-dashboard"] });
    } catch (err) {
      toast({ title: "تغییر نکرد", description: apiErrorMessage(err), variant: "destructive" });
      void records.refetch();
    }
  };

  if (records.isLoading) return <Spinner className="mx-auto mt-10 size-6" />;
  const rows = records.data?.data ?? [];
  const firstKey = wf.statuses[0].key;
  const cardFields = (r: CustomRecord) => visibleFields(section.fields, r.data).filter((f) => f.showInList && !["photo", "signature", "info", "table", "bodymap"].includes(f.type));

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
      <div className="flex snap-x snap-mandatory gap-3">
        {wf.statuses.map((st, i) => {
          const items = rows.filter((r) => (r.status ?? firstKey) === st.key);
          const style = statusStyle(st.color);
          return (
            <div
              key={st.key}
              className={cn("w-[78vw] shrink-0 snap-start rounded-2xl border p-2 sm:w-72", style.col)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                const r = rows.find((x) => x.id === dragging);
                if (r) void move(r, st.key);
                setDragging(null);
              }}
            >
              <div className="mb-2 flex items-center gap-2 px-1">
                <span className={cn("h-2.5 w-2.5 rounded-full", style.dot)} />
                <span className="font-bold">{st.label}</span>
                <span className="text-xs text-muted-foreground">{toPersianDigits(items.length)}</span>
              </div>
              <div className="space-y-2">
                {items.length === 0 && <div className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">خالی</div>}
                {items.map((r) => {
                  const who = staff.find((s) => s.id === r.assigneeId)?.name;
                  return (
                    <div
                      key={r.id}
                      draggable
                      onDragStart={() => setDragging(r.id)}
                      className="rounded-xl border bg-card p-2.5 shadow-sm"
                    >
                      <button type="button" onClick={() => onOpen(r)} className="block w-full text-right">
                        <div className="truncate text-sm font-bold">{recordTitle(section, r)}</div>
                        <div className="mt-1 space-y-0.5 text-[11px]">
                          {cardFields(r).slice(0, 3).map((f) => {
                            const t = valueText(f, r.data[f.key]);
                            return t ? <div key={f.key} className="truncate"><span className="text-muted-foreground">{f.label}: </span>{t}</div> : null;
                          })}
                        </div>
                      </button>
                      <div className="mt-2 flex items-center gap-1 border-t pt-1.5 text-[11px] text-muted-foreground">
                        {wf.assign && <span className="flex min-w-0 items-center gap-1 truncate"><UserRound className="h-3 w-3 shrink-0" />{who ?? "بدون مسئول"}</span>}
                        <span className="mr-auto shrink-0">{formatShamsiDate(r.createdAt)}</span>
                        <button type="button" disabled={i === 0} onClick={() => void move(r, wf.statuses[i - 1].key)} className="rounded-full border p-1 disabled:opacity-30" aria-label="وضعیت قبلی">
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" disabled={i === wf.statuses.length - 1} onClick={() => void move(r, wf.statuses[i + 1].key)} className="rounded-full border p-1 disabled:opacity-30" aria-label="وضعیت بعدی">
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// پروندهٔ بیمار: رکوردهای «بخش‌های ویژه» (بخش‌های دلخواه مدیر سامانه) که به این بیمار وصل‌اند.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useCustomSections } from "@/hooks/use-platform";
import { formatShamsiDate } from "@/lib/format";
import { AuthImage, sectionIcon, valueText, type ClinicSection, type CustomRecord } from "@/lib/custom-sections";
import { RecordFormDialog, useRecordActions } from "@/pages/custom-section";

export function PatientSectionsCard({ patientId }: { patientId: number }) {
  const sections = useCustomSections();
  const usable = (sections.data ?? []).filter((s) => s.allowed && !s.locked && s.patientLink !== "none");
  const records = useQuery({
    queryKey: ["custom-records", "patient", patientId],
    queryFn: () => customFetch<CustomRecord[]>(`/api/custom-records/by-patient/${patientId}`),
    enabled: usable.length > 0,
  });
  const [selected, setSelected] = useState<ClinicSection | undefined>();
  const actions = useRecordActions(selected);
  if (usable.length === 0) return null;

  return (
    <>
      {usable.map((s) => {
        const Icon = sectionIcon(s.icon);
        const rows = (records.data ?? []).filter((r) => r.sectionKey === s.key);
        const summary = s.fields.filter((f) => f.showInList && f.type !== "photo").slice(0, 3);
        const photoField = s.fields.find((f) => f.type === "photo");
        return (
          <Card key={s.key}>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><Icon className="h-4 w-4 text-primary" /> {s.name}</CardTitle>
              <Button size="sm" variant="outline" onClick={() => { setSelected(s); actions.setEditing("new"); }}>
                <Plus className="h-4 w-4" /> افزودن
              </Button>
            </CardHeader>
            <CardContent className="space-y-2">
              {rows.length === 0 && <p className="py-2 text-center text-sm text-muted-foreground">موردی ثبت نشده است</p>}
              {rows.map((r) => {
                const photos = photoField && Array.isArray(r.data[photoField.key]) ? (r.data[photoField.key] as string[]) : [];
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => { setSelected(s); actions.setViewing(r); }}
                    className="flex w-full items-center gap-3 rounded-xl border p-2 text-right hover:bg-muted/40"
                  >
                    {photos[0] && <AuthImage name={photos[0]} className="h-12 w-12 shrink-0 rounded-lg object-cover" />}
                    <div className="min-w-0 flex-1 text-sm">
                      <div className="truncate font-medium">{summary.map((f) => valueText(f, r.data[f.key])).filter(Boolean).join(" · ") || "—"}</div>
                      <div className="text-[11px] text-muted-foreground">{formatShamsiDate(r.createdAt)}</div>
                    </div>
                  </button>
                );
              })}
            </CardContent>
          </Card>
        );
      })}
      {selected && (
        <RecordFormDialog
          section={selected}
          record={actions.editing === "new" ? null : actions.editing}
          open={actions.editing !== null}
          presetPatientId={patientId}
          onClose={() => actions.setEditing(null)}
        />
      )}
      {actions.dialogs}
    </>
  );
}

// پروندهٔ بیمار: پکیج‌های جلسات این بیمار (نسخهٔ آنلاین، با امکان «پکیج جلسات» در اشتراک).
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Package, Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PatientPackageCard, SellPackageDialog } from "@/components/package-ui";
import { useAuth } from "@/hooks/use-auth";
import { useFeatureLock, useIsOnline } from "@/hooks/use-platform";
import type { PatientPackage } from "@/lib/packages";

export function PatientPackagesCard({ patientId }: { patientId: number }) {
  const online = useIsOnline();
  const isLocked = useFeatureLock();
  const { hasPermission } = useAuth();
  const can = online && !isLocked("packages") && (hasPermission("payments") || hasPermission("patients") || hasPermission("appointments"));
  const [selling, setSelling] = useState(false);
  const list = useQuery({
    queryKey: ["patient-packages", "patient", patientId],
    queryFn: () => customFetch<PatientPackage[]>(`/api/patient-packages?patientId=${patientId}`),
    enabled: can,
  });
  if (!can) return null;
  const rows = list.data ?? [];
  if (rows.length === 0 && !hasPermission("payments")) return null;
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Package className="h-4 w-4 text-primary" /> پکیج جلسات</CardTitle>
        {hasPermission("payments") && (
          <Button size="sm" variant="outline" onClick={() => setSelling(true)}><Plus className="h-4 w-4" /> فروش پکیج</Button>
        )}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">این بیمار پکیجی ندارد.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">{rows.map((p) => <PatientPackageCard key={p.id} pp={p} showPatient={false} />)}</div>
        )}
      </CardContent>
      <SellPackageDialog open={selling} onClose={() => setSelling(false)} patientId={patientId} />
    </Card>
  );
}

import { Link } from "wouter";
import { Crown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FEATURE_LABELS, useClinic } from "@/hooks/use-platform";

/** Shown in place of a section the clinic's plan doesn't include. */
export function LockedFeature({ feature }: { feature: string }) {
  const { data } = useClinic();
  const plans = (data?.plans ?? []).filter((p) => !p.isFree && p.features.includes(feature));
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 py-16 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full bg-primary/10">
        <Crown className="h-8 w-8 text-primary" />
      </div>
      <div className="space-y-1">
        <h2 className="text-xl font-bold">«{FEATURE_LABELS[feature] ?? feature}» در اشتراک فعلی مطب نیست</h2>
        <p className="text-sm text-muted-foreground">
          {plans.length > 0
            ? `با اشتراک ${plans.map((p) => p.name).join(" یا ")} این بخش باز می‌شود.`
            : "برای باز شدن این بخش اشتراک مطب را ارتقا دهید."}
        </p>
      </div>
      <Link href="/subscription">
        <Button>مشاهدهٔ اشتراک‌ها</Button>
      </Link>
    </div>
  );
}

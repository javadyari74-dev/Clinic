import { Moon, Sun, SunMoon, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTheme, type ThemeChoice } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: { key: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { key: "light", label: "روشن", icon: Sun },
  { key: "dark", label: "تیره (دارک)", icon: Moon },
  { key: "system", label: "مثل تنظیم گوشی", icon: SunMoon },
];

/** دکمهٔ روشن/تیره — در نوار بالای برنامه و صفحهٔ ورود */
export function ThemeToggle({ className }: { className?: string }) {
  const { choice, dark, setChoice } = useTheme();
  const Icon = choice === "system" ? SunMoon : dark ? Moon : Sun;
  return (
    <DropdownMenu dir="rtl">
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={cn("flex-shrink-0", className)} title="حالت روشن / تیره" aria-label="حالت روشن / تیره">
          <Icon className="h-5 w-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {OPTIONS.map((o) => (
          <DropdownMenuItem key={o.key} onSelect={() => setChoice(o.key)} className="gap-2">
            <o.icon className="h-4 w-4" />
            <span className="flex-1">{o.label}</span>
            {choice === o.key && <Check className="h-4 w-4 text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// فرم آنلاین بیمار (بدون ورود): /f/<token> — لینک را مطب پیامک کرده است.
import { useEffect, useRef, useState } from "react";
import { useParams } from "wouter";
import { CheckCircle2, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { API_BASE } from "@/hooks/use-platform";
import { compressImage, sectionIcon, uploadFormImage, type ClinicSection, type SectionField } from "@/lib/custom-sections";
import { visibleFields } from "@/lib/section-logic";
import { FieldInput } from "./custom-section";

interface FormInfo {
  clinicName: string;
  patientName: string;
  expiresAt: number;
  section: Pick<ClinicSection, "key" | "name" | "description" | "icon" | "color" | "fields">;
}

export default function PublicForm() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<FormInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const local = useRef(new Map<string, string>());

  useEffect(() => {
    fetch(`${API_BASE}/api/platform/forms/${token}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.message || "این لینک معتبر نیست");
        setInfo(body as FormInfo);
        document.title = `${body.section.name} — ${body.clinicName}`;
      })
      .catch((e: Error) => setError(e.message));
  }, [token]);

  const files = {
    photo: async (f: File) => {
      const blob = await compressImage(f);
      const name = await uploadFormImage(token, blob);
      local.current.set(name, URL.createObjectURL(blob));
      return name;
    },
    blob: async (b: Blob) => {
      const name = await uploadFormImage(token, b);
      local.current.set(name, URL.createObjectURL(b));
      return name;
    },
    image: (name: string, className: string) => <img src={local.current.get(name)} alt="" className={className} />,
  };

  const submit = async () => {
    if (!info) return;
    setBusy(true);
    setSaveError(null);
    const shown = visibleFields(info.section.fields, data);
    const body = { data: Object.fromEntries(shown.filter((f) => data[f.key] !== undefined && data[f.key] !== null).map((f) => [f.key, data[f.key]])) };
    try {
      const r = await fetch(`${API_BASE}/api/platform/forms/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(res.message || "ارسال نشد؛ دوباره تلاش کنید");
      setDone(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <div dir="rtl" className="min-h-screen bg-gradient-to-b from-primary/10 to-background px-4 py-6">
      <div className="mx-auto max-w-lg">{children}</div>
    </div>
  );

  if (error) {
    return shell(
      <div className="mt-16 space-y-3 rounded-3xl border bg-card p-6 text-center">
        <Clock className="mx-auto h-10 w-10 text-muted-foreground" />
        <p className="font-bold">{error}</p>
      </div>,
    );
  }
  if (!info) return shell(<Spinner className="mx-auto mt-24 size-8" />);
  const Icon = sectionIcon(info.section.icon);
  if (done) {
    return shell(
      <div className="mt-16 space-y-3 rounded-3xl border bg-card p-6 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
        <p className="text-lg font-bold">فرم شما ارسال شد</p>
        <p className="text-sm text-muted-foreground">{info.patientName} عزیز، سپاس از شما. {info.clinicName}</p>
      </div>,
    );
  }
  const section = { ...info.section, locked: false, allowed: true, patientLink: "required" as const };
  const setValue = (f: SectionField, v: unknown) => setData((d) => ({ ...d, [f.key]: v }));
  return shell(
    <div className="space-y-4">
      <div className="rounded-3xl bg-primary p-5 text-primary-foreground shadow-lg">
        <div className="text-xs opacity-80">{info.clinicName}</div>
        <h1 className="mt-1 flex items-center gap-2 text-xl font-bold"><Icon className="h-5 w-5" />{info.section.name}</h1>
        <p className="mt-1 text-sm opacity-90">{info.patientName} عزیز، لطفاً این فرم را پر کنید و دکمهٔ «ارسال» را بزنید.</p>
        {info.section.description && <p className="mt-1 text-xs opacity-80">{info.section.description}</p>}
      </div>
      <div className="space-y-4 rounded-3xl border bg-card p-4">
        {visibleFields(info.section.fields, data).map((f) =>
          f.type === "info" ? (
            <div key={f.key} className="rounded-xl border-r-4 border-primary bg-primary/5 p-3">
              <div className="text-sm font-bold">{f.label}</div>
              <p className="mt-1 whitespace-pre-line text-xs leading-6 text-muted-foreground">{f.content}</p>
            </div>
          ) : (
            <div key={f.key} className="space-y-1">
              <Label>
                {f.label}
                {f.required && <span className="text-destructive"> *</span>}
              </Label>
              <FieldInput field={f} value={data[f.key]} onChange={(v) => setValue(f, v)} ctx={{ data, section, files }} />
              {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
            </div>
          ),
        )}
      </div>
      {saveError && <p className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{saveError}</p>}
      <Button className="h-12 w-full text-base" disabled={busy} onClick={() => void submit()}>
        {busy ? <Spinner className="size-5" /> : "ارسال فرم"}
      </Button>
      <p className="text-center text-[11px] text-muted-foreground">اطلاعات شما فقط برای {info.clinicName} فرستاده می‌شود.</p>
    </div>,
  );
}

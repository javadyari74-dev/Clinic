// ورودی‌ها و نمایش فیلدهای پیشرفتهٔ «بخش‌های دلخواه»: امضا، جدول و نقشهٔ صورت/بدن.
// هم در فرم مطب و هم در فرم آنلاین بیمار به کار می‌روند، پس آپلود و نمایش عکس از بیرون داده می‌شود.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Eraser, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PriceInput } from "@/components/price-input";
import { PersianDatePicker } from "@/components/persian-date-picker";
import { formatShamsiDate, toPersianDigits } from "@/lib/format";
import type { MapMark, SectionField, TableColumn } from "@/lib/custom-sections";

const fa = (n: number) => toPersianDigits(Math.round(n * 100) / 100 === Math.round(n) ? Math.round(n).toLocaleString("en-US") : n.toLocaleString("en-US"));

// ── امضا ──────────────────────────────────────────────────────────────────────

export function SignaturePad({
  value,
  onChange,
  upload,
  renderImage,
}: {
  value: string | null;
  onChange: (name: string | null) => void;
  upload: (blob: Blob) => Promise<string>;
  renderImage: (name: string) => ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1e2a5a";
  }, [value]);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height };
  };

  if (value) {
    return (
      <div className="space-y-1">
        <div className="rounded-xl border bg-white p-1">{renderImage(value)}</div>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}><Eraser className="h-4 w-4" /> امضای دوباره</Button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <canvas
        ref={canvas}
        width={700}
        height={260}
        className="h-36 w-full touch-none rounded-xl border-2 border-dashed bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext("2d")!;
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + 0.1, p.y + 0.1);
          ctx.stroke();
          setDirty(true);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d")!;
          const p = pos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => { drawing.current = false; }}
        onPointerCancel={() => { drawing.current = false; }}
      />
      <div className="flex items-center gap-2">
        <span className="flex-1 text-[11px] text-muted-foreground">با انگشت یا موس داخل کادر امضا کنید.</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!dirty}
          onClick={() => {
            const c = canvas.current!;
            const ctx = c.getContext("2d")!;
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, c.width, c.height);
            setDirty(false);
          }}
        >
          پاک کردن
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!dirty || busy}
          onClick={() => {
            setBusy(true);
            setError("");
            canvas.current!.toBlob(async (blob) => {
              try {
                if (!blob) throw new Error("امضا ساخته نشد");
                onChange(await upload(blob));
              } catch (err) {
                setError(err instanceof Error ? err.message : "امضا ذخیره نشد");
              } finally {
                setBusy(false);
              }
            }, "image/png");
          }}
        >
          {busy ? "در حال ثبت…" : "ثبت امضا"}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {dirty && <p className="text-[11px] text-amber-700">امضا هنوز ثبت نشده؛ دکمهٔ «ثبت امضا» را بزنید.</p>}
    </div>
  );
}

// ── جدول ──────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

function CellInput({ col, value, onChange }: { col: TableColumn; value: unknown; onChange: (v: unknown) => void }) {
  switch (col.type) {
    case "number":
      return <Input inputMode="decimal" dir="ltr" className="h-9" value={value === undefined ? "" : String(value)} onChange={(e) => onChange(e.target.value)} />;
    case "money":
      return <PriceInput value={Number(value) || 0} onChange={(n) => onChange(n || "")} />;
    case "date":
      return <PersianDatePicker value={String(value ?? "")} onChange={(v) => onChange(v)} />;
    case "select":
      return (
        <Select value={value ? String(value) : undefined} onValueChange={(v) => onChange(v)}>
          <SelectTrigger className="h-9"><SelectValue placeholder="انتخاب" /></SelectTrigger>
          <SelectContent>{col.options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
        </Select>
      );
    case "checkbox":
      return <div className="flex h-9 items-center"><Switch checked={value === true} onCheckedChange={(on) => onChange(on)} /></div>;
    default:
      return <Input className="h-9" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
}

function columnTotals(cols: TableColumn[], rows: Row[]) {
  return cols
    .filter((c) => c.type === "number" || c.type === "money")
    .map((c) => ({ col: c, sum: rows.reduce((a, r) => a + (Number(String(r[c.key] ?? "").replace(/[,٬]/g, "")) || 0), 0) }))
    .filter((t) => t.sum !== 0);
}

export function TableInput({ field, value, onChange }: { field: SectionField; value: unknown; onChange: (v: unknown) => void }) {
  const cols = field.columns ?? [];
  const rows = Array.isArray(value) ? (value as Row[]) : [];
  const set = (next: Row[]) => onChange(next.length ? next : null);
  const totals = columnTotals(cols, rows);
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="rounded-xl border bg-background p-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>ردیف {toPersianDigits(String(i + 1))}</span>
            <button type="button" onClick={() => set(rows.filter((_, j) => j !== i))} className="rounded-full p-1 hover:bg-muted" aria-label="حذف ردیف">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {cols.map((c) => (
              <div key={c.key} className={c.type === "date" || c.type === "text" ? "col-span-2 space-y-0.5 sm:col-span-1" : "space-y-0.5"}>
                <div className="text-[11px] text-muted-foreground">{c.label}</div>
                <CellInput col={c} value={r[c.key]} onChange={(v) => set(rows.map((x, j) => (j === i ? { ...x, [c.key]: v } : x)))} />
              </div>
            ))}
          </div>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="w-full border-dashed" onClick={() => onChange([...rows, {}])} disabled={rows.length >= 50}>
        <Plus className="h-4 w-4" /> افزودن ردیف
      </Button>
      {totals.length > 0 && (
        <p className="text-xs font-medium">جمع: {totals.map((t) => `${t.col.label} ${fa(t.sum)}`).join("، ")}</p>
      )}
    </div>
  );
}

function cellText(col: TableColumn, v: unknown): string {
  if (v === undefined || v === null || v === "") return "";
  if (col.type === "checkbox") return v === true ? "✓" : "";
  if (col.type === "date") return formatShamsiDate(String(v));
  if (col.type === "money" || col.type === "number") return fa(Number(v));
  return String(v);
}

export function TableView({ field, value }: { field: SectionField; value: unknown }) {
  const cols = field.columns ?? [];
  const rows = Array.isArray(value) ? (value as Row[]) : [];
  if (!rows.length) return null;
  const totals = columnTotals(cols, rows);
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-xs">
        <thead className="bg-muted/60">
          <tr>{cols.map((c) => <th key={c.key} className="whitespace-nowrap px-2 py-1.5 text-right font-medium">{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t">{cols.map((c) => <td key={c.key} className="whitespace-nowrap px-2 py-1.5">{cellText(c, r[c.key])}</td>)}</tr>
          ))}
          {totals.length > 0 && (
            <tr className="border-t bg-muted/30 font-bold">
              {cols.map((c) => <td key={c.key} className="px-2 py-1.5">{totals.find((t) => t.col.key === c.key) ? fa(totals.find((t) => t.col.key === c.key)!.sum) : ""}</td>)}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** HTML of a table for printing. */
export function tableHtml(field: SectionField, value: unknown, esc: (s: string) => string): string {
  const cols = field.columns ?? [];
  const rows = Array.isArray(value) ? (value as Row[]) : [];
  if (!rows.length) return "";
  const totals = columnTotals(cols, rows);
  return `<table class="t"><tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr>${rows
    .map((r) => `<tr>${cols.map((c) => `<td>${esc(cellText(c, r[c.key]))}</td>`).join("")}</tr>`)
    .join("")}${totals.length ? `<tr>${cols.map((c) => { const t = totals.find((x) => x.col.key === c.key); return `<td><b>${t ? fa(t.sum) : ""}</b></td>`; }).join("")}</tr>` : ""}</table>`;
}

// ── نقشهٔ صورت و بدن ──────────────────────────────────────────────────────────

const FACE_W = 200;
const FACE_H = 240;
const FACE = `<g fill="none" stroke="#9a7b7b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
<path d="M100 16 C56 16 38 54 40 100 C42 148 62 188 100 204 C138 188 158 148 160 100 C162 54 144 16 100 16Z" fill="#fdf6f3"/>
<path d="M41 92 C30 88 27 116 43 124"/><path d="M159 92 C170 88 173 116 157 124"/>
<path d="M60 82 C68 75 82 75 90 80"/><path d="M110 80 C118 75 132 75 140 82"/>
<path d="M63 97 C69 91 81 91 87 97 C81 102 69 102 63 97Z"/><circle cx="75" cy="96.5" r="2.4" fill="#9a7b7b"/>
<path d="M113 97 C119 91 131 91 137 97 C131 102 119 102 113 97Z"/><circle cx="125" cy="96.5" r="2.4" fill="#9a7b7b"/>
<path d="M98 102 L93 133 C96 138 104 138 107 133 L102 102"/><path d="M90 134 C93 139 97 139 100 138 C103 139 107 139 110 134"/>
<path d="M80 160 C88 153 95 155 100 156 C105 155 112 153 120 160 C112 169 88 169 80 160Z" fill="#f6dede"/><path d="M80 160 L120 160"/>
<path d="M66 128 C64 138 66 148 72 156"/><path d="M134 128 C136 138 134 148 128 156"/>
<path d="M78 198 L74 236"/><path d="M122 198 L126 236"/>
<path d="M58 44 C75 30 125 30 142 44" stroke-dasharray="3 4"/>
</g>`;

const BODY_W = 300;
const BODY_H = 330;
function figure(cx: number): string {
  const side: [number, number][] = [
    [-7, 44], [-34, 54], [-44, 112], [-51, 166], [-50, 180], [-41, 180], [-40, 164], [-33, 116], [-27, 80],
    [-23, 134], [-29, 166], [-25, 240], [-19, 304], [-22, 316], [-6, 316], [-6, 300], [-8, 240], [0, 182],
  ];
  const pts = [...side, ...[...side].reverse().slice(1).map(([dx, y]) => [-dx, y] as [number, number])];
  const d = pts.map(([dx, y], i) => `${i ? "L" : "M"}${cx + dx} ${y}`).join(" ");
  return `<path d="${d} Z" fill="#fdf6f3"/><circle cx="${cx}" cy="26" r="16" fill="#fdf6f3"/>`;
}
const BODY = `<g fill="none" stroke="#9a7b7b" stroke-width="1.6" stroke-linejoin="round">${figure(75)}${figure(225)}</g>
<g font-size="11" fill="#9a7b7b" text-anchor="middle" font-family="Vazirmatn,Tahoma,sans-serif"><text x="75" y="330">جلو</text><text x="225" y="330">پشت</text></g>`;

function mapBase(map: "face" | "body") {
  return map === "body" ? { w: BODY_W, h: BODY_H + 6, inner: BODY } : { w: FACE_W, h: FACE_H, inner: FACE };
}

function markerSvg(m: MapMark, i: number, w: number, h: number): string {
  const x = (m.x / 100) * w;
  const y = (m.y / 100) * h;
  return `<g><circle cx="${x}" cy="${y}" r="6.5" fill="#be185d" fill-opacity="0.85" stroke="#fff" stroke-width="1.2"/><text x="${x}" y="${y + 3}" font-size="8" fill="#fff" text-anchor="middle" font-family="Tahoma,sans-serif">${i + 1}</text></g>`;
}

/** SVG of the map with its marks, for printing. */
export function bodyMapSvg(map: "face" | "body", marks: MapMark[]): string {
  const b = mapBase(map);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.w} ${b.h}" width="${map === "body" ? 300 : 200}">${b.inner}${marks.map((m, i) => markerSvg(m, i, b.w, b.h)).join("")}</svg>`;
}

function MapImage({ map, marks, onPick }: { map: "face" | "body"; marks: MapMark[]; onPick?: (x: number, y: number) => void }) {
  const b = mapBase(map);
  return (
    <svg
      viewBox={`0 0 ${b.w} ${b.h}`}
      className={`mx-auto block w-full ${map === "body" ? "max-w-sm" : "max-w-[240px]"} ${onPick ? "cursor-crosshair" : ""}`}
      onClick={(e) => {
        if (!onPick) return;
        const r = e.currentTarget.getBoundingClientRect();
        onPick(Math.round(((e.clientX - r.left) / r.width) * 1000) / 10, Math.round(((e.clientY - r.top) / r.height) * 1000) / 10);
      }}
      dangerouslySetInnerHTML={{ __html: b.inner + marks.map((m, i) => markerSvg(m, i, b.w, b.h)).join("") }}
    />
  );
}

export function BodyMapInput({ field, value, onChange }: { field: SectionField; value: unknown; onChange: (v: unknown) => void }) {
  const marks = Array.isArray(value) ? (value as MapMark[]) : [];
  const set = (next: MapMark[]) => onChange(next.length ? next : null);
  return (
    <div className="space-y-2">
      <div className="rounded-xl border bg-white p-2">
        <MapImage map={field.map ?? "face"} marks={marks} onPick={(x, y) => marks.length < 60 && set([...marks, { x, y, note: "" }])} />
      </div>
      <p className="text-[11px] text-muted-foreground">روی تصویر بزنید تا نقطه اضافه شود؛ برای هر نقطه توضیح بنویسید (مثلاً «۲۰ واحد»).</p>
      {marks.map((m, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-pink-700 text-[11px] text-white">{toPersianDigits(String(i + 1))}</span>
          <Input className="h-9" value={m.note} maxLength={60} placeholder="توضیح نقطه" onChange={(e) => set(marks.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
          <button type="button" onClick={() => set(marks.filter((_, j) => j !== i))} className="shrink-0 rounded-full p-1 text-muted-foreground hover:bg-muted" aria-label="حذف نقطه">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function BodyMapView({ field, value }: { field: SectionField; value: unknown }) {
  const marks = Array.isArray(value) ? (value as MapMark[]) : [];
  if (!marks.length) return null;
  return (
    <div className="space-y-1">
      <div className="rounded-xl border bg-white p-2"><MapImage map={field.map ?? "face"} marks={marks} /></div>
      <ol className="space-y-0.5 text-xs">
        {marks.map((m, i) => <li key={i}>{toPersianDigits(String(i + 1))}. {m.note || "—"}</li>)}
      </ol>
    </div>
  );
}

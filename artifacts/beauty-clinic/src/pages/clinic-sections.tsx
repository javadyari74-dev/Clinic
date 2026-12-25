// ساخت بخش ویژه توسط مدیر مطب (فقط برای همین مطب): همان سازندهٔ مدیر سامانه، بدون انتخاب پلن و مطب.
import { useMemo } from "react";
import { Blocks } from "lucide-react";
import { customFetch } from "@workspace/api-client-react";
import { PageHeader } from "@/components/page-header";
import { SectionsTab, type AdminApi } from "./platform-admin-sections";

export default function ClinicSections() {
  const api = useMemo<AdminApi>(
    () => ({
      call: <T,>(path: string, init?: RequestInit) =>
        customFetch<T>(`/api/clinic-${path.replace(/^\//, "")}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } }),
    }),
    [],
  );
  return (
    <div className="space-y-4">
      <PageHeader title="ساخت بخش ویژه" icon={<Blocks />} description="فرم و فهرست دلخواه مطب خودتان را بسازید؛ مثل پرونده‌های خاص، فرم رضایت، کارها یا فروش" />
      <div className="min-h-[60vh]">
        <SectionsTab api={api} clinic />
      </div>
    </div>
  );
}

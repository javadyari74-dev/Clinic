import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";
import { randomUUID } from "node:crypto";

// رکوردهای «بخش‌های دلخواه» که مدیر سامانه می‌سازد (نسخهٔ آنلاین). تعریف بخش و
// فیلدهایش در رجیستری سامانه است؛ اینجا فقط مقدارها (data: JSON با کلید فیلد) نگه داشته می‌شود.
export const customRecordsTable = sqliteTable(
  "custom_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    uuid: text("uuid").notNull().unique().$defaultFn(() => randomUUID()),
    sectionKey: text("section_key").notNull(),
    patientId: integer("patient_id"),
    data: text("data").notNull().default("{}"),
    /** وضعیت در گردش کار بخش (کلید وضعیت) */
    status: text("status"),
    /** کارمند مسئول (staff.id) */
    assigneeId: integer("assignee_id"),
    createdBy: text("created_by"),
    createdAt: integer("created_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
    updatedAt: integer("updated_at").notNull().$defaultFn(() => Math.floor(Date.now() / 1000)),
  },
  (t) => [index("custom_records_section_idx").on(t.sectionKey, t.createdAt), index("custom_records_patient_idx").on(t.patientId), index("custom_records_status_idx").on(t.sectionKey, t.status)],
);

export type CustomRecord = typeof customRecordsTable.$inferSelect;

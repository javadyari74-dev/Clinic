import { eq } from "drizzle-orm";
import { db, servicesTable } from "@workspace/db";

/**
 * Payments need an appointment with a service. Sales that aren't a visit (a product, a package)
 * use a hidden (inactive) service of this name, made on first use.
 */
export async function hiddenService(name: string, category: string, description: string): Promise<{ id: number; name: string }> {
  const found = await db.select({ id: servicesTable.id, name: servicesTable.name }).from(servicesTable).where(eq(servicesTable.name, name)).get();
  if (found) return found;
  const [row] = await db.insert(servicesTable).values({ name, category, price: 0, isActive: false, description })
    .returning({ id: servicesTable.id, name: servicesTable.name });
  return row;
}

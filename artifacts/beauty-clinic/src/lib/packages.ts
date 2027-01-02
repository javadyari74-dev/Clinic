import { customFetch } from "@workspace/api-client-react";

export interface PackageDef {
  id: number;
  name: string;
  serviceId: number;
  serviceName: string | null;
  sessions: number;
  price: number;
  validDays: number | null;
  active: boolean;
  sold: number;
}

export interface PackageUse {
  id: number;
  usedAt: number;
  note: string | null;
  createdBy: string | null;
}

export interface PatientPackage {
  id: number;
  patientId: number;
  patientName: string;
  packageId: number | null;
  name: string;
  serviceName: string | null;
  sessions: number;
  used: number;
  remaining: number;
  price: number;
  paid: number;
  debt: number;
  purchasedAt: number;
  expiresAt: number | null;
  expired: boolean;
  active: boolean;
  uses: PackageUse[];
}

export const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const recordPackageSession = (id: number, note?: string) =>
  customFetch<{ used: number; remaining: number }>(`/api/patient-packages/${id}/use`, jsonInit("POST", { note }));

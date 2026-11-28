import type { DzLocation } from "./algeria.server";

// Formatting of COD orders for Algerian couriers (Latin names first, Arabic kept).

export interface FormatInput {
  name: string;
  phone: string; // normalized +213XXXXXXXXX
  address: string;
  note: string;
  clientToken: string;
  location: DzLocation;
}

/** +213550123456 -> 0550123456 */
export const localPhone = (e164: string) => "0" + e164.replace(/^\+213/, "");

/** +213550123456 -> 0550 12 34 56 */
export const displayPhone = (e164: string) =>
  localPhone(e164).replace(/^(\d{4})(\d{2})(\d{2})(\d{2})$/, "$1 $2 $3 $4");

export const wilayaLabel = (l: DzLocation) => `${l.wilayaCode} - ${l.wilayaFr} (${l.wilayaAr})`;
export const communeLabel = (l: DzLocation) => `${l.communeFr} (${l.communeAr})`;

export function splitName(full: string): { firstName?: string; lastName: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return { lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

export function formatShippingAddress(o: FormatInput, withProvinceCode: boolean) {
  const l = o.location;
  return {
    ...splitName(o.name),
    address1: o.address || l.communeFr,
    address2: `${l.communeAr}، ${l.wilayaAr}`,
    city: l.communeFr,
    ...(withProvinceCode ? { provinceCode: l.wilayaCode } : {}),
    countryCode: "DZ" as const,
    phone: o.phone,
  };
}

export function formatNote(o: FormatInput): string {
  const l = o.location;
  return [
    "COD - الدفع عند الاستلام",
    `Wilaya: ${wilayaLabel(l)}`,
    `Commune: ${communeLabel(l)}`,
    `Tel: ${displayPhone(o.phone)}`,
    `Adresse: ${o.address || "-"}`,
    ...(o.note ? [`Note client: ${o.note}`] : []),
  ].join("\n");
}

export function formatAttributes(o: FormatInput) {
  const l = o.location;
  return [
    { key: "Wilaya", value: wilayaLabel(l) },
    { key: "Commune", value: communeLabel(l) },
    { key: "Phone", value: displayPhone(o.phone) },
    { key: "wilaya_code", value: l.wilayaCode },
    { key: "clientToken", value: o.clientToken },
  ];
}

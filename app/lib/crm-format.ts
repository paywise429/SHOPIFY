// Link CRM payload formats. Deliveries store our canonical JSON (order.created /
// lead.abandoned); the merchant's chosen format is applied at send time, so a fixed
// mapping also applies to retries. Pure module: shared by server and admin UI.

export type CrmFormat = "default" | "mapping" | "sendibad" | "shopify";
export const CRM_FORMATS: { value: CrmFormat; label: string }[] = [
  { value: "default", label: "Default JSON" },
  { value: "mapping", label: "Custom field mapping" },
  { value: "sendibad", label: "Sendibad (Shopify order webhook URL)" },
  { value: "shopify", label: "Shopify order webhook (generic COD CRMs)" },
];

export type AddressMode = "commune_wilaya" | "commune_wilaya_ar" | "commune" | "wilaya" | "text";
export const ADDRESS_MODES: { value: AddressMode; label: string }[] = [
  { value: "commune_wilaya", label: "Commune, Wilaya (Bab Ezzouar, Alger)" },
  { value: "commune_wilaya_ar", label: "Arabic: البلدية، الولاية" },
  { value: "commune", label: "Commune only" },
  { value: "wilaya", label: "Wilaya only" },
  { value: "text", label: "Fixed text" },
];

/** Fields merchants can map, with the key pre-filled for a new mapping. */
export const MAPPABLE_FIELDS = [
  { key: "order_ref", label: "Order number (#1001)", def: "reference" },
  { key: "order_id", label: "Shopify order ID", def: "" },
  { key: "event", label: "Event (order.created / lead.abandoned)", def: "" },
  { key: "full_name", label: "Full name", def: "name" },
  { key: "phone", label: "Phone, local (0661234567)", def: "phone" },
  { key: "phone_intl", label: "Phone, international (+213661234567)", def: "" },
  { key: "wilaya_code", label: "Wilaya code (16)", def: "" },
  { key: "wilaya", label: "Wilaya name (Alger)", def: "wilaya" },
  { key: "wilaya_ar", label: "Wilaya name, Arabic", def: "" },
  { key: "commune", label: "Commune (Bab Ezzouar)", def: "commune" },
  { key: "commune_ar", label: "Commune, Arabic", def: "" },
  { key: "address", label: "Address (built from the fallback below)", def: "address" },
  { key: "delivery_type", label: "Delivery type (home / desk)", def: "delivery_type" },
  { key: "product_title", label: "Product title", def: "product" },
  { key: "variant", label: "Variant (M / Red)", def: "variant" },
  { key: "sku", label: "SKU", def: "" },
  { key: "quantity", label: "Quantity (number)", def: "quantity" },
  { key: "unit_price", label: "Unit price (number)", def: "" },
  { key: "shipping_price", label: "Shipping price (number)", def: "shipping_price" },
  { key: "total_price", label: "Total price (number)", def: "total" },
  { key: "currency", label: "Currency (DZD)", def: "" },
] as const;
export type FieldKey = (typeof MAPPABLE_FIELDS)[number]["key"];

export type CrmMapping = {
  fields: Partial<Record<FieldKey, string>>;
  address: AddressMode;
  addressText?: string;
  static?: Record<string, unknown>;
};

export const DEFAULT_MAPPING: CrmMapping = {
  fields: Object.fromEntries(MAPPABLE_FIELDS.filter((f) => f.def).map((f) => [f.key, f.def])),
  address: "commune_wilaya",
};

export function parseMapping(raw: string | null | undefined): CrmMapping {
  try {
    const m = raw ? (JSON.parse(raw) as CrmMapping) : null;
    if (m && typeof m === "object" && m.fields) return { ...DEFAULT_MAPPING, ...m };
  } catch {
    /* fall through */
  }
  return DEFAULT_MAPPING;
}

const KEY_RE = /^[A-Za-z_$][\w$-]{0,63}$/;
const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

/** Validates a dot path like "customer.name"; returns an error or null. */
export function checkPath(path: string): string | null {
  const parts = path.split(".");
  if (parts.length > 5) return "Too deeply nested (max 5 levels).";
  for (const p of parts) {
    if (!KEY_RE.test(p) || FORBIDDEN.has(p)) return `"${p}" is not a valid JSON key.`;
  }
  return null;
}

/** Errors for duplicate or overlapping targets (e.g. "customer" and "customer.name"). */
export function checkConflicts(paths: string[]): string | null {
  const sorted = [...paths].sort();
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i] === sorted[i + 1]) return `"${sorted[i]}" is used twice.`;
    if (sorted[i + 1]?.startsWith(sorted[i] + ".")) return `"${sorted[i]}" conflicts with "${sorted[i + 1]}".`;
  }
  return null;
}

function setPath(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split(".");
  let node = target;
  for (const p of parts.slice(0, -1)) {
    if (FORBIDDEN.has(p)) return;
    const next = node[p];
    if (!next || typeof next !== "object" || Array.isArray(next)) node[p] = {};
    node = node[p] as Record<string, unknown>;
  }
  const last = parts[parts.length - 1];
  if (!FORBIDDEN.has(last)) node[last] = value;
}

// ---- canonical payload -> flat values

type Canonical = {
  event?: string;
  order?: { id?: string; name?: string; total?: string | null; currency?: string };
  customer?: { name?: string; phone?: string; phone_local?: string };
  shipping?: {
    wilaya_code?: string;
    wilaya?: string;
    wilaya_ar?: string;
    commune?: string;
    commune_ar?: string;
    delivery_type?: string | null;
    delivery_price?: string | null;
  };
  created_at?: string;
  items?: {
    product_id?: string;
    variant_id?: string;
    product_title?: string;
    variant_title?: string | null;
    sku?: string | null;
    quantity?: number;
    unit_price?: string | null;
  }[];
  lead?: {
    name?: string | null;
    phone?: string;
    phone_local?: string;
    wilaya_code?: string | null;
    wilaya?: string | null;
    wilaya_ar?: string | null;
    commune?: string | null;
    commune_ar?: string | null;
    product_title?: string | null;
  };
};

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

function buildAddress(v: Partial<Record<FieldKey, unknown>>, m: CrmMapping): string {
  const join = (a: unknown, b: unknown, sep: string) => [a, b].filter((x) => x).join(sep);
  switch (m.address) {
    case "commune_wilaya_ar":
      return join(v.commune_ar, v.wilaya_ar, "، ");
    case "commune":
      return String(v.commune ?? "");
    case "wilaya":
      return String(v.wilaya ?? "");
    case "text":
      return m.addressText ?? "";
    default:
      return join(v.commune, v.wilaya, ", ");
  }
}

export function fieldValues(p: Canonical, m: CrmMapping): Partial<Record<FieldKey, unknown>> {
  const item = p.items?.[0];
  const l = p.lead;
  const s = p.shipping;
  const v: Partial<Record<FieldKey, unknown>> = {
    event: p.event,
    order_ref: p.order?.name,
    order_id: p.order?.id,
    full_name: p.customer?.name ?? l?.name ?? undefined,
    phone: p.customer?.phone_local ?? l?.phone_local,
    phone_intl: p.customer?.phone ?? l?.phone,
    wilaya_code: s?.wilaya_code ?? l?.wilaya_code ?? undefined,
    wilaya: s?.wilaya ?? l?.wilaya ?? undefined,
    wilaya_ar: s?.wilaya_ar ?? l?.wilaya_ar ?? undefined,
    commune: s?.commune ?? l?.commune ?? undefined,
    commune_ar: s?.commune_ar ?? l?.commune_ar ?? undefined,
    delivery_type: s?.delivery_type ?? undefined,
    product_title: item?.product_title ?? l?.product_title ?? undefined,
    variant: item?.variant_title ?? undefined,
    sku: item?.sku ?? undefined,
    quantity: item?.quantity,
    unit_price: num(item?.unit_price),
    shipping_price: p.order ? (num(s?.delivery_price) ?? 0) : undefined,
    total_price: num(p.order?.total),
    currency: p.order?.currency,
  };
  v.address = buildAddress(v, m) || undefined;
  return v;
}

export function applyMapping(p: Canonical, m: CrmMapping): Record<string, unknown> {
  const out: Record<string, unknown> = JSON.parse(JSON.stringify(m.static ?? {}));
  const values = fieldValues(p, m);
  for (const f of MAPPABLE_FIELDS) {
    const target = m.fields[f.key]?.trim();
    const value = values[f.key];
    if (target && value !== undefined && value !== null && value !== "" && !checkPath(target)) {
      setPath(out, target, value);
    }
  }
  return out;
}

const money2 = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v).toFixed(2) : "0.00");
/** "gid://shopify/Order/5123" -> 5123; null when absent or 0 (test payloads). */
const gidNumber = (gid: unknown) => {
  const n = Number(String(gid ?? "").split("/").pop());
  return Number.isFinite(n) && n > 0 ? n : null;
};
const DELIVERY_NAMES: Record<string, string> = { home: "Home", desk: "Stop Desk" };

/**
 * Standard Shopify order webhook JSON (orders/create shape) for CRMs that ingest
 * Shopify webhooks, e.g. Sendibad's /api/hooks/shopify/createdOrder/<token> URL.
 * Leads have no Shopify equivalent (returns null).
 */
export function shopifyOrderWebhook(p: Canonical, m: CrmMapping) {
  if (!p.order) return null;
  const v = fieldValues(p, m);
  const item = p.items?.[0];
  const currency = String(v.currency ?? "DZD");
  const fullName = String(v.full_name ?? "").trim();
  const [first, ...rest] = fullName.split(/\s+/);
  const firstName = first ?? "";
  const lastName = rest.join(" ");
  const quantity = Number(v.quantity ?? 1);
  const unit = money2(v.unit_price);
  const shipping = money2(v.shipping_price ?? 0);
  const subtotal = money2(Number(unit) * quantity);
  const delivery = v.delivery_type ? DELIVERY_NAMES[String(v.delivery_type)] ?? String(v.delivery_type) : "";
  const flags = ((p.order as { flags?: string[] }).flags ?? []).filter((f) => f !== "test");
  const phone = String(v.phone_intl ?? "");
  const address = {
    name: fullName,
    first_name: firstName,
    last_name: lastName,
    phone,
    address1: String(v.address ?? ""),
    address2: null,
    city: String(v.commune ?? ""),
    province: String(v.wilaya ?? ""),
    province_code: v.wilaya_code ? String(v.wilaya_code) : null,
    zip: null,
    country: "Algeria",
    country_code: "DZ",
  };
  return {
    id: gidNumber(v.order_id) ?? Date.now(),
    order_number: Number(String(v.order_ref ?? "").replace(/\D/g, "")) || null,
    name: v.order_ref ?? "",
    created_at: p.created_at ?? new Date().toISOString(),
    phone,
    email: null,
    currency,
    financial_status: "pending",
    gateway: "Cash on Delivery (COD)",
    payment_gateway_names: ["Cash on Delivery (COD)"],
    subtotal_price: subtotal,
    total_line_items_price: subtotal,
    total_price: money2(v.total_price),
    total_shipping_price_set: {
      shop_money: { amount: shipping, currency_code: currency },
      presentment_money: { amount: shipping, currency_code: currency },
    },
    note: [delivery && `Delivery: ${delivery}`, ...flags.map((f) => `Flag: ${f}`)].filter(Boolean).join("\n"),
    tags: ["COD", delivery, ...flags].filter(Boolean).join(", "),
    customer: { first_name: firstName, last_name: lastName, phone, email: null },
    shipping_address: address,
    billing_address: address,
    line_items: [
      {
        product_id: gidNumber(item?.product_id),
        variant_id: gidNumber(item?.variant_id),
        title: String(v.product_title ?? ""),
        variant_title: v.variant ? String(v.variant) : null,
        name: [v.product_title, v.variant].filter(Boolean).join(" - "),
        sku: v.sku ? String(v.sku) : "",
        quantity,
        price: unit,
      },
    ],
    shipping_lines: delivery ? [{ title: delivery, code: delivery, price: shipping }] : [],
  };
}

/** The body actually sent for a stored canonical payload, or null to skip this event. */
export function formatPayload(format: CrmFormat, mapping: CrmMapping, payload: unknown): unknown | null {
  const p = payload as Canonical;
  if (format === "mapping") return applyMapping(p, mapping);
  if (format === "sendibad" || format === "shopify") return shopifyOrderWebhook(p, mapping);
  return payload;
}

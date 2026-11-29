import type { DzLocation } from "./algeria.server";
import type { DeliveryType } from "./defaults";
import { localPhone } from "./order-format";

// Fixed, documented JSON shapes sent to external CRMs / APIs (snake_case, stable keys).

const money = (amount: string | number | null | undefined) => {
  const n = Number(amount);
  return amount == null || amount === "" || !Number.isFinite(n) ? null : n.toFixed(2);
};

export function orderCreatedPayload(o: {
  shop: string;
  orderId: string;
  orderName: string;
  totalAmount: string;
  currencyCode: string;
  flags: string[];
  name: string;
  phone: string;
  location: DzLocation;
  delivery?: { type: DeliveryType; price: number };
  productId: string;
  productTitle: string;
  variantId: string;
  variantTitle: string;
  size: string;
  color: string;
  quantity: number;
  unitPrice: string;
  sku?: string;
}) {
  const l = o.location;
  return {
    event: "order.created",
    created_at: new Date().toISOString(),
    shop: o.shop,
    order: {
      id: o.orderId,
      name: o.orderName,
      payment: "cod",
      total: money(o.totalAmount),
      currency: o.currencyCode,
      flags: o.flags,
    },
    customer: { name: o.name, phone: o.phone, phone_local: localPhone(o.phone) },
    shipping: {
      wilaya_code: l.wilayaCode,
      wilaya: l.wilayaFr,
      wilaya_ar: l.wilayaAr,
      commune: l.communeFr,
      commune_ar: l.communeAr,
      delivery_type: o.delivery?.type ?? null,
      delivery_price: o.delivery ? money(o.delivery.price) : null,
    },
    items: [
      {
        product_id: o.productId,
        product_title: o.productTitle,
        variant_id: o.variantId,
        variant_title: o.variantTitle === "Default Title" ? null : o.variantTitle,
        sku: o.sku || null,
        size: o.size || null,
        color: o.color || null,
        quantity: o.quantity,
        unit_price: money(o.unitPrice),
      },
    ],
  };
}

export function leadAbandonedPayload(
  lead: {
    id: string;
    shop: string;
    name: string | null;
    phone: string;
    productId: string | null;
    productTitle: string | null;
    variantId: string | null;
    commune: string | null;
    createdAt: Date;
  },
  location: { wilayaCode: string; wilayaFr: string; wilayaAr: string; communeFr?: string; communeAr?: string } | null,
) {
  return {
    event: "lead.abandoned",
    created_at: new Date().toISOString(),
    shop: lead.shop,
    lead: {
      id: lead.id,
      captured_at: lead.createdAt.toISOString(),
      name: lead.name,
      phone: lead.phone,
      phone_local: localPhone(lead.phone),
      wilaya_code: location?.wilayaCode ?? null,
      wilaya: location?.wilayaFr ?? null,
      wilaya_ar: location?.wilayaAr ?? null,
      commune: location?.communeFr ?? lead.commune,
      commune_ar: location?.communeAr ?? lead.commune,
      product_id: lead.productId,
      product_title: lead.productTitle,
      variant_id: lead.variantId,
    },
  };
}

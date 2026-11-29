import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import type { CodSubmission } from "../lib/cod-schema.server";
import { formatAttributes, formatNote, formatShippingAddress, type FormatInput } from "../lib/order-format";
import { DELIVERY_LABELS, type DeliveryType } from "../lib/defaults";

const VARIANT_QUERY = `#graphql
  query DzCodVariant($id: ID!) {
    productVariant(id: $id) {
      id
      title
      sku
      price
      availableForSale
      selectedOptions {
        name
        value
      }
      product {
        id
        title
      }
    }
    shop {
      currencyCode
    }
  }`;

const DRAFT_CREATE = `#graphql
  mutation DzCodDraftOrderCreate($input: DraftOrderInput!) {
    draftOrderCreate(input: $input) {
      draftOrder {
        id
      }
      userErrors {
        field
        message
      }
    }
  }`;

// paymentPending is deprecated in favour of payment terms but still supported;
// it is the simplest way to get a "Payment pending" COD order.
const DRAFT_COMPLETE = `#graphql
  mutation DzCodDraftOrderComplete($id: ID!) {
    draftOrderComplete(id: $id, paymentPending: true) {
      draftOrder {
        order {
          id
          name
          totalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }`;

interface UserError {
  field?: string[] | null;
  message: string;
}

export type CreateOrderResult =
  | {
      ok: true;
      orderId: string;
      orderName: string;
      productTitle: string;
      variantTitle: string;
      size: string;
      color: string;
      total: string;
      productId: string;
      variantId: string;
      unitPrice: string;
      sku: string;
      currencyCode: string;
      totalAmount: string;
      shipping: string;
    }
  | { ok: false; reason: "variant_unavailable" | "shopify_error"; error: string };

async function gql<T>(admin: AdminApiContext, query: string, variables: object): Promise<T> {
  const res = await admin.graphql(query, { variables });
  const body = (await res.json()) as { data?: T; errors?: unknown };
  if (!body.data) throw new Error(`GraphQL error: ${JSON.stringify(body.errors ?? "no data")}`);
  return body.data;
}

const formatMoney = ({ amount, currencyCode }: { amount: string; currencyCode: string }) =>
  `${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currencyCode}`;

const fmtErrors = (errors: UserError[]) =>
  errors.map((e) => `${(e.field ?? []).join(".")}: ${e.message}`).join("; ");

type Shipping = NonNullable<FormatInput["shipping"]>;

type Extras = { tags: string[]; noteLines: string[] };

function buildInput(
  s: CodSubmission & { shipping?: Shipping; size?: string; color?: string },
  variantGid: string,
  safeMode: boolean,
  extras: Extras,
) {
  const ship = s.shipping;
  return {
    lineItems: [{ variantId: variantGid, quantity: s.quantity }],
    // In safe mode (retry after userErrors) drop fields Shopify may reject.
    ...(safeMode ? {} : { phone: s.phone }),
    note: [...extras.noteLines, formatNote(s)].join("\n"),
    tags: [
      "COD",
      "dz-cod-form",
      `wilaya-${s.location.wilayaCode}`,
      ...(ship ? [ship.type === "home" ? "home-delivery" : "stop-desk"] : []),
      ...extras.tags,
    ],
    ...(ship
      ? {
          shippingLine: {
            title: `${DELIVERY_LABELS[ship.type].fr} - ${DELIVERY_LABELS[ship.type].ar}`,
            priceWithCurrency: { amount: ship.price.toFixed(2), currencyCode: ship.currencyCode },
          },
        }
      : {}),
    customAttributes: formatAttributes(s),
    shippingAddress: formatShippingAddress(s, !safeMode),
  };
}

type VariantData = {
  productVariant: {
    id: string;
    title: string;
    price: string;
    sku: string | null;
    availableForSale: boolean;
    selectedOptions: { name: string; value: string }[];
    product: { id: string; title: string };
  } | null;
  shop: { currencyCode: string };
};
type CreateData = {
  draftOrderCreate: { draftOrder: { id: string } | null; userErrors: UserError[] };
};
type CompleteData = {
  draftOrderComplete: {
    draftOrder: {
      order: {
        id: string;
        name: string;
        totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
      } | null;
    } | null;
    userErrors: UserError[];
  };
};

export async function createCodOrder(
  admin: AdminApiContext,
  submission: CodSubmission,
  opts: {
    /** Server-computed delivery price (whole currency units); omit when shipping is disabled. */
    delivery?: { type: DeliveryType; price: number };
    /** Lowercased option names treated as Size / Color. */
    optionNames: { size: string[]; color: string[] };
    /** Runs once the product is known; returns extra order tags / note lines (e.g. duplicate flags). */
    beforeCreate?: (productId: string) => Promise<Extras>;
  },
): Promise<CreateOrderResult> {
  const { delivery, optionNames } = opts;
  const variantGid = `gid://shopify/ProductVariant/${submission.variantId}`;
  const { productVariant: v, shop } = await gql<VariantData>(admin, VARIANT_QUERY, { id: variantGid });
  if (!v || !v.availableForSale) {
    return { ok: false, reason: "variant_unavailable", error: `Variant ${submission.variantId} unavailable` };
  }
  const pick = (names: string[]) =>
    v.selectedOptions.find((o) => names.includes(o.name.trim().toLowerCase()))?.value;
  const size = pick(optionNames.size);
  const color = pick(optionNames.color);
  const s = {
    ...submission,
    size,
    color,
    ...(delivery ? { shipping: { ...delivery, currencyCode: shop.currencyCode } } : {}),
  };

  const extras = opts.beforeCreate ? await opts.beforeCreate(v.product.id) : { tags: [], noteLines: [] };

  let created = await gql<CreateData>(admin, DRAFT_CREATE, {
    input: buildInput(s, variantGid, false, extras),
  });
  let errors = created.draftOrderCreate.userErrors;
  if (errors.length) {
    // Typically an unknown province code or a rejected phone: retry without them.
    // The wilaya stays visible in address2 and customAttributes.
    const firstErrors = fmtErrors(errors);
    created = await gql<CreateData>(admin, DRAFT_CREATE, { input: buildInput(s, variantGid, true, extras) });
    errors = created.draftOrderCreate.userErrors;
    if (errors.length) {
      return { ok: false, reason: "shopify_error", error: `${firstErrors} | retry: ${fmtErrors(errors)}` };
    }
  }
  const draftId = created.draftOrderCreate.draftOrder?.id;
  if (!draftId) return { ok: false, reason: "shopify_error", error: "No draft order returned" };

  const done = await gql<CompleteData>(admin, DRAFT_COMPLETE, { id: draftId });
  const order = done.draftOrderComplete.draftOrder?.order;
  if (done.draftOrderComplete.userErrors.length || !order) {
    return {
      ok: false,
      reason: "shopify_error",
      error: `draftOrderComplete: ${fmtErrors(done.draftOrderComplete.userErrors) || "no order"}`,
    };
  }
  return {
    ok: true,
    orderId: order.id,
    orderName: order.name,
    productTitle: v.product.title,
    variantTitle: v.title,
    size: size ?? "",
    color: color ?? "",
    total: formatMoney(order.totalPriceSet.shopMoney),
    productId: v.product.id,
    variantId: v.id,
    unitPrice: v.price,
    sku: v.sku ?? "",
    currencyCode: shop.currencyCode,
    totalAmount: order.totalPriceSet.shopMoney.amount,
    shipping: delivery ? formatMoney({ amount: String(delivery.price), currencyCode: shop.currencyCode }) : "",
  };
}

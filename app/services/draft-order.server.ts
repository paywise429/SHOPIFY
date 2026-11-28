import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import type { CodSubmission } from "../lib/cod-schema.server";

const VARIANT_QUERY = `#graphql
  query DzCodVariant($id: ID!) {
    productVariant(id: $id) {
      id
      title
      availableForSale
      product {
        title
      }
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
      total: string;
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

function splitName(full: string) {
  const parts = full.split(/\s+/);
  if (parts.length === 1) return { lastName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

function buildInput(s: CodSubmission, variantGid: string, safeMode: boolean) {
  const { location: loc } = s;
  const area = `${loc.communeAr}، ${loc.wilayaCode} - ${loc.wilayaAr}`;
  return {
    lineItems: [{ variantId: variantGid, quantity: s.quantity }],
    // In safe mode (retry after userErrors) drop fields Shopify may reject.
    ...(safeMode ? {} : { phone: s.phone }),
    note: s.note || undefined,
    tags: ["COD", "dz-cod-form"],
    customAttributes: [
      { key: "wilaya", value: `${loc.wilayaCode} - ${loc.wilayaAr} (${loc.wilayaFr})` },
      { key: "commune", value: `${loc.communeAr} (${loc.communeFr})` },
      { key: "phone", value: s.phone },
      { key: "clientToken", value: s.clientToken },
    ],
    shippingAddress: {
      ...splitName(s.name),
      address1: s.address || loc.communeAr,
      address2: area,
      city: loc.communeAr,
      ...(safeMode ? {} : { provinceCode: loc.wilayaCode }),
      countryCode: "DZ",
      phone: s.phone,
    },
  };
}

type VariantData = {
  productVariant: {
    id: string;
    title: string;
    availableForSale: boolean;
    product: { title: string };
  } | null;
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
  s: CodSubmission,
): Promise<CreateOrderResult> {
  const variantGid = `gid://shopify/ProductVariant/${s.variantId}`;
  const { productVariant: v } = await gql<VariantData>(admin, VARIANT_QUERY, { id: variantGid });
  if (!v || !v.availableForSale) {
    return { ok: false, reason: "variant_unavailable", error: `Variant ${s.variantId} unavailable` };
  }

  let created = await gql<CreateData>(admin, DRAFT_CREATE, {
    input: buildInput(s, variantGid, false),
  });
  let errors = created.draftOrderCreate.userErrors;
  if (errors.length) {
    // Typically an unknown province code or a rejected phone: retry without them.
    // The wilaya stays visible in address2 and customAttributes.
    const firstErrors = fmtErrors(errors);
    created = await gql<CreateData>(admin, DRAFT_CREATE, { input: buildInput(s, variantGid, true) });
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
    total: formatMoney(order.totalPriceSet.shopMoney),
  };
}

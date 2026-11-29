import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

// Storefront: GET /apps/cod-form/ping. Verifies the App Proxy signature.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.public.appProxy(request);
  // Visible in `shopify app dev` logs: proves Shopify routed the proxy here.
  console.info(`[cod-form] proxy ping reached app (shop: ${session?.shop ?? "no session"})`);
  return Response.json({ ok: true, installed: Boolean(session) });
};

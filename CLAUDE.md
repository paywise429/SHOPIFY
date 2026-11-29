# PROJECT: DZ COD Form — Shopify app (Algeria Cash-on-Delivery order form)

## Goal
Replace the product page's Add-to-cart/Buy-now with a COD order form for Algeria.
Submitted orders must: (1) be created in Shopify Orders, (2) be pushed to the merchant's Telegram bot, (3) optionally be POSTed to any external CRM via a configurable HTTP endpoint.
Direction: NO internal CRM in this app; external forwarding only (webhooks/integrations). Priority is a fast, clean, high-converting COD form.
Currently a custom app for ONE store, but build it MULTI-TENANT (all settings keyed by shop domain) so it can be sold later.

## Rules for you (Claude Code)
- Work ONLY on the phase I name. Finish it, run typecheck/lint, tell me how to test, then STOP.
- Use the Shopify Dev MCP to verify GraphQL mutations/types and current API version before writing them. Do not guess API shapes.
- Use the official scaffold already in this repo (don't re-scaffold). Keep TypeScript strict. Keep dependencies minimal.
- No secrets in client code. No console.log of tokens. Short, focused files. Don't write long explanations; summarize changes in <10 lines.
- All merchant-facing admin UI: Polaris, Arabic-friendly labels in English is OK (merchant UI can be English). Storefront form UI: Arabic, RTL.

## Stack
Shopify CLI official app template (React Router/Remix as scaffolded), Prisma (SQLite in dev, PostgreSQL in prod — keep schema compatible), Theme App Extension (vanilla JS + CSS, no framework, no build step), App Proxy for storefront→backend.

## Data model (Prisma)
- Setting: shop (unique), telegramEnabled, telegramTokenEnc, telegramChatId, telegramTemplate, crmEnabled, crmUrl, crmMethod, crmHeadersEnc (JSON, encrypted), crmPayloadTemplate (JSON string with {{placeholders}}), hideBuyButton(bool), buttonText, createdAt/updatedAt.
- OrderLog: id, shop, clientToken (unique, idempotency), shopifyOrderId, shopifyOrderName, payload (JSON), shopifyStatus, telegramStatus, crmStatus (pending|ok|failed|skipped), lastError, attempts, createdAt.
- Encrypt secrets with AES-256-GCM using env ENCRYPTION_KEY (32 bytes base64). Never return decrypted secrets to the UI (show masked, allow overwrite).

## PHASE 1 — Form + Shopify order
1. Theme App Extension block "DZ COD Form" (target: section, templates: ["product"]):
   - Fields: full name (required), phone (required), wilaya (select, required), commune (select, required, filtered by wilaya), quantity (stepper, min 1), address details (optional), note (optional), honeypot hidden field.
   - Block's own variant selector built from product JSON (options → resolves variant id, price, availability). Works without a variant selector if only default variant. Do not depend on theme JS.
   - Show product price × quantity (+ shipping line later) live. Currency from Shopify.
   - Algerian phone validation: accept 05/06/07 + 8 digits, or +213/00213 forms; normalize to +213XXXXXXXXX. Inline Arabic error messages.
   - Block settings in theme editor: button text, primary color, hide native buy buttons (checkbox; when on, inject CSS hiding `form[action*="/cart/add"] [type=submit]`, `.shopify-payment-button`, `.product-form__buttons` and common equivalents; selectors editable via a text setting).
   - RTL, mobile-first, accessible, small CSS scoped with a unique prefix (.dzcod-). Disable submit button while sending; generate a client UUID per form render as idempotency token.
   - Success: inline success message (and optional redirect URL setting). Failure: keep entered data, show retry message.
2. Algeria data: file `extensions/cod-form/assets/algeria.json`, compact format: [{"c":"16","n":"الجزائر","f":"Alger","m":[["الجزائر الوسطى","Alger Centre"], ...]}]. Must contain all 58 wilayas and their communes (~1541). Do NOT write it from memory: download an open dataset (e.g. search GitHub: dzcode-io/leblad or similar), write a Node script `scripts/build-algeria-data.mjs` to convert it, then VALIDATE counts (58 wilayas, every wilaya has ≥1 commune, no duplicate/empty names) and report the numbers to me. Load the file lazily on first interaction via `{{ 'algeria.json' | asset_url }}`.
3. App Proxy route `/proxy/submit` (POST): verify the App Proxy signature using the template's authenticate helper for app proxy; parse JSON; validate server-side again (zod); reject honeypot hits silently with 200; rate limit per IP + shop (e.g. 5/10min, DB or in-memory map); idempotency via clientToken (return the previous result if duplicate).
4. Create the order with Admin GraphQL: `draftOrderCreate` (lineItems with variantId+quantity, phone, shippingAddress {firstName/lastName from name, address1 = details or commune, address2, city = commune, province = wilaya name, countryCode DZ, phone}, tags ["COD","dz-cod-form"], note, customAttributes for wilaya/commune/clientToken) then `draftOrderComplete(paymentPending: true)`. Handle: invalid province code (fall back to putting the wilaya in address2/customAttributes), unavailable variant, GraphQL userErrors. Save OrderLog.
5. Also add `/proxy/ping` returning {ok:true}.
6. shopify.app.toml: scopes read_products,write_orders,write_draft_orders; configure [app_proxy] subpath "cod-form", prefix "apps". Tell me if `shopify app deploy` is needed.
Acceptance: submitting from a product page creates an order tagged COD, payment pending, correct name/phone/wilaya/commune/variant/quantity, visible in Admin → Orders.

## PHASE 2 — Settings page + Telegram + hide buy button
- Admin route "Settings" (Polaris) with Telegram section: token, chat id, enable toggle, message template with placeholders ({{order_name}}, {{name}}, {{phone}}, {{wilaya}}, {{commune}}, {{product}}, {{variant}}, {{quantity}}, {{total}}, {{note}}), "Send test message" button, saved-state feedback.
- Telegram service: POST https://api.telegram.org/bot<token>/sendMessage with parse_mode HTML and proper HTML escaping of all user input. Non-blocking: order creation must never fail because of Telegram. Update telegramStatus in OrderLog.
- Form section: hideBuyButton default, button text. Expose to the storefront via app-owned metafields or block settings (choose the simplest that works; explain in 2 lines).
Acceptance: order arrives in my Telegram chat within seconds; wrong token shows a clear error in the test button.

## PHASE 3 — External order forwarding (webhook) + delivery log + retry
(No internal CRM: the app only forwards orders to the merchant's external CRM/tools; the log page only shows delivery status.)
- Settings CRM section: URL, method (POST/PUT), headers (key/value list, encrypted), payload JSON template with placeholders, enable toggle, "Send test" button showing status code + response snippet.
- CRM sender: timeout 10s, non-blocking, 3 attempts with exponential backoff, state persisted in DB so retries survive restarts (simple DB-backed job loop, no Redis). SSRF protection: only https URLs, block private/loopback IPs.
- "Orders log" page: table of last 50 OrderLog rows with Shopify/Telegram/CRM status badges, error text, and a "Retry" button for failed integrations.
Acceptance: test webhook receives the payload; failed CRM shows red status and Retry works.

## PHASE 4 (later, ask before starting)
Shipping price per wilaya (home/office), abandoned form leads, advanced anti-spam (captcha/blocklist), Shopify mandatory webhooks (app/uninstalled, customers/data_request, customers/redact, shop/redact) for App Store readiness.

## Definition of done per phase
Typecheck passes, app runs with `shopify app dev`, manual test steps listed, no secrets committed (.env in .gitignore), short summary of files changed.

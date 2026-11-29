// Google Sheets integration: Apps Script source shown to the merchant, plus row builders.
// Shared by the admin page (client) and the server; contains no secrets by itself.

export const SHEETS_URL_RE =
  /^https:\/\/script\.google\.com\/(?:a\/macros\/[a-z0-9.-]+|macros)\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;

export const ORDER_HEADERS = [
  "Date",
  "Order Number",
  "Full Name",
  "Phone",
  "Wilaya",
  "Commune",
  "Delivery Type",
  "Product",
  "Variant",
  "Quantity",
  "Shipping Cost",
  "Total Price (DZD)",
  "Status / Tags",
] as const;

export const LEAD_HEADERS = ["Date", "Full Name", "Phone", "Wilaya", "Commune", "Product", "Status"] as const;

export type SheetCell = string | number;

/** Apps Script for the merchant's spreadsheet. `token` must match the one stored by the app. */
export function buildAppsScript(token: string): string {
  return `// DZ COD Form → Google Sheets (v1)
// Paste into Extensions → Apps Script, then Deploy → New deployment → Web app
// (Execute as: Me, Who has access: Anyone). After editing, deploy a NEW VERSION.

const TOKEN = ${JSON.stringify(token)};
const HEADERS = {
  Orders: ${JSON.stringify(ORDER_HEADERS)},
  Leads: ${JSON.stringify(LEAD_HEADERS)},
};

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (body.token !== TOKEN) return json_({ ok: false, error: "bad_token" });
    const tab = body.type === "lead" ? "Leads" : "Orders";
    const row = Array.isArray(body.row) ? body.row : [];
    if (!row.length) return json_({ ok: false, error: "empty_row" });

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      // Retries carry the same id: never write the same row twice.
      const cache = CacheService.getScriptCache();
      if (body.id && cache.get("dz:" + body.id)) return json_({ ok: true, duplicate: true });

      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sheet = ss.getSheetByName(tab) || ss.insertSheet(tab);
      if (sheet.getLastRow() === 0) {
        sheet.appendRow(HEADERS[tab]);
        sheet.getRange(1, 1, 1, HEADERS[tab].length).setFontWeight("bold");
        sheet.setFrozenRows(1);
      }
      // Text cells get a leading apostrophe: keeps 0661… phones intact and blocks formulas.
      const values = row.map(function (v, i) {
        if (i === 0 && typeof v === "string") return new Date(v);
        return typeof v === "string" ? "'" + v : v;
      });
      sheet.appendRow(values);
      if (body.id) cache.put("dz:" + body.id, "1", 21600);
      return json_({ ok: true });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function doGet() {
  return json_({ ok: true, app: "dz-cod-form" });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
`;
}

const DELIVERY = { home: "Home", desk: "Stop Desk" } as const;

export function orderRow(o: {
  date: Date;
  orderName: string;
  name: string;
  phoneLocal: string;
  wilaya: string;
  commune: string;
  delivery?: { type: "home" | "desk"; price: number };
  product: string;
  variant: string;
  quantity: number;
  total: number;
  tags: string[];
}): SheetCell[] {
  return [
    o.date.toISOString(),
    o.orderName,
    o.name,
    o.phoneLocal,
    o.wilaya,
    o.commune,
    o.delivery ? DELIVERY[o.delivery.type] : "",
    o.product,
    o.variant === "Default Title" ? "" : o.variant,
    o.quantity,
    o.delivery ? o.delivery.price : 0,
    o.total,
    o.tags.join(", "),
  ];
}

export function leadRow(l: {
  date: Date;
  name: string;
  phoneLocal: string;
  wilaya: string;
  commune: string;
  product: string;
}): SheetCell[] {
  return [l.date.toISOString(), l.name, l.phoneLocal, l.wilaya, l.commune, l.product, "Abandoned"];
}

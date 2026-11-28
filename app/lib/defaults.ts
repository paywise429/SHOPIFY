// Constants shared by server code and the admin UI (no secrets here).
export const DEFAULT_BUTTON_TEXT = "تأكيد الطلب";

export const TELEGRAM_PLACEHOLDERS = [
  "order_name", "name", "phone", "wilaya", "commune",
  "product", "variant", "quantity", "delivery", "shipping", "total", "note",
] as const;

export type DeliveryType = "home" | "desk";
export const DELIVERY_LABELS: Record<DeliveryType, { ar: string; fr: string }> = {
  home: { ar: "توصيل للمنزل", fr: "Livraison à domicile" },
  desk: { ar: "التوصيل للمكتب", fr: "Stop desk" },
};

export const DEFAULT_TELEGRAM_TEMPLATE = [
  "🛒 <b>طلب جديد {{order_name}}</b>",
  "👤 {{name}}",
  "📞 {{phone}}",
  "📍 {{wilaya}} - {{commune}}",
  "📦 {{product}} ({{variant}}) × {{quantity}}",
  "🚚 {{delivery}} {{shipping}}",
  "💰 {{total}}",
  "📝 {{note}}",
].join("\n");

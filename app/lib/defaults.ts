// Constants shared by server code and the admin UI (no secrets here).
export const DEFAULT_BUTTON_TEXT = "تأكيد الطلب";

export const TELEGRAM_PLACEHOLDERS = [
  "order_name", "name", "phone", "wilaya", "commune",
  "product", "variant", "quantity", "total", "note",
] as const;

export const DEFAULT_TELEGRAM_TEMPLATE = [
  "🛒 <b>طلب جديد {{order_name}}</b>",
  "👤 {{name}}",
  "📞 {{phone}}",
  "📍 {{wilaya}} - {{commune}}",
  "📦 {{product}} ({{variant}}) × {{quantity}}",
  "💰 {{total}}",
  "📝 {{note}}",
].join("\n");

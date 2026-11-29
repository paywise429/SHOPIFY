// Constants shared by server code and the admin UI (no secrets here).
export const DEFAULT_BUTTON_TEXT = "تأكيد الطلب";

export const TELEGRAM_PLACEHOLDERS = [
  "order_name", "name", "phone", "wilaya", "commune",
  "product", "variant", "size", "color", "quantity", "delivery", "shipping", "total", "warning",
] as const;

export type DeliveryMode = DeliveryType | "both";
export const DELIVERY_MODES: DeliveryMode[] = ["both", "home", "desk"];

// Product option names treated as Size / Color (compared lowercased).
// Keep in sync with the fallbacks in extensions/cod-form/blocks/cod-form.liquid.
export const DEFAULT_SIZE_NAMES = ["size", "taille", "pointure", "مقاس", "المقاس", "المقاسات"];
export const DEFAULT_COLOR_NAMES = ["color", "colour", "couleur", "لون", "اللون", "الألوان"];

/** "Size, Taille، المقاس" -> ["size","taille","المقاس"] */
export const parseNames = (raw: string | null | undefined, fallback: string[]) => {
  const list = (raw ?? "").split(/[,،]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : fallback;
};

export type DeliveryType = "home" | "desk";
export const DELIVERY_LABELS: Record<DeliveryType, { ar: string; fr: string }> = {
  home: { ar: "توصيل للمنزل", fr: "Livraison à domicile" },
  desk: { ar: "التوصيل للمكتب", fr: "Stop desk" },
};

export const DEFAULT_TELEGRAM_TEMPLATE = [
  "🛒 <b>طلب جديد {{order_name}}</b> {{warning}}",
  "👤 {{name}}",
  "📞 {{phone}}",
  "📍 {{wilaya}} - {{commune}}",
  "📦 {{product}} × {{quantity}}",
  "📏 {{size}}  🎨 {{color}}",
  "🚚 {{delivery}} {{shipping}}",
  "💰 {{total}}",
].join("\n");

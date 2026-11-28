import { z } from "zod";
import { normalizeDzPhone } from "./phone";
import { findLocation } from "./algeria.server";

const digits = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,20}$/.test(v), "invalid");

export const codSubmissionSchema = z
  .object({
    clientToken: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
    variantId: digits,
    quantity: z.coerce.number().int().min(1).max(99),
    name: z.string().trim().min(2).max(100),
    phone: z.string().max(30),
    wilaya: z.string().regex(/^\d{2}$/),
    commune: z.string().trim().min(1).max(100),
    delivery: z.enum(["home", "desk"]).optional().default("home"),
    /** ms between form render and submit (anti-bot timing); absent on old cached scripts. */
    t: z.coerce.number().int().min(0).optional(),
    /** Cloudflare Turnstile token, when enabled. */
    turnstile: z.string().max(4096).optional(),
  })
  .transform((v, ctx) => {
    const phone = normalizeDzPhone(v.phone);
    if (!phone) ctx.addIssue({ code: "custom", path: ["phone"], message: "invalid" });
    const location = findLocation(v.wilaya, v.commune);
    if (!location) {
      ctx.addIssue({ code: "custom", path: ["commune"], message: "invalid" });
    }
    if (!phone || !location) return z.NEVER;
    return { ...v, phone, location };
  });

export type CodSubmission = z.output<typeof codSubmissionSchema>;

/** Arabic messages for the storefront, keyed by form field. */
export const FIELD_ERRORS: Record<string, string> = {
  name: "يرجى إدخال الاسم الكامل",
  phone: "رقم الهاتف غير صحيح. مثال: 0550123456",
  wilaya: "يرجى اختيار الولاية",
  commune: "يرجى اختيار البلدية",
  quantity: "الكمية غير صحيحة",
  variantId: "هذا الخيار غير متوفر حالياً",
  delivery: "طريقة التوصيل هذه غير متاحة لهذه الولاية",
  captcha: "يرجى إكمال التحقق ثم إعادة المحاولة.",
};

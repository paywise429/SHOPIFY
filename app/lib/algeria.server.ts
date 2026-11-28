import raw from "../../extensions/cod-form/assets/algeria.json";

interface Wilaya {
  c: string;
  n: string;
  f: string;
  m: [string, string][];
}

export type DzLocation = {
  wilayaCode: string;
  wilayaAr: string;
  wilayaFr: string;
  communeAr: string;
  communeFr: string;
};

const byCode = new Map((raw as Wilaya[]).map((w) => [w.c, w]));

/** Resolves a wilaya code + commune (Arabic or Latin name) against the dataset. */
export function findLocation(code: string, commune: string): DzLocation | null {
  const w = byCode.get(code);
  if (!w) return null;
  const c = w.m.find(([ar, fr]) => ar === commune || fr === commune);
  if (!c) return null;
  return {
    wilayaCode: w.c,
    wilayaAr: w.n,
    wilayaFr: w.f,
    communeAr: c[0],
    communeFr: c[1],
  };
}

/** All 58 wilayas, ordered by code (for admin screens). */
export const listWilayas = () =>
  (raw as Wilaya[]).map((w) => ({ code: w.c, ar: w.n, fr: w.f }));

/** Wilaya names by code (no commune needed). */
export function findWilaya(code: string) {
  const w = byCode.get(code);
  return w ? { wilayaCode: w.c, wilayaFr: w.f, wilayaAr: w.n } : null;
}

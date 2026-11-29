// Accepts 05/06/07 + 8 digits, or +213 / 00213 forms (optional leading 0).
// Returns the normalized +213XXXXXXXXX form, or null when invalid.
export function normalizeDzPhone(raw: string): string | null {
  const s = raw.replace(/[\s\-.()]/g, "");
  const m =
    s.match(/^(?:\+213|00213)0?([567]\d{8})$/) ?? s.match(/^0([567]\d{8})$/);
  return m ? `+213${m[1]}` : null;
}

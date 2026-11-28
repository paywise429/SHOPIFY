(() => {
"use strict";
// Abandoned-form capture: once the phone is valid, send the partial form as a lead.
// Debounced; also flushed when the page is hidden. Never sent after a successful order.

const norm = (raw) => {
  const s = String(raw || "").replace(/[\s\-.()]/g, "");
  const m = s.match(/^(?:\+213|00213)0?([567]\d{8})$/) || s.match(/^0([567]\d{8})$/);
  return m ? "+213" + m[1] : null;
};
const roots = new Map();

const send = (root) => {
  const st = roots.get(root);
  const form = root.querySelector("[data-dzcod-form]");
  if (!st || !form || form.hidden || !root.dataset.dzcodToken) return;
  const val = (n) => (form.elements.namedItem(n) || {}).value || "";
  const phone = norm(val("phone"));
  if (!phone) return;
  const body = JSON.stringify({
    clientToken: root.dataset.dzcodToken,
    phone,
    name: val("name").trim(),
    wilaya: val("wilaya"),
    commune: val("commune"),
    productId: st.cfg.productId,
    productTitle: st.cfg.productTitle,
    variantId: st.variant ? st.variant.id : st.cfg.selectedVariantId,
    website: val("website"),
  });
  if (body === st.last) return;
  st.last = body;
  fetch(st.cfg.leadEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
};

const init = () => {
  document.querySelectorAll("[data-dzcod]").forEach((root) => {
    if (roots.has(root)) return;
    const cfgEl = root.querySelector("[data-dzcod-config]");
    const form = root.querySelector("[data-dzcod-form]");
    if (!cfgEl || !form) return;
    const st = { cfg: JSON.parse(cfgEl.textContent), variant: null, last: "", timer: 0 };
    roots.set(root, st);
    const later = () => {
      clearTimeout(st.timer);
      st.timer = setTimeout(() => send(root), 1500);
    };
    form.addEventListener("input", later);
    form.addEventListener("change", later);
    form.addEventListener("submit", () => clearTimeout(st.timer));
  });
};

document.addEventListener("dzcod:variant", (e) => {
  const st = roots.get(e.target);
  if (st && e.detail) st.variant = e.detail.variant;
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") roots.forEach((st, root) => { clearTimeout(st.timer); send(root); });
});
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
document.addEventListener("shopify:section:load", init);
})();

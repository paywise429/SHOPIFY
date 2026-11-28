(() => {
"use strict";
const FIELDS = ["name", "phone", "wilaya", "commune"];
let dataPromise = null;
const loadData = (url) =>
  dataPromise ||
  (dataPromise = fetch(url, { credentials: "omit" })
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .catch((e) => { dataPromise = null; throw e; }));

const uuid = () => {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const r = () => Math.random().toString(36).slice(2, 10);
  return "t" + Date.now().toString(36) + r() + r() + r();
};

const normalizePhone = (raw) => {
  const s = String(raw || "").replace(/[\s\-.()]/g, "");
  const m = s.match(/^(?:\+213|00213)0?([567]\d{8})$/) || s.match(/^0([567]\d{8})$/);
  return m ? "+213" + m[1] : null;
};

function init(root) {
  const $ = (s) => root.querySelector(s);
  const cfgEl = $("[data-dzcod-config]");
  const form = $("[data-dzcod-form]");
  if (!cfgEl || !form || root.dataset.dzcodReady) return;
  root.dataset.dzcodReady = "1";
  const cfg = JSON.parse(cfgEl.textContent);
  const MSG = cfg.msg;
  const f = (n) => form.elements.namedItem(n);
  const token = uuid();
  root.dataset.dzcodToken = token;
  const t0 = Date.now();
  const ts = $(".cf-turnstile");
  if (ts && !window.turnstile) {
    const sc = document.createElement("script");
    sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    document.head.append(sc);
  }
  const variants = cfg.variants || [];
  const wilayaSel = f("wilaya");
  const communeSel = f("commune");
  const qtyEl = f("quantity");
  const total = $("[data-dzcod-total]");
  const status = $("[data-dzcod-status]");
  const submit = $("[data-dzcod-submit]");
  const success = $("[data-dzcod-success]");
  const varBox = $("[data-dzcod-variants]");
  const ship = cfg.shipping && cfg.shipping.e ? cfg.shipping : null;
  const shipBox = $("[data-dzcod-delivery]");
  const shipEl = $("[data-dzcod-ship]");
  const radio = (t) => form.querySelector('[name=delivery][value="' + t + '"]');
  const rate = (t) => {
    const v = ship && (ship[t[0]] || {})[wilayaSel.value];
    return v == null ? null : v;
  };
  const modes = ship ? (ship.m === "home" || ship.m === "desk" ? [ship.m] : ["home", "desk"]) : [];
  if (ship) {
    shipBox.hidden = $("[data-dzcod-ship-row]").hidden = false;
    ["home", "desk"].forEach((t) => {
      if (!modes.includes(t)) radio(t).closest("label").hidden = radio(t).disabled = true;
    });
  }
  let wilayas = null;
  let variant = variants.find((v) => v.id === cfg.selectedVariantId) || variants[0] || null;

  const fmt = new Intl.NumberFormat("ar-DZ", { style: "currency", currency: cfg.currency || "DZD" });

  const setError = (name, msg) => {
    const p = $('[data-dzcod-error="' + name + '"]');
    const input = f(name);
    if (p) p.textContent = msg || "";
    if (input && input.setAttribute) input.setAttribute("aria-invalid", String(!!msg));
  };

  const qty = () => {
    const n = parseInt(qtyEl.value, 10);
    return isNaN(n) || n < 1 ? 1 : Math.min(n, 99);
  };

  const render = () => {
    let fee = 0;
    let noShip = false;
    if (ship) {
      const w = wilayaSel.value;
      modes.forEach((t) => {
        const r = rate(t);
        radio(t).disabled = !!w && r == null;
        $('[data-dzcod-price="' + t + '"]').textContent = !w ? "" : r == null ? MSG.na : fmt.format(r);
      });
      let sel = form.querySelector("[name=delivery]:checked");
      if (!sel || sel.disabled) {
        sel = modes.map(radio).find((e) => !e.disabled) || null;
        if (sel) sel.checked = true;
      }
      const r = w && sel ? rate(sel.value) : null;
      noShip = !!w && r == null;
      fee = r || 0;
      shipEl.textContent = !w ? MSG.pickWilaya : r == null ? MSG.na : fmt.format(r);
    }
    total.textContent = fmt.format(((variant ? variant.price : 0) * qty()) / 100 + fee);
    const soldOut = !!variant && !variant.available;
    status.textContent = !variant ? MSG.variant : noShip ? MSG.noShip : soldOut ? MSG.soldOut : "";
    status.classList.toggle("dzcod__status--warn", soldOut && !noShip);
    submit.disabled = !variant || noShip;
  };

  const emit = (init) =>
    root.dispatchEvent(new CustomEvent("dzcod:variant", { bubbles: true, detail: { variant, init } }));
  if (varBox) {
    const ins = [...varBox.querySelectorAll("input[data-i]")];
    ins.forEach((x) => { x.checked = !!variant && variant.options[x.dataset.i] === x.value; });
    varBox.addEventListener("change", () => {
      const ch = {};
      ins.forEach((x) => { if (x.checked) ch[x.dataset.i] = x.value; });
      variant = variants.find((v) => v.options.every((o, i) => ch[i] === o)) || null;
      render();
      emit(false);
    });
  }
  setTimeout(() => emit(true));

  form.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dzcod-qty]");
    if (!btn) return;
    qtyEl.value = Math.max(1, Math.min(99, qty() + +btn.dataset.dzcodQty));
    render();
  });
  qtyEl.addEventListener("input", render);
  if (shipBox) shipBox.addEventListener("change", render);
  qtyEl.addEventListener("blur", () => { qtyEl.value = qty(); render(); });

  const ensureData = () => {
    if (wilayas) return Promise.resolve(wilayas);
    const first = wilayaSel.options[0];
    first.textContent = MSG.loading;
    return loadData(cfg.dataUrl).then(
      (data) => {
        first.textContent = MSG.pick;
        if (!wilayas) {
          wilayas = data;
          data.forEach((w) => wilayaSel.appendChild(new Option(w.c + " - " + w.n, w.c)));
        }
        return wilayas;
      },
      (err) => {
        first.textContent = MSG.pick;
        setError("wilaya", MSG.dataError);
        throw err;
      },
    );
  };
  ["focusin", "pointerdown", "touchstart"].forEach((ev) =>
    form.addEventListener(ev, () => ensureData().catch(() => {}), { once: true, passive: true }),
  );

  wilayaSel.addEventListener("change", () => {
    const w = (wilayas || []).find((x) => x.c === wilayaSel.value);
    communeSel.length = 1;
    communeSel.disabled = !w;
    if (w) w.m.forEach((c) => communeSel.appendChild(new Option(c[0], c[0])));
    setError("wilaya", "");
    render();
  });

  form.addEventListener("input", (e) => { if (e.target.name) setError(e.target.name, ""); });

  const showErrors = (errors) => {
    FIELDS.concat("delivery", "captcha").forEach((k) => setError(k, errors[k]));
    const input = f(Object.keys(errors)[0] || "");
    if (input && input.focus) input.focus();
  };

  const onSuccess = (json) => {
    success.textContent = MSG.success;
    if (json.orderName) {
      const p = document.createElement("p");
      p.textContent = MSG.orderNo + json.orderName;
      success.appendChild(p);
    }
    form.hidden = true;
    success.hidden = false;
    success.focus();
    if (cfg.redirectUrl) setTimeout(() => { location.href = cfg.redirectUrl; }, 1500);
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    ensureData().catch(() => {});
    if (!variant) { status.textContent = MSG.variant; return; }
    const v = {
      name: f("name").value.trim(),
      phone: normalizePhone(f("phone").value),
      wilaya: wilayaSel.value,
      commune: communeSel.value,
    };
    const errors = {};
    FIELDS.forEach((k) => { if (!v[k] || (k === "name" && v[k].length < 2)) errors[k] = MSG[k]; });
    if (Object.keys(errors).length) { showErrors(errors); return; }

    submit.disabled = true;
    submit.textContent = MSG.sending;
    status.textContent = "";
    status.classList.remove("dzcod__status--warn");
    const body = Object.assign(v, {
      clientToken: token,
      productId: cfg.productId,
      variantId: variant.id,
      quantity: qty(),
      website: f("website").value,
      t: Date.now() - t0,
      turnstile: (f("cf-turnstile-response") || {}).value,
      delivery: ship ? (form.querySelector("[name=delivery]:checked") || {}).value || "home" : "home",
    });

    fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then((r) => r.json().catch(() => ({})).then((json) => ({ status: r.status, json })))
      .then((r) => {
        if (r.json.ok) return onSuccess(r.json);
        if (r.status === 429) throw new Error(MSG.rate);
        if (r.status === 409) throw new Error(MSG.busy);
        if (r.status === 404) {
          console.warn("[dzcod] 404 from " + cfg.endpoint + ": app proxy not available on this domain");
          throw new Error(/\.shopifypreview\.com$/.test(location.hostname) ? MSG.preview : MSG.unavailable);
        }
        if (r.json.errors) {
          showErrors(r.json.errors);
          if (r.json.errors.variant) status.textContent = MSG.variant;
          throw new Error("");
        }
        throw new Error(MSG.failed);
      })
      .catch((err) => {
        const m = err instanceof TypeError ? MSG.network : err && err.message;
        if (m) status.textContent = m;
        submit.disabled = false;
        submit.textContent = cfg.buttonText;
        if (ts && window.turnstile) window.turnstile.reset(ts);
      });
  });

  render();
}

const boot = () => document.querySelectorAll("[data-dzcod]").forEach(init);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
document.addEventListener("shopify:section:load", boot);
})();

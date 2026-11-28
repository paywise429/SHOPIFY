(() => {
"use strict";
const MSG = {
  name: "يرجى إدخال الاسم الكامل",
  phone: "رقم الهاتف غير صحيح. مثال: 0550123456",
  wilaya: "يرجى اختيار الولاية",
  commune: "يرجى اختيار البلدية",
  variant: "هذا الخيار غير متوفر حالياً",
  soldOut: "قد لا يكون هذا الخيار متوفراً حالياً. يمكنك إرسال الطلب وسنؤكد التوفر عند الاتصال بك.",
  pick: "اختر الولاية",
  loading: "جارٍ التحميل…",
  dataError: "تعذّر تحميل قائمة الولايات. أعد تحميل الصفحة.",
  sending: "جارٍ إرسال الطلب…",
  network: "تعذّر إرسال الطلب. تحقق من الاتصال وحاول مرة أخرى.",
  rate: "لقد أرسلت عدة طلبات. يرجى المحاولة بعد قليل.",
  success: "شكراً! تم استلام طلبك بنجاح. سنتصل بك قريباً لتأكيد الطلب.",
  orderNo: "رقم الطلب: ",
};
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

const opt = (value, text) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text;
  return o;
};

function init(root) {
  const $ = (s) => root.querySelector(s);
  const cfgEl = $("[data-dzcod-config]");
  const form = $("[data-dzcod-form]");
  if (!cfgEl || !form || root.dataset.dzcodReady) return;
  root.dataset.dzcodReady = "1";
  const cfg = JSON.parse(cfgEl.textContent);
  const f = (n) => form.elements.namedItem(n);
  const token = uuid();
  const variants = cfg.variants || [];
  const wilayaSel = f("wilaya");
  const communeSel = f("commune");
  const qtyEl = f("quantity");
  const total = $("[data-dzcod-total]");
  const status = $("[data-dzcod-status]");
  const submit = $("[data-dzcod-submit]");
  const success = $("[data-dzcod-success]");
  const varBox = $("[data-dzcod-variants]");
  let wilayas = null;
  let variant = variants.find((v) => v.id === cfg.selectedVariantId) || variants[0] || null;

  let fmt;
  try {
    fmt = new Intl.NumberFormat("ar-DZ", { style: "currency", currency: cfg.currency || "DZD" });
  } catch (e) {
    fmt = { format: (n) => n.toFixed(2) + " " + (cfg.currency || "") };
  }

  const setError = (name, msg) => {
    const p = $('[data-dzcod-error="' + name + '"]');
    const input = f(name);
    if (p) p.textContent = msg || "";
    if (input && input.setAttribute) {
      if (msg) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  };

  const qty = () => {
    const n = parseInt(qtyEl.value, 10);
    return isNaN(n) || n < 1 ? 1 : Math.min(n, 99);
  };

  const render = () => {
    total.textContent = fmt.format(((variant ? variant.price : 0) * qty()) / 100);
    const soldOut = !!variant && !variant.available;
    status.textContent = !variant ? MSG.variant : soldOut ? MSG.soldOut : "";
    status.classList.toggle("dzcod__status--warn", soldOut);
    submit.disabled = !variant;
  };

  if (varBox && variants.length > 1) {
    (cfg.options || []).forEach((name, i) => {
      const values = [...new Set(variants.map((v) => v.options[i]))];
      const id = "dzcod-opt-" + i + "-" + token.slice(0, 8);
      const wrap = document.createElement("div");
      wrap.className = "dzcod__field";
      const label = document.createElement("label");
      label.className = "dzcod__label";
      label.htmlFor = id;
      label.textContent = name;
      const sel = document.createElement("select");
      sel.className = "dzcod__input";
      sel.id = id;
      sel.dataset.dzcodOption = i;
      values.forEach((val) => sel.appendChild(opt(val, val)));
      if (variant) sel.value = variant.options[i];
      wrap.append(label, sel);
      varBox.appendChild(wrap);
    });
    varBox.addEventListener("change", () => {
      const chosen = [...varBox.querySelectorAll("select")].map((s) => s.value);
      variant = variants.find((v) => chosen.every((val, i) => v.options[i] === val)) || null;
      render();
    });
  }

  form.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dzcod-qty]");
    if (!btn) return;
    qtyEl.value = Math.max(1, Math.min(99, qty() + +btn.dataset.dzcodQty));
    render();
  });
  qtyEl.addEventListener("input", render);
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
          data.forEach((w) => wilayaSel.appendChild(opt(w.c, w.c + " - " + w.n)));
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
    if (w) w.m.forEach((c) => communeSel.appendChild(opt(c[0], c[0])));
    setError("wilaya", "");
  });

  form.addEventListener("input", (e) => { if (e.target.name) setError(e.target.name, ""); });

  const showErrors = (errors) => {
    FIELDS.forEach((k) => setError(k, errors[k]));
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
      address: f("address").value.trim(),
      note: f("note").value.trim(),
      website: f("website").value,
    });

    fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    })
      .then((r) => r.json().catch(() => ({})).then((json) => ({ status: r.status, json })))
      .then((r) => {
        if (r.json.ok) return onSuccess(r.json);
        if (r.status === 429) throw new Error(MSG.rate);
        if (r.json.errors) {
          showErrors(r.json.errors);
          if (r.json.errors.variant) status.textContent = MSG.variant;
          throw new Error("");
        }
        throw new Error(MSG.network);
      })
      .catch((err) => {
        const m = err instanceof TypeError ? MSG.network : err && err.message;
        if (m) status.textContent = m;
        submit.disabled = false;
        submit.textContent = cfg.buttonText;
      });
  });

  render();
}

const boot = () => document.querySelectorAll("[data-dzcod]").forEach(init);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
document.addEventListener("shopify:section:load", boot);
})();

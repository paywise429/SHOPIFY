(function () {
"use strict";

var MSG = {
  name: "يرجى إدخال الاسم الكامل",
  phone: "رقم الهاتف غير صحيح. مثال: 0550123456",
  wilaya: "يرجى اختيار الولاية",
  commune: "يرجى اختيار البلدية",
  quantity: "الكمية غير صحيحة",
  variant: "هذا الخيار غير متوفر حالياً",
  loading: "جارٍ التحميل…",
  dataError: "تعذّر تحميل قائمة الولايات. أعد تحميل الصفحة.",
  sending: "جارٍ إرسال الطلب…",
  network: "تعذّر إرسال الطلب. تحقق من الاتصال وحاول مرة أخرى.",
  rate: "لقد أرسلت عدة طلبات. يرجى المحاولة بعد قليل.",
  success: "شكراً! تم استلام طلبك بنجاح. سنتصل بك قريباً لتأكيد الطلب.",
  orderNo: "رقم الطلب: ",
};

var dataPromise = null;
function loadData(url) {
  if (!dataPromise) {
    dataPromise = fetch(url, { credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
    dataPromise.catch(function () { dataPromise = null; });
  }
  return dataPromise;
}

function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  var r = function () { return Math.random().toString(36).slice(2, 10); };
  return "t" + Date.now().toString(36) + r() + r() + r();
}

function normalizePhone(raw) {
  var s = String(raw || "").replace(/[\s\-.()]/g, "");
  var m = s.match(/^(?:\+213|00213)0?([567]\d{8})$/) || s.match(/^0([567]\d{8})$/);
  return m ? "+213" + m[1] : null;
}

function opt(value, text) {
  var o = document.createElement("option");
  o.value = value;
  o.textContent = text;
  return o;
}

function init(root) {
  var cfgEl = root.querySelector("[data-dzcod-config]");
  var form = root.querySelector("[data-dzcod-form]");
  if (!cfgEl || !form || root.dataset.dzcodReady) return;
  root.dataset.dzcodReady = "1";
  var cfg = JSON.parse(cfgEl.textContent);
  var token = uuid();
  var wilayas = null;
  var variant = null;

  var el = {
    wilaya: form.elements.namedItem("wilaya"),
    commune: form.elements.namedItem("commune"),
    qty: form.elements.namedItem("quantity"),
    total: root.querySelector("[data-dzcod-total]"),
    status: root.querySelector("[data-dzcod-status]"),
    submit: root.querySelector("[data-dzcod-submit]"),
    success: root.querySelector("[data-dzcod-success]"),
    variants: root.querySelector("[data-dzcod-variants]"),
  };

  var fmt;
  try {
    fmt = new Intl.NumberFormat("ar-DZ", { style: "currency", currency: cfg.currency || "DZD" });
  } catch (e) {
    fmt = { format: function (n) { return n.toFixed(2) + " " + (cfg.currency || ""); } };
  }

  function setError(name, msg) {
    var p = root.querySelector('[data-dzcod-error="' + name + '"]');
    var input = form.elements.namedItem(name);
    if (p) p.textContent = msg || "";
    if (input && input.setAttribute) {
      if (msg) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }

  function qty() {
    var n = parseInt(el.qty.value, 10);
    return isNaN(n) || n < 1 ? 1 : Math.min(n, 99);
  }

  function render() {
    var price = variant ? variant.price : 0;
    el.total.textContent = fmt.format((price * qty()) / 100);
    var unavailable = !variant || !variant.available;
    el.status.textContent = unavailable ? MSG.variant : "";
    el.submit.disabled = unavailable;
  }
  var variants = cfg.variants || [];
  variant = variants.filter(function (v) { return v.id === cfg.selectedVariantId; })[0] || variants[0] || null;
  if (el.variants && variants.length > 1) {
    (cfg.options || []).forEach(function (name, i) {
      var values = [];
      variants.forEach(function (v) { if (values.indexOf(v.options[i]) < 0) values.push(v.options[i]); });
      var id = "dzcod-opt-" + i + "-" + token.slice(0, 8);
      var wrap = document.createElement("div");
      wrap.className = "dzcod__field";
      var label = document.createElement("label");
      label.className = "dzcod__label";
      label.htmlFor = id;
      label.textContent = name;
      var sel = document.createElement("select");
      sel.className = "dzcod__input";
      sel.id = id;
      sel.dataset.dzcodOption = String(i);
      values.forEach(function (val) { sel.appendChild(opt(val, val)); });
      if (variant) sel.value = variant.options[i];
      wrap.appendChild(label);
      wrap.appendChild(sel);
      el.variants.appendChild(wrap);
    });
    el.variants.addEventListener("change", function () {
      var chosen = Array.prototype.map.call(el.variants.querySelectorAll("select"), function (s) { return s.value; });
      variant = variants.filter(function (v) {
        return chosen.every(function (val, i) { return v.options[i] === val; });
      })[0] || null;
      render();
    });
  }
  form.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-dzcod-qty]");
    if (!btn) return;
    el.qty.value = String(Math.max(1, Math.min(99, qty() + parseInt(btn.dataset.dzcodQty, 10))));
    render();
  });
  el.qty.addEventListener("input", render);
  el.qty.addEventListener("blur", function () { el.qty.value = String(qty()); render(); });
  function ensureData() {
    if (wilayas) return Promise.resolve(wilayas);
    el.wilaya.options[0].textContent = MSG.loading;
    return loadData(cfg.dataUrl).then(function (data) {
      if (wilayas) return wilayas;
      wilayas = data;
      el.wilaya.options[0].textContent = "اختر الولاية";
      data.forEach(function (w) { el.wilaya.appendChild(opt(w.c, w.c + " - " + w.n)); });
      return wilayas;
    }, function (err) {
      el.wilaya.options[0].textContent = "اختر الولاية";
      setError("wilaya", MSG.dataError);
      throw err;
    });
  }
  ["focusin", "pointerdown", "touchstart"].forEach(function (ev) {
    form.addEventListener(ev, function () { ensureData().catch(function () {}); }, { once: true, passive: true });
  });

  el.wilaya.addEventListener("change", function () {
    var w = (wilayas || []).filter(function (x) { return x.c === el.wilaya.value; })[0];
    el.commune.length = 1;
    el.commune.disabled = !w;
    if (w) w.m.forEach(function (c) { el.commune.appendChild(opt(c[0], c[0])); });
    setError("wilaya", "");
  });

  form.addEventListener("input", function (e) {
    if (e.target.name) setError(e.target.name, "");
  });

  function validate() {
    var v = {
      name: form.elements.namedItem("name").value.trim(),
      phone: normalizePhone(form.elements.namedItem("phone").value),
      wilaya: el.wilaya.value,
      commune: el.commune.value,
    };
    var errors = {};
    if (v.name.length < 2) errors.name = MSG.name;
    if (!v.phone) errors.phone = MSG.phone;
    if (!v.wilaya) errors.wilaya = MSG.wilaya;
    if (!v.commune) errors.commune = MSG.commune;
    return { values: v, errors: errors };
  }

  function showErrors(errors) {
    ["name", "phone", "wilaya", "commune"].forEach(function (k) { setError(k, errors[k]); });
    var first = Object.keys(errors)[0];
    var input = first && form.elements.namedItem(first);
    if (input && input.focus) input.focus();
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (el.submit.disabled) return;
    ensureData().catch(function () {});
    var res = validate();
    if (!variant || !variant.available) { el.status.textContent = MSG.variant; return; }
    if (Object.keys(res.errors).length) { showErrors(res.errors); return; }

    el.submit.disabled = true;
    el.submit.textContent = MSG.sending;
    el.status.textContent = "";

    var body = {
      clientToken: token,
      productId: cfg.productId,
      variantId: variant.id,
      quantity: qty(),
      name: res.values.name,
      phone: res.values.phone,
      wilaya: res.values.wilaya,
      commune: res.values.commune,
      address: form.elements.namedItem("address").value.trim(),
      note: form.elements.namedItem("note").value.trim(),
      website: form.elements.namedItem("website").value,
    };

    fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, json: j }; });
      })
      .then(function (r) {
        if (r.json && r.json.ok) return onSuccess(r.json);
        if (r.status === 429) throw new Error(MSG.rate);
        if (r.json && r.json.errors) {
          showErrors(r.json.errors);
          if (r.json.errors.variant) el.status.textContent = MSG.variant;
          throw new Error("");
        }
        throw new Error(MSG.network);
      })
      .catch(function (err) {
        var m = err instanceof TypeError ? MSG.network : err && err.message;
        if (m) el.status.textContent = m;
        el.submit.disabled = false;
        el.submit.textContent = cfg.buttonText;
      });
  });

  function onSuccess(json) {
    el.success.textContent = MSG.success;
    if (json.orderName) {
      var p = document.createElement("p");
      p.textContent = MSG.orderNo + json.orderName;
      el.success.appendChild(p);
    }
    form.hidden = true;
    el.success.hidden = false;
    el.success.focus();
    if (cfg.redirectUrl) setTimeout(function () { window.location.href = cfg.redirectUrl; }, 1500);
  }

  render();
}

function boot() {
  document.querySelectorAll("[data-dzcod]").forEach(init);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
document.addEventListener("shopify:section:load", boot);
})();

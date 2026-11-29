(() => {
"use strict";
// Meta + TikTok events for the COD form. Base code is injected only if the theme hasn't
// already loaded fbq/ttq; events go only to the configured pixel IDs (trackSingle /
// ttq.instance), so pixels loaded by the theme never receive duplicates.

const root = document.querySelector("[data-dzcod]");
const cfgEl = root && root.querySelector("[data-dzcod-config]");
if (!cfgEl) return;
const cfg = JSON.parse(cfgEl.textContent);
const fb = cfg.pixels && cfg.pixels.fb;
const tt = cfg.pixels && cfg.pixels.tt;
const safe = (fn) => { try { fn(); } catch (e) { /* never break the form */ } };

if (fb) safe(() => {
  if (!window.fbq) {
    /* Meta Pixel base code */
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
    n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
    document,"script","https://connect.facebook.net/en_US/fbevents.js");
  }
  const state = window.fbq.getState && window.fbq.getState();
  const loaded = state && state.pixels && state.pixels.some((p) => p.id === fb);
  const queued = (window.fbq.queue || []).some((a) => a[0] === "init" && String(a[1]) === fb);
  if (!loaded && !queued) {
    window.fbq("init", fb);
    window.fbq("trackSingle", fb, "PageView");
  }
});

if (tt) safe(() => {
  if (!window.ttq) {
    /* TikTok Pixel base code (without load/page, done below) */
    !function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track",
    "identify","instances","debug","on","off","once","ready","alias","group","enableCookie",
    "disableCookie","holdConsent","revokeConsent","grantConsent"],ttq.setAndDefer=function(t,e){
    t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;
    i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(
    var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e},
    ttq.load=function(e,n){var r="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},
    ttq._i[e]=[],ttq._i[e]._u=r,ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};
    n=d.createElement("script");n.type="text/javascript",n.async=!0,n.src=r+"?sdkid="+e+"&lib="+t;
    e=d.getElementsByTagName("script")[0];e.parentNode.insertBefore(n,e)}}(window,document,"ttq");
  }
  if (!(window.ttq._i && window.ttq._i[tt])) {
    window.ttq.load(tt);
    window.ttq.instance(tt).page();
  }
});

const meta = (event, params, eventID) => fb && safe(() => window.fbq("trackSingle", fb, event, params, eventID ? { eventID } : undefined));
const tiktok = (event, params, eventID) => tt && safe(() => window.ttq.instance(tt).track(event, params, eventID ? { event_id: eventID } : undefined));

let variant = (cfg.variants || []).find((v) => v.id === cfg.selectedVariantId) || (cfg.variants || [])[0] || null;
const qty = () => Math.max(1, parseInt((root.querySelector("[name=quantity]") || {}).value, 10) || 1);
const name = (v) => cfg.productTitle + (v && v.title && v.title !== "Default Title" ? " - " + v.title : "");
const ids = (v) => [String(v ? v.id : cfg.productId)];

document.addEventListener("dzcod:variant", (e) => { if (e.detail && e.detail.variant) variant = e.detail.variant; });

// Lead: first time a valid Algerian phone number is entered.
let leadSent = false;
const phoneOk = (s) => /^(?:(?:\+213|00213)0?|0)[567]\d{8}$/.test(String(s || "").replace(/[\s\-.()]/g, ""));
root.addEventListener("input", (e) => {
  if (leadSent || !e.target || e.target.name !== "phone" || !phoneOk(e.target.value)) return;
  leadSent = true;
  const value = variant ? (variant.price / 100) * qty() : 0;
  const base = { value, currency: cfg.currency || "DZD", content_name: name(variant), content_type: "product" };
  meta("Lead", Object.assign({ content_ids: ids(variant) }, base));
  tiktok("Lead", Object.assign({ contents: [{ content_id: ids(variant)[0], content_name: name(variant), quantity: qty() }] }, base));
});

// Purchase: once, when the order succeeds. eventID allows deduplication with server-side events.
root.addEventListener("dzcod:order", (e) => {
  const d = e.detail || {};
  const v = d.variant || variant;
  const q = d.quantity || qty();
  const value = Number(d.value) || 0;
  const currency = d.currency || cfg.currency || "DZD";
  const eventID = "dzcod-" + (d.token || d.orderName || Date.now());
  meta("Purchase", {
    value, currency, content_ids: ids(v), content_name: name(v), content_type: "product",
    contents: [{ id: ids(v)[0], quantity: q }], num_items: q,
  }, eventID);
  tiktok("CompletePayment", {
    value, currency, content_type: "product", quantity: q,
    contents: [{ content_id: ids(v)[0], content_name: name(v), quantity: q, price: v ? v.price / 100 : undefined }],
  }, eventID);
});
})();

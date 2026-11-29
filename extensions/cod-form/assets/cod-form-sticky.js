(() => {
"use strict";
// Mobile sticky "order now" button: visible only while the COD form is out of view.
// Tapping it scrolls smoothly to the form. Hidden on desktop (CSS) and after an order.

const mobile = window.matchMedia("(max-width: 749px)");

const init = () => {
  const root = document.querySelector("[data-dzcod]");
  if (!root || root.dataset.dzcodSticky) return;
  const cfgEl = root.querySelector("[data-dzcod-config]");
  const form = root.querySelector("[data-dzcod-form]");
  const cfg = cfgEl ? JSON.parse(cfgEl.textContent) : {};
  if (!cfg.sticky || !form || !("IntersectionObserver" in window)) return;
  root.dataset.dzcodSticky = "1";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dzcod-sticky";
  btn.dir = "rtl";
  btn.textContent = cfg.sticky;
  btn.hidden = true;
  btn.style.setProperty("--dzcod-primary", getComputedStyle(root).getPropertyValue("--dzcod-primary").trim() || "#16a34a");
  document.body.appendChild(btn);

  let inView = true;
  let done = false;
  const update = () => { btn.hidden = done || inView || !mobile.matches; };
  new IntersectionObserver((entries) => {
    inView = entries[0].isIntersecting;
    update();
  }).observe(form);
  mobile.addEventListener("change", update);
  root.addEventListener("dzcod:order", () => { done = true; update(); });
  btn.addEventListener("click", () => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  });
};

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
document.addEventListener("shopify:section:load", init);
})();

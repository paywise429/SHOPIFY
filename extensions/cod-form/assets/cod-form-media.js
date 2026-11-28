(() => {
"use strict";
// Switches images when the COD form's variant changes (event from cod-form.js).
// 1) the image inside the form, 2) best effort: the theme's product gallery.

const showInGallery = (mediaId) => {
  if (!mediaId) return;
  const el = document.querySelector(
    '[data-media-id="' + mediaId + '"], [data-media-id$="-' + mediaId + '"], [data-image-id="' + mediaId + '"]',
  );
  if (!el) return;
  const key = el.dataset.mediaId || String(mediaId);
  const gallery = el.closest("media-gallery");
  if (gallery && typeof gallery.setActiveMedia === "function") {
    try {
      gallery.setActiveMedia(key, false); // Dawn and Dawn-based themes
      return;
    } catch (e) {
      /* fall through */
    }
  }
  const thumb = document.querySelector(
    '[data-target="' + key + '"] button, button[data-target="' + key + '"], [data-thumbnail-id$="' + mediaId + '"]',
  );
  if (thumb) {
    thumb.click();
    return;
  }
  const track = el.parentElement;
  if (track && track.scrollWidth > track.clientWidth) {
    track.scrollTo({ left: el.offsetLeft - track.offsetLeft, behavior: "smooth" });
  }
};

document.addEventListener("dzcod:variant", (e) => {
  const root = e.target;
  const v = e.detail && e.detail.variant;
  if (!v || !(root instanceof Element)) return;
  const img = root.querySelector("[data-dzcod-img]");
  if (img && v.image && img.getAttribute("src") !== v.image) {
    img.src = v.image;
    img.removeAttribute("srcset");
  }
  if (!e.detail.init && root.dataset.dzcodGallery === "true") showInGallery(v.media);
});
})();

/* =========================================================
   CBT IRIS — TEMA (js/theme.js)
   Skrip klasik (bukan module) agar bisa jalan SEBELUM halaman tampil dan tidak berkedip.
   - Mengubah 1 warna utama + 1 warna aksen menjadi palet 50–900 (variabel CSS).
   - Membaca cache konfigurasi CMS terakhir dari localStorage (bila ada) dan langsung menerapkannya.
   - Dipakai juga oleh panel admin (pratinjau langsung) lewat window.IrisTheme.
   ========================================================= */
(function (root) {
  "use strict";

  var CACHE_KEY = "iris_cms_cache_v1";

  // Palet bawaan (persis Tailwind blue & teal) supaya tampilan awal tidak berubah
  var BLUE = { 50: "#eff6ff", 100: "#dbeafe", 200: "#bfdbfe", 300: "#93c5fd", 400: "#60a5fa", 500: "#3b82f6", 600: "#2563eb", 700: "#1d4ed8", 800: "#1e40af", 900: "#1e3a8a" };
  var TEAL = { 50: "#f0fdfa", 100: "#ccfbf1", 200: "#99f6e4", 300: "#5eead4", 400: "#2dd4bf", 500: "#14b8a6", 600: "#0d9488", 700: "#0f766e", 800: "#115e59", 900: "#134e4a" };

  var STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];

  function clean(hex, fallback) {
    var h = String(hex || "").trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(h)) h = "#" + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    return /^#[0-9a-f]{6}$/.test(h) ? h : fallback;
  }
  function toRgb(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }
  function toHex(rgb) {
    return "#" + rgb.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? "0" : "") + v.toString(16); }).join("");
  }
  function mix(a, b, t) { // t = porsi warna b
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  /** Warna utama = tingkat 600 (warna tombol). Tingkat lain diturunkan dengan mencampur putih/hitam. */
  function palette(hex) {
    var base = clean(hex, BLUE[600]);
    if (base === BLUE[600]) return Object.assign({}, BLUE);
    if (base === TEAL[600]) return Object.assign({}, TEAL);
    var c = toRgb(base), W = [255, 255, 255], K = [0, 0, 0];
    return {
      50: toHex(mix(c, W, 0.94)), 100: toHex(mix(c, W, 0.86)), 200: toHex(mix(c, W, 0.72)), 300: toHex(mix(c, W, 0.52)),
      400: toHex(mix(c, W, 0.3)), 500: toHex(mix(c, W, 0.14)), 600: base,
      700: toHex(mix(c, K, 0.16)), 800: toHex(mix(c, K, 0.32)), 900: toHex(mix(c, K, 0.48))
    };
  }

  var RADIUS = { sharp: 0.4, standard: 1, round: 1.5 };
  var FONTS = {
    Poppins: "Poppins:wght@600;700;800", Inter: "Inter:wght@400;500;600;700", "Plus Jakarta Sans": "Plus+Jakarta+Sans:wght@400;500;600;700;800",
    "DM Sans": "DM+Sans:wght@400;500;600;700", Nunito: "Nunito:wght@400;600;700;800", Lora: "Lora:wght@500;600;700", Manrope: "Manrope:wght@400;500;600;700;800"
  };
  var SERIF = { Lora: true };

  function fontLink(name) {
    var spec = FONTS[name];
    return spec ? "https://fonts.googleapis.com/css2?family=" + spec + "&display=swap" : "";
  }
  function fontStack(name) {
    return "'" + name + "', " + (SERIF[name] ? "Georgia, serif" : "system-ui, -apple-system, sans-serif");
  }

  /** Terapkan tema ke <html>. `theme` = { primary, accent, radius, fontDisplay, fontBody } */
  function apply(theme, doc) {
    doc = doc || root.document;
    if (!doc) return;
    theme = theme || {};
    var el = doc.documentElement;
    var sets = [["brand", palette(theme.primary)], ["medi", palette(theme.accent || TEAL[600])]];
    sets.forEach(function (s) {
      STEPS.forEach(function (k) {
        var rgb = toRgb(s[1][k]);
        el.style.setProperty("--" + s[0] + "-" + k, rgb[0] + " " + rgb[1] + " " + rgb[2]);
      });
    });
    el.style.setProperty("--rs", String(RADIUS[theme.radius] || 1));
    if (theme.fontDisplay) el.style.setProperty("--font-display", fontStack(theme.fontDisplay));
    if (theme.fontBody) el.style.setProperty("--font-sans", fontStack(theme.fontBody));
    [theme.fontDisplay, theme.fontBody].forEach(function (f) {
      var href = fontLink(f);
      if (!href || doc.querySelector('link[data-iris-font="' + f + '"]')) return;
      var l = doc.createElement("link");
      l.rel = "stylesheet"; l.href = href; l.setAttribute("data-iris-font", f);
      (doc.head || el).appendChild(l);
    });
    if (!doc.getElementById("irisThemeStyle")) {
      var st = doc.createElement("style");
      st.id = "irisThemeStyle";
      // Skala sudut ikut pengaturan (rounded-lg/xl/2xl dikalikan --rs)
      st.textContent =
        ".rounded-lg{border-radius:calc(.5rem*var(--rs,1))!important}.rounded-xl{border-radius:calc(.75rem*var(--rs,1))!important}" +
        ".rounded-2xl{border-radius:calc(1rem*var(--rs,1))!important}.cms-hidden{display:none!important}";
      (doc.head || el).appendChild(st);
    }
  }

  /** Mode awal: simpanan pengguna > bawaan CMS > preferensi sistem */
  function resolveDark(defaultMode, saved) {
    if (saved === "dark") return true;
    if (saved === "light") return false;
    if (defaultMode === "dark") return true;
    if (defaultMode === "light") return false;
    return Boolean(root.matchMedia && root.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function readCache() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function writeCache(obj) {
    try { root.localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch (e) { /* penyimpanan penuh/privat */ }
  }

  root.IrisTheme = { palette: palette, apply: apply, resolveDark: resolveDark, readCache: readCache, writeCache: writeCache, CACHE_KEY: CACHE_KEY, FONTS: Object.keys(FONTS), STEPS: STEPS, fontLink: fontLink };

  // ---- jalan otomatis saat dimuat di <head> (tanpa menunggu skrip lain) ----
  if (root.document && root.document.documentElement) {
    var cached = readCache();
    var cms = cached && cached.cms;
    apply((cms && cms.theme) || {}, root.document);
    var saved = null;
    try { saved = root.localStorage.getItem("cbt_iris_theme"); } catch (e) { /* abaikan */ }
    root.document.documentElement.classList.toggle("dark", resolveDark(cms && cms.theme && cms.theme.defaultMode, saved));
  }
})(typeof window !== "undefined" ? window : globalThis);

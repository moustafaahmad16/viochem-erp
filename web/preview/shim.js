// Loaded first on every page of the online preview (see preview/README.md). The pages are saved
// copies, so nothing can be saved: this stops forms from sending, switches language between the
// English and Arabic copies, opens saved copies of filtered pages and tabs, and shows a badge
// saying it is a preview.
(function () {
  var C = __CONFIG__;
  var ar = C.lang === "ar";
  var variants = {};
  C.variants.forEach(function (k) { variants[k] = true; });
  var enc = function (q) { return encodeURIComponent(q).replace(/%/g, "~"); };
  var dec = function (v) { return decodeURIComponent(v.replace(/~/g, "%")); };

  /** The page shown, as the app's own path and query ("/products/3/", "tab=movements"). */
  function here() {
    var p = location.pathname;
    p = p === C.base ? "/" : p.slice(C.base.length) || "/";
    var m = /^(.*\/)__q\/([^/]+)\/$/.exec(p);
    if (m) return { path: m[1], query: dec(m[2]) };
    return { path: p, query: location.search.replace(/^\?/, "") };
  }
  function sorted(q) {
    var s = new URLSearchParams(q);
    s.delete("_rsc");
    s.sort();
    return s.toString();
  }

  // A filtered page or a tab opened by the app's own navigation: show its saved copy.
  var h = here();
  if (location.search && location.pathname.indexOf("/__q/") < 0) {
    var q = sorted(h.query);
    if (q && variants[h.path + "?" + q]) {
      location.replace(C.base + h.path + "__q/" + enc(q) + "/" + location.hash);
      return;
    }
  }

  function toast(text) {
    var t = document.createElement("div");
    t.textContent = text;
    t.setAttribute("dir", ar ? "rtl" : "ltr");
    t.style.cssText = "position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:99999;max-width:90vw;background:#1e293b;color:#fff;padding:10px 16px;border-radius:10px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)";
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }
  var notSaved = ar ? "هذه نسخة للمعاينة ببيانات تجريبية، لا يتم حفظ أي تغيير." : "This is a preview with made-up data, so nothing is saved.";

  // Nothing can be saved: every form in the app sends to the server.
  document.addEventListener("submit", function (e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    toast(notSaved);
  }, true);

  document.addEventListener("click", function (e) {
    var el = e.target && e.target.closest ? e.target : null;
    if (!el) return;
    // The language button: open the same page in the other copy.
    var b = el.closest("button[lang]");
    if (b && C.other && /^(English|العربية)$/.test(b.textContent.trim())) {
      e.preventDefault();
      e.stopImmediatePropagation();
      var cur = here();
      var q = sorted(cur.query);
      location.href = C.other + cur.path + (q ? "?" + q : "");
      return;
    }
  }, true);

  function badge() {
    if (document.getElementById("viochem-preview-badge")) return;
    var d = document.createElement("div");
    d.id = "viochem-preview-badge";
    d.setAttribute("dir", ar ? "rtl" : "ltr");
    d.textContent = ar ? "معاينة ببيانات تجريبية · " + C.built : "Preview with made-up data · " + C.built;
    d.title = notSaved;
    d.style.cssText = "position:fixed;bottom:10px;" + (ar ? "left" : "right") + ":10px;z-index:99998;background:#f59e0b;color:#111827;padding:4px 10px;border-radius:999px;font:600 12px/1.6 system-ui,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.2);pointer-events:none;opacity:.92";
    document.body.appendChild(d);
  }
  // After the page has started, so it doesn't get in the way of the app taking over the page.
  if (document.readyState === "complete") setTimeout(badge, 300);
  else window.addEventListener("load", function () { setTimeout(badge, 300); });
})();

// VIOCHEM request inbox: a Cloudflare Worker with a D1 database bound as DB and a secret INBOX_KEY.
//
// Sales reps outside the office open their personal link (/r/<code>) on any phone and send a
// customer request. It waits here until the VIOCHEM app on the office computer collects it, so the
// app itself is never reachable from the internet. The app also sends up the list of reps, customer
// names and product names (no prices or stock) that the form offers.
//
// What the app calls, with "Authorization: Bearer <INBOX_KEY>":
//   GET  /api/ping              is the inbox set up and the key right
//   PUT  /api/catalog           { reps: [{id, name, code}], customers: [{id, name}], items: [{id, name, unit, code, cas}] }
//   GET  /api/requests          requests waiting, oldest first
//   POST /api/requests/collected { ids: [...] } removes requests the app has saved

const VERSION = 2;
const MAX_LINES = 30;
const MAX_TEXT = 500;

let ready = false;
async function setup(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
  ]);
  ready = true;
}

/** Only for tests, which give each run a fresh database. */
export function resetForTests() {
  ready = false;
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function catalog(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'catalog'").first();
  return row ? JSON.parse(row.value) : { reps: [], customers: [], items: [] };
}

/** Compares two secrets without leaking how much of them matched. */
function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function api(request, env, path) {
  const key = env.INBOX_KEY;
  const given = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!key || key.length < 20) return json({ error: "The inbox has no INBOX_KEY secret yet." }, 503);
  if (!sameSecret(given, key)) return json({ error: "Wrong key." }, 401);

  if (path === "/api/ping" && request.method === "GET") return json({ ok: true, version: VERSION });

  if (path === "/api/catalog" && request.method === "PUT") {
    const body = await request.json();
    const clean = {
      reps: (body.reps ?? []).map((r) => ({ id: Number(r.id), name: String(r.name), code: String(r.code) })).filter((r) => r.code.length >= 16),
      customers: (body.customers ?? []).map((c) => ({ id: Number(c.id), name: String(c.name) })),
      items: (body.items ?? []).map((i) => ({ id: Number(i.id), name: String(i.name), unit: String(i.unit || "kg"), code: String(i.code ?? ""), cas: String(i.cas ?? "") })),
    };
    await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('catalog', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(clean)).run();
    return json({ ok: true });
  }

  if (path === "/api/requests" && request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT body FROM requests ORDER BY created_at, id LIMIT 200").all();
    return json({ requests: results.map((r) => JSON.parse(r.body)) });
  }

  if (path === "/api/requests/collected" && request.method === "POST") {
    const ids = ((await request.json()).ids ?? []).map(String);
    if (ids.length) await env.DB.batch(ids.map((id) => env.DB.prepare("DELETE FROM requests WHERE id = ?1").bind(id)));
    return json({ ok: true, removed: ids.length });
  }

  return json({ error: "Not found." }, 404);
}

// ---- The rep's form -------------------------------------------------------------------------

const WORDS = {
  en: {
    title: "Customer request",
    hello: "Sending as {name}",
    customer: "Customer",
    customerHint: "Pick one of ours, or type a new customer's name in the search.",
    customerPick: "Choose a customer",
    phone: "Customer phone (for a new customer)",
    products: "Products",
    product: "Product",
    productPick: "Choose a product",
    qty: "Quantity",
    unit: "Unit",
    addLine: "+ Add another product",
    remove: "Remove",
    notes: "Notes",
    notesHint: "Delivery date, grade, packing, anything the office should know",
    send: "Send to the office",
    sending: "Sending…",
    sent: "Sent. The office will see this request in VIOCHEM within a few minutes.",
    another: "Send another request",
    other: "عربي",
    otherLang: "ar",
    notActive: "This link isn't active. Ask the office for a new one.",
    needCustomer: "Type the customer's name.",
    needProduct: "Add at least one product with a quantity.",
    badQty: "Each quantity must be a number more than 0.",
    tooMany: "Too many products in one request. Send the rest in a second one.",
    search: "Search by name, code or CAS no.",
    close: "Close",
    use: "Use “{text}”",
    newCustomer: "New customer, not in our list",
    newProduct: "Not in our list",
    nothing: "Nothing found. Type the full name to use it.",
  },
  ar: {
    title: "طلب عميل",
    hello: "يُرسل باسم {name}",
    customer: "العميل",
    customerHint: "اختر عميلًا من القائمة، أو اكتب اسم عميل جديد في البحث.",
    customerPick: "اختر العميل",
    phone: "تليفون العميل (لعميل جديد)",
    products: "المنتجات",
    product: "المنتج",
    productPick: "اختر المنتج",
    qty: "الكمية",
    unit: "الوحدة",
    addLine: "+ إضافة منتج آخر",
    remove: "حذف",
    notes: "ملاحظات",
    notesHint: "موعد التسليم، الدرجة، التعبئة، أي شيء يحتاج المكتب معرفته",
    send: "إرسال إلى المكتب",
    sending: "جارٍ الإرسال…",
    sent: "تم الإرسال. سيظهر هذا الطلب في VIOCHEM بالمكتب خلال دقائق.",
    another: "إرسال طلب آخر",
    other: "English",
    otherLang: "en",
    notActive: "هذا الرابط غير مفعّل. اطلب رابطًا جديدًا من المكتب.",
    needCustomer: "اكتب اسم العميل.",
    needProduct: "أضف منتجًا واحدًا على الأقل بكميته.",
    badQty: "كل كمية يجب أن تكون رقمًا أكبر من صفر.",
    tooMany: "عدد المنتجات كبير في طلب واحد. أرسل الباقي في طلب ثانٍ.",
    search: "ابحث بالاسم أو الكود أو رقم CAS",
    close: "إغلاق",
    use: "استخدم «{text}»",
    newCustomer: "عميل جديد، ليس في قائمتنا",
    newProduct: "ليس في قائمتنا",
    nothing: "لا توجد نتائج. اكتب الاسم كاملًا لاستخدامه.",
  },
};

const UNITS = ["kg", "g", "L", "mL", "pcs"];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Arabic and other digits typed on a phone keyboard, and thousands commas, read as a plain number. */
function number(s) {
  const t = String(s ?? "")
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/[,٬\s]/g, "");
  return /^\d+(\.\d+)?$/.test(t) ? t : null;
}

function page(lang, body) {
  const w = WORDS[lang];
  return new Response(
    `<!doctype html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>VIOCHEM · ${esc(w.title)}</title>
<style>
  :root { color-scheme: light; --brand: #0f766e; --line: #cbd5e1; --muted: #64748b; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.45 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; background: #f1f5f9; color: #0f172a; }
  header { background: var(--brand); color: #fff; padding: 14px 16px; display: flex; justify-content: space-between; align-items: center; }
  header b { font-size: 18px; letter-spacing: .5px; }
  header a { color: #fff; font-size: 14px; }
  main { max-width: 560px; margin: 0 auto; padding: 16px; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 14px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .muted { color: var(--muted); font-size: 14px; margin: 0; }
  label { display: block; font-weight: 600; font-size: 14px; margin: 12px 0 4px; }
  input, select, textarea { width: 100%; font: inherit; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: #fff; }
  input:focus, select:focus, textarea:focus { outline: 2px solid var(--brand); outline-offset: -1px; }
  .line { border-top: 1px dashed var(--line); padding-top: 10px; margin-top: 12px; }
  .line:first-of-type { border-top: 0; margin-top: 0; padding-top: 0; }
  .row { display: grid; grid-template-columns: 1fr 96px; gap: 8px; }
  .rm { background: none; border: 0; color: #b91c1c; font-size: 14px; padding: 6px 0 0; cursor: pointer; }
  .add { width: 100%; margin-top: 12px; padding: 10px; background: #fff; border: 1px dashed var(--brand); color: var(--brand); border-radius: 8px; font: inherit; font-weight: 600; }
  .send { width: 100%; padding: 14px; background: var(--brand); color: #fff; border: 0; border-radius: 10px; font: inherit; font-weight: 700; font-size: 17px; }
  .send:disabled { opacity: .6; }
  .error { background: #fef2f2; color: #991b1b; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
  .ok { background: #ecfdf5; color: #065f46; border-radius: 12px; padding: 16px; font-weight: 600; }
  .num { direction: ltr; text-align: start; }
  /* The choices: a box like a select box that opens a search list. */
  .pick-btn { -webkit-appearance: none; appearance: none; width: 100%; min-height: 46px; display: flex; align-items: center; gap: 8px; font: inherit; color: inherit; text-align: start; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: #fff; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  .pick-btn:focus { outline: 2px solid var(--brand); outline-offset: -1px; }
  .pick-btn svg { flex: none; color: var(--muted); }
  .pick-val { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pick-val.empty { color: #94a3b8; }
  .field-error { color: #b91c1c; font-size: 14px; margin: 4px 0 0; }
  body.locked { position: fixed; left: 0; right: 0; overflow: hidden; }
  .sheet { position: fixed; inset: 0; z-index: 50; background: rgba(15, 23, 42, .45); display: flex; justify-content: center; align-items: flex-start; }
  .sheet[hidden] { display: none; }
  .sheet-box { background: #fff; width: 100%; height: 100%; display: flex; flex-direction: column; }
  .sheet-head { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; padding-top: max(10px, env(safe-area-inset-top)); }
  .sheet-head input { -webkit-appearance: none; appearance: none; flex: 1; min-width: 0; font-size: 16px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: #f8fafc; }
  .sheet-head button { -webkit-appearance: none; appearance: none; flex: none; background: none; border: 0; color: var(--brand); font: inherit; font-weight: 600; padding: 10px 4px; cursor: pointer; }
  #sheet-list { list-style: none; margin: 0; padding: 4px 0; flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding-bottom: env(safe-area-inset-bottom); }
  #sheet-list li { position: relative; padding: 12px 16px; padding-inline-end: 40px; min-height: 48px; border-bottom: 1px solid #f1f5f9; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  #sheet-list li.on { background: #f0fdfa; }
  #sheet-list li[aria-selected="true"] .opt-label { font-weight: 700; color: var(--brand); }
  #sheet-list li.free .opt-label { color: var(--brand); font-weight: 600; }
  #sheet-list li.none { color: var(--muted); text-align: center; cursor: default; border: 0; }
  .opt-label { display: block; }
  .opt-detail { display: block; font-size: 13px; color: var(--muted); margin-top: 2px; }
  .tick { position: absolute; inset-inline-end: 16px; top: 50%; transform: translateY(-50%); color: var(--brand); font-weight: 700; }
  /* On a bigger screen the list is a window near the top instead of the whole screen. */
  @media (min-width: 640px) {
    .sheet { padding: 8vh 16px 16px; }
    .sheet-box { max-width: 520px; height: auto; max-height: 70vh; border-radius: 12px; overflow: hidden; box-shadow: 0 20px 40px rgba(15, 23, 42, .25); }
  }
</style>
</head>
<body>${body}</body>
</html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" } },
  );
}

function header(lang, code) {
  const w = WORDS[lang];
  return `<header><b>VIOCHEM</b><a href="/r/${esc(code)}?lang=${w.otherLang}">${w.other}</a></header>`;
}

// ---- Search lists -------------------------------------------------------------------------------
//
// Every choice on the form (customer, product, unit) opens a list with a search box over it, the
// same way the app's own search windows work. A phone's built-in suggestion list (datalist) is
// hard to use on an iPhone, so the page draws its own. These functions run in the rep's browser
// too: the page includes their source, so the matching is the same as in the app (src/lib/search.ts).

/** Folds case, accents, Arabic letter forms and Arabic digits, so "احمد" finds "أحمد" and "٧٨" finds 78. */
export function fold(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // Latin accents
    .replace(/[ً-ٰٟـ]/g, "") // Arabic vowel marks and the stretching tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How well an option fits what was typed: -1 when it doesn't, otherwise lower is better. Every word
 * typed must be found; a name that starts with the text comes first, then a word that does.
 */
export function score(option, query) {
  const compact = (s) => s.replace(/[^\p{L}\p{N}]/gu, "");
  const q = fold(query);
  if (!q) return 0;
  const label = fold(option.label);
  const text = fold([option.label, option.keywords].filter(Boolean).join(" "));
  const all = compact(text);
  for (const word of q.split(" ")) {
    if (text.includes(word)) continue;
    const c = compact(word);
    if (c && all.includes(c)) continue;
    return -1;
  }
  if (label.startsWith(q)) return 0;
  if (label.includes(` ${q}`) || label.includes(`(${q}`)) return 1;
  if (label.includes(q)) return 2;
  return 3;
}

/** The lists the form offers, as JSON the page's script reads. "<" is escaped so no name can end the script tag. */
function lists(cat) {
  return JSON.stringify({
    customers: cat.customers.map((c) => ({ label: c.name })),
    items: cat.items.map((i) => ({ label: i.name, detail: [i.code, i.cas ? `CAS ${i.cas}` : "", i.unit].filter(Boolean).join(" · "), keywords: [i.code, i.cas].filter(Boolean).join(" "), unit: i.unit })),
    units: UNITS.map((u) => ({ label: u })),
  }).replace(/</g, "\\u003c");
}

const CHEVRON = `<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="currentColor"><path d="M5.2 7.7a.75.75 0 0 1 1.06.04L10 11.7l3.74-3.96a.75.75 0 1 1 1.1 1.02l-4.3 4.55a.75.75 0 0 1-1.1 0l-4.3-4.55a.75.75 0 0 1 .06-1.06Z"/></svg>`;

/** A choice that opens the search list. The value is sent with the form under `name`, like a select box. */
function picker({ id, name, value, list, placeholder, free }) {
  return `<div class="pick" data-list="${list}"${free ? ' data-free="1"' : ""}>
    <input type="hidden" name="${name}" value="${esc(value)}">
    <button type="button" class="pick-btn" id="${id}" aria-haspopup="dialog"><span class="pick-val${value ? "" : " empty"}" data-ph="${esc(placeholder)}">${esc(value || placeholder)}</span>${CHEVRON}</button>
  </div>`;
}

function lineHtml(w, i, line = {}) {
  return `<div class="line">
  <label for="product_${i}">${esc(w.product)}</label>
  ${picker({ id: `product_${i}`, name: "product", value: line.name, list: "items", placeholder: w.productPick, free: true })}
  <div class="row">
    <div><label for="qty_${i}">${esc(w.qty)}</label><input id="qty_${i}" class="num" name="qty" inputmode="decimal" value="${esc(line.qty)}" autocomplete="off"></div>
    <div><label for="unit_${i}">${esc(w.unit)}</label>${picker({ id: `unit_${i}`, name: "unit", value: line.unit || "kg", list: "units", placeholder: "kg" })}</div>
  </div>
  <button type="button" class="rm" data-remove>${esc(w.remove)}</button>
</div>`;
}

/** The page's own script: the search list, adding and removing products, and checking before sending. */
function script(w, lineCount) {
  const words = { search: w.search, close: w.close, use: w.use, newCustomer: w.newCustomer, newProduct: w.newProduct, nothing: w.nothing, needCustomer: w.needCustomer, sending: w.sending };
  return `<script>
(function () {
  "use strict";
  var fold = ${fold.toString()};
  var score = ${score.toString()};
  var W = ${JSON.stringify(words).replace(/</g, "\\u003c")};
  var LISTS = JSON.parse(document.getElementById("lists").textContent);
  var SHOWN = 100;
  var n = ${lineCount};

  var sheet = document.getElementById("sheet");
  var box = sheet.querySelector(".sheet-box");
  var q = document.getElementById("sheet-q");
  var ul = document.getElementById("sheet-list");
  var current = null; // the .pick being chosen for
  var rows = [];
  var active = 0;
  var scrollY = 0;

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // On an iPhone the keyboard covers the bottom of the screen without resizing the page: fit the
  // list into what is still visible, so the last names can be reached and tapped.
  function fit() {
    var vv = window.visualViewport;
    if (!vv || sheet.hidden) return;
    sheet.style.top = vv.offsetTop + "px";
    sheet.style.height = vv.height + "px";
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fit);
    window.visualViewport.addEventListener("scroll", fit);
  }

  function render() {
    var list = LISTS[current.getAttribute("data-list")];
    var text = q.value.trim();
    var found = [];
    for (var i = 0; i < list.length; i++) {
      var s = score(list[i], text);
      if (s >= 0) found.push({ o: list[i], i: i, s: s });
    }
    found.sort(function (a, b) { return a.s - b.s || a.i - b.i; });
    rows = found.slice(0, SHOWN).map(function (f) { return { label: f.o.label, detail: f.o.detail, unit: f.o.unit }; });
    // A new customer or a product we don't have can be typed in: offer what was typed, after the matches.
    if (current.hasAttribute("data-free") && text && !list.some(function (o) { return fold(o.label) === fold(text); })) {
      rows.push({ label: text, free: true });
    }
    var chosen = current.querySelector("input").value;
    if (!rows.length) {
      ul.innerHTML = '<li class="none">' + esc(W.nothing) + "</li>";
      return;
    }
    if (active >= rows.length) active = rows.length - 1;
    ul.innerHTML = rows.map(function (r, i) {
      var label = r.free ? W.use.replace("{text}", r.label) : r.label;
      var note = r.free ? (current.getAttribute("data-list") === "customers" ? W.newCustomer : W.newProduct) : r.detail;
      return '<li role="option" id="opt-' + i + '" data-i="' + i + '" class="' + (i === active ? "on " : "") + (r.free ? "free" : "") + '" aria-selected="' + (r.label === chosen) + '">' +
        '<span class="opt-label">' + esc(label) + "</span>" + (note ? '<span class="opt-detail">' + esc(note) + "</span>" : "") +
        (r.label === chosen && !r.free ? '<span class="tick" aria-hidden="true">✓</span>' : "") + "</li>";
    }).join("");
    q.setAttribute("aria-activedescendant", "opt-" + active);
  }

  function open(pick) {
    current = pick;
    active = 0;
    q.value = "";
    q.placeholder = W.search;
    var list = LISTS[pick.getAttribute("data-list")];
    var chosen = pick.querySelector("input").value;
    for (var i = 0; i < list.length; i++) if (list[i].label === chosen) { active = i; break; }
    // Keep the page from scrolling behind the list (iOS ignores overflow: hidden on the body alone).
    scrollY = window.scrollY;
    document.body.style.top = -scrollY + "px";
    document.body.classList.add("locked");
    sheet.hidden = false;
    fit();
    render();
    // Focus in the same tap, or iOS won't open the keyboard.
    q.focus();
    var on = ul.querySelector(".on");
    if (on) on.scrollIntoView({ block: "center" });
  }

  function close(focusBack) {
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.body.classList.remove("locked");
    document.body.style.top = "";
    window.scrollTo(0, scrollY);
    if (focusBack && current) current.querySelector(".pick-btn").focus({ preventScroll: true });
  }

  function set(pick, value) {
    pick.querySelector("input").value = value;
    var v = pick.querySelector(".pick-val");
    v.textContent = value || v.getAttribute("data-ph");
    v.classList.toggle("empty", !value);
    var err = pick.parentNode.querySelector(".field-error");
    if (err && value) err.remove();
  }

  function choose(i) {
    var r = rows[i];
    if (!r) return;
    set(current, r.label);
    // Picking one of our products sets its unit too.
    if (r.unit) {
      var line = current.closest(".line");
      var unit = line && line.querySelector('.pick[data-list="units"]');
      if (unit) set(unit, r.unit);
    }
    var next = current;
    close(false);
    // Move on, like Tab: a product goes on to its quantity.
    var line2 = next.closest(".line");
    var qty = line2 && next.getAttribute("data-list") === "items" && line2.querySelector("input[name=qty]");
    if (qty && !qty.value) qty.focus();
    else next.querySelector(".pick-btn").focus({ preventScroll: true });
  }

  q.addEventListener("input", function () { active = 0; render(); ul.scrollTop = 0; });
  q.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(0, Math.min(rows.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      render();
      var on = ul.querySelector(".on");
      if (on) on.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    }
  });
  ul.addEventListener("click", function (e) {
    var li = e.target.closest("li[data-i]");
    if (li) choose(Number(li.getAttribute("data-i")));
  });
  document.getElementById("sheet-close").addEventListener("click", function () { close(true); });
  sheet.addEventListener("click", function (e) { if (e.target === sheet) close(true); });

  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".pick-btn");
    if (btn) { open(btn.closest(".pick")); return; }
    var rm = e.target.closest("[data-remove]");
    if (rm) removeLine(rm);
  });
  // Typing on a picker that has focus (a computer keyboard) opens it with that letter.
  document.addEventListener("keydown", function (e) {
    var btn = e.target.closest && e.target.closest(".pick-btn");
    if (!btn || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowDown" || (e.key.length === 1 && e.key !== " ")) {
      e.preventDefault();
      open(btn.closest(".pick"));
      if (e.key.length === 1) { q.value = e.key; render(); }
    }
  });

  document.getElementById("add").addEventListener("click", function () {
    var html = document.getElementById("blank").innerHTML.replace(/_N\\b/g, "_" + n++);
    document.getElementById("lines").insertAdjacentHTML("beforeend", html);
    var btns = document.querySelectorAll('#lines .pick[data-list="items"] .pick-btn');
    open(btns[btns.length - 1].closest(".pick"));
  });

  function removeLine(btn) {
    var all = document.querySelectorAll("#lines .line");
    var line = btn.closest(".line");
    if (all.length > 1) { line.remove(); return; }
    line.querySelectorAll("input[name=qty]").forEach(function (i) { i.value = ""; });
    line.querySelectorAll('.pick[data-list="items"]').forEach(function (p) { set(p, ""); });
  }

  document.getElementById("request").addEventListener("submit", function (e) {
    var customer = document.querySelector('.pick[data-list="customers"]');
    if (!customer.querySelector("input").value) {
      e.preventDefault();
      if (!customer.parentNode.querySelector(".field-error")) customer.insertAdjacentHTML("afterend", '<p class="field-error">' + esc(W.needCustomer) + "</p>");
      customer.querySelector(".pick-btn").focus();
      return;
    }
    var b = this.querySelector(".send");
    b.disabled = true;
    b.textContent = W.sending;
  });
})();
</script>`;
}

function form(lang, code, rep, cat, values = {}, error = null) {
  const w = WORDS[lang];
  const lines = values.lines?.length ? values.lines : [{}];
  return page(
    lang,
    `${header(lang, code)}
<main>
  <div class="card"><h1>${esc(w.title)}</h1><p class="muted">${esc(w.hello.replace("{name}", rep.name))}</p></div>
  ${error ? `<div class="error">${esc(error)}</div>` : ""}
  <form id="request" method="post" action="/r/${esc(code)}?lang=${lang}">
    <input type="hidden" name="nonce" value="${esc(values.nonce || crypto.randomUUID())}">
    <div class="card">
      <label for="customer">${esc(w.customer)}</label>
      ${picker({ id: "customer", name: "customer", value: values.customer, list: "customers", placeholder: w.customerPick, free: true })}
      <p class="muted" style="margin-top:6px">${esc(w.customerHint)}</p>
      <label for="phone">${esc(w.phone)}</label>
      <input id="phone" name="phone" type="tel" class="num" value="${esc(values.phone)}" autocomplete="off">
    </div>
    <div class="card">
      <h1 style="font-size:17px">${esc(w.products)}</h1>
      <div id="lines">${lines.map((l, i) => lineHtml(w, i, l)).join("")}</div>
      <button type="button" class="add" id="add">${esc(w.addLine)}</button>
    </div>
    <div class="card">
      <label for="notes">${esc(w.notes)}</label>
      <textarea id="notes" name="notes" rows="3" placeholder="${esc(w.notesHint)}">${esc(values.notes)}</textarea>
    </div>
    <button class="send">${esc(w.send)}</button>
  </form>
</main>
<div id="sheet" class="sheet" hidden role="dialog" aria-modal="true" aria-label="${esc(w.search)}">
  <div class="sheet-box">
    <div class="sheet-head">
      <input id="sheet-q" type="search" enterkeyhint="done" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="sheet-list">
      <button type="button" id="sheet-close">${esc(w.close)}</button>
    </div>
    <ul id="sheet-list" role="listbox"></ul>
  </div>
</div>
<template id="blank">${lineHtml(w, "N")}</template>
<script type="application/json" id="lists">${lists(cat)}</script>
${script(w, lines.length)}`,
  );
}

function notActive(lang) {
  const w = WORDS[lang];
  return new Response(page(lang, `<header><b>VIOCHEM</b></header><main><div class="card"><p>${esc(w.notActive)}</p></div></main>`).body, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const findByName = (list, name) => list.find((x) => x.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? null;
const clip = (s) => String(s ?? "").trim().slice(0, MAX_TEXT);

async function submit(request, env, lang, code, rep, cat) {
  const w = WORDS[lang];
  const fd = await request.formData();
  const products = fd.getAll("product").map(clip);
  const qtys = fd.getAll("qty").map((q) => String(q ?? "").trim());
  const units = fd.getAll("unit").map(String);
  const values = {
    nonce: clip(fd.get("nonce")).slice(0, 64),
    customer: clip(fd.get("customer")),
    phone: clip(fd.get("phone")).slice(0, 40),
    notes: clip(fd.get("notes")),
    lines: products.map((name, i) => ({ name, qty: qtys[i] ?? "", unit: UNITS.includes(units[i]) ? units[i] : "kg" })).filter((l) => l.name || l.qty),
  };
  const again = (error) => form(lang, code, rep, cat, values, error);
  if (!values.customer) return again(w.needCustomer);
  if (!values.lines.length || values.lines.some((l) => !l.name)) return again(w.needProduct);
  if (values.lines.length > MAX_LINES) return again(w.tooMany);
  const lines = [];
  for (const l of values.lines) {
    const qty = number(l.qty);
    if (!qty || !(Number(qty) > 0)) return again(w.badQty);
    const item = findByName(cat.items, l.name);
    lines.push({ itemId: item?.id ?? null, name: l.name, qty, unit: item?.unit ?? l.unit });
  }
  const customer = findByName(cat.customers, values.customer);
  // The nonce is made when the form is opened, so pressing Send twice keeps one request.
  const id = /^[\w-]{8,64}$/.test(values.nonce) ? values.nonce : crypto.randomUUID();
  const now = new Date().toISOString();
  const body = {
    id,
    rep: { id: rep.id, name: rep.name },
    customerId: customer?.id ?? null,
    customerName: customer?.name ?? values.customer,
    phone: values.phone || null,
    notes: values.notes || null,
    lines,
    sentAt: now,
  };
  await env.DB.prepare("INSERT INTO requests (id, body, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO NOTHING").bind(id, JSON.stringify(body), now).run();
  return Response.redirect(new URL(`/r/${code}?lang=${lang}&sent=1`, request.url).toString(), 303);
}

const inbox = {
  async fetch(request, env) {
    await setup(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path.startsWith("/api/")) return api(request, env, path);

    const m = /^\/r\/([\w-]{16,64})$/.exec(path);
    const lang = url.searchParams.get("lang") === "ar" || (!url.searchParams.get("lang") && /^ar\b/i.test(request.headers.get("Accept-Language") ?? "")) ? "ar" : "en";
    if (!m) return notActive(lang);
    const code = m[1];
    const cat = await catalog(env);
    const rep = cat.reps.find((r) => sameSecret(r.code, code));
    if (!rep) return notActive(lang);

    if (request.method === "POST") return submit(request, env, lang, code, rep, cat);
    if (url.searchParams.get("sent")) {
      const w = WORDS[lang];
      return page(lang, `${header(lang, code)}<main><div class="ok">✓ ${esc(w.sent)}</div><p><a class="add" style="display:block;text-align:center;text-decoration:none" href="/r/${esc(code)}?lang=${lang}">${esc(w.another)}</a></p></main>`);
    }
    return form(lang, code, rep, cat);
  },
};

export default inbox;

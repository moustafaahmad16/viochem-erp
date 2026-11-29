// Makes PDF files of VIOCHEM's printable pages for the server, which can't on its own: the server
// asks on a local port (with a password only the app knows), and the app opens each page in a
// hidden window signed in as the person asking and saves it as PDF, A4 portrait, exactly as it
// prints. Works for downloads from any device on the Wi-Fi, since the pages are made here.
const http = require("node:http");
const { BrowserWindow, session } = require("electron");

const PORT = 8766;
let server = null;
// One at a time: each request gets the hidden window to itself.
let queue = Promise.resolve();

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 1_000_000) reject(new Error("Too large"));
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function render(origin, paths, cookie) {
  // Its own in-memory session, so the person's sign-in here never mixes with the app window's.
  const ses = session.fromPartition(`viochem-pdf-${Date.now()}`);
  await ses.cookies.set({ url: origin, name: cookie.name, value: cookie.value, httpOnly: true });
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { session: ses, sandbox: true, contextIsolation: true, javascript: true } });
  try {
    const pdfs = [];
    for (const p of paths) {
      let status = 200;
      win.webContents.once("did-navigate", (_e, _url, code) => (status = code));
      await win.loadURL(origin + p);
      if (status >= 400) throw new Error(`${p} answered ${status}`);
      await win.webContents.executeJavaScript("document.fonts.ready.then(() => true)");
      const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: "A4", landscape: false });
      pdfs.push(pdf.toString("base64"));
    }
    return pdfs;
  } finally {
    win.destroy();
    await ses.clearStorageData().catch(() => {});
  }
}

/** Starts listening on this computer only. `origin` is where the VIOCHEM server is. */
function start(origin, token) {
  if (server) return;
  server = http.createServer(async (req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST" || req.url !== "/pdf" || req.headers.authorization !== `Bearer ${token}`) return reply(403, { error: "Not allowed" });
    try {
      const { paths, cookie } = JSON.parse(await readBody(req));
      // Only VIOCHEM's own print pages, never anything else.
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 100 || !paths.every((p) => typeof p === "string" && p.startsWith("/print/"))) {
        return reply(400, { error: "Bad pages" });
      }
      if (!cookie || typeof cookie.name !== "string" || typeof cookie.value !== "string") return reply(400, { error: "Bad sign-in" });
      const job = queue.then(() => render(origin, paths, cookie));
      queue = job.catch(() => {});
      reply(200, { pdfs: await job });
    } catch (e) {
      console.error("PDF failed", e);
      reply(500, { error: String(e?.message ?? e) });
    }
  });
  server.on("error", (e) => console.error("PDF service didn't start", e));
  server.listen(PORT, "127.0.0.1");
}

function stop() {
  server?.close();
  server = null;
}

module.exports = { PORT, start, stop };

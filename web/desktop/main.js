// VIOCHEM for Windows. Runs the same server as the website on this computer, with the data in a
// SQLite file in the user's AppData folder, and opens it in its own window. Other computers and
// phones on the same Wi-Fi open it in their browser at http://viochem.local:3000.
const { app, BrowserWindow, Menu, dialog, shell, utilityProcess } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const lanName = require("./lan-name");
const pdf = require("./pdf");
const signer = require("./signer");
const updater = require("./updater");

const PORT = 3000;
const LOCAL = `http://localhost:${PORT}`;

const dataDir = app.getPath("userData");
const dbFile = path.join(dataDir, "viochem.db");
const serverDir = app.isPackaged ? path.join(process.resourcesPath, "app") : path.join(__dirname, "app");
const logFile = path.join(dataDir, "server.log");

let win = null;
let server = null;
let stopLanName = null;
let quitting = false;

/** Secrets made on first start and kept in the data folder: the session key and the signer's password. */
function secrets() {
  const file = path.join(dataDir, "secrets.json");
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // First start.
  }
  // Fill in any missing (a newer version can add one), keeping those already made.
  const made = { sessionSecret: 32, signerToken: 24, pdfToken: 24 };
  const missing = Object.keys(made).filter((k) => !s[k]);
  if (missing.length) {
    for (const k of missing) s[k] = crypto.randomBytes(made[k]).toString("hex");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(s, null, 2));
  }
  return s;
}

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, "desktop.json"), "utf8"));
  } catch {
    return {};
  }
}

function writeSettings(change) {
  const file = path.join(dataDir, "desktop.json");
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...readSettings(), ...change }, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

const defaultBackupDir = () => path.join(app.getPath("documents"), "VIOCHEM Backups");
const backupDir = () => readSettings().backupDir || defaultBackupDir();

function startServer() {
  const { sessionSecret, signerToken, pdfToken } = secrets();
  const log = fs.createWriteStream(logFile, { flags: "a" });
  log.write(`\n--- ${new Date().toISOString()} starting ---\n`);
  server = utilityProcess.fork(path.join(serverDir, "server.js"), [], {
    cwd: serverDir,
    stdio: "pipe",
    serviceName: "VIOCHEM server",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(PORT),
      // Every network this computer is on, so devices on the same Wi-Fi can reach it.
      HOSTNAME: "0.0.0.0",
      // One connection: a SQLite file takes one writer at a time, and this way requests queue instead of failing.
      DATABASE_URL: `file:${dbFile.replace(/\\/g, "/")}?connection_limit=1&socket_timeout=60`,
      SESSION_SECRET: sessionSecret,
      VIOCHEM_DATA_DIR: dataDir,
      // Shown at the side of every page, so anyone can tell which update they're on.
      VIOCHEM_VERSION: app.getVersion(),
      VIOCHEM_BACKUP_DIR: defaultBackupDir(),
      ETA_SIGNER_URL: `http://localhost:${signer.PORT}/sign`,
      ETA_SIGNER_TOKEN: signerToken,
      // PDF downloads of invoices, quotations and the rest are made by the app (desktop/pdf.js).
      VIOCHEM_PDF_URL: `http://127.0.0.1:${pdf.PORT}/pdf`,
      VIOCHEM_PDF_TOKEN: pdfToken,
    },
  });
  server.stdout?.pipe(log);
  server.stderr?.pipe(log);
  server.on("exit", (code) => {
    server = null;
    if (!quitting && code !== 0) {
      dialog.showErrorBox("VIOCHEM stopped", `The VIOCHEM server stopped unexpectedly. Details are in:\n${logFile}`);
    }
  });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server) return resolve();
    server.once("exit", () => resolve());
    server.kill();
  });
}

async function waitForServer(timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${LOCAL}/api/health`);
      if (res.ok) return true;
    } catch {
      // Not listening yet.
    }
    if (!server) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/** Answers for viochem.local on the network, so devices find this computer whatever address the Wi-Fi gave it. */
function announce() {
  try {
    stopLanName = lanName.start();
  } catch (e) {
    console.error("Couldn't announce viochem.local", e);
  }
}

async function restore() {
  const pick = await dialog.showOpenDialog(win, {
    title: "Restore from backup",
    defaultPath: backupDir(),
    filters: [{ name: "VIOCHEM backup", extensions: ["db"] }],
    properties: ["openFile"],
  });
  if (pick.canceled || !pick.filePaths[0]) return;
  const chosen = pick.filePaths[0];
  const { response } = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ["Restore", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    title: "Restore from backup",
    message: `Replace all data with the backup ${path.basename(chosen)}?`,
    detail: "Everything entered after that backup was taken will be replaced. A copy of the data as it is now is saved in the backup folder first, so you can go back.",
  });
  if (response !== 0) return;

  await stopServer();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  fs.mkdirSync(backupDir(), { recursive: true });
  const safety = path.join(backupDir(), `before-restore-${stamp}.db`);
  try {
    if (fs.existsSync(dbFile)) fs.copyFileSync(dbFile, safety);
    for (const suffix of ["-wal", "-shm"]) fs.rmSync(dbFile + suffix, { force: true });
    fs.copyFileSync(chosen, dbFile);
  } catch (e) {
    dialog.showErrorBox("Restore failed", String(e));
  }
  startServer();
  if (await waitForServer()) win?.loadURL(LOCAL);
  dialog.showMessageBox(win, { type: "info", message: "Restored.", detail: `The data as it was before is saved as:\n${safety}` });
}

/**
 * For when nobody can sign in as an admin. Writes a one-time key to the data folder and opens the
 * reset page with it in this window. The key never leaves this computer, so the page can't be
 * used from a phone or another computer on the Wi-Fi. The server checks it, and deletes it once used.
 */
async function resetAdminPassword() {
  const { response } = await dialog.showMessageBox(win, {
    type: "question",
    buttons: ["Continue", "Cancel"],
    defaultId: 0,
    cancelId: 1,
    title: "Reset an admin's password",
    message: "Set a new password for an admin?",
    detail: "Use this when an admin forgot their password and nobody else can reset it. The page works for 15 minutes, on this computer only.",
  });
  if (response !== 0) return;
  const key = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(path.join(dataDir, "password-reset.json"), JSON.stringify({ key, expires: new Date(Date.now() + 15 * 60_000).toISOString() }));
  win?.loadURL(`${LOCAL}/reset-password?key=${key}`);
}

async function chooseBackupFolder() {
  const pick = await dialog.showOpenDialog(win, { title: "Choose the backup folder", defaultPath: backupDir(), properties: ["openDirectory", "createDirectory"] });
  if (pick.canceled || !pick.filePaths[0]) return;
  writeSettings({ backupDir: pick.filePaths[0] });
  win?.webContents.reload();
}

async function startSigner() {
  const result = await signer.start(serverDir, dataDir, secrets().signerToken, LOCAL);
  writeSettings({ startSigner: result.ok });
  dialog.showMessageBox(win, { type: result.ok ? "info" : "warning", message: result.ok ? "The e-seal signer is running." : "The e-seal signer didn't start.", detail: result.message });
  buildMenu();
}

function buildMenu() {
  const isWindows = process.platform === "win32";
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "File",
        submenu: [
          { label: "Open on other devices…", click: () => win?.loadURL(`${LOCAL}/settings/desktop`) },
          { label: "Open in browser", click: () => shell.openExternal(LOCAL) },
          { type: "separator" },
          { label: "Choose backup folder…", click: chooseBackupFolder },
          {
            label: "Open backup folder",
            click: () => {
              fs.mkdirSync(backupDir(), { recursive: true });
              shell.openPath(backupDir());
            },
          },
          { label: "Restore from backup…", click: restore },
          { label: "Open data folder", click: () => shell.openPath(dataDir) },
          { type: "separator" },
          { label: "Reset an admin's password…", click: resetAdminPassword },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "E-invoice",
        submenu: [
          { label: signer.running() ? "E-seal signer is running" : "E-seal signer is not running", enabled: false },
          { label: "Start e-seal signer", enabled: isWindows && !signer.running(), click: startSigner },
          {
            label: "Stop e-seal signer",
            enabled: signer.running(),
            click: () => {
              signer.stop();
              writeSettings({ startSigner: false });
              buildMenu();
            },
          },
        ],
      },
      // Without an Edit menu, copy and paste shortcuts don't reach the page on every system.
      { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
      { label: "View", submenu: [{ role: "reload" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }, { type: "separator" }, { role: "togglefullscreen" }] },
      { label: "Help", submenu: [updater.menuItem(updateHooks)] },
    ]),
  );
}

// Before an update closes the app to install itself, skip the "Close VIOCHEM?" question.
const updateHooks = { getWindow: () => win, beforeInstall: () => (quitting = true) };

async function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    title: "VIOCHEM",
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // Links to other websites (the tax authority's portal, for one) open in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(LOCAL)) return { action: "allow" };
    shell.openExternal(url);
    return { action: "deny" };
  });
  // Right-click to cut, copy and paste, as in a browser. Electron shows no menu of its own.
  win.webContents.on("context-menu", (_e, params) => {
    const { editFlags, isEditable, selectionText, linkURL } = params;
    // Pages of VIOCHEM can open in a new tab along the top of the window.
    if (linkURL && linkURL.startsWith(LOCAL)) {
      const href = linkURL.slice(LOCAL.length) || "/";
      const open = () => win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent("viochem-open-tab", { detail: ${JSON.stringify(href)} }))`);
      Menu.buildFromTemplate([{ label: "Open in new tab", click: open }]).popup({ window: win });
      return;
    }
    const items = isEditable
      ? [
          { role: "undo", enabled: editFlags.canUndo },
          { role: "redo", enabled: editFlags.canRedo },
          { type: "separator" },
          { role: "cut", enabled: editFlags.canCut },
          { role: "copy", enabled: editFlags.canCopy },
          { role: "paste", enabled: editFlags.canPaste },
          { role: "selectAll", enabled: editFlags.canSelectAll },
        ]
      : selectionText.trim()
        ? [{ role: "copy" }]
        : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  // Closing VIOCHEM closes it for everyone on the Wi-Fi, so it asks first.
  win.on("close", (e) => {
    if (quitting) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: ["Close VIOCHEM", "Keep it open"],
      defaultId: 1,
      cancelId: 1,
      message: "Close VIOCHEM?",
      detail: "Other computers and phones on the Wi-Fi can't use VIOCHEM while it's closed on this computer.",
    });
    if (choice === 1) e.preventDefault();
    else quitting = true;
  });
  win.on("closed", () => (win = null));
  await win.loadFile(path.join(__dirname, "splash.html"));
  if (await waitForServer()) await win.loadURL(LOCAL);
  else dialog.showErrorBox("VIOCHEM didn't start", `Is VIOCHEM already open, or another program using port ${PORT}? Details are in:\n${logFile}`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    fs.mkdirSync(dataDir, { recursive: true });
    pdf.start(LOCAL, secrets().pdfToken);
    startServer();
    announce();
    buildMenu();
    await createWindow();
    updater.start({ ...updateHooks, changed: buildMenu });
    if (process.platform === "win32" && readSettings().startSigner) {
      await signer.start(serverDir, dataDir, secrets().signerToken, LOCAL);
      buildMenu();
    }
  });

  app.on("window-all-closed", () => app.quit());

  app.on("before-quit", () => {
    quitting = true;
    signer.stop();
    pdf.stop();
    stopLanName?.();
    server?.kill();
  });
}

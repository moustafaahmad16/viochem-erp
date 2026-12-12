// Keeps VIOCHEM up to date by itself. Each change merged into main is published as a GitHub release
// (see .github/workflows/desktop.yml); the app checks for one when it starts and every hour, downloads
// it in the background, and offers to restart. If the user says "Later", it installs the next time
// VIOCHEM is closed. The data folder (AppData) is never touched by an update.
const { app, dialog } = require("electron");

const HOUR = 60 * 60_000;
let updater = null;
let state = "idle"; // idle | checking | downloading | ready | error
let readyVersion = "";
let asked = false;
let onChange = () => {};

function load() {
  if (updater) return updater;
  // Only the installed app updates: `npm start` while developing has nothing to replace.
  if (!app.isPackaged) return null;
  ({ autoUpdater: updater } = require("electron-updater"));
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("checking-for-update", () => set("checking"));
  updater.on("update-not-available", () => set("idle"));
  updater.on("update-available", () => set("downloading"));
  updater.on("error", (e) => {
    console.error("Update failed", e);
    set("error");
  });
  return updater;
}

function set(next) {
  state = next;
  onChange();
}

/**
 * Starts checking: now, then every hour. `getWindow` gives the window to ask in, `beforeInstall`
 * runs just before the app closes to install (so the close prompt doesn't stop it), and
 * `changed` is called whenever the status changes (to refresh the menu).
 */
function start({ getWindow, beforeInstall, changed }) {
  if (!load()) return;
  onChange = changed || onChange;
  updater.on("update-downloaded", async (info) => {
    readyVersion = info.version;
    set("ready");
    if (asked) return;
    asked = true;
    await ask(getWindow(), beforeInstall);
  });
  check();
  setInterval(check, HOUR).unref?.();
}

function check() {
  if (!load() || state === "downloading" || state === "ready") return;
  updater.checkForUpdates().catch(() => {});
}

async function ask(win, beforeInstall) {
  const { response } = await dialog.showMessageBox(win, {
    type: "info",
    buttons: ["Restart now", "Later"],
    defaultId: 0,
    cancelId: 1,
    title: "VIOCHEM update",
    message: `A new version of VIOCHEM (${readyVersion}) is ready.`,
    detail:
      "Restart now to use it. VIOCHEM closes for a few seconds for everyone on the Wi-Fi, then opens again by itself. Your data is kept.\n\nIf you choose Later, it's installed the next time VIOCHEM is closed.",
  });
  if (response === 0) install(beforeInstall);
}

function install(beforeInstall) {
  if (state !== "ready") return;
  beforeInstall?.();
  // Quietly, and open VIOCHEM again once it's done.
  setImmediate(() => updater.quitAndInstall(true, true));
}

/** The line for the menu, and what clicking it does. */
function menuItem({ getWindow, beforeInstall }) {
  const version = app.getVersion();
  if (!app.isPackaged) return { label: `Version ${version} (not installed, no updates)`, enabled: false };
  switch (state) {
    case "checking":
      return { label: `Version ${version}: checking for updates…`, enabled: false };
    case "downloading":
      return { label: `Version ${version}: downloading an update…`, enabled: false };
    case "ready":
      return { label: `Restart to update to ${readyVersion}`, click: () => ask(getWindow(), beforeInstall) };
    case "error":
      return { label: `Version ${version}: couldn't check, try again`, click: check };
    default:
      return { label: `Version ${version}: check for updates`, click: check };
  }
}

module.exports = { start, check, menuItem };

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

/**
 * "Check for updates" from the menu: checks now and always says what it found, so after an update
 * is published anyone can fetch it without waiting for the hourly check.
 */
async function checkNow({ getWindow, beforeInstall }) {
  const win = getWindow();
  const say = (message, detail = "") => dialog.showMessageBox(win, { type: "info", title: "VIOCHEM update", message, detail });
  if (!load()) return say("Updates work only in the installed app.");
  if (state === "ready") return ask(win, beforeInstall);
  if (state === "downloading") return say("An update is downloading.", "You'll be asked to restart once it's ready.");
  try {
    set("checking");
    const result = await updater.checkForUpdates();
    if (result?.isUpdateAvailable) {
      await say(`Version ${result.updateInfo.version} found, downloading it now.`, "You'll be asked to restart once it's ready. This takes a minute or two.");
    } else {
      set("idle");
      await say(`You have the latest version (${app.getVersion()}).`);
    }
  } catch (e) {
    set("error");
    await say("Couldn't check for updates.", `Is the internet on? Details: ${e?.message || e}`);
  }
}

/** The lines for the Help menu. */
function menuItems(hooks) {
  const version = app.getVersion();
  const status = {
    checking: "checking for updates…",
    downloading: "downloading an update…",
    ready: `update ${readyVersion} ready`,
    error: "the last check failed",
  }[state];
  return [
    { label: `Version ${version}${status ? `: ${status}` : ""}`, enabled: false },
    state === "ready"
      ? { label: `Restart to update to ${readyVersion}`, click: () => ask(hooks.getWindow(), hooks.beforeInstall) }
      : { label: "Check for updates…", enabled: state !== "checking", click: () => checkNow(hooks) },
  ];
}

module.exports = { start, check, checkNow, menuItems };

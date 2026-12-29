"use strict";
// Windows app of the online platform: the site in its own window, signed in between launches.
const { app, BrowserWindow, Menu, shell, dialog } = require("electron");
const path = require("path");
const SERVER = (process.env.CLINIC_SERVER_URL || require("./package.json").serverUrl).replace(/\/+$/, "");
const ORIGIN = new URL(SERVER).origin;

if (!app.requestSingleInstanceLock()) app.quit();
let win = null;

const isOwnSite = (url) => { try { return new URL(url).origin === ORIGIN; } catch { return false; } };

function showOffline(failedUrl) {
  win.loadFile(path.join(__dirname, "offline.html"), { query: { u: isOwnSite(failedUrl) ? failedUrl : SERVER } });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 600,
    title: "مدیریت مطب زیبایی", backgroundColor: "#fdf2f8", autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.once("ready-to-show", () => { win.maximize(); win.show(); });
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} CosmeticDoctorsDesktop/${app.getVersion()}`);

  // links to other sites (Instagram, the SMS panel, payment pages that open a new window…) open in the user's browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwnSite(url)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, "build", "icon.png") } };
    if (/^https?:|^mailto:|^tel:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!isOwnSite(url) && !url.startsWith("file:")) { e.preventDefault(); shell.openExternal(url); }
  });
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMain) => {
    if (isMain && code !== -3 /* aborted */) showOffline(url);
  });
  win.webContents.on("render-process-gone", () => win.loadURL(SERVER));

  // copy / paste menu on right click (Electron has none by default)
  win.webContents.on("context-menu", (_e, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: "undo", label: "واگرد" }, { type: "separator" }, { role: "cut", label: "برش" }, { role: "copy", label: "کپی" }, { role: "paste", label: "چسباندن" }, { role: "selectAll", label: "انتخاب همه" });
    else if (p.selectionText) items.push({ role: "copy", label: "کپی" });
    if (p.linkURL && !isOwnSite(p.linkURL)) items.push({ label: "باز کردن پیوند در مرورگر", click: () => shell.openExternal(p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  // downloads (Excel, backups, receipts) go to the Downloads folder and the folder opens when done
  win.webContents.session.on("will-download", (_e, item) => {
    item.setSavePath(path.join(app.getPath("downloads"), item.getFilename()));
    item.once("done", (_ev, state) => { if (state === "completed") shell.showItemInFolder(item.getSavePath()); });
  });

  win.loadURL(SERVER);
}

// hidden menu bar (Alt shows it): reload, zoom, full screen
Menu.setApplicationMenu(Menu.buildFromTemplate([
  { label: "نمایش", submenu: [
    { role: "reload", label: "بارگذاری دوباره" }, { type: "separator" },
    { role: "zoomIn", label: "بزرگ‌تر" }, { role: "zoomOut", label: "کوچک‌تر" }, { role: "resetZoom", label: "اندازهٔ عادی" },
    { type: "separator" }, { role: "togglefullscreen", label: "تمام‌صفحه" },
  ] },
  { label: "راهنما", submenu: [
    { label: "سایت", click: () => shell.openExternal(SERVER) },
    { label: "دربارهٔ برنامه", click: () => dialog.showMessageBox(win, { title: "مدیریت مطب زیبایی", message: "نرم‌افزار مدیریت مطب زیبایی", detail: `نسخهٔ ویندوز ${app.getVersion()}\n${SERVER.replace(/^https?:\/\//, "")}` }) },
  ] },
]));

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());

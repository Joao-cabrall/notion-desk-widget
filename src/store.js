// Settings (plain JSON) and the Notion token (encrypted with safeStorage /
// Windows DPAPI) in the app's userData folder. The token is never stored as
// plain text.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const dir = () => app.getPath('userData');
const settingsFile = () => path.join(dir(), 'settings.json');
const tokenFile = () => path.join(dir(), 'token.bin');

const DEFAULTS = {
  tab: 'all',                // all | tasks | debts
  context: 'both',           // tasks shown: both | work | personal
  blur: true,                // blur what's behind (Windows 11)
  opacity: 20,               // card tint, 0-100 %
  place: 'desktop',          // desktop (on the wallpaper) | front (over apps)
  hotkey: 'Ctrl+Alt+N',      // shortcut: in front of apps <-> on the desktop
  bounds: null,              // { x, y, width, height }
};

let settings = null;

function load() {
  if (settings) return settings;
  // Strip a byte-order mark in case the file was edited by hand.
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8').replace(/^﻿/, '')) }; }
  catch { settings = { ...DEFAULTS }; }
  // Older versions saved transparency as low/medium/high.
  const OLD = { low: [true, 60], medium: [true, 20], high: [false, 55] };
  if (OLD[settings.transparency]) {
    [settings.blur, settings.opacity] = OLD[settings.transparency];
    delete settings.transparency;
  }
  // Older versions had position top/normal/desktop.
  if (settings.position) {
    if (!settings.place) settings.place = settings.position === 'top' ? 'front' : 'desktop';
    delete settings.position;
  }
  return settings;
}

function set(patch) {
  Object.assign(load(), patch);
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}

async function getToken() {
  try { return (await safeStorage.decryptStringAsync(fs.readFileSync(tokenFile()))).result; }
  catch { return null; }
}

async function setToken(token) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows encryption is not available.');
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(tokenFile(), await safeStorage.encryptStringAsync(token));
}

module.exports = { get: load, set, getToken, setToken };

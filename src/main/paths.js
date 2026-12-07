'use strict';

const path = require('path');
const { app } = require('electron');

let cached = null;

function getPaths() {
  if (cached) return cached;
  const appRoot = app.getAppPath();
  const userData = app.getPath('userData');
  cached = {
    appRoot,
    userData,
    configFile: path.join(userData, 'config.json'),
    pluginsDir: path.join(userData, 'plugins'),
    dataDir: path.join(userData, 'plugin-data'),
    builtinDir: path.join(appRoot, 'plugins'),
    assetsDir: path.join(appRoot, 'assets'),
    icon: path.join(appRoot, 'assets', 'icon.png'),
    trayIcon: path.join(appRoot, 'assets', 'tray.png'),
    launcherHtml: path.join(appRoot, 'src', 'renderer', 'launcher', 'index.html'),
    launcherPreload: path.join(appRoot, 'src', 'preload', 'launcher.js'),
    pluginPreload: path.join(appRoot, 'src', 'preload', 'plugin.js'),
    pluginShellHtml: path.join(appRoot, 'src', 'renderer', 'plugin-shell', 'index.html'),
    pluginShellPreload: path.join(appRoot, 'src', 'preload', 'plugin-shell.js'),
    pastebookPickerHtml: path.join(appRoot, 'src', 'renderer', 'pastebook-picker', 'index.html'),
    pastebookPickerPreload: path.join(appRoot, 'src', 'preload', 'pastebook-picker.js'),
  };
  return cached;
}

module.exports = { getPaths };

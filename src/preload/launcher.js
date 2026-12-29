'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function cleanMessage(message) {
  return String(message || '')
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '');
}

async function invoke(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (err) {
    throw new Error(cleanMessage(err && err.message));
  }
}

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('cookieTools', {
  getState: () => invoke('launcher:get-state'),
  search: (query) => invoke('launcher:search', query),
  portableApps: (query) => invoke('launcher:portable-apps', query),
  searchFiles: (query, limit) => invoke('launcher:search-files', query, limit),
  openFile: (filePath) => invoke('launcher:open-file', filePath),
  previewFile: (filePath) => invoke('launcher:preview-file', filePath),
  revealFile: (filePath) => invoke('launcher:reveal-file', filePath),
  appIcon: (id) => invoke('launcher:app-icon', id),
  pickEverything: () => invoke('launcher:pick-everything'),
  execute: (key, query) => invoke('launcher:execute', key, query),
  openSmart: (pluginId, code, payload) => invoke('launcher:open-smart', pluginId, code, payload),
  hide: () => invoke('launcher:hide'),
  install: () => invoke('launcher:install'),
  installPath: (source) => invoke('launcher:install-path', source),
  pluginMenu: (pluginId) => invoke('launcher:plugin-menu', pluginId),
  revealPlugin: (pluginId) => invoke('launcher:reveal-plugin', pluginId),
  uninstallPlugin: (pluginId) => invoke('launcher:uninstall-plugin', pluginId),
  setPluginEnabled: (pluginId, enabled) => invoke('launcher:set-plugin-enabled', pluginId, enabled),
  openPath: (kind) => invoke('launcher:open-path', kind),
  setHotkey: (accelerator) => invoke('launcher:set-hotkey', accelerator),
  setPastebookHotkey: (accelerator) => invoke('launcher:set-pastebook-hotkey', accelerator),
  setPastebookPasteHotkey: (accelerator) => invoke('launcher:set-pastebook-paste-hotkey', accelerator),
  setAutoLaunch: (enabled) => invoke('launcher:set-auto-launch', enabled),
  reload: () => invoke('launcher:reload'),
  quit: () => invoke('launcher:quit'),
  droppedFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onShow: (callback) => subscribe('launcher:show', callback),
  onChanged: (callback) => subscribe('launcher:plugins-changed', callback),
  onToast: (callback) => subscribe('launcher:toast', callback),
  onOpenSettings: (callback) => subscribe('launcher:open-settings', callback),
});

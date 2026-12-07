'use strict';

const { contextBridge, ipcRenderer } = require('electron');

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

contextBridge.exposeInMainWorld('pastebookPicker', {
  getItems: () => invoke('pastebook-picker:items'),
  pick: (id) => invoke('pastebook-picker:pick', String(id || '')),
  close: () => invoke('pastebook-picker:close'),
});

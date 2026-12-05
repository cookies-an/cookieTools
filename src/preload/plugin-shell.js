'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function send(action) {
  ipcRenderer.send('shell:action', action);
}

contextBridge.exposeInMainWorld('shellApi', {
  back: () => send('back'),
  minimize: () => send('minimize'),
  toggleMaximize: () => send('toggle-maximize'),
  close: () => send('close'),
  menu: () => ipcRenderer.send('shell:menu'),
});

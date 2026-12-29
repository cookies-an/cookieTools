'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function readArg(name) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((item) => item.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const PLUGIN_ID = readArg('ct-plugin-id');
const PLUGIN_NAME = decodeURIComponent(readArg('ct-plugin-name') || '');
const PLUGIN_DIR = decodeURIComponent(readArg('ct-plugin-dir') || '');
const DATA_DIR = decodeURIComponent(readArg('ct-data-dir') || '');
const APP_VERSION = readArg('ct-version') || '0.0.0';

function cleanMessage(message) {
  return String(message || '')
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '');
}

async function invoke(channel, ...args) {
  if (!PLUGIN_ID) throw new Error('插件运行环境未初始化');
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (err) {
    throw new Error(cleanMessage(err && err.message));
  }
}

const enterListeners = new Set();
const exitListeners = new Set();
const pastebookChangeListeners = new Set();
const watchCallbacks = new Map();
let latestAction = null;
let exitRequested = false;

ipcRenderer.on('ct:fs-watch', (_event, payload) => {
  if (!payload || typeof payload.path !== 'string') return;
  const callback = watchCallbacks.get(payload.path);
  if (!callback) return;
  try {
    callback({
      exists: !!payload.exists,
      mtime: Number(payload.mtime) || 0,
      size: Number(payload.size) || 0,
    });
  } catch (err) {
    console.error('[CookieTools] 文件监视回调异常:', err);
  }
});

ipcRenderer.on('ct:exit', async () => {
  if (exitRequested) return;
  exitRequested = true;
  const tasks = [];
  for (const callback of exitListeners) {
    try {
      tasks.push(Promise.resolve(callback()));
    } catch (err) {
      console.error('[CookieTools] onExit 回调异常:', err);
    }
  }
  try {
    await Promise.allSettled(tasks);
  } catch {
    /* ignore */
  }
  // 给异步保存留一点时间，然后通知主进程可以关闭窗口
  await new Promise((resolve) => setTimeout(resolve, 120));
  ipcRenderer.send('ct:exit-done');
});

ipcRenderer.on('ct:enter', (_event, action) => {
  latestAction = action && typeof action === 'object' ? action : { code: '', type: 'text', payload: '' };
  for (const callback of enterListeners) {
    try {
      callback(latestAction);
    } catch (err) {
      console.error('[CookieTools] onEnter 回调异常:', err);
    }
  }
});

ipcRenderer.on('ct:pastebook-changed', () => {
  for (const callback of pastebookChangeListeners) {
    try {
      callback();
    } catch (err) {
      console.error('[CookieTools] onPastebookChanged 回调异常:', err);
    }
  }
});

function onEnter(callback) {
  if (typeof callback !== 'function') return () => {};
  enterListeners.add(callback);
  if (latestAction) {
    try {
      callback(latestAction);
    } catch (err) {
      console.error('[CookieTools] onEnter 回调异常:', err);
    }
  }
  return () => enterListeners.delete(callback);
}

function onExit(callback) {
  if (typeof callback !== 'function') return () => {};
  exitListeners.add(callback);
  return () => exitListeners.delete(callback);
}

function onPastebookChanged(callback) {
  if (typeof callback !== 'function') return () => {};
  pastebookChangeListeners.add(callback);
  return () => pastebookChangeListeners.delete(callback);
}

function notify(input) {
  let payload;
  if (typeof input === 'string') payload = { body: input };
  else if (input && typeof input === 'object') payload = { title: input.title, body: input.body };
  else payload = { body: String(input ?? '') };
  return invoke('ct:notify', payload);
}

function callSync(channel, ...args) {
  if (!PLUGIN_ID) throw new Error('插件运行环境未初始化');
  const result = ipcRenderer.sendSync(channel, ...args);
  if (!result || result.ok !== true) {
    throw new Error((result && result.error) || '调用失败');
  }
  return result.value;
}

function baseName(filePath) {
  const base =
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

const api = {
  pluginId: PLUGIN_ID,
  pluginName: PLUGIN_NAME,
  version: APP_VERSION,
  platform: process.platform,
  arch: process.arch,
  theme: 'dark',
  paths: {
    plugin: PLUGIN_DIR,
    data: DATA_DIR,
  },

  readText: () => invoke('ct:clipboard-read'),
  copyText: (text) => invoke('ct:clipboard-write', String(text ?? '')),
  showNotification: notify,
  openExternal: (url) => invoke('ct:open-external', String(url ?? '')),
  quickweb: {
    getLinks: () => invoke('ct:quickweb-links'),
    saveLinks: (links) => invoke('ct:quickweb-save', links),
    open: (link, param) => invoke('ct:quickweb-open', link, param),
  },
  hideLauncher: () => invoke('ct:hide-launcher'),

  dbStorage: {
    getItem: (key) => invoke('ct:db-get', String(key ?? '')),
    setItem: (key, value) => invoke('ct:db-set', String(key ?? ''), value),
    removeItem: (key) => invoke('ct:db-remove', String(key ?? '')),
    clear: () => invoke('ct:db-clear'),
  },

  docs: {
    allDocs: (prefix) => invoke('ct:docs-all', String(prefix ?? '')),
    get: (id) => invoke('ct:docs-get', String(id ?? '')),
    put: (doc) => invoke('ct:docs-put', doc),
    remove: (doc) => invoke('ct:docs-remove', doc),
  },

  fs: {
    readFile: (filePath) => callSync('ct:sync-read-file', String(filePath ?? '')),
    readTextFile: (filePath) => {
      const bytes = callSync('ct:sync-read-file', String(filePath ?? ''));
      if (bytes.byteLength > 10 * 1024 * 1024) throw new Error('文件超过 10MB');
      let text = new TextDecoder('utf-8').decode(bytes);
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      return text;
    },
    writeFile: (filePath, content) => callSync('ct:sync-write-file', String(filePath ?? ''), content),
    writeTextFile: (filePath, content) =>
      callSync('ct:sync-write-file', String(filePath ?? ''), String(content ?? '')),
    inflateRaw: (data) => callSync('ct:sync-inflate', data),
    exists: (filePath) => callSync('ct:sync-file-exists', String(filePath ?? '')),
    openDialog: (options) => callSync('ct:sync-open-dialog', options) || [],
    saveDialog: (options) => callSync('ct:sync-save-dialog', options) || '',
    baseName,
    watchFile: (filePath, callback) => {
      const target = String(filePath ?? '');
      const result = callSync('ct:sync-watch-file', target);
      if (typeof callback === 'function') {
        watchCallbacks.set(result && result.path ? result.path : target, callback);
      }
      return result;
    },
    unwatchFile: (filePath) => {
      const target = String(filePath ?? '');
      let key = target;
      if (!watchCallbacks.has(key)) {
        const lower = target.toLowerCase();
        for (const item of watchCallbacks.keys()) {
          if (item.toLowerCase() === lower) {
            key = item;
            break;
          }
        }
      }
      watchCallbacks.delete(key);
      return callSync('ct:sync-unwatch-file', target);
    },
  },

  getPath: () => PLUGIN_DIR,
  getDataPath: () => DATA_DIR,
  setHeight: (height) => invoke('ct:set-height', Number(height)),
  outPlugin: () => invoke('ct:out-plugin'),

  pickFile: (options) => invoke('ct:pick-file', options),
  readTextFile: (filePath) => invoke('ct:read-text-file', String(filePath ?? '')),
  writeTextFile: (filePath, content) =>
    invoke('ct:write-text-file', String(filePath ?? ''), String(content ?? '')),

  onEnter,
  onExit,
  onPastebookChanged,
  getEnterAction: () => latestAction,
  isDev: process.argv.includes('--dev'),
};

contextBridge.exposeInMainWorld('ct', api);

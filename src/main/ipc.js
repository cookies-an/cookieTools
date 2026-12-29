'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { ipcMain, dialog, Notification, clipboard, session } = require('electron');

const MAX_TEXT_BYTES = 10 * 1024 * 1024;
const MAX_SYNC_BYTES = 100 * 1024 * 1024;
const MAX_INFLATE_BYTES = 64 * 1024 * 1024;

function sanitizeFilters(filters) {
  if (!Array.isArray(filters)) return undefined;
  const result = [];
  for (const item of filters.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.slice(0, 40) : '文件';
    const extensions = (Array.isArray(item.extensions) ? item.extensions : [])
      .filter((ext) => typeof ext === 'string' && /^[a-z0-9*]{1,10}$/i.test(ext))
      .slice(0, 10);
    result.push({ name, extensions: extensions.length ? extensions : ['*'] });
  }
  return result.length ? result : undefined;
}

function normalizeDialogOptions(options, mode) {
  const source = options && typeof options === 'object' ? options : {};
  const result = {
    title:
      typeof source.title === 'string' && source.title.trim()
        ? source.title.trim().slice(0, 80)
        : mode === 'save'
          ? '保存文件'
          : '选择文件',
  };
  const filters = sanitizeFilters(source.filters);
  if (filters) result.filters = filters;

  if (mode === 'save') {
    if (typeof source.defaultPath === 'string' && source.defaultPath.trim()) {
      result.defaultPath = source.defaultPath.slice(0, 1000);
    }
    return result;
  }

  const allowed = new Set(['openFile', 'openDirectory', 'multiSelections', 'showHiddenFiles']);
  const properties = (Array.isArray(source.properties) ? source.properties : ['openFile']).filter((item) =>
    allowed.has(item),
  );
  result.properties = properties.length ? properties : ['openFile'];
  return result;
}

function registerIpc({ windows, paths, store, quickweb }) {
  const handleFromLauncher = (channel, fn) => {
    ipcMain.handle(channel, (event, ...args) => {
      const launcher = windows.launcher;
      if (!launcher || launcher.isDestroyed() || event.sender.id !== launcher.webContents.id) {
        throw new Error('未授权的调用来源');
      }
      return fn(...args);
    });
  };

  const handleFromPlugin = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      const plugin = windows.pluginForWebContents(event.sender.id);
      if (!plugin) throw new Error('未授权的插件调用');
      return fn(plugin, event, ...args);
    });
  };

  const handleFromPastebookPicker = (channel, fn) => {
    ipcMain.handle(channel, (event, ...args) => {
      const picker = windows.pastebookPicker;
      if (!picker || picker.isDestroyed() || event.sender.id !== picker.webContents.id) {
        throw new Error('未授权的调用来源');
      }
      return fn(...args);
    });
  };

  /* ------------------------------------------------ 启动器 */

  handleFromLauncher('launcher:get-state', () => windows.getState());
  handleFromLauncher('launcher:search', (query) => windows.searchAll(String(query || '').slice(0, 500)));
  handleFromLauncher('launcher:portable-apps', (query) =>
    windows.searchPortableApps(String(query || '').slice(0, 500)),
  );
  handleFromLauncher('launcher:search-files', (query, limit) =>
    windows.searchFiles(String(query || '').slice(0, 500), Number(limit) || 40),
  );
  handleFromLauncher('launcher:open-file', (filePath) => windows.openFile(String(filePath || '')));
  handleFromLauncher('launcher:preview-file', (filePath) => windows.filePreview(String(filePath || '')));
  handleFromLauncher('launcher:reveal-file', (filePath) => windows.revealFile(String(filePath || '')));
  handleFromLauncher('launcher:app-icon', (id) => windows.appIcon(String(id || '')));
  handleFromLauncher('launcher:pick-everything', () => windows.pickEverything());
  handleFromLauncher('launcher:execute', (key, query) =>
    windows.execute(String(key || ''), String(query || '').slice(0, 500)),
  );
  handleFromLauncher('launcher:open-smart', (pluginId, code, payload) =>
    windows.openSmart(String(pluginId || ''), String(code || ''), payload),
  );
  handleFromLauncher('launcher:hide', () => windows.hideLauncher());
  handleFromLauncher('launcher:install', () => windows.pickAndInstall());
  handleFromLauncher('launcher:install-path', (source) => windows.installFromPath(String(source || '')));
  handleFromLauncher('launcher:plugin-menu', (pluginId) => windows.showPluginMenu(String(pluginId || '')));
  handleFromLauncher('launcher:reveal-plugin', (pluginId) => windows.revealPlugin(String(pluginId || '')));
  handleFromLauncher('launcher:uninstall-plugin', (pluginId) =>
    windows.uninstallPlugin(String(pluginId || '')),
  );
  handleFromLauncher('launcher:set-plugin-enabled', (pluginId, enabled) =>
    windows.setPluginEnabled(String(pluginId || ''), !!enabled),
  );
  handleFromLauncher('launcher:open-path', (kind) => windows.openDir(kind === 'data' ? 'data' : 'plugins'));
  handleFromLauncher('launcher:set-hotkey', (accelerator) => windows.setHotkey(accelerator));
  handleFromLauncher('launcher:set-pastebook-hotkey', (accelerator) =>
    windows.setPastebookHotkey(accelerator),
  );
  handleFromLauncher('launcher:set-pastebook-paste-hotkey', (accelerator) =>
    windows.setPastebookPasteHotkey(accelerator),
  );
  handleFromLauncher('launcher:set-auto-launch', (enabled) => windows.setAutoLaunch(!!enabled));
  handleFromLauncher('launcher:reload', () => windows.reloadPlugins());
  handleFromLauncher('launcher:quit', () => app.quit());

  /* ------------------------------------------------ 粘贴本选择弹窗 */

  handleFromPastebookPicker('pastebook-picker:items', () => windows.getPastebookPickerItems());
  handleFromPastebookPicker('pastebook-picker:pick', (id) => windows.pickPastebookSnippet(String(id || '')));
  handleFromPastebookPicker('pastebook-picker:close', () => windows.closePastebookPicker());

  /* ------------------------------------------------ 插件窗口外壳 */

  ipcMain.on('shell:action', (event, action) => {
    const win = windows.shellWindowForWebContents(event.sender.id);
    if (!win || win.isDestroyed()) return;
    switch (action) {
      case 'back':
        windows.showLauncher();
        break;
      case 'minimize':
        win.minimize();
        break;
      case 'toggle-maximize':
        if (win.isMaximized()) win.unmaximize();
        else win.maximize();
        break;
      case 'close':
        windows.requestCloseWindow(win);
        break;
      default:
        break;
    }
  });

  ipcMain.on('shell:menu', (event) => {
    const win = windows.shellWindowForWebContents(event.sender.id);
    if (win) windows.showPluginWindowMenu(win);
  });

  ipcMain.on('ct:exit-done', (event) => {
    windows.confirmPluginExit(event.sender.id);
  });

  /* ------------------------------------------------ 插件 API */

  handleFromPlugin('ct:clipboard-read', async () => await clipboard.readText());

  handleFromPlugin('ct:clipboard-write', async (_plugin, _event, text) => {
    if (typeof text !== 'string') throw new Error('copyText 需要字符串参数');
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) throw new Error('文本内容过大');
    await clipboard.writeText(text);
    return true;
  });

  handleFromPlugin('ct:notify', (plugin, _event, payload) => {
    if (!Notification.isSupported()) return false;
    const options = payload && typeof payload === 'object' ? payload : {};
    const title = String(options.title || plugin.name || 'CookieTools').slice(0, 80);
    const body = String(options.body || '').slice(0, 500);
    if (!body) throw new Error('通知内容不能为空');
    new Notification({ title, body, icon: paths.icon, silent: !!options.silent }).show();
    return true;
  });

  handleFromPlugin('ct:quickweb-links', () => quickweb.getLinks());
  handleFromPlugin('ct:quickweb-save', (_plugin, _event, links) => quickweb.saveLinks(links));
  handleFromPlugin('ct:quickweb-open', async (_plugin, _event, link, param) =>
    quickweb.openResolved(link, param),
  );

  handleFromPlugin('ct:open-external', (_plugin, _event, url) => {
    return windows.openExternal(String(url || ''));
  });

  handleFromPlugin('ct:db-get', (plugin, _event, key) => store.getItem(plugin.id, key));
  handleFromPlugin('ct:db-set', (plugin, _event, key, value) => {
    store.setItem(plugin.id, key, value);
    return true;
  });
  handleFromPlugin('ct:db-remove', (plugin, _event, key) => {
    store.removeItem(plugin.id, key);
    return true;
  });
  handleFromPlugin('ct:db-clear', (plugin) => {
    store.clear(plugin.id);
    return true;
  });

  handleFromPlugin('ct:get-path', (plugin) => plugin.dir);
  handleFromPlugin('ct:get-data-path', (plugin) => path.join(paths.dataDir, `${plugin.id}.json`));

  handleFromPlugin('ct:out-plugin', (plugin) => {
    windows.requestClosePlugin(plugin.id);
    return true;
  });

  handleFromPlugin('ct:hide-launcher', () => {
    windows.hideLauncher();
    return true;
  });

  handleFromPlugin('ct:set-height', (plugin, _event, height) => {
    const value = Math.round(Number(height));
    if (!Number.isFinite(value)) throw new Error('setHeight 需要数字参数');
    const clamped = windows.setPluginContentHeight(plugin.id, value);
    if (clamped === null) throw new Error('插件窗口不可用');
    return clamped;
  });

  handleFromPlugin('ct:pick-file', async (plugin, event, options) => {
    const opts = options && typeof options === 'object' ? options : {};
    const win = windows.windowForWebContents(event.sender.id) || undefined;
    const title = typeof opts.title === 'string' ? opts.title.slice(0, 80) : '选择文件';
    const filters = sanitizeFilters(opts.filters);

    if (opts.mode === 'save') {
      const result = await dialog.showSaveDialog(win, {
        title,
        filters,
        defaultPath: typeof opts.defaultPath === 'string' ? opts.defaultPath.slice(0, 500) : undefined,
      });
      if (result.canceled || !result.filePath) return null;
      store.grant(plugin.id, result.filePath, 'write');
      return result.filePath;
    }

    const properties = [];
    if (opts.directory) properties.push('openDirectory');
    else properties.push('openFile');
    if (opts.multi) properties.push('multiSelections');

    const result = await dialog.showOpenDialog(win, {
      title,
      properties,
      filters: opts.directory ? undefined : filters,
    });
    if (result.canceled || !result.filePaths.length) return null;
    for (const file of result.filePaths) store.grant(plugin.id, file, 'read');
    return opts.multi ? result.filePaths : result.filePaths[0];
  });

  handleFromPlugin('ct:read-text-file', async (plugin, _event, target) => {
    const absolute = path.resolve(String(target || ''));
    if (!store.isReadAllowed(plugin, absolute)) {
      throw new Error('该路径未授权访问，请先通过 pickFile 选择文件');
    }
    let stat;
    try {
      stat = await fs.promises.stat(absolute);
    } catch {
      throw new Error('文件不存在');
    }
    if (!stat.isFile()) throw new Error('目标不是文件');
    if (stat.size > MAX_TEXT_BYTES) throw new Error('文件超过 10MB，拒绝读取');
    return fs.promises.readFile(absolute, 'utf8');
  });

  handleFromPlugin('ct:write-text-file', async (plugin, _event, target, content) => {
    const absolute = path.resolve(String(target || ''));
    if (!store.isWriteAllowed(plugin, absolute)) {
      throw new Error('该路径未授权写入，请先通过 pickFile 选择保存位置');
    }
    if (typeof content !== 'string') throw new Error('writeTextFile 需要字符串内容');
    if (Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) throw new Error('内容超过 10MB，拒绝写入');
    try {
      const stat = await fs.promises.stat(absolute).catch(() => null);
      if (stat && stat.isDirectory()) throw new Error('目标是一个目录');
      await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
      await fs.promises.writeFile(absolute, content, 'utf8');
      return true;
    } catch (err) {
      throw new Error(`写入失败: ${err.message}`);
    }
  });

  /* ------------------------------------------------ 本地同步文件能力 */

  const handleSyncFromPlugin = (channel, fn) => {
    ipcMain.on(channel, (event, ...args) => {
      const plugin = windows.pluginForWebContents(event.sender.id);
      if (!plugin) {
        event.returnValue = { ok: false, error: '未授权的插件调用' };
        return;
      }
      try {
        event.returnValue = { ok: true, value: fn(plugin, event, ...args) };
      } catch (err) {
        event.returnValue = { ok: false, error: err.message || '调用失败' };
      }
    });
  };

  handleSyncFromPlugin('ct:sync-open-dialog', (plugin, event, options) => {
    const win = windows.windowForWebContents(event.sender.id) || undefined;
    const dialogOptions = normalizeDialogOptions(options, 'open');
    const paths = win
      ? dialog.showOpenDialogSync(win, dialogOptions)
      : dialog.showOpenDialogSync(dialogOptions);
    if (!paths || !paths.length) return [];
    for (const file of paths) store.grant(plugin.id, file, 'read');
    return paths;
  });

  handleSyncFromPlugin('ct:sync-save-dialog', (plugin, event, options) => {
    const win = windows.windowForWebContents(event.sender.id) || undefined;
    const dialogOptions = normalizeDialogOptions(options, 'save');
    const target = win
      ? dialog.showSaveDialogSync(win, dialogOptions)
      : dialog.showSaveDialogSync(dialogOptions);
    if (!target) return '';
    store.grant(plugin.id, target, 'write');
    return target;
  });

  handleSyncFromPlugin('ct:sync-read-file', (plugin, _event, target) => {
    const absolute = path.resolve(String(target || ''));
    if (!store.isReadAllowed(plugin, absolute)) {
      throw new Error('该文件未授权读取，请先通过选择文件授权');
    }
    const stat = fs.statSync(absolute);
    if (!stat.isFile()) throw new Error('目标不是文件');
    if (stat.size > MAX_SYNC_BYTES) throw new Error('文件超过 100MB，已拒绝读取');
    return new Uint8Array(fs.readFileSync(absolute));
  });

  handleSyncFromPlugin('ct:sync-write-file', (plugin, _event, target, content) => {
    const absolute = path.resolve(String(target || ''));
    if (!store.isWriteAllowed(plugin, absolute)) {
      throw new Error('该文件未授权写入，请先通过保存对话框授权');
    }
    if (typeof content === 'string') {
      if (Buffer.byteLength(content, 'utf8') > MAX_SYNC_BYTES) throw new Error('内容超过 100MB');
      fs.writeFileSync(absolute, content, 'utf8');
      return true;
    }
    let buffer;
    try {
      buffer = Buffer.from(content instanceof Uint8Array ? content : new Uint8Array(content));
    } catch {
      throw new Error('写入内容格式不正确');
    }
    if (buffer.length > MAX_SYNC_BYTES) throw new Error('内容超过 100MB');
    fs.writeFileSync(absolute, buffer);
    return true;
  });

  handleSyncFromPlugin('ct:sync-file-exists', (plugin, _event, target) => {
    const absolute = path.resolve(String(target || ''));
    if (!store.isReadAllowed(plugin, absolute)) return false;
    try {
      return fs.statSync(absolute).isFile();
    } catch {
      return false;
    }
  });

  handleSyncFromPlugin('ct:sync-inflate', (_plugin, _event, input) => {
    let buffer;
    try {
      buffer = Buffer.from(input instanceof Uint8Array ? input : new Uint8Array(input));
    } catch {
      throw new Error('解压数据格式不正确');
    }
    const output = zlib.inflateRawSync(buffer, { maxOutputLength: MAX_INFLATE_BYTES });
    return new Uint8Array(output);
  });

  handleSyncFromPlugin('ct:sync-watch-file', (plugin, event, target) => {
    return windows.watchPluginFile(plugin, path.resolve(String(target || '')), event.sender);
  });

  handleSyncFromPlugin('ct:sync-unwatch-file', (plugin, _event, target) => {
    return windows.unwatchPluginFile(plugin.id, path.resolve(String(target || '')));
  });

  /* ------------------------------------------------ 本地文档数据库 */

  handleFromPlugin('ct:docs-all', (plugin, _event, prefix) => store.allDocs(plugin.id, String(prefix || '')));

  handleFromPlugin('ct:docs-get', (plugin, _event, id) => store.getDoc(plugin.id, String(id || '')));

  handleFromPlugin('ct:docs-put', (plugin, _event, doc) => store.putDoc(plugin.id, doc));

  handleFromPlugin('ct:docs-remove', (plugin, _event, doc) => store.removeDoc(plugin.id, doc));

  /* ------------------------------------------------ 让插件窗口默认拒绝敏感权限 */

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
}

module.exports = { registerIpc };

'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { BrowserWindow, WebContentsView, Menu, dialog, shell, clipboard, screen, app } = require('electron');
const {
  APP_NAME,
  DEFAULT_HOTKEY,
  DEFAULT_PASTEBOOK_HOTKEY,
  DEFAULT_PASTEBOOK_PASTE_HOTKEY,
  SCHEME,
  VERSION,
} = require('./constants');
const { normalizePath } = require('./storage');
const { captureClipboard, listSnippets, pickSnippet, PLUGIN_ID: PASTEBOOK_ID } = require('./pastebook');
const { AppIndex } = require('./apps');
const { EverythingSearch } = require('./everything');
const { previewFile: buildFilePreview } = require('./file-preview');

const LAUNCHER_WIDTH = 880;
const LAUNCHER_HEIGHT = 580;
const PLUGIN_CHROME_HEIGHT = 46;

class WindowManager {
  constructor({ plugins, config, paths, search, store, commands, quickweb, logger = console }) {
    this.plugins = plugins;
    this.config = config;
    this.paths = paths;
    this.search = search;
    this.store = store;
    this.commands = commands;
    this.quickweb = quickweb;
    this.logger = logger;
    this.apps = new AppIndex({ logger });
    this.everything = new EverythingSearch({ config, logger });

    this.launcher = null;
    this.pluginWindows = new Map();
    this.pluginViews = new Map();
    this.pluginByWebContents = new Map();
    this.shellByWebContents = new Map();
    this.fileWatchers = new Map();
    this.pendingCloses = new Map();
    this.hotkeys = null;
    this.hotkeyError = '';
    this.pastebookHotkeyError = '';
    this.pastebookPasteHotkeyError = '';
    this.pastebookPicker = null;
    this.onHotkeyChanged = null;
    this.devMode = process.argv.includes('--dev');
    this.hideLock = false;
    this.quitting = false;
  }

  /* -------------------------------------------------- 启动器窗口 */

  createLauncher() {
    if (this.launcher && !this.launcher.isDestroyed()) return this.launcher;

    const win = new BrowserWindow({
      width: LAUNCHER_WIDTH,
      height: LAUNCHER_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      title: APP_NAME,
      icon: fs.existsSync(this.paths.icon) ? this.paths.icon : undefined,
      webPreferences: {
        preload: this.paths.launcherPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        webviewTag: false,
      },
    });

    win.loadFile(this.paths.launcherHtml);
    win.on('blur', () => {
      if (this.devMode || this.hideLock) return;
      if (win.isVisible()) this.hideLauncher();
    });
    win.on('close', (event) => {
      if (this.quitting) return;
      event.preventDefault();
      this.hideLauncher();
    });
    win.on('closed', () => {
      this.launcher = null;
    });
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(({ url }) => {
      this.openExternal(url);
      return { action: 'deny' };
    });

    if (this.devMode) {
      win.webContents.openDevTools({ mode: 'detach' });
    }

    this.launcher = win;
    return win;
  }

  showLauncher() {
    const win = this.createLauncher();
    if (win.isMinimized()) win.restore();
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const [width] = win.getSize();
    const x = Math.round(display.workArea.x + (display.workArea.width - width) / 2);
    const y = Math.round(display.workArea.y + Math.max(24, display.workArea.height * 0.2));
    win.setPosition(x, y);
    win.show();
    win.focus();
    win.webContents.send('launcher:show');
  }

  hideLauncher() {
    if (this.launcher && !this.launcher.isDestroyed() && this.launcher.isVisible()) {
      this.launcher.hide();
    }
  }

  toggleLauncher() {
    const win = this.createLauncher();
    if (win.isVisible() && win.isFocused()) this.hideLauncher();
    else this.showLauncher();
  }

  openSettings() {
    this.showLauncher();
    const webContents = this.launcher && this.launcher.webContents;
    if (!webContents || webContents.isDestroyed()) return;
    if (webContents.isLoading()) {
      webContents.once('did-finish-load', () => this.send('launcher:open-settings'));
    } else {
      setTimeout(() => this.send('launcher:open-settings'), 40);
    }
  }

  send(channel, payload) {
    if (this.launcher && !this.launcher.isDestroyed()) {
      this.launcher.webContents.send(channel, payload);
    }
  }

  toast(type, message) {
    this.send('launcher:toast', { type, message });
  }

  /* -------------------------------------------------- 状态与执行 */

  getState() {
    this.search.rebuild();
    return {
      appName: APP_NAME,
      version: VERSION,
      hotkey: this.config.get('hotkey') || DEFAULT_HOTKEY,
      hotkeyError: this.hotkeyError,
      pastebookHotkey: this.config.get('pastebookHotkey') || '',
      pastebookHotkeyError: this.pastebookHotkeyError,
      pastebookPasteHotkey: this.config.get('pastebookPasteHotkey') || '',
      pastebookPasteHotkeyError: this.pastebookPasteHotkeyError,
      pastebookAvailable: !!this.plugins.get(PASTEBOOK_ID),
      autoLaunch: !!this.config.get('autoLaunch'),
      autoLaunchActual: app.isPackaged ? !!app.getLoginItemSettings().openAtLogin : null,
      isPackaged: app.isPackaged,
      devMode: this.devMode,
      dirs: {
        plugins: this.paths.pluginsDir,
        data: this.paths.dataDir,
        userData: this.paths.userData,
      },
      plugins: this.plugins.list().map((plugin) => this.plugins.toPublic(plugin)),
      entries: this.search.pluginEntries().map((entry) => this.search.toResult(entry)),
      recents: this.search.recents(this.config.get('recents')),
      firstRun: !!this.config.get('firstRun'),
      everything: this.everything.status(),
      apps: {
        ready: this.apps.ready,
        count: this.apps.count(),
      },
    };
  }

  startAppIndex() {
    this.apps.refresh().catch((err) => this.logger.error('[apps] 初始化应用索引失败:', err));
  }

  looksLikeAppQuery(query) {
    const text = String(query || '').trim();
    return text.length >= 2 && text.length <= 48 && /^[\p{L}\p{N}_ .-]+$/u.test(text);
  }

  async searchAll(rawQuery) {
    const query = String(rawQuery || '').trim();
    if (!query) return [];

    const everythingStatus = this.everything.status();
    const results = this.apps.search(query);
    const quickwebResults = this.quickweb ? this.quickweb.search(query) : [];
    const pluginResults = this.search.search(query);

    // 开始菜单和插件都没有匹配时，用 Everything 找便携软件（如 D:\APPS\geek.exe）。
    if (
      everythingStatus.available &&
      !results.length &&
      !pluginResults.length &&
      this.looksLikeAppQuery(query)
    ) {
      try {
        const files = await this.everything.searchExecutables(query, 8);
        const items = [];
        for (const file of files) {
          const item = await this.apps.addExternalExecutable(file.path, '便携应用');
          if (item) items.push(item);
        }
        for (const item of items) results.push(this.apps.toEntry(item));
      } catch {
        /* Everything 未运行或查询失败时，保留普通搜索结果 */
      }
    }

    if (everythingStatus.available) {
      const label = query.length > 48 ? `${query.slice(0, 48)}…` : query;
      results.push({
        key: 'everything-action',
        kind: 'everything-action',
        title: `文件搜索：${label}`,
        subtitle: '使用 Everything 搜索本机文件',
        icon: '🔍',
        hint: 'Everything',
        query,
      });
    }
    results.push(...quickwebResults, ...pluginResults);
    return results;
  }

  async searchFiles(rawQuery, limit = 40) {
    return this.everything.search(String(rawQuery || ''), limit);
  }

  async openFile(target) {
    const absolute = path.resolve(String(target || ''));
    if (!target || !fs.existsSync(absolute)) return { ok: false, error: '文件不存在或已被移动' };
    const error = await shell.openPath(absolute);
    if (error) return { ok: false, error };
    this.hideLauncher();
    return { ok: true };
  }

  async appIcon(id) {
    return this.apps.icon(String(id || ''), { highRes: true });
  }

  async filePreview(target) {
    return buildFilePreview(String(target || ''));
  }

  revealFile(target) {
    const absolute = path.resolve(String(target || ''));
    if (!target || !fs.existsSync(absolute)) return { ok: false, error: '文件不存在或已被移动' };
    shell.showItemInFolder(absolute);
    return { ok: true };
  }

  pickEverything() {
    this.hideLock = true;
    let selected;
    try {
      selected = dialog.showOpenDialogSync(this.launcher, {
        title: '选择 Everything 命令行 es.exe',
        properties: ['openFile'],
        filters: [{ name: 'Everything 命令行', extensions: ['exe'] }],
      });
    } finally {
      this.hideLock = false;
    }
    if (!selected || !selected.length) return { ok: false, canceled: true };
    const target = selected[0];
    if (!/^es\.exe$/i.test(path.basename(target))) {
      return { ok: false, error: '请选择 Everything 的 es.exe 文件' };
    }
    const status = this.everything.setPath(target);
    if (!status.available) return { ok: false, error: '选择的 es.exe 不存在' };
    return { ok: true, ...status };
  }

  commandContext() {
    return {
      app,
      config: this.config,
      paths: this.paths,
      plugins: this.plugins,
      windows: this,
      toast: (type, message) => this.toast(type, message),
    };
  }

  async execute(key, query = '') {
    const rawKey = String(key || '');
    if (rawKey.startsWith('app:')) {
      const result = await this.apps.launch(rawKey.slice(4));
      if (result.ok) this.hideLauncher();
      return result;
    }
    if (rawKey.startsWith('quickweb:') && this.quickweb) {
      const result = await this.quickweb.openByKey(rawKey, query);
      if (result.ok) this.hideLauncher();
      return result;
    }

    const entry = this.search.get(key);
    if (!entry) return { ok: false, error: '该条目已失效，请重新搜索' };

    if (entry.kind === 'command') {
      const command = this.commands.find((item) => item.id === entry.commandId);
      if (!command) return { ok: false, error: '命令不存在' };
      try {
        await command.run(this.commandContext());
        return { ok: true };
      } catch (err) {
        this.logger.error(`[command] ${command.id} 执行失败:`, err);
        return { ok: false, error: err.message || '命令执行失败' };
      }
    }

    const plugin = this.plugins.get(entry.pluginId);
    if (!plugin) return { ok: false, error: '插件不存在' };
    if (!plugin.enabled) return { ok: false, error: '插件已被禁用' };

    this.config.addRecent(key);
    this.openPlugin(plugin, {
      code: entry.code || '',
      type: 'text',
      payload: this.extractPayload(entry, query),
      from: 'search',
    });
    return { ok: true };
  }

  openSmart(pluginId, code, payload) {
    const plugin = this.plugins.get(String(pluginId || ''));
    if (!plugin) return { ok: false, error: '插件不存在' };
    if (!plugin.enabled) return { ok: false, error: '插件已被禁用' };
    const feature = plugin.features.find((item) => item.code === String(code || ''));
    if (!feature) return { ok: false, error: '插件功能不存在' };

    const text = String(payload ?? '').slice(0, 1024 * 1024);
    this.config.addRecent(`feature:${plugin.id}:${feature.code}`);
    this.openPlugin(plugin, {
      code: feature.code,
      type: 'text',
      payload: text,
      from: 'smart',
    });
    return { ok: true };
  }

  extractPayload(entry, rawQuery) {
    const payload = String(rawQuery || '').trim();
    if (!payload || !entry.feature) return '';
    const cmds = (entry.feature.cmds || []).map((cmd) => cmd.trim()).filter(Boolean);
    cmds.sort((a, b) => b.length - a.length);
    const lower = payload.toLowerCase();

    for (const cmd of cmds) {
      const needle = cmd.toLowerCase();
      if (lower === needle) return '';
      if (!lower.startsWith(needle)) continue;
      const rest = payload.slice(cmd.length);
      if (!rest) return '';
      if (/^[\s:：,，]+/.test(rest)) return rest.replace(/^[\s:：,，]+/, '').trim();
      // 命令词后面直接跟数字/符号时也视为参数，例如「时间戳1796214455」
      if (/^[0-9"'[{]/.test(rest)) return rest.trim();
    }
    return '';
  }

  /* -------------------------------------------------- 插件窗口 */

  pluginUrl(plugin) {
    const mainPath = String(plugin.main || 'index.html')
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    return `${SCHEME}://${plugin.id}/${mainPath}`;
  }

  pluginLogoUrl(plugin) {
    if (!plugin.logo) return '';
    return `${SCHEME}://${plugin.id}/${plugin.logo
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/')}`;
  }

  updatePluginViewBounds(pluginId) {
    const win = this.pluginWindows.get(pluginId);
    const view = this.pluginViews.get(pluginId);
    if (!win || win.isDestroyed() || !view) return;
    const [width, height] = win.getContentSize();
    view.setBounds({
      x: 0,
      y: PLUGIN_CHROME_HEIGHT,
      width,
      height: Math.max(0, height - PLUGIN_CHROME_HEIGHT),
    });
  }

  setPluginContentHeight(pluginId, height) {
    const win = this.windowForPlugin(pluginId);
    if (!win) return null;
    const clamped = Math.min(1400, Math.max(240, Math.round(Number(height))));
    const [width] = win.getContentSize();
    win.setContentSize(width, clamped + PLUGIN_CHROME_HEIGHT);
    this.updatePluginViewBounds(pluginId);
    return clamped;
  }

  openPlugin(plugin, action = {}) {
    this.hideLauncher();

    const existing = this.pluginWindows.get(plugin.id);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      const existingView = this.pluginViews.get(plugin.id);
      if (existingView) {
        existingView.webContents.send('ct:enter', action);
        existingView.webContents.focus();
      }
      return existing;
    }

    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const width = Math.min(plugin.window.width, Math.floor(display.workArea.width * 0.92));
    const maxContentHeight = Math.max(320, Math.floor(display.workArea.height * 0.92) - PLUGIN_CHROME_HEIGHT);
    const contentHeight = Math.min(plugin.window.height, maxContentHeight);

    const win = new BrowserWindow({
      width,
      height: contentHeight + PLUGIN_CHROME_HEIGHT,
      minWidth: Math.min(420, width),
      minHeight: 280 + PLUGIN_CHROME_HEIGHT,
      show: false,
      frame: false,
      title: plugin.name,
      icon: fs.existsSync(this.paths.icon) ? this.paths.icon : undefined,
      backgroundColor: '#17191f',
      webPreferences: {
        preload: this.paths.pluginShellPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        webviewTag: false,
        devTools: false,
      },
    });

    const shellWebContentsId = win.webContents.id;
    this.pluginWindows.set(plugin.id, win);
    this.shellByWebContents.set(shellWebContentsId, plugin.id);
    win.setMenu(null);
    win
      .loadFile(this.paths.pluginShellHtml, {
        query: {
          name: plugin.name,
          icon: plugin.icon || '🧩',
          logo: this.pluginLogoUrl(plugin),
          id: plugin.id,
        },
      })
      .catch((err) => this.logger.error('[plugin-shell] 加载失败:', err));

    const view = new WebContentsView({
      webPreferences: {
        preload: this.paths.pluginPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        webviewTag: false,
        devTools: true,
        additionalArguments: [
          `--ct-plugin-id=${plugin.id}`,
          `--ct-plugin-name=${encodeURIComponent(plugin.name)}`,
          `--ct-version=${VERSION}`,
          `--ct-plugin-dir=${encodeURIComponent(plugin.dir)}`,
          `--ct-data-dir=${encodeURIComponent(this.paths.dataDir)}`,
        ],
      },
    });

    view.setBackgroundColor('#17191f');
    win.contentView.addChildView(view);
    this.pluginViews.set(plugin.id, view);

    const pluginWebContentsId = view.webContents.id;
    this.pluginByWebContents.set(pluginWebContentsId, plugin.id);
    this.updatePluginViewBounds(plugin.id);

    win.once('ready-to-show', () => {
      win.show();
      view.webContents.focus();
    });
    win.on('close', (event) => {
      if (this.quitting || win.__ctAllowClose) return;
      event.preventDefault();
      this.requestClosePlugin(plugin.id);
    });
    win.on('focus', () => {
      if (!win.isDestroyed() && view.webContents && !view.webContents.isDestroyed()) {
        view.webContents.focus();
      }
    });
    win.on('resize', () => this.updatePluginViewBounds(plugin.id));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft') {
        event.preventDefault();
        this.showLauncher();
      }
    });

    view.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
      if (isMainFrame) this.cleanupPluginWatchers(plugin.id);
    });
    view.webContents.on('render-process-gone', () => {
      this.cleanupPluginWatchers(plugin.id);
    });
    view.webContents.on('did-finish-load', () => {
      view.webContents.send('ct:enter', action);
      view.webContents.focus();
    });
    view.webContents.on('will-navigate', (event, url) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === `${SCHEME}:` && parsed.hostname === plugin.id) return;
        event.preventDefault();
        this.openExternal(url);
      } catch {
        event.preventDefault();
      }
    });
    view.webContents.setWindowOpenHandler(({ url }) => {
      this.openExternal(url);
      return { action: 'deny' };
    });
    view.webContents.on('will-attach-webview', (event) => event.preventDefault());
    view.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = String(input.key || '').toLowerCase();
      const isDevTools = input.key === 'F12' || (input.control && input.shift && key === 'i');
      if (isDevTools) {
        view.webContents.toggleDevTools();
        event.preventDefault();
      } else if (input.key === 'F5') {
        view.webContents.reload();
        event.preventDefault();
      } else if (input.alt && input.key === 'ArrowLeft') {
        event.preventDefault();
        this.showLauncher();
      } else if (input.control && key === 'w') {
        event.preventDefault();
        win.close();
      }
    });
    view.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
      if (errorCode === -3) return;
      this.logger.error(`[plugin] ${plugin.id} 加载失败 ${errorCode} ${errorDescription} ${validatedURL}`);
      dialog
        .showMessageBox(win, {
          type: 'error',
          title: '插件加载失败',
          message: `无法加载「${plugin.name}」`,
          detail: `${errorDescription || '未知错误'} (${errorCode})`,
          buttons: ['关闭'],
        })
        .then(() => win.close())
        .catch(() => {});
    });
    win.on('closed', () => {
      this.pluginWindows.delete(plugin.id);
      this.pluginViews.delete(plugin.id);
      this.pluginByWebContents.delete(pluginWebContentsId);
      this.shellByWebContents.delete(shellWebContentsId);
      const pending = this.pendingCloses.get(plugin.id);
      if (pending) clearTimeout(pending.timer);
      this.pendingCloses.delete(plugin.id);
      this.cleanupPluginWatchers(plugin.id);
      try {
        if (view.webContents && !view.webContents.isDestroyed()) view.webContents.close();
      } catch {
        /* ignore */
      }

      // 关闭最后一个插件窗口后回到主页面，而不是留下一个看不见的应用
      if (this.quitting) return;
      setTimeout(() => {
        if (this.quitting || this.pluginWindows.size > 0) return;
        if (!this.launcher || this.launcher.isDestroyed() || this.launcher.isVisible()) return;
        this.showLauncher();
        setTimeout(() => {
          this.toast('info', `已返回主菜单，按 Enter 可重新打开「${plugin.name}」`);
        }, 160);
      }, 80);
    });

    view.webContents.loadURL(this.pluginUrl(plugin)).catch((err) => {
      this.logger.error(`[plugin] ${plugin.id} loadURL 失败:`, err);
    });
    return win;
  }

  showPluginWindowMenu(win) {
    if (!win || win.isDestroyed()) return;
    const pluginId = this.shellByWebContents.get(win.webContents.id);
    if (!pluginId) return;
    const view = this.pluginViews.get(pluginId);
    if (!view) return;

    const menu = Menu.buildFromTemplate([
      { label: '返回主菜单', accelerator: 'Alt+Left', click: () => this.showLauncher() },
      { type: 'separator' },
      { label: '重新加载', accelerator: 'F5', click: () => view.webContents.reload() },
      { label: '开发者工具', accelerator: 'F12', click: () => view.webContents.toggleDevTools() },
      { type: 'separator' },
      { label: '关闭插件', accelerator: 'CmdOrCtrl+W', click: () => this.requestCloseWindow(win) },
    ]);
    menu.popup({ window: win });
  }

  pluginForWebContents(webContentsId) {
    const pluginId = this.pluginByWebContents.get(webContentsId);
    return pluginId ? this.plugins.get(pluginId) : null;
  }

  windowForWebContents(webContentsId) {
    const pluginId = this.pluginByWebContents.get(webContentsId);
    return pluginId ? this.windowForPlugin(pluginId) : null;
  }

  shellWindowForWebContents(webContentsId) {
    const pluginId = this.shellByWebContents.get(webContentsId);
    return pluginId ? this.windowForPlugin(pluginId) : null;
  }

  windowForPlugin(pluginId) {
    const win = this.pluginWindows.get(pluginId);
    return win && !win.isDestroyed() ? win : null;
  }

  closePluginWindows(pluginId) {
    const win = this.windowForPlugin(pluginId);
    if (!win) return;
    win.__ctAllowClose = true;
    win.close();
  }

  requestCloseWindow(win) {
    if (!win || win.isDestroyed()) return;
    const pluginId = this.shellByWebContents.get(win.webContents.id);
    if (pluginId) this.requestClosePlugin(pluginId);
    else win.close();
  }

  requestClosePlugin(pluginId) {
    const win = this.windowForPlugin(pluginId);
    if (!win || win.isDestroyed() || win.__ctClosing) return;
    win.__ctClosing = true;

    const finish = () => {
      const pending = this.pendingCloses.get(pluginId);
      if (pending) clearTimeout(pending.timer);
      this.pendingCloses.delete(pluginId);
      if (!win.isDestroyed()) {
        win.__ctAllowClose = true;
        win.close();
      }
    };

    const timer = setTimeout(finish, 800);
    this.pendingCloses.set(pluginId, { win, finish, timer });

    const view = this.pluginViews.get(pluginId);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.send('ct:exit');
    } else {
      finish();
    }
  }

  confirmPluginExit(webContentsId) {
    const pluginId = this.pluginByWebContents.get(webContentsId);
    if (!pluginId) return;
    const pending = this.pendingCloses.get(pluginId);
    if (pending) pending.finish();
  }

  watchPluginFile(plugin, target, webContents) {
    const absolute = normalizePath(target);
    if (!this.store.isReadAllowed(plugin, absolute)) {
      throw new Error('该文件未授权监视，请先通过打开文件对话框选择');
    }

    const key = `${plugin.id}\u0000${absolute}`;
    if (this.fileWatchers.has(key)) return { ok: true, path: absolute };

    const watcher = (curr, prev) => {
      if (!webContents || webContents.isDestroyed()) return;
      const exists = curr.mtimeMs !== 0;
      if (exists && curr.mtimeMs === prev.mtimeMs && curr.size === prev.size) return;
      if (!exists && !prev.mtimeMs) return;
      webContents.send('ct:fs-watch', {
        path: absolute,
        exists,
        mtime: curr.mtimeMs,
        size: curr.size,
      });
    };

    try {
      fs.watchFile(absolute, { interval: 500, persistent: false }, watcher);
    } catch (err) {
      throw new Error(`监视文件失败: ${err.message}`);
    }
    this.fileWatchers.set(key, { pluginId: plugin.id, path: absolute, watcher });
    return { ok: true, path: absolute };
  }

  unwatchPluginFile(pluginId, target) {
    const absolute = normalizePath(target);
    const key = `${pluginId}\u0000${absolute}`;
    const record = this.fileWatchers.get(key);
    if (!record) return { ok: true };
    try {
      fs.unwatchFile(record.path, record.watcher);
    } catch {
      /* ignore */
    }
    this.fileWatchers.delete(key);
    return { ok: true };
  }

  cleanupPluginWatchers(pluginId) {
    for (const [key, record] of this.fileWatchers) {
      if (record.pluginId !== pluginId) continue;
      try {
        fs.unwatchFile(record.path, record.watcher);
      } catch {
        /* ignore */
      }
      this.fileWatchers.delete(key);
    }
  }

  openExternal(url) {
    try {
      const parsed = new URL(String(url));
      if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return false;
      shell.openExternal(parsed.href).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  /* -------------------------------------------------- 安装 / 卸载 / 设置 */

  async withDialog(fn) {
    const wasVisible = !!this.launcher && this.launcher.isVisible();
    this.hideLock = true;
    try {
      return await fn();
    } finally {
      this.hideLock = false;
      if (wasVisible && this.launcher && !this.launcher.isDestroyed()) {
        this.launcher.show();
        this.launcher.focus();
      }
    }
  }

  async pickAndInstall() {
    const result = await this.withDialog(() =>
      dialog.showOpenDialog(this.launcher, {
        title: '选择插件文件夹或插件包',
        properties: ['openFile', 'openDirectory'],
        filters: [
          { name: '插件包', extensions: ['zip', 'ctp', 'ctplugin'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      }),
    );
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

    let last = { ok: false, error: '' };
    for (const source of result.filePaths) {
      last = await this.installFromPath(source);
      if (!last.ok) break;
    }
    return last;
  }

  async installFromPath(source, options = {}) {
    let force = !!options.force;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const plugin = await this.plugins.install(source, { force });
        this.search.rebuild();
        this.send('launcher:plugins-changed');
        this.toast('success', `已安装插件「${plugin.name}」`);
        return { ok: true, plugin: this.plugins.toPublic(plugin) };
      } catch (err) {
        if (err.code === 'EEXIST' && !force) {
          const answer = await this.withDialog(() =>
            dialog.showMessageBox(this.launcher, {
              type: 'warning',
              title: '插件已安装',
              message: `「${err.pluginName || '该插件'}」已存在`,
              detail: '是否覆盖安装？覆盖后插件目录中的旧文件会被替换。',
              buttons: ['覆盖安装', '取消'],
              defaultId: 0,
              cancelId: 1,
              noLink: true,
            }),
          );
          if (answer.response === 0) {
            force = true;
            continue;
          }
          return { ok: false, canceled: true };
        }
        this.logger.warn('[install] 安装失败:', err);
        this.toast('error', err.message || '安装失败');
        return { ok: false, error: err.message || '安装失败' };
      }
    }
    return { ok: false, error: '安装失败' };
  }

  async uninstallPlugin(pluginId) {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return { ok: false, error: '插件不存在' };
    if (plugin.builtin) return { ok: false, error: '内置插件不能卸载' };

    const answer = await this.withDialog(() =>
      dialog.showMessageBox(this.launcher, {
        type: 'warning',
        title: '卸载插件',
        message: `确定要卸载「${plugin.name}」吗？`,
        detail: '插件目录与通过 dbStorage 保存的数据都会被删除，且无法恢复。',
        buttons: ['卸载', '取消'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      }),
    );
    if (answer.response !== 0) return { ok: false, canceled: true };

    try {
      this.closePluginWindows(plugin.id);
      await this.plugins.uninstall(plugin.id);
      this.store.removePlugin(plugin.id);
      this.search.rebuild();
      this.send('launcher:plugins-changed');
      this.toast('info', `已卸载「${plugin.name}」`);
      return { ok: true };
    } catch (err) {
      this.toast('error', err.message || '卸载失败');
      return { ok: false, error: err.message || '卸载失败' };
    }
  }

  async setPluginEnabled(pluginId, enabled) {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return { ok: false, error: '插件不存在' };
    await this.plugins.setEnabled(pluginId, enabled);
    if (!enabled) this.closePluginWindows(pluginId);
    this.search.rebuild();
    this.send('launcher:plugins-changed');
    return { ok: true };
  }

  showPluginMenu(pluginId) {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return;

    const template = [
      { label: '打开插件', click: () => this.openPlugin(plugin) },
      {
        label: '复制插件 ID',
        click: () => clipboard.writeText(plugin.id).catch(() => {}),
      },
      {
        label: '在资源管理器中显示',
        click: () => this.revealPlugin(plugin.id),
      },
      { type: 'separator' },
      {
        label: plugin.enabled ? '禁用插件' : '启用插件',
        click: () => this.setPluginEnabled(plugin.id, !plugin.enabled).catch(() => {}),
      },
    ];
    if (!plugin.builtin) {
      template.push(
        { type: 'separator' },
        { label: '卸载插件…', click: () => this.uninstallPlugin(plugin.id).catch(() => {}) },
      );
    }

    const menu = Menu.buildFromTemplate(template);
    menu.on('menu-will-close', () => {
      this.hideLock = false;
    });
    this.hideLock = true;
    menu.popup({ window: this.launcher || undefined });
  }

  revealPlugin(pluginId) {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return { ok: false, error: '插件不存在' };
    shell.showItemInFolder(path.join(plugin.dir, 'plugin.json'));
    return { ok: true };
  }

  async openDir(kind) {
    const dir = kind === 'data' ? this.paths.dataDir : this.paths.pluginsDir;
    try {
      await fsp.mkdir(dir, { recursive: true });
      const error = await shell.openPath(dir);
      if (error) throw new Error(error);
      return { ok: true };
    } catch (err) {
      this.toast('error', `打开目录失败: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }

  async reloadPlugins(options = {}) {
    await this.plugins.load();
    for (const [pluginId, win] of this.pluginWindows) {
      const plugin = this.plugins.get(pluginId);
      if (!plugin || !plugin.enabled) win.close();
    }
    this.search.rebuild();
    this.send('launcher:plugins-changed');
    if (!options.silent) this.toast('success', `已重新加载 ${this.plugins.list().length} 个插件`);
    return { ok: true, count: this.plugins.list().length };
  }

  /* -------------------------------------------------- 快捷键 / 开机自启 */

  registerInitialHotkey(hotkeyManager) {
    this.hotkeys = hotkeyManager;
    this.hotkeyError = '';
    const preferred = this.config.get('hotkey') || DEFAULT_HOTKEY;
    const candidates = [preferred, 'Alt+Space', 'Control+Alt+Space', 'Control+Shift+Space', 'Alt+Z'].filter(
      (value, index, list) => list.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index,
    );

    let lastError = '';
    for (const candidate of candidates) {
      const result = this.hotkeys.register('launcher', candidate, () => this.toggleLauncher());
      if (result.ok) {
        if (candidate !== preferred) {
          this.config.set('hotkey', candidate);
          this.hotkeyError = `${preferred} 被占用，已自动改用 ${candidate}，可在偏好设置中修改`;
        }
        return result;
      }
      lastError = result.error;
    }

    this.hotkeyError = lastError || '全局快捷键注册失败';
    return { ok: false, error: this.hotkeyError };
  }

  registerPastebookHotkey() {
    if (!this.hotkeys) return { ok: false, error: '快捷键未初始化' };
    if (!this.plugins.get(PASTEBOOK_ID)) return { ok: false, error: '粘贴本插件不存在' };
    const configured = this.config.get('pastebookHotkey');
    const preferred = typeof configured === 'string' ? configured.trim() : DEFAULT_PASTEBOOK_HOTKEY;
    if (!preferred) {
      this.pastebookHotkeyError = '';
      return { ok: true, accelerator: '' };
    }

    const candidates = [preferred, DEFAULT_PASTEBOOK_HOTKEY, 'Control+Alt+C', 'Alt+X'].filter(
      (value, index, list) =>
        !!value && list.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index,
    );

    let lastError = '';
    for (const candidate of candidates) {
      const result = this.hotkeys.register('pastebook', candidate, () => this.capturePastebookClipboard());
      if (result.ok) {
        if (candidate !== preferred) {
          this.config.set('pastebookHotkey', candidate);
          this.pastebookHotkeyError = `${preferred} 被占用，已自动改用 ${candidate}，可在偏好设置中修改`;
        } else {
          this.pastebookHotkeyError = '';
        }
        return result;
      }
      lastError = result.error;
    }

    this.pastebookHotkeyError = lastError || '粘贴本快捷键注册失败';
    return { ok: false, error: this.pastebookHotkeyError };
  }

  setPastebookHotkey(accelerator) {
    if (!this.hotkeys) return { ok: false, error: '快捷键未初始化' };
    if (!this.plugins.get(PASTEBOOK_ID)) return { ok: false, error: '粘贴本插件不存在' };
    const value = typeof accelerator === 'string' ? accelerator.trim() : '';

    if (!value) {
      this.hotkeys.unregister('pastebook');
      this.config.set('pastebookHotkey', '');
      this.pastebookHotkeyError = '';
      this.send('launcher:plugins-changed');
      return { ok: true, accelerator: '' };
    }

    const result = this.hotkeys.register('pastebook', value, () => this.capturePastebookClipboard());
    if (result.ok) {
      this.config.set('pastebookHotkey', result.accelerator);
      this.pastebookHotkeyError = '';
    } else {
      this.pastebookHotkeyError = result.error;
    }
    this.send('launcher:plugins-changed');
    return result;
  }

  async capturePastebookClipboard() {
    const result = await captureClipboard({ store: this.store, config: this.config });
    if (result.ok) this.notifyPastebookChanged();
    return result;
  }

  showPastebookPicker() {
    if (this.pastebookPicker && !this.pastebookPicker.isDestroyed()) {
      this.pastebookPicker.focus();
      return;
    }

    const win = new BrowserWindow({
      width: 560,
      height: 480,
      show: false,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      backgroundColor: '#17191f',
      title: '粘贴本 · 选择片段',
      webPreferences: {
        preload: this.paths.pastebookPickerPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.loadFile(this.paths.pastebookPickerHtml);
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    win.on('blur', () => this.closePastebookPicker());
    win.on('closed', () => {
      if (this.pastebookPicker === win) this.pastebookPicker = null;
    });
    this.pastebookPicker = win;
  }

  closePastebookPicker() {
    const win = this.pastebookPicker;
    this.pastebookPicker = null;
    if (win && !win.isDestroyed()) win.close();
  }

  getPastebookPickerItems() {
    return listSnippets({ store: this.store, config: this.config });
  }

  async pickPastebookSnippet(id) {
    const result = await pickSnippet({ store: this.store, config: this.config, id });
    if (result.ok) this.closePastebookPicker();
    return result;
  }

  registerPastebookPasteHotkey() {
    if (!this.hotkeys) return { ok: false, error: '快捷键未初始化' };
    if (!this.plugins.get(PASTEBOOK_ID)) return { ok: false, error: '粘贴本插件不存在' };
    const configured = this.config.get('pastebookPasteHotkey');
    const preferred = typeof configured === 'string' ? configured.trim() : DEFAULT_PASTEBOOK_PASTE_HOTKEY;
    if (!preferred) {
      this.pastebookPasteHotkeyError = '';
      return { ok: true, accelerator: '' };
    }

    const candidates = [preferred, DEFAULT_PASTEBOOK_PASTE_HOTKEY, 'Control+Alt+V', 'Alt+B'].filter(
      (value, index, list) =>
        !!value && list.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index,
    );

    let lastError = '';
    for (const candidate of candidates) {
      const result = this.hotkeys.register('pastebook-paste', candidate, () => this.showPastebookPicker());
      if (result.ok) {
        if (candidate !== preferred) {
          this.config.set('pastebookPasteHotkey', candidate);
          this.pastebookPasteHotkeyError = `${preferred} 被占用，已自动改用 ${candidate}，可在偏好设置中修改`;
        } else {
          this.pastebookPasteHotkeyError = '';
        }
        return result;
      }
      lastError = result.error;
    }

    this.pastebookPasteHotkeyError = lastError || '快捷粘贴快捷键注册失败';
    return { ok: false, error: this.pastebookPasteHotkeyError };
  }

  setPastebookPasteHotkey(accelerator) {
    if (!this.hotkeys) return { ok: false, error: '快捷键未初始化' };
    if (!this.plugins.get(PASTEBOOK_ID)) return { ok: false, error: '粘贴本插件不存在' };
    const value = typeof accelerator === 'string' ? accelerator.trim() : '';

    if (!value) {
      this.hotkeys.unregister('pastebook-paste');
      this.config.set('pastebookPasteHotkey', '');
      this.pastebookPasteHotkeyError = '';
      this.send('launcher:plugins-changed');
      return { ok: true, accelerator: '' };
    }

    const result = this.hotkeys.register('pastebook-paste', value, () => this.showPastebookPicker());
    if (result.ok) {
      this.config.set('pastebookPasteHotkey', result.accelerator);
      this.pastebookPasteHotkeyError = '';
    } else {
      this.pastebookPasteHotkeyError = result.error;
    }
    this.send('launcher:plugins-changed');
    return result;
  }

  notifyPastebookChanged() {
    const view = this.pluginViews.get(PASTEBOOK_ID);
    if (!view || !view.webContents || view.webContents.isDestroyed()) return;
    try {
      view.webContents.send('ct:pastebook-changed');
    } catch {
      /* ignore */
    }
  }

  setHotkey(accelerator) {
    if (!this.hotkeys) return { ok: false, error: '快捷键未初始化' };
    const result = this.hotkeys.register('launcher', accelerator, () => this.toggleLauncher());
    if (result.ok) {
      this.config.set('hotkey', result.accelerator);
      this.hotkeyError = '';
      if (this.onHotkeyChanged) this.onHotkeyChanged(result.accelerator);
    } else {
      this.hotkeyError = result.error;
    }
    this.send('launcher:plugins-changed');
    return result;
  }

  loginItemOptions(enabled) {
    const options = { openAtLogin: !!enabled };
    if (process.platform === 'win32') {
      options.path = process.execPath;
      options.args = [];
    }
    return options;
  }

  syncAutoLaunch() {
    if (!app.isPackaged) return { ok: true, synchronized: false };
    const enabled = !!this.config.get('autoLaunch');
    try {
      app.setLoginItemSettings(this.loginItemOptions(enabled));
      const actual = !!app.getLoginItemSettings().openAtLogin;
      if (actual !== enabled) {
        return { ok: false, error: '系统未接受开机自启设置，请在系统启动项设置中检查' };
      }
      return { ok: true, synchronized: true, enabled };
    } catch (err) {
      return { ok: false, error: err.message || '同步开机自启失败' };
    }
  }

  setAutoLaunch(enabled) {
    const want = !!enabled;
    this.config.set('autoLaunch', want);
    if (!app.isPackaged) {
      return { ok: true, note: '开发模式下仅记录设置，运行安装包后生效' };
    }

    try {
      app.setLoginItemSettings(this.loginItemOptions(want));
      const actual = !!app.getLoginItemSettings().openAtLogin;
      if (actual !== want) {
        return { ok: false, error: '系统未接受开机自启设置，请在系统启动项设置中检查' };
      }
      return { ok: true, note: want ? '已开启开机自启' : '已关闭开机自启' };
    } catch (err) {
      return { ok: false, error: err.message || '设置开机自启失败' };
    }
  }

  prepareQuit() {
    this.quitting = true;
    for (const pending of this.pendingCloses.values()) clearTimeout(pending.timer);
    this.pendingCloses.clear();
    for (const record of this.fileWatchers.values()) {
      try {
        fs.unwatchFile(record.path, record.watcher);
      } catch {
        /* ignore */
      }
    }
    this.fileWatchers.clear();
    for (const view of this.pluginViews.values()) {
      try {
        if (view.webContents && !view.webContents.isDestroyed()) view.webContents.close();
      } catch {
        /* ignore */
      }
    }
    for (const win of this.pluginWindows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.pluginWindows.clear();
    this.pluginViews.clear();
    this.pluginByWebContents.clear();
    this.shellByWebContents.clear();
    this.closePastebookPicker();
  }
}

module.exports = { WindowManager };

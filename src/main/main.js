'use strict';

const fsp = require('fs/promises');
const { app, Menu, dialog, Notification } = require('electron');
const { APP_ID, APP_NAME } = require('./constants');
const { getPaths } = require('./paths');
const { Config } = require('./config');
const { PluginManager } = require('./plugin-manager');
const { SearchService } = require('./search');
const { PluginStore } = require('./storage');
const { WindowManager } = require('./windows');
const { createCommands } = require('./commands');
const { HotkeyManager } = require('./hotkey');
const { registerScheme, registerProtocolHandler } = require('./protocol');
const { registerIpc } = require('./ipc');
const { createTray } = require('./tray');

registerScheme();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setAppUserModelId(APP_ID);
  app.on('second-instance', () => {
    if (global.__cookieTools) global.__cookieTools.windows.showLauncher();
  });
}

let context = null;

async function bootstrap() {
  const paths = getPaths();
  await fsp.mkdir(paths.pluginsDir, { recursive: true });
  await fsp.mkdir(paths.dataDir, { recursive: true });

  Menu.setApplicationMenu(null);

  const config = new Config(paths.configFile);
  const plugins = new PluginManager({ paths, config });
  await plugins.load();

  registerProtocolHandler(plugins);

  const store = new PluginStore({ dataDir: paths.dataDir });
  const commands = createCommands();
  const search = new SearchService({ plugins, commands });
  const windows = new WindowManager({ plugins, config, paths, search, store, commands });

  registerIpc({ windows, paths, store });

  windows.createLauncher();
  windows.startAppIndex();
  const tray = createTray({ windows, config, plugins });

  const hotkeys = new HotkeyManager();
  const hotkeyResult = windows.registerInitialHotkey(hotkeys);
  if (!hotkeyResult.ok) {
    console.warn(`[hotkey] 快捷键注册失败: ${hotkeyResult.error}`);
  }
  windows.onHotkeyChanged = () => tray.refresh();
  tray.refresh();

  context = { windows, plugins, config, paths, store, search, tray, hotkeys };
  global.__cookieTools = context;

  windows.showLauncher();
  if (windows.hotkeyError) {
    setTimeout(() => windows.toast('info', windows.hotkeyError), 900);
    if (Notification.isSupported()) {
      new Notification({ title: '全局快捷键提示', body: windows.hotkeyError }).show();
    }
  }
  if (config.get('firstRun')) {
    setTimeout(() => config.set('firstRun', false), 2000);
  }

  app.on('before-quit', () => {
    if (windows) windows.prepareQuit();
    if (hotkeys) hotkeys.unregisterAll();
  });

  if (!app.isPackaged && process.argv.includes('--smoke')) {
    require('../../scripts/smoke').run(context, { paths });
  }
}

if (gotLock) {
  if (process.argv.includes('--smoke')) {
    setTimeout(() => {
      console.error('SMOKE_TIMEOUT');
      app.exit(2);
    }, 120000);
  }

  app
    .whenReady()
    .then(bootstrap)
    .catch((err) => {
      console.error('[bootstrap] 启动失败:', err);
      dialog.showErrorBox(`${APP_NAME} 启动失败`, String(err && err.stack ? err.stack : err));
      app.quit();
    });

  app.on('window-all-closed', () => {
    // 常驻托盘，不退出
  });

  app.on('activate', () => {
    if (context) context.windows.showLauncher();
  });

  app.on('will-quit', () => {
    if (context && context.hotkeys) context.hotkeys.unregisterAll();
  });
}

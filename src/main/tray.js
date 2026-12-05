'use strict';

const fs = require('fs');
const { Tray, Menu, nativeImage, app } = require('electron');
const { APP_NAME } = require('./constants');

function createTray({ windows, config, plugins }) {
  const iconPath = windows.paths.trayIcon;
  let image = nativeImage.createEmpty();
  if (fs.existsSync(iconPath)) {
    image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) image = image.resize({ width: 16, height: 16 });
  }

  const tray = new Tray(image);

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: `显示 ${APP_NAME}`, click: () => windows.showLauncher() },
      { label: `当前快捷键：${config.get('hotkey')}`, enabled: false },
      { type: 'separator' },
      { label: '安装插件…', click: () => windows.pickAndInstall().catch(() => {}) },
      { label: '打开插件目录', click: () => windows.openDir('plugins').catch(() => {}) },
      { label: '打开数据目录', click: () => windows.openDir('data').catch(() => {}) },
      { label: '偏好设置…', click: () => windows.openSettings() },
      { label: '重新加载插件', click: () => windows.reloadPlugins().catch(() => {}) },
      { type: 'separator' },
      {
        label: `已加载 ${plugins.list().length} 个插件`,
        enabled: false,
      },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]);

  const refresh = () => {
    tray.setToolTip(`${APP_NAME} · ${config.get('hotkey')}`);
    tray.setContextMenu(buildMenu());
  };

  refresh();
  tray.on('click', () => windows.toggleLauncher());
  tray.on('double-click', () => windows.showLauncher());

  return { tray, refresh };
}

module.exports = { createTray };

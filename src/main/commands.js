'use strict';

const { app } = require('electron');

function createCommands() {
  return [
    {
      id: 'install',
      title: '安装插件',
      subtitle: '从插件文件夹或 zip 插件包安装',
      icon: '📦',
      cmds: ['安装插件', '安装', 'install', '导入插件', '添加插件'],
      run: (ctx) => ctx.windows.pickAndInstall(),
    },
    {
      id: 'plugins-dir',
      title: '打开插件目录',
      subtitle: '把插件文件夹放到这里即可被加载',
      icon: '📁',
      cmds: ['打开插件目录', '插件目录', 'plugins'],
      run: (ctx) => ctx.windows.openDir('plugins'),
    },
    {
      id: 'data-dir',
      title: '打开插件数据目录',
      subtitle: '插件通过 dbStorage 保存的数据',
      icon: '🗂️',
      cmds: ['打开数据目录', '数据目录', 'data'],
      run: (ctx) => ctx.windows.openDir('data'),
    },
    {
      id: 'reload',
      title: '重新加载插件',
      subtitle: '重新扫描插件目录',
      icon: '🔄',
      cmds: ['重新加载插件', '刷新插件', 'reload', 'reload plugins'],
      run: (ctx) => ctx.windows.reloadPlugins({ silent: false }),
    },
    {
      id: 'settings',
      title: '偏好设置',
      subtitle: '快捷键、开机自启与插件管理',
      icon: '⚙️',
      cmds: ['设置', '偏好设置', 'settings', 'preferences'],
      run: (ctx) => ctx.windows.openSettings(),
    },
    {
      id: 'quit',
      title: '退出 CookieTools',
      subtitle: '关闭启动器与所有插件窗口',
      icon: '⏻',
      cmds: ['退出', '退出 CookieTools', 'quit', 'exit'],
      run: () => app.quit(),
    },
  ];
}

module.exports = { createCommands };

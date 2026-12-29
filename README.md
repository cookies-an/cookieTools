# CookieTools

[![Release](https://img.shields.io/github/v/release/cookies-an/cookieTools?label=release)](https://github.com/cookies-an/cookieTools/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-ffb86c)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-6c91ff)](https://github.com/cookies-an/cookieTools/releases/latest)

一个本地桌面启动器：按下快捷键唤起搜索框，搜索插件与功能，回车即可运行插件。插件就是一个本地网页，通过 `window.ct` 调用剪贴板、通知、本地文件与持久化存储等桌面能力。

[下载最新版安装包](https://github.com/cookies-an/cookieTools/releases/latest) · [使用说明](#使用) · [插件开发](#插件开发)

技术栈：Electron（主进程 + 沙箱渲染进程）+ 原生 HTML / CSS / JavaScript，无前端框架。

## 软件依赖

### 运行安装包

| 软件                                                                                             | 用途                                                  | 是否必需         |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ---------------- |
| CookieTools                                                                                      | 主程序                                                | 必需             |
| [Everything](https://www.voidtools.com/)                                                         | 本机文件索引与搜索服务，必须保持运行                  | 仅文件搜索需要   |
| [Everything ES / `es.exe`](https://www.voidtools.com/support/everything/command_line_interface/) | Everything 的命令行客户端，CookieTools 通过它查询结果 | 仅文件搜索需要   |
| Node.js >= 20 + npm                                                                              | 开发、格式化、打包                                    | 运行安装包不需要 |

- **开始菜单应用搜索、插件、备忘录、XMind 不需要 Everything**；便携 `.exe` 应用搜索和 `?关键词` 文件搜索会复用 Everything。
- `es.exe` 本身不带索引，不能单独工作；Everything 停止运行时，文件搜索会显示“文件搜索不可用 / Error 8”。
- 不需要安装其他启动器或额外运行时；插件是静态 HTML / JS，通过 `window.ct` 使用本地能力。

> 实测组合：Windows 11 x64 + Everything 1.4.1.1032 + ES 1.1.1.40 + CookieTools 0.1.0。

## 功能

- **全局快捷键**：默认 `Alt+Space`；被占用时自动尝试 `Control+Alt+Space` 等备选组合，可在设置中修改。
- **粘贴本快捷键**：默认 `Alt+C` 把当前剪贴板文本存入粘贴本，`Alt+V` 打开片段选择弹窗（支持搜索与分类筛选），选中后复制到剪贴板（再按 `Ctrl+V` 粘贴）；两个键都与启动器快捷键独立，可在偏好设置中改键或关闭；`Alt+C` / `Alt+V` 在少数软件里可能触发菜单助记键，被占用时会自动尝试备选组合。不建议用 `Ctrl+Shift+C` / `Ctrl+Shift+V`，它们常被 Windows 终端和「粘贴为纯文本」占用。
- **快速搜索**：支持中文、英文、拼音全拼与首字母（例如 `sjc` 可搜到「时间戳 / 日期互转」），并支持多关键词。
- **应用搜索**：扫描开始菜单 / 应用程序目录；开始菜单没有匹配时，可通过 Everything 找到便携 `.exe`，显示高清图标并回车启动。
- **图标与方向键**：Windows 使用系统接口提取最高 256×256 图标；应用图标网格支持 `↑` `↓` `←` `→` 二维选择。
- **Everything 文件搜索**：输入 `?关键词` 或点击「文件搜索」推荐项，调用本地 Everything 命令行返回文件结果；需要 Everything + `es.exe`（见「软件依赖」）。
- **文件预览**：点击文件结果在启动器内预览文本 / 图片 / 二进制开头字节，右键结果直接打开所在目录。
- **智能识别**：粘贴 JSON、算术表达式、时间戳或非简体中文文本时，在结果顶部推荐对应插件，回车直接打开；翻译识别会过滤磁盘路径、文件名、链接与代码等非自然语言，并默认译为简体中文；输入简短英文关键词（如 `work`、`feature`）时优先应用搜索与网页快开，不误触发翻译。
- **网页快开**：自定义网址别名与 `{query}` 搜索模板、网址组，在启动器输入「别名 + 空格 + 关键词」直接用默认浏览器打开。
- **插件安装**：拖入插件文件夹或 `.zip` / `.ctp` 插件包即可安装；也可在搜索框输入「安装插件」。
- **插件管理**：启用 / 禁用 / 卸载 / 在资源管理器中显示 / 重新加载。
- **插件运行**：每个插件运行在独立窗口，通过自定义协议 `ctplugin://` 加载本地文件，路径穿越已被拦截。
- **自定义插件窗口**：无边框标题栏 + 标签式插件信息，左侧一键返回主菜单，右侧提供窗口控制与 `⋯` 插件菜单，替代原生菜单栏。
- **插件 API**：剪贴板、通知、外部链接、键值存储、文档数据库、同步文件读写 / 解压 / 监视、文件选择与保存对话框、窗口高度调整、启动参数（`feature`）分发。
- **本地数据与文件**：内置「备忘录」「粘贴本」与「XMind 阅读器」，在插件界面内完成 Markdown 导入、剪贴板文本收藏、`.xmind` 文件选择；全部通过主进程的本地能力运行，支持文档数据库、同步文件对话框、ZIP 解压与文件变更监视。
- **常驻托盘**：关闭启动器不退出应用，可从托盘重新唤起。

## 快速开始

### 使用安装包

从 [Releases](https://github.com/cookies-an/cookieTools/releases/latest) 下载 `CookieTools-<version>-windows-x64.exe` 安装并启动（本地打包产物在 `release/`）。文件搜索需要先按「Everything 文件搜索」一节准备 Everything 与 `es.exe`。

### 源码开发

需要 Node.js >= 20：

```bash
npm install --include=dev
npm start
```

> 若 npm 配置了 `omit=dev`，`npm install --include=dev` 可确保 Electron 等开发依赖被安装。
> 开发时可用 `npm run dev`：启动器失焦不会隐藏，并自动打开 DevTools。

## 工程规范

- 代码统一由 Prettier 格式化，范围包括 `src/` 与 `plugins/` 下的全部 JS / CSS / HTML / JSON / Markdown；配置见 `.prettierrc.json`，编辑器行为见 `.editorconfig`，换行统一为 LF（`.gitattributes`）。
- `npm run format` 格式化，`npm run format:check` 校验；提交前建议先运行校验。
- 主进程、预加载、渲染层与插件统一使用 2 空格缩进、单引号与分号；插件保持零构建步骤，直接加载 HTML / CSS / JS。
- `scripts/` 仅用于本地图标生成和冒烟测试，已加入 `.gitignore`，不会进入版本库或安装包；`npm run smoke`、`npm run icons` 只在保留该目录的工作区可用。
- 打包配置独立在 `electron-builder.yml`，产物统一输出到 `release/`。

## 使用

| 操作                                   | 说明                                                           |
| -------------------------------------- | -------------------------------------------------------------- |
| `Alt+Space`（默认）                    | 显示 / 隐藏启动器                                              |
| `Alt+C`（默认）                        | 把当前剪贴板文本快速存入粘贴本                                 |
| `Alt+V`（默认）                        | 打开片段选择弹窗，选中后按 `Ctrl+V` 粘贴                       |
| `↑` / `↓` / `←` / `→`                  | 选择结果；应用图标网格支持二维方向键移动                       |
| `Enter`                                | 运行选中的插件、应用或命令；文件结果则打开预览                 |
| 点击文件结果                           | 在启动器内预览文件                                             |
| 右键文件结果                           | 打开文件所在目录                                               |
| 预览窗口「用默认程序打开」             | 交给系统默认程序打开文件                                       |
| 输入应用名                             | 在「应用」区域显示本机应用，回车启动                           |
| `?关键词`                              | 使用 Everything 搜索文件；需要 `es.exe` 和 Everything 正在运行 |
| `Esc`                                  | 关闭预览 / 清空搜索 / 隐藏窗口                                 |
| `Ctrl+,`                               | 打开偏好设置                                                   |
| 右键结果行 / `⋯`                       | 打开 / 禁用 / 卸载 / 显示目录                                  |
| 拖入文件夹或 zip                       | 安装插件                                                       |
| 插件窗口左上角 `‹ 主菜单`              | 从插件回到启动器（插件窗口保留在后台，状态不丢失）             |
| `Alt+←`（插件窗口内）                  | 同上                                                           |
| 插件窗口右上角 `⋯`                     | 重新加载 / 开发者工具 / 关闭插件                               |
| 插件窗口标签 `×` / 窗口 `×` / `Ctrl+W` | 关闭插件；若关闭的是最后一个插件，自动回到主界面               |
| 启动器内按 `Enter`                     | 打开当前选中项（关闭插件后默认选中刚用过的插件）               |
| 托盘图标                               | 随时重新显示启动器或安装插件                                   |

启动器底部会显示插件数量；设置面板中可以查看插件目录、数据目录、修改快捷键、开关开机自启。

> 开机自启仅在打包安装后生效；启动时会把设置同步到 Windows 启动项。若「任务管理器 → 启动应用」里禁用了 CookieTools，需要手动启用。

> 如果全局快捷键被其他软件占用，启动器会自动改用备选组合并在屏幕右下角弹出通知。也可以直接点击插件窗口左上角的「‹ 主菜单」，或右键托盘图标选择「显示 CookieTools」。
>
> 全局快捷键随时都能唤回启动器；启动器是浮层，按 `Esc` 收起后会回到仍然打开的插件窗口。关闭插件窗口后，启动器会自动出现，最近使用的插件排在第一位，直接按 `Enter` 就能重新打开。

## 插件开发

### 目录结构

```
my-plugin/
├── plugin.json      # 插件清单（必需）
├── index.html       # 入口页面
├── css/
│   └── style.css
├── js/
│   └── main.js
└── assets/
    └── logo.png     # 可选，显示在搜索结果中
```

把整个文件夹（或压缩为 zip）拖进启动器即可安装。附加操作（例如 XMind 的文件选择、备忘录的 Markdown 导入）放在插件页面内，不再拆成独立的功能行；一个插件只保留一个主功能入口，避免在插件列表中重复出现。

内置插件位于项目的 `plugins/` 目录，可参考：

- `plugins/timestamp`：时间戳转换
- `plugins/json-tool`：JSON / JSONL（每行一个 JSON）格式化、压缩与校验，支持打开文件或粘贴剪贴板，并可在结果中搜索键值
- `plugins/calculator`：表达式计算器，支持智能识别
- `plugins/translate`：翻译插件，智能识别非简体中文（含繁体）并默认译为简体中文，支持切换 MyMemory / Google 免费端点 / LibreTranslate 开源实例与源/目标语言
- `plugins/quickweb`：网页快开，管理自定义网址别名、`{query}` 搜索模板与网址组，输入别名直接打开网页
- `plugins/memo`：Markdown 备忘录，插件内导入 / 导出，使用本地文档数据库与自动保存
- `plugins/pastebook`：粘贴本，片段分为备注与正文，支持分类、搜索、置顶、编辑与一键复制
- `plugins/xmind`：XMind 阅读器，插件内选择本地文件，支持解压解析、缩放折叠、搜索、导出与文件变更监视
- `plugins/plugin-template`：插件 API 开发示例

### 应用与文件搜索

#### 本机应用

- Windows 扫描用户与公共开始菜单（`Start Menu/Programs`）中的 `.lnk`；macOS 扫描 `/Applications`、`~/Applications`；Linux 读取 `.desktop`。
- 开始菜单没有匹配且 Everything 正在运行时，会用 Everything 搜索便携 `.exe`，例如 `D:\Apps\SomeApp\SomeApp.exe`，并标记为「便携应用」。
- 应用图标优先使用快捷方式的自定义图标；没有自定义图标时从目标程序提取。Windows 下通过系统图标接口获取最高 256×256 的图标，避免通用占位图和低分辨率模糊。
- 应用索引在应用启动后后台建立；首次搜索时如索引尚未完成，稍后重新输入一次即可看到。
- 输入应用名（支持中文拼音）后，结果以图标网格显示在「应用」区域，回车启动。
- 应用列表在启动时刷新；新安装软件后重启 CookieTools 即可看到。

#### Everything 文件搜索

**仅 Windows**，需要两个组件同时具备：

1. [Everything](https://www.voidtools.com/) 主程序：负责建立并维护本机文件索引，安装后必须保持运行（托盘有图标）。
2. [Everything ES（`es.exe`）](https://www.voidtools.com/support/everything/command_line_interface/)：Everything 的命令行客户端，安装包**不包含**它，需要单独下载。

准备步骤：

1. 安装并启动 Everything，确认托盘里有 Everything 图标；可在 Everything 主界面先搜索一次，确认索引正常。
2. 下载 ES x64：https://www.voidtools.com/ES-1.1.1.40.x64.zip
3. 解压出 `es.exe`，放到以下任一位置即可被自动检测：
   - `%LOCALAPPDATA%\Programs\Everything\es.exe`
   - `C:\Program Files\Everything\es.exe`
   - `C:\Program Files (x86)\Everything\es.exe`
   - 系统 `PATH` 中的任意目录
4. 也可以在「偏好设置 → 文件搜索」中手动选择 `es.exe`；路径会写入 `config.json` 的 `everythingPath`。
5. 验证命令（PowerShell）：

```powershell
& "$env:LOCALAPPDATA\Programs\Everything\es.exe" -get-everything-version
```

输出类似 `1.4.1.1032` 表示已连上 Everything；输出 `Error 8` 表示 Everything 没有运行。再执行：

```powershell
& "$env:LOCALAPPDATA\Programs\Everything\es.exe" -version
```

应输出 ES 版本，例如 `1.1.1.40`。

使用方式：

- 输入 `?report.pdf` 搜索文件名。
- 输入 `?ext:pdf dm:today` 使用 Everything 搜索语法。
- 或先输入普通关键词，在「文件搜索」区域选择推荐项。
- 点击文件结果在启动器内预览；右键结果直接打开所在目录。
- 预览窗口内可点击「用默认程序打开」交给系统应用处理。

文件预览能力：

- 文本文件显示前 256KB（UTF-8）。
- 图片显示内嵌预览（不超过 12MB）。
- SQLite / 二进制文件显示类型、大小、时间和开头十六进制字节；`.db` 不做表结构解析。
- PDF、Office 等类型不内嵌渲染，可在预览窗口使用「用默认程序打开」。

`es.exe` 通过本地 IPC 查询 Everything，不访问网络；Everything 关闭后不会返回任何索引结果。

**常见问题**

| 现象                               | 原因 / 处理                                                                   |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| 文件搜索不可用，提示 `Error 8`     | Everything 未运行；启动 Everything 并保持托盘运行                             |
| 提示未检测到 `es.exe`              | 未下载 ES 或路径不对；重新下载并在设置中选择                                  |
| 有 `es.exe` 但查不到文件           | Everything 尚未索引对应磁盘，或查询语法不正确；先在 Everything 主界面搜索验证 |
| 提示当前 `es.exe` 不支持 JSON 输出 | ES 版本过旧，下载当前版本                                                     |
| 文件结果不完整                     | Everything 只返回已索引位置；检查「工具 → 选项 → 索引」中的磁盘和目录         |

### 本地桌面能力

备忘录与 XMind 阅读器全部使用 CookieTools 自带的本地能力，不依赖外部运行时：

- **文档数据库**：`ct.docs`，按插件隔离，保存在 `plugin-data/<id>.docs.json`。
- **文件能力**：`ct.fs` 通过主进程的 `fs` / `zlib` / 系统对话框实现读取、写入、解压、文件监视与选择/保存。
- **关闭握手**：`ct.onExit` 会等待插件完成保存后再关闭窗口。
- 文件通过选择对话框或直接拖入窗口打开；不提供系统右键文件关联入口。

### plugin.json

```json
{
  "id": "my-plugin",
  "pluginName": "我的插件",
  "description": "一句话说明插件用途",
  "version": "1.0.0",
  "author": "你的名字",
  "icon": "🧩",
  "logo": "assets/logo.png",
  "main": "index.html",
  "window": { "width": 800, "height": 600 },
  "features": [
    {
      "code": "demo",
      "explain": "示例功能",
      "cmds": ["demo", "示例"],
      "smart": ["math"]
    }
  ],
  "keywords": ["插件", "示例"]
}
```

| 字段          | 必填 | 说明                                        |
| ------------- | ---- | ------------------------------------------- |
| `pluginName`  | 是   | 插件名称                                    |
| `id`          | 否   | 小写字母 / 数字 / `-` / `_`，默认取文件夹名 |
| `version`     | 否   | 默认 `1.0.0`                                |
| `description` | 否   | 搜索结果副标题                              |
| `icon`        | 否   | emoji 或单个字符，作为无 `logo` 时的图标    |
| `logo`        | 否   | 插件目录内的图片路径，显示在搜索结果中      |
| `main`        | 否   | 入口页面，默认 `index.html`                 |
| `window`      | 否   | 插件窗口尺寸，默认 `900 × 620`              |
| `single`      | 否   | 是否单实例，默认 `true`                     |
| `keywords`    | 否   | 额外搜索关键词                              |
| `features`    | 否   | 可搜索的功能列表，没有时按插件名整体搜索    |

`features` 每一项：

| 字段      | 说明                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `code`    | 功能标识，启动时通过 `enterAction.code` 传给插件                          |
| `explain` | 搜索结果标题                                                              |
| `cmds`    | 可搜索的命令词数组，支持中英文、拼音首字母自动匹配                        |
| `icon`    | 可选，单独指定该功能的图标                                                |
| `smart`   | 可选，智能识别类型数组；内置支持 `json`、`math`、`timestamp`、`translate` |

### 启动参数

通过搜索功能启动时，插件会收到：

```js
{ code: 'demo', type: 'text', payload: '去掉命令词后的输入', from: 'search' }
```

例如搜索 `时间戳 1796214455`，`payload` 为 `1796214455`；只搜索 `时间戳` 时 `payload` 为空字符串。插件页面可以用 `ct.onEnter(cb)` 监听（晚注册也会收到最近一次参数）。

### 智能识别

启动器会分析搜索框中的输入（不会在后台读取剪贴板），并在结果顶部显示「智能识别」推荐项：

| 输入                                 | 识别类型    | 推荐插件需声明的 `smart` |
| ------------------------------------ | ----------- | ------------------------ |
| 合法 JSON（以 `{` 或 `[` 开头）      | `json`      | `"smart": ["json"]`      |
| 算术表达式，如 `1+1=`、`(2+3)*4`     | `math`      | `"smart": ["math"]`      |
| 10 位或 13 位时间戳                  | `timestamp` | `"smart": ["timestamp"]` |
| 非简体中文文本（英文、繁体、日文等） | `translate` | `"smart": ["translate"]` |

`translate` 会过滤磁盘路径（如 `C:\Users\...`、`/usr/local/bin`、`src/main/main.js`）、URL、邮箱、文件名、标识符与代码片段；纯简体中文（含少量英文术语）不触发推荐，但英文占主体的中英混排错误报告/日志仍会推荐翻译，命中后默认译为简体中文。单个简短英文词（如 `work`、`feature`）视为应用名或网页快开别名，不触发翻译推荐；若已命中网页快开别名或匹配的应用名，翻译识别也会让位。

### 网页快开

在启动器输入「别名 + 空格 + 关键词」即可直接打开网址，例如 `gh react` 打开 GitHub 搜索、`feature` 打开你配置的指定网页。网址中可用 `{query}` 占位符，不带关键词时打开去掉搜索参数后的主页；一行填写多个网址即为网址组，一次打开多个网页。通过「网页快开」插件管理别名，别名不含空格且唯一，仅接受 `http(s)` 网址（拒绝 `javascript:` 与带账号密码的地址）。

按 `Enter` 会打开对应插件，并把**完整输入**作为 `payload` 传入（`enterAction.from === 'smart'`）。粘贴多行文本时搜索框折叠显示为单行，但智能识别与传给插件的 `payload` 保留原始换行。普通搜索只使用输入的前 500 个字符；智能识别最多处理 512KB 文本。

内置识别类型由启动器实现，第三方插件只要在 `features[].smart` 中声明相同类型即可获得推荐；多个插件声明同一类型时优先使用第一个已启用的插件。

### 插件 API（`window.ct`）

| API                                                               | 说明                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------- |
| `ct.version` / `ct.pluginId` / `ct.pluginName`                    | 应用版本与插件信息                                    |
| `ct.platform` / `ct.arch`                                         | 系统平台与架构                                        |
| `ct.theme`                                                        | 当前主题（当前固定为 `dark`）                         |
| `ct.paths.plugin` / `ct.paths.data`                               | 插件目录 / 插件数据文件路径                           |
| `await ct.readText()`                                             | 读取剪贴板文本                                        |
| `await ct.copyText(text)`                                         | 写入剪贴板                                            |
| `await ct.showNotification({ title, body, silent? })`             | 系统通知                                              |
| `await ct.openExternal(url)`                                      | 用系统浏览器打开 `http/https/mailto`                  |
| `await ct.hideLauncher()`                                         | 隐藏启动器                                            |
| `await ct.dbStorage.getItem(key)`                                 | 读取插件私有存储（Promise）                           |
| `await ct.dbStorage.setItem(key, value)`                          | 写入可 JSON 序列化的值，单值上限 512KB                |
| `await ct.dbStorage.removeItem(key)` / `clear()`                  | 删除 / 清空                                           |
| `ct.getPath()` / `ct.getDataPath()`                               | 插件目录 / 数据文件路径（同步）                       |
| `await ct.setHeight(px)`                                          | 调整窗口内容高度（240–1400）                          |
| `await ct.outPlugin()`                                            | 关闭当前插件窗口                                      |
| `await ct.pickFile(options)`                                      | 选择文件 / 目录 / 保存位置，返回路径并授权访问        |
| `await ct.readTextFile(path)`                                     | 读取已授权路径或插件目录内的文本（≤10MB）             |
| `await ct.writeTextFile(path, content)`                           | 写入已授权路径或数据目录内的文本（≤10MB）             |
| `ct.onEnter(callback)`                                            | 监听启动参数；返回取消监听函数                        |
| `ct.onExit(callback)`                                             | 插件窗口关闭前调用；回调返回 Promise 时会等待完成     |
| `await ct.docs.put(doc)`                                          | 写入文档，自动生成 `_rev`                             |
| `await ct.docs.get(id)`                                           | 读取单个文档                                          |
| `await ct.docs.allDocs(prefix)`                                   | 按 `_id` 前缀读取文档数组                             |
| `await ct.docs.remove(doc)`                                       | 删除文档                                              |
| `ct.fs.readFile(path)` / `readTextFile(path)`                     | 同步读取已授权文件，返回字节 / 文本（≤100MB / ≤10MB） |
| `ct.fs.writeFile(path, content)` / `writeTextFile(path, content)` | 同步写入已授权路径，支持字符串 / 二进制               |
| `ct.fs.inflateRaw(bytes)`                                         | 同步解压 raw deflate（ZIP 条目，≤64MB）               |
| `ct.fs.exists(path)`                                              | 同步判断已授权文件是否存在                            |
| `ct.fs.baseName(path)`                                            | 取文件名（不含扩展名）                                |
| `ct.fs.openDialog(options)` / `saveDialog(options)`               | 同步打开系统选择 / 保存对话框（会授权对应路径）       |
| `ct.fs.watchFile(path, callback)` / `unwatchFile(path)`           | 监视已授权文件的 mtime / size                         |
| `ct.getEnterAction()`                                             | 同步获取最近一次启动参数                              |
| `ct.isDev`                                                        | 是否以开发模式运行                                    |

`ct.fs` 通过主进程的本地文件系统与 zlib 实现，是同步接口，会阻塞渲染进程；普通插件优先使用 `pickFile` / `readTextFile` / `writeTextFile` 等异步接口。文件授权会按插件持久化，卸载插件时一并删除。

`pickFile` 示例：

```js
const file = await ct.pickFile({
  title: '选择文本文件',
  filters: [{ name: '文本', extensions: ['txt', 'md'] }],
});
if (file) {
  const text = await ct.readTextFile(file);
  console.log(text);
}

const savePath = await ct.pickFile({ mode: 'save', defaultPath: 'result.txt' });
if (savePath) await ct.writeTextFile(savePath, 'hello');
```

文档数据库示例：

```js
await ct.docs.put({ _id: 'note-1', title: '第一条笔记', content: 'hello' });
const doc = await ct.docs.get('note-1');
const notes = await ct.docs.allDocs('note-');
await ct.docs.remove(doc);
```

### 已知限制

- 插件运行在沙箱中，不支持 `preload.js` 与 Node.js `require`；本地能力通过 `window.ct` 提供。
- `cmds` 仅支持字符串命令词，不支持正则；不提供系统文件关联 / 右键打开。
- 不支持第三方插件市场安装协议，插件通过文件夹或 zip 安装。

### 调试

- 插件窗口按 `F12` / `Ctrl+Shift+I` 打开 DevTools，`F5` 重新加载。
- `npm run dev` 启动后启动器不会失焦隐藏，方便调试界面。
- `npm run smoke` 会启动应用、截图启动器/设置/示例插件到用户数据目录的 `smoke/` 下，用于快速自检；该脚本属于本地 `scripts/`，不随仓库或安装包发布。

## 安全模型

- 所有窗口开启 `sandbox`、`contextIsolation`，关闭 `nodeIntegration`；插件无法直接访问 Node.js / 文件系统。
- 插件资源只通过 `ctplugin://<插件ID>/...` 协议提供，服务端做了目录穿越与大小校验。
- 外部跳转与 `window.open` 被拦截，只允许 `http/https/mailto` 交给系统浏览器。
- 文件读写需要先通过 `pickFile` / 同步对话框获得授权；读取还限定在插件自身目录或其数据文件内，写入只能写自己的数据文件或授权路径。
- 文件授权按插件持久化在用户数据目录，只记录用户主动选择过的路径；卸载插件时删除，监视接口也只接受已授权文件。
- 应用启动与文件打开只在用户对搜索结果按回车时触发，使用系统默认程序；Everything 查询只通过本地 `es.exe` IPC 完成，不访问网络。
- 相机、麦克风、地理位置等浏览器权限默认全部拒绝。
- 插件数据按插件隔离，单个值 512KB、单文件 10MB 上限；文档数据库单插件上限 20MB。

> 插件最终是本地可执行的前端代码（HTML/JS）。请只安装可信来源的插件；插件页面可以通过浏览器 `fetch` 访问网络（受插件自身 CSP 限制），也可能读取页面上你输入的内容。

## 目录结构

```
.
├── src/                    # 主进程、preload、渲染层
│   ├── main/               # 窗口、搜索、应用索引、Everything、插件管理
│   ├── preload/
│   └── renderer/
│       ├── launcher/       # index.html + css + js
│       └── plugin-shell/   # index.html + css + js
├── plugins/                # 内置插件，统一遵循 plugin.json + index.html + css/js/assets
├── assets/                 # 应用图标（1024×1024）与托盘图标
├── electron-builder.yml    # Windows / macOS 打包配置
├── .editorconfig
├── .gitattributes
├── .gitignore
├── .prettierrc.json
├── .prettierignore
├── package.json
└── README.md

scripts/                    # 本地开发脚本（gitignore，不随包发布）
release/                    # 打包输出（gitignore）
```

应用索引在 `src/main/apps.js`，Everything 集成在 `src/main/everything.js`。

用户数据目录（Windows）：`%APPDATA%\CookieTools`

- `config.json`：快捷键、最近使用、禁用列表
- `plugins/`：安装的插件
- `plugin-data/`：插件数据，包括 `dbStorage` 键值数据、文档数据库（`<id>.docs.json`）与文件授权（`<id>.grants.json`）

## 打包

打包配置在 `electron-builder.yml`，输出到 `release/`。应用图标为 `assets/icon.png`（1024×1024），electron-builder 会自动转换为 Windows ICO 与 macOS ICNS。

```bash
npm install --include=dev
```

### Windows exe

在 Windows 上执行：

```bash
npm run dist:win
```

产物：

```text
release/CookieTools-<version>-windows-x64.exe
```

这是 NSIS 安装包；`npm run dist` 等价于 `dist:win`。`release/` 已加入 `.gitignore`，不要提交安装包。推送 `v*` 标签（如 `git tag v0.1.0 && git push origin v0.1.0`）时，GitHub Actions 会自动构建并把安装包作为 Release 附件发布；也可在 Actions 页面手动触发构建并下载产物。

- 未配置代码签名证书时不会签名，Windows SmartScreen 可能提示未知发布者。
- 正式分发可设置 `CSC_LINK`（PFX 路径或 base64）与 `CSC_KEY_PASSWORD`，electron-builder 会自动签名。
- 若上次打包的 `release/` 被占用，先删除该目录再重试。
- 在 IDE 内置终端打包若报 `UNKNOWN: unknown error, open ...exe` 或 `[safe-delete] 操作失败`，通常是 IDE 注入的 `NODE_OPTIONS` shim 或文件瞬时占用干扰了 electron-builder。`dist:win` 已通过 `scripts/build-win.js` 自动清除该变量并重试，打包完成后再用 `resedit` 将 `assets/icon.png` 写入 exe 图标（因此 `electron-builder.yml` 需保留 `win.signAndEditExecutable: false`；直接执行 `electron-builder --win` 会跳过图标写入，exe 退回 Electron 默认图标）。若仍失败，删除 `release/` 后再试。

### macOS dmg（Intel 与 Apple Silicon）

macOS 安装包必须在 macOS 上构建，并安装 Xcode Command Line Tools：

```bash
xcode-select --install
npm install --include=dev
npm run dist:mac
```

会同时生成：

```text
release/CookieTools-<version>-mac-x64.dmg
release/CookieTools-<version>-mac-arm64.dmg
```

单独构建：

```bash
npm run dist:mac:x64      # Intel Mac
npm run dist:mac:arm64    # Apple Silicon
```

- 不能在 Windows 上直接生成 dmg；建议在 Windows 上打 exe、在 macOS 上打 dmg。
- 未签名时 macOS 可能提示“无法验证开发者”，可在“系统设置 → 隐私与安全性”中允许，或右键选择“打开”。
- 正式签名与公证：
  - 设置 `CSC_LINK` / `CSC_KEY_PASSWORD` 为 Developer ID Application 证书。
  - 设置 `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。
  - 在 `electron-builder.yml` 的 `mac` 节点下增加 `notarize: true`，再执行 `npm run dist:mac`。
  - 配置中已开启 `hardenedRuntime`；Apple Silicon 对签名更严格，正式发布建议完成签名和公证。
- 如需单个通用包，可在 macOS 上执行 `npx electron-builder --mac --universal`；默认配置分别生成 x64 与 arm64 两个 dmg。

## 已知限制

- Windows 已完成实际打包验证；macOS 的 dmg 构建配置已提供，但需在 macOS 实机完成签名、公证与运行验证。
- 应用搜索在 Windows 上扫描开始菜单快捷方式；便携软件需要 Everything 正在运行才能被发现，不覆盖所有 UWP 软件；macOS / Linux 支持基础扫描。
- Everything 文件搜索仅支持 Windows，要求 Everything 正在运行并配置 `es.exe`；不支持未运行 Everything 时的离线查询，也不会返回尚未被 Everything 索引的位置。
- 应用索引在启动时建立，新安装软件后需重启应用刷新。
- 透明窗口依赖 GPU 合成；极少数环境下启动器可能显示异常，可用 `--disable-gpu` 启动验证。
- 没有插件市场、签名校验与自动更新，插件需手动安装。
- 搜索使用简单的加权匹配（名称 / 命令词 / 拼音全拼 / 首字母 / 描述），不是全文检索引擎。
- 智能识别是启发式判断：JSON 必须可被解析、算式仅识别数字与运算符，翻译识别基于字符/脚本与路径过滤规则，不保证语言判定百分百准确。内置插件需声明 `features[].smart` 才会被推荐。
- 翻译插件依赖在线免费接口（MyMemory / Google 免费端点 / 自建 LibreTranslate），文本会发送至所选服务，请注意隐私与免费额度。

## License

MIT

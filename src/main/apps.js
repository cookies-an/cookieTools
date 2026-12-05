'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { app, shell } = require('electron');
const { pinyin } = require('pinyin-pro');

const execFileAsync = promisify(execFile);

const HAN_PATTERN = /[\u4e00-\u9fff]/;
const MAX_APPS = 2000;
const SKIP_NAME_PATTERN =
  /(uninstall|卸载|remove|readme|帮助|help|website|官网|documentation|文档|license|许可|update|更新程序|repair|修复)/i;

function pinyinParts(text) {
  if (!text || !HAN_PATTERN.test(text)) return { full: '', initials: '' };
  try {
    return {
      full: pinyin(text, { toneType: 'none', type: 'array' }).join(''),
      initials: pinyin(text, { pattern: 'first', toneType: 'none', type: 'array' }).join(''),
    };
  } catch {
    return { full: '', initials: '' };
  }
}

function appId(target) {
  return crypto.createHash('sha1').update(String(target)).digest('hex').slice(0, 14);
}

function expandWindowsEnv(value) {
  return String(value || '').replace(/%([^%]+)%/g, (match, name) => {
    const key = Object.keys(process.env).find((item) => item.toLowerCase() === name.toLowerCase());
    return key ? process.env[key] : match;
  });
}

function parseShortcutIcon(customIcon, target, fallback) {
  const raw = expandWindowsEnv(customIcon)
    .replace(/^"(.*)"$/, '$1')
    .trim();
  const match = raw.match(/^(.*?)(?:,\s*(-?\d+))?$/);
  const iconFile = match ? match[1].trim() : raw;
  const iconIndex = match && match[2] ? Number(match[2]) : 0;

  if (iconFile && fs.existsSync(iconFile)) return { path: iconFile, index: iconIndex };
  const targetPath = expandWindowsEnv(target);
  if (targetPath && fs.existsSync(targetPath)) return { path: targetPath, index: 0 };
  return { path: fallback, index: 0 };
}

const ICON_HELPER_SCRIPT = `
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class CookieIconExtractor {
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint count, uint flags);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr icon);
}
"@
function Get-CookieIcon([string]$path, [int]$index = 0) {
  foreach ($size in @(256, 128, 64, 48, 32)) {
    $icons = New-Object IntPtr[] 1
    $ids = New-Object UInt32[] 1
    $count = [CookieIconExtractor]::PrivateExtractIcons($path, $index, $size, $size, $icons, $ids, 1, 0)
    if ($count -gt 0 -and $icons[0] -ne [IntPtr]::Zero) {
      try {
        $icon = [System.Drawing.Icon]::FromHandle($icons[0])
        $bitmap = $icon.ToBitmap()
        $stream = New-Object System.IO.MemoryStream
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        $base64 = [Convert]::ToBase64String($stream.ToArray())
        $stream.Dispose()
        $bitmap.Dispose()
        $icon.Dispose()
        [CookieIconExtractor]::DestroyIcon($icons[0]) | Out-Null
        return $base64
      } catch {
        [CookieIconExtractor]::DestroyIcon($icons[0]) | Out-Null
      }
    }
  }
  return ''
}
`;

async function runIconPowerShell(script, env) {
  return execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    {
      env: { ...process.env, ...env },
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
}

async function windowsIconDataUrl(filePath, iconIndex = 0) {
  if (process.platform !== 'win32' || !filePath) return '';
  try {
    const { stdout } = await runIconPowerShell(
      `${ICON_HELPER_SCRIPT}\nGet-CookieIcon $env:CT_ICON_PATH ([int]$env:CT_ICON_INDEX)`,
      {
        CT_ICON_PATH: filePath,
        CT_ICON_INDEX: String(iconIndex || 0),
      },
    );
    const base64 = String(stdout || '').trim();
    return /^[A-Za-z0-9+/=]+$/.test(base64) ? `data:image/png;base64,${base64}` : '';
  } catch {
    return '';
  }
}

async function windowsIconMap(iconRefs) {
  const unique = new Map();
  for (const ref of iconRefs) {
    if (!ref || !ref.path) continue;
    unique.set(ref.path, Number(ref.index) || 0);
  }
  if (process.platform !== 'win32' || !unique.size) return new Map();
  const tempFile = path.join(os.tmpdir(), `ct-app-icons-${process.pid}-${Date.now()}.json`);
  try {
    await fsp.writeFile(
      tempFile,
      JSON.stringify([...unique].map(([file, index]) => ({ path: file, index }))),
      'utf8',
    );
    const { stdout } = await runIconPowerShell(
      `${ICON_HELPER_SCRIPT}
$items = Get-Content -Raw -Encoding UTF8 -LiteralPath $env:CT_ICONS_FILE | ConvertFrom-Json
$result = @()
foreach ($item in $items) {
  $result += [pscustomobject]@{ path = $item.path; data = (Get-CookieIcon $item.path ([int]$item.index)) }
}
ConvertTo-Json -InputObject $result -Compress -Depth 3
`,
      { CT_ICONS_FILE: tempFile },
    );
    let payload = JSON.parse(String(stdout || '').trim() || '[]');
    if (!Array.isArray(payload)) payload = [payload];
    const map = new Map();
    for (const row of payload) {
      if (row && row.path && row.data) map.set(row.path, `data:image/png;base64,${row.data}`);
    }
    return map;
  } catch {
    return new Map();
  } finally {
    try {
      await fsp.unlink(tempFile);
    } catch {
      /* 临时文件清理失败不影响图标 */
    }
  }
}

function shortcutName(file) {
  return path
    .basename(file, path.extname(file))
    .replace(/\s*-\s*(快捷方式|shortcut)$/i, '')
    .trim();
}

function shouldSkip(name, target) {
  if (!name || name.length < 1) return true;
  if (SKIP_NAME_PATTERN.test(name)) return true;
  if (target && /(uninstall|unins\d*|setup|update)/i.test(path.basename(target))) return true;
  return false;
}

async function walk(root, onFile, depth = 0) {
  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (depth < 4) await walk(full, onFile, depth + 1);
      continue;
    }
    if (/\.lnk$/i.test(entry.name)) await onFile(full);
  }
}

class AppIndex {
  constructor({ logger = console } = {}) {
    this.logger = logger;
    this.items = [];
    this.byId = new Map();
    this.seen = new Set();
    this.iconLoading = new Set();
    this.iconPromises = new Map();
    this.highResPromises = new Map();
    this.ready = false;
    this.refreshing = null;
  }

  count() {
    return this.items.length;
  }

  addItem({ name, launchPath, target = '', iconPath = '', iconIndex = 0, subtitle = '', portable = false }) {
    if (this.items.length >= MAX_APPS) return null;
    if (shouldSkip(name, target)) return null;

    const absolute = path.resolve(launchPath);
    const normalizedTarget = target ? path.resolve(target) : absolute;
    const dedupeKey = `${name.toLowerCase()}|${normalizedTarget.toLowerCase()}`;
    if (this.seen.has(dedupeKey)) return null;
    this.seen.add(dedupeKey);

    const py = pinyinParts(name);
    const targetName = target ? path.basename(target, path.extname(target)) : '';
    const item = {
      id: appId(absolute),
      name,
      subtitle: subtitle || targetName || '应用程序',
      launchPath: absolute,
      target: target || '',
      iconPath: iconPath || absolute,
      iconIndex: Number(iconIndex) || 0,
      portable: !!portable,
      logo: '',
      searchText: [name, py.full, py.initials, targetName, path.basename(path.dirname(absolute))]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
      nameLower: name.toLowerCase(),
      pyFull: py.full,
      pyInitials: py.initials,
      targetLower: targetName.toLowerCase(),
    };
    this.items.push(item);
    this.byId.set(item.id, item);
    return item;
  }

  async addExternalExecutable(filePath, subtitle = '便携应用') {
    const absolute = path.resolve(String(filePath || ''));
    if (!/\.exe$/i.test(absolute)) return null;
    const existing = this.items.find((item) => item.launchPath.toLowerCase() === absolute.toLowerCase());
    if (existing) return existing;

    const name = path.basename(absolute, path.extname(absolute)).trim();
    if (!name) return null;
    const item = this.addItem({
      name,
      launchPath: absolute,
      target: absolute,
      iconPath: absolute,
      subtitle,
      portable: true,
    });
    if (!item) return null;

    // 先用 Electron 的快速图标占位，高清图标在后台补齐。
    try {
      const image = await app.getFileIcon(item.iconPath, { size: 'large' });
      if (image && !image.isEmpty()) {
        item.logo = image.getSize().width > 64 ? image.resize({ width: 64 }).toDataURL() : image.toDataURL();
      }
    } catch {
      /* 高清图标稍后加载 */
    }
    this.loadHighResIcon(item).catch(() => {});
    return item;
  }

  async loadHighResIcon(item) {
    if (!item) return '';
    if (item.highResLogo) return item.highResLogo;
    if (process.platform !== 'win32') return item.logo;
    if (this.highResPromises.has(item.id)) return this.highResPromises.get(item.id);

    const task = (async () => {
      const dataUrl = await windowsIconDataUrl(item.iconPath || item.launchPath, item.iconIndex || 0);
      if (dataUrl) {
        item.highResLogo = dataUrl;
        item.logo = dataUrl;
      }
      return item.logo;
    })();

    this.highResPromises.set(item.id, task);
    try {
      return await task;
    } finally {
      this.highResPromises.delete(item.id);
    }
  }

  toEntry(item) {
    return {
      key: `app:${item.id}`,
      kind: 'app',
      id: item.id,
      title: item.name,
      subtitle: item.subtitle,
      icon: item.name.slice(0, 1).toUpperCase() || '🖥️',
      logo: item.highResLogo || item.logo || null,
      highRes: !!item.highResLogo,
      hint: '应用',
    };
  }

  async scanWindows() {
    const roots = [
      path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(
        process.env.ProgramData || 'C:\\ProgramData',
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
      ),
    ];

    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      await walk(root, async (file) => {
        const name = shortcutName(file);
        let target = '';
        let customIcon = '';
        try {
          const info = shell.readShortcutLink(file);
          target = info && typeof info.target === 'string' ? info.target : '';
          customIcon = info && typeof info.icon === 'string' ? info.icon : '';
        } catch {
          /* 少数快捷方式无法解析，仍可通过 .lnk 启动 */
        }
        if (shouldSkip(name, target)) return;
        const icon = parseShortcutIcon(customIcon, target, file);
        this.addItem({
          name,
          launchPath: file,
          target,
          iconPath: icon.path,
          iconIndex: icon.index,
        });
      });
    }
  }

  async scanMac() {
    const home = app.getPath('home');
    const roots = ['/Applications', path.join(home, 'Applications')];

    const visit = async (dir, depth = 0) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(dir, entry.name);
        if (/\.app$/i.test(entry.name)) {
          this.addItem({
            name: entry.name.replace(/\.app$/i, ''),
            launchPath: full,
            iconPath: full,
            subtitle: '应用程序',
          });
          continue;
        }
        if (depth < 2) await visit(full, depth + 1);
      }
    };

    for (const root of roots) {
      if (fs.existsSync(root)) await visit(root);
    }
  }

  async scanLinux() {
    const home = app.getPath('home');
    const roots = ['/usr/share/applications', path.join(home, '.local', 'share', 'applications')];

    const visit = async (dir) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.desktop')) continue;
        const full = path.join(dir, entry.name);
        let content = '';
        try {
          content = await fsp.readFile(full, 'utf8');
        } catch {
          continue;
        }
        const fields = {};
        let inEntry = false;
        for (const line of content.split(/\r?\n/)) {
          if (line === '[Desktop Entry]') {
            inEntry = true;
            continue;
          }
          if (inEntry && /^\[/.test(line)) break;
          if (!inEntry) continue;
          const match = line.match(/^([^=]+)=(.*)$/);
          if (match) fields[match[1].trim()] = match[2].trim();
        }
        if (
          fields.Type !== 'Application' ||
          fields.NoDisplay === 'true' ||
          fields.Hidden === 'true' ||
          !fields.Name ||
          !fields.Exec
        ) {
          continue;
        }
        this.addItem({
          name: fields.Name,
          launchPath: full,
          iconPath: full,
          subtitle: fields.Comment || '应用程序',
        });
      }
    };

    for (const root of roots) {
      if (fs.existsSync(root)) await visit(root);
    }
  }

  async refresh() {
    if (this.refreshing) return this.refreshing;

    this.refreshing = (async () => {
      this.ready = false;
      this.items = [];
      this.byId = new Map();
      this.seen = new Set();
      try {
        if (process.platform === 'win32') await this.scanWindows();
        else if (process.platform === 'darwin') await this.scanMac();
        else await this.scanLinux();
      } catch (err) {
        this.logger.error('[apps] 扫描应用失败:', err);
      } finally {
        this.ready = true;
      }
      this.refreshIcons();
      return this.items;
    })();

    try {
      return await this.refreshing;
    } finally {
      this.refreshing = null;
    }
  }

  async loadIcon(item) {
    if (!item) return '';
    if (item.logo) return item.logo;
    if (this.iconPromises.has(item.id)) return this.iconPromises.get(item.id);

    const task = (async () => {
      this.iconLoading.add(item.id);
      try {
        let dataUrl = '';
        if (process.platform === 'win32') {
          dataUrl = await windowsIconDataUrl(item.iconPath || item.launchPath, item.iconIndex || 0);
        }
        if (!dataUrl) {
          try {
            const image = await app.getFileIcon(item.iconPath || item.launchPath, { size: 'large' });
            if (image && !image.isEmpty()) {
              const resized = image.getSize().width > 64 ? image.resize({ width: 64 }) : image;
              dataUrl = resized.toDataURL();
            }
          } catch {
            /* 图标不可用时使用文字占位 */
          }
        }
        if (dataUrl) item.logo = dataUrl;
        return item.logo;
      } finally {
        this.iconLoading.delete(item.id);
      }
    })();

    this.iconPromises.set(item.id, task);
    try {
      return await task;
    } finally {
      this.iconPromises.delete(item.id);
    }
  }

  async refreshIcons() {
    const items = this.items.slice(0, 300).filter((item) => !item.logo);
    if (!items.length) return;

    if (process.platform === 'win32') {
      const map = await windowsIconMap(
        items.map((item) => ({
          path: item.iconPath || item.launchPath,
          index: item.iconIndex || 0,
        })),
      );
      for (const item of items) {
        const logo = map.get(item.iconPath || item.launchPath);
        if (logo) {
          item.logo = logo;
          item.highResLogo = logo;
        }
      }

      // 系统图标接口无法提取的条目（如目录、特殊快捷方式）回退到 Electron 图标。
      const missing = items.filter((item) => !item.logo);
      let cursor = 0;
      const worker = async () => {
        while (cursor < missing.length) {
          const item = missing[cursor];
          cursor += 1;
          try {
            const image = await app.getFileIcon(item.iconPath || item.launchPath, {
              size: 'large',
            });
            if (image && !image.isEmpty()) item.logo = image.toDataURL();
          } catch {
            /* 保留文字占位 */
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      return;
    }

    let cursor = 0;
    const worker = async () => {
      while (cursor < items.length) {
        const item = items[cursor];
        cursor += 1;
        await this.loadIcon(item);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  search(rawQuery, limit = 8) {
    const query = String(rawQuery || '')
      .trim()
      .toLowerCase();
    if (!query) return [];
    const tokens = query.split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

    const scored = [];
    for (const item of this.items) {
      let total = 0;
      let failed = false;
      for (const token of tokens) {
        let best = 0;
        if (item.nameLower === token) best = 1200;
        else if (item.nameLower.startsWith(token)) best = 1000 - Math.min(100, item.nameLower.length);
        else if (item.nameLower.includes(token)) best = 800;
        else if (item.pyFull === token) best = 950;
        else if (item.pyFull.startsWith(token)) best = 850;
        else if (item.pyFull.includes(token)) best = 650;
        else if (item.pyInitials.startsWith(token)) best = 900;
        else if (item.pyInitials.includes(token)) best = 700;
        else if (item.targetLower.includes(token)) best = 350;
        else if (item.searchText.includes(token)) best = 250;
        if (!best) {
          failed = true;
          break;
        }
        total += best;
      }
      if (!failed && total > 0) scored.push({ item, score: total });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.name.localeCompare(b.item.name, 'zh-Hans-CN');
    });

    return scored.slice(0, limit).map(({ item }) => this.toEntry(item));
  }

  async icon(id, options = {}) {
    const item = this.byId.get(id);
    if (!item) return '';
    if (options.highRes) return this.loadHighResIcon(item);
    if (item.logo) return item.logo;
    return this.loadIcon(item);
  }

  async launch(id) {
    const item = this.byId.get(id);
    if (!item) return { ok: false, error: '应用不存在或索引已刷新' };

    try {
      if (process.platform === 'linux' && item.launchPath.endsWith('.desktop')) {
        await new Promise((resolve, reject) => {
          execFile('gio', ['launch', item.launchPath], { windowsHide: true, timeout: 5000 }, (err) =>
            err ? reject(err) : resolve(),
          );
        });
        return { ok: true };
      }

      const error = await shell.openPath(item.launchPath);
      if (error) return { ok: false, error };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || '启动应用失败' };
    }
  }
}

module.exports = { AppIndex };

'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { pinyin } = require('pinyin-pro');

const MANIFEST = 'plugin.json';
const SKIP_NAMES = new Set(['.git', '.svn', '.idea', '.vscode', 'node_modules', '__MACOSX', '.DS_Store']);
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function slugify(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const ascii = /[\u4e00-\u9fff]/.test(raw)
    ? pinyin(raw, { toneType: 'none', type: 'array' }).join('-')
    : raw;
  return ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

function normalizeId(value) {
  const id = String(value || '')
    .trim()
    .toLowerCase();
  return ID_PATTERN.test(id) ? id : null;
}

function normalizeRelPath(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} 不能为空`);
  }
  const normalized = value.trim().replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`${label} 必须是插件目录内的相对路径`);
  }
  if (normalized.split('/').some((part) => part === '..')) {
    throw new Error(`${label} 不能包含 ".."`);
  }
  return normalized.replace(/^\.\//, '');
}

function clampNumber(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function readManifestFile(dir) {
  const file = path.join(dir, MANIFEST);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    throw new Error('缺少 plugin.json');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`plugin.json 格式错误: ${err.message}`);
  }
  if (!isPlainObject(raw)) throw new Error('plugin.json 必须是一个对象');
  return raw;
}

function normalizeFeatures(raw, pluginName) {
  const list = Array.isArray(raw.features) ? raw.features : [];
  const features = [];
  const used = new Set();
  list.forEach((item, index) => {
    if (!isPlainObject(item)) return;
    const cmds = (Array.isArray(item.cmds) ? item.cmds : [])
      .filter((cmd) => typeof cmd === 'string' && cmd.trim())
      .map((cmd) => cmd.trim());
    if (!cmds.length) return;
    let code = String(item.code || '').trim() || `feature-${index + 1}`;
    if (used.has(code)) code = `${code}-${index + 1}`;
    used.add(code);
    features.push({
      code,
      explain: String(item.explain || item.name || pluginName).trim(),
      cmds,
      icon: typeof item.icon === 'string' ? item.icon : '',
      smart: (Array.isArray(item.smart) ? item.smart : [])
        .filter((type) => typeof type === 'string' && /^[a-z][a-z0-9_-]{0,20}$/.test(type))
        .map((type) => type.toLowerCase()),
    });
  });
  return features;
}

function buildPlugin(dir, manifest, options) {
  const builtin = !!options.builtin;
  const name = String(manifest.pluginName || manifest.name || '').trim();
  if (!name) throw new Error('plugin.json 缺少 pluginName');

  const rawId = options.idOverride || manifest.id || path.basename(dir);
  const id = normalizeId(rawId) || slugify(rawId) || slugify(name);
  if (!id) throw new Error('插件 ID 非法（仅支持小写字母、数字、- 和 _，且需以字母或数字开头）');

  const main = normalizeRelPath(manifest.main || 'index.html', 'main');
  const mainPath = path.join(dir, main);
  if (!fs.existsSync(mainPath) || !fs.statSync(mainPath).isFile()) {
    throw new Error(`入口文件不存在: ${main}`);
  }

  let logo = null;
  if (manifest.logo) {
    const rel = normalizeRelPath(manifest.logo, 'logo');
    if (fs.existsSync(path.join(dir, rel))) logo = rel;
  }

  const features = normalizeFeatures(manifest, name);
  const windowOption = isPlainObject(manifest.window) ? manifest.window : {};

  return {
    id,
    name,
    description: String(manifest.description || '').trim(),
    version: String(manifest.version || '1.0.0').trim(),
    author: String(manifest.author || '').trim(),
    homepage: String(manifest.homepage || '').trim(),
    icon: typeof manifest.icon === 'string' && manifest.icon.trim() ? manifest.icon.trim() : '🧩',
    logo,
    main,
    dir: path.resolve(dir),
    builtin,
    enabled: !options.disabled,
    single:
      manifest.single !== false &&
      !(isPlainObject(manifest.pluginSetting) && manifest.pluginSetting.single === false),
    features,
    keywords: (Array.isArray(manifest.keywords) ? manifest.keywords : [])
      .filter((item) => typeof item === 'string' && item.trim())
      .map((item) => item.trim()),
    window: {
      width: clampNumber(windowOption.width, 900, 420, 1800),
      height: clampNumber(windowOption.height, 620, 320, 1200),
    },
  };
}

function extractZip(file, dest) {
  let zip;
  try {
    zip = new AdmZip(file);
  } catch (err) {
    throw new Error(`无法读取插件包: ${err.message}`);
  }
  for (const entry of zip.getEntries()) {
    const name = String(entry.entryName || '').replace(/\\/g, '/');
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').includes('..')) {
      throw new Error('插件包内包含非法路径，已终止安装');
    }
  }
  zip.extractAllTo(dest, true);
}

function findPluginRoot(root) {
  if (fs.existsSync(path.join(root, MANIFEST))) return root;
  const dirs = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIP_NAMES.has(entry.name));
  const hits = dirs.filter((entry) => fs.existsSync(path.join(root, entry.name, MANIFEST)));
  if (hits.length === 1) return path.join(root, hits[0].name);
  if (hits.length === 0) throw new Error('插件包内未找到 plugin.json');
  throw new Error('插件包内包含多个插件，请分别打包安装');
}

function copyFilter(source) {
  return !SKIP_NAMES.has(path.basename(source));
}

class PluginManager {
  constructor({ paths, config, logger = console }) {
    this.paths = paths;
    this.config = config;
    this.logger = logger;
    this.plugins = new Map();
    this.builtinIds = new Set();
  }

  async load() {
    const map = new Map();
    const builtinIds = new Set();
    this.scanDir(this.paths.builtinDir, true, map, builtinIds);
    this.scanDir(this.paths.pluginsDir, false, map, builtinIds);
    this.plugins = map;
    this.builtinIds = new Set(
      [...map.values()].filter((plugin) => plugin.builtin).map((plugin) => plugin.id),
    );
    return this.list();
  }

  scanDir(root, builtin, map, builtinIds) {
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dir = path.join(root, entry.name);
      try {
        const manifest = readManifestFile(dir);
        const plugin = buildPlugin(dir, manifest, { builtin, disabled: false });
        plugin.enabled = !this.config.isPluginDisabled(plugin.id);
        if (map.has(plugin.id)) {
          this.logger.warn(`[plugins] 跳过重复 ID 的插件: ${plugin.id} (${dir})`);
          continue;
        }
        if (builtin) builtinIds.add(plugin.id);
        map.set(plugin.id, plugin);
      } catch (err) {
        this.logger.warn(`[plugins] 跳过 ${dir}: ${err.message}`);
      }
    }
  }

  get(id) {
    return this.plugins.get(id) || null;
  }

  list() {
    return [...this.plugins.values()];
  }

  enabledList() {
    return this.list().filter((plugin) => plugin.enabled);
  }

  getFeature(pluginId, code) {
    const plugin = this.get(pluginId);
    if (!plugin) return null;
    return plugin.features.find((feature) => feature.code === code) || null;
  }

  async setEnabled(id, enabled) {
    const plugin = this.get(id);
    if (!plugin) throw new Error('插件不存在');
    this.config.setPluginDisabled(id, !enabled);
    plugin.enabled = enabled;
    return plugin;
  }

  async install(source, options = {}) {
    const force = !!options.force;
    let stat;
    try {
      stat = await fsp.stat(source);
    } catch {
      throw new Error('安装源不存在或无法访问');
    }

    let tempRoot = null;
    let root = null;
    try {
      if (stat.isDirectory()) {
        root = source;
      } else if (stat.isFile()) {
        if (!/\.(zip|ctp|ctplugin)$/i.test(source)) {
          throw new Error('仅支持插件文件夹或 .zip/.ctp 插件包');
        }
        tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'cookietools-'));
        extractZip(source, tempRoot);
        root = findPluginRoot(tempRoot);
      } else {
        throw new Error('不支持的安装源');
      }

      const manifest = readManifestFile(root);
      const name = String(manifest.pluginName || manifest.name || '').trim();
      if (!name) throw new Error('plugin.json 缺少 pluginName');

      const id =
        normalizeId(manifest.id) ||
        slugify(path.basename(root)) ||
        slugify(name) ||
        `plugin-${Date.now().toString(36)}`;

      if (this.builtinIds.has(id)) {
        throw new Error(`插件 ID「${id}」与内置插件冲突`);
      }

      const target = path.join(this.paths.pluginsDir, id);
      const resolvedRoot = path.resolve(root);
      const resolvedTarget = path.resolve(target);
      if (resolvedRoot === resolvedTarget) {
        await this.load();
        return this.get(id);
      }
      if (resolvedTarget.startsWith(resolvedRoot + path.sep)) {
        throw new Error('安装源目录包含目标目录，请选择插件文件夹本身');
      }

      // 先完整校验一次，避免把坏插件拷进去
      buildPlugin(root, manifest, { builtin: false, idOverride: id, disabled: false });

      if (fs.existsSync(target)) {
        if (!force) {
          const err = new Error(`插件「${name}」已安装`);
          err.code = 'EEXIST';
          err.pluginName = name;
          throw err;
        }
        await fsp.rm(target, { recursive: true, force: true });
      }

      await fsp.mkdir(this.paths.pluginsDir, { recursive: true });
      const staging = path.join(this.paths.pluginsDir, `.staging-${id}-${Date.now()}`);
      try {
        await fsp.cp(root, staging, { recursive: true, filter: copyFilter, dereference: false });
        await fsp.rename(staging, target);
      } catch (err) {
        await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
        throw new Error(`复制插件文件失败: ${err.message}`);
      }

      await this.load();
      const installed = this.get(id);
      if (!installed) throw new Error('安装后加载插件失败，请检查 plugin.json');
      return installed;
    } finally {
      if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  async uninstall(id) {
    const plugin = this.get(id);
    if (!plugin) throw new Error('插件不存在');
    if (plugin.builtin) throw new Error('内置插件不能卸载');
    const root = path.resolve(this.paths.pluginsDir);
    const target = path.resolve(plugin.dir);
    if (!target.startsWith(root + path.sep)) throw new Error('非法的插件目录');
    await fsp.rm(target, { recursive: true, force: true });
    this.config.removeRecentsForPlugin(id);
    await this.load();
    return true;
  }

  toPublic(plugin) {
    return {
      id: plugin.id,
      name: plugin.name,
      description: plugin.description,
      version: plugin.version,
      author: plugin.author,
      homepage: plugin.homepage,
      icon: plugin.icon,
      builtin: plugin.builtin,
      enabled: plugin.enabled,
      features: plugin.features.map((feature) => ({
        code: feature.code,
        explain: feature.explain,
        cmds: feature.cmds,
        smart: feature.smart,
      })),
      logo: plugin.logo
        ? `ctplugin://${plugin.id}/${plugin.logo.split('/').map(encodeURIComponent).join('/')}`
        : null,
      dir: plugin.dir,
    };
  }
}

module.exports = { PluginManager, slugify, normalizeRelPath, ID_PATTERN };

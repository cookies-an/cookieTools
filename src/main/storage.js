'use strict';

const fs = require('fs');
const path = require('path');

const MAX_KEY_LENGTH = 256;
const MAX_VALUE_BYTES = 512 * 1024;
const MAX_KEYS = 5000;
const MAX_DOCS_BYTES = 20 * 1024 * 1024;

function normalizePath(target) {
  const absolute = path.resolve(String(target));
  try {
    return fs.realpathSync.native(absolute);
  } catch {
    try {
      const parent = fs.realpathSync.native(path.dirname(absolute));
      return path.join(parent, path.basename(absolute));
    } catch {
      return absolute;
    }
  }
}

function within(root, target) {
  if (!root || !target) return false;
  const a = process.platform === 'win32' ? root.toLowerCase() : root;
  const b = process.platform === 'win32' ? target.toLowerCase() : target;
  return b === a || b.startsWith(a + path.sep);
}

class PluginStore {
  constructor({ dataDir }) {
    this.dataDir = path.resolve(dataDir);
    this.cache = new Map();
    this.docsCache = new Map();
    this.grants = new Map();
    this.loadedGrants = new Set();
  }

  fileFor(pluginId) {
    return path.join(this.dataDir, `${pluginId}.json`);
  }

  docsFileFor(pluginId) {
    return path.join(this.dataDir, `${pluginId}.docs.json`);
  }

  grantsFileFor(pluginId) {
    return path.join(this.dataDir, `${pluginId}.grants.json`);
  }

  writeJson(target, data, message) {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
      fs.renameSync(tmp, target);
    } catch (err) {
      console.error(`[storage] 写入 ${target} 失败:`, err);
      throw new Error(message || '插件数据写入失败');
    }
  }

  loadData(pluginId) {
    if (this.cache.has(pluginId)) return this.cache.get(pluginId);
    let data = {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.fileFor(pluginId), 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) data = raw;
    } catch {
      data = {};
    }
    this.cache.set(pluginId, data);
    return data;
  }

  persist(pluginId) {
    const data = this.cache.get(pluginId) || {};
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const target = this.fileFor(pluginId);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
      fs.renameSync(tmp, target);
    } catch (err) {
      console.error(`[storage] 写入 ${pluginId} 数据失败:`, err);
      throw new Error('插件数据写入失败');
    }
  }

  assertKey(key) {
    if (typeof key !== 'string' || !key.length) throw new Error('存储键必须是非空字符串');
    if (key.length > MAX_KEY_LENGTH) throw new Error('存储键过长');
  }

  getItem(pluginId, key) {
    this.assertKey(key);
    const data = this.loadData(pluginId);
    return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
  }

  setItem(pluginId, key, value) {
    this.assertKey(key);
    const data = this.loadData(pluginId);
    if (!Object.prototype.hasOwnProperty.call(data, key) && Object.keys(data).length >= MAX_KEYS) {
      throw new Error('插件存储条目过多');
    }
    let serialized;
    try {
      serialized = JSON.stringify(value);
    } catch {
      throw new Error('值必须是可序列化的 JSON 数据');
    }
    if (serialized === undefined) throw new Error('值必须是可序列化的 JSON 数据');
    if (Buffer.byteLength(serialized, 'utf8') > MAX_VALUE_BYTES) {
      throw new Error('单个存储值不能超过 512KB');
    }
    data[key] = JSON.parse(serialized);
    this.persist(pluginId);
  }

  removeItem(pluginId, key) {
    this.assertKey(key);
    const data = this.loadData(pluginId);
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      delete data[key];
      this.persist(pluginId);
    }
  }

  clear(pluginId) {
    this.cache.set(pluginId, {});
    this.persist(pluginId);
  }

  loadGrants(pluginId) {
    if (!this.grants.has(pluginId)) {
      this.grants.set(pluginId, { read: new Set(), write: new Set() });
    }
    if (this.loadedGrants.has(pluginId)) return this.grants.get(pluginId);
    this.loadedGrants.add(pluginId);

    const record = this.grants.get(pluginId);
    try {
      const raw = JSON.parse(fs.readFileSync(this.grantsFileFor(pluginId), 'utf8'));
      for (const item of Array.isArray(raw.read) ? raw.read : []) {
        if (typeof item === 'string' && item) record.read.add(normalizePath(item));
      }
      for (const item of Array.isArray(raw.write) ? raw.write : []) {
        if (typeof item === 'string' && item) record.write.add(normalizePath(item));
      }
    } catch {
      /* 没有授权文件 */
    }
    return record;
  }

  persistGrants(pluginId) {
    const record = this.grants.get(pluginId) || { read: new Set(), write: new Set() };
    this.writeJson(
      this.grantsFileFor(pluginId),
      { read: [...record.read], write: [...record.write] },
      '文件授权保存失败',
    );
  }

  grant(pluginId, target, mode) {
    const absolute = normalizePath(target);
    const record = this.loadGrants(pluginId);
    if (mode === 'write') record.write.add(absolute);
    else record.read.add(absolute);
    this.persistGrants(pluginId);
    return absolute;
  }

  hasGrant(pluginId, target, mode) {
    const record = this.loadGrants(pluginId);
    const set = mode === 'write' ? record.write : record.read;
    return set.has(normalizePath(target));
  }

  loadDocs(pluginId) {
    if (this.docsCache.has(pluginId)) return this.docsCache.get(pluginId);
    let docs = {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.docsFileFor(pluginId), 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) docs = raw;
    } catch {
      docs = {};
    }
    this.docsCache.set(pluginId, docs);
    return docs;
  }

  persistDocs(pluginId) {
    const docs = this.docsCache.get(pluginId) || {};
    let serialized;
    try {
      serialized = JSON.stringify(docs);
    } catch {
      throw new Error('文档数据无法序列化');
    }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_DOCS_BYTES) {
      throw new Error('插件文档数据超过 20MB');
    }
    this.writeJson(this.docsFileFor(pluginId), docs, '插件文档写入失败');
  }

  allDocs(pluginId, prefix) {
    const docs = this.loadDocs(pluginId);
    const key = typeof prefix === 'string' ? prefix : '';
    return Object.values(docs).filter((doc) => doc && typeof doc._id === 'string' && doc._id.startsWith(key));
  }

  getDoc(pluginId, id) {
    const docs = this.loadDocs(pluginId);
    return Object.prototype.hasOwnProperty.call(docs, id) ? docs[id] : null;
  }

  putDoc(pluginId, doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('文档必须是对象');
    const id = typeof doc._id === 'string' ? doc._id.trim() : '';
    if (!id) throw new Error('文档缺少 _id');
    if (id.length > MAX_KEY_LENGTH) throw new Error('文档 _id 过长');

    let clone;
    try {
      clone = JSON.parse(JSON.stringify(doc));
    } catch {
      throw new Error('文档必须是可序列化的 JSON 数据');
    }
    const rev = `1-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    clone._id = id;
    clone._rev = rev;
    const docs = this.loadDocs(pluginId);
    docs[id] = clone;
    this.persistDocs(pluginId);
    return { ok: true, id, rev };
  }

  removeDoc(pluginId, doc) {
    const id = typeof doc === 'string' ? doc : doc && typeof doc._id === 'string' ? doc._id : '';
    if (!id) throw new Error('文档缺少 _id');
    const docs = this.loadDocs(pluginId);
    if (Object.prototype.hasOwnProperty.call(docs, id)) {
      delete docs[id];
      this.persistDocs(pluginId);
    }
    return { ok: true };
  }

  dataFileFor(pluginId) {
    return normalizePath(path.join(this.dataDir, `${pluginId}.json`));
  }

  isReadAllowed(plugin, target) {
    const absolute = normalizePath(target);
    if (within(plugin.dir, absolute)) return true;
    if (absolute === this.dataFileFor(plugin.id)) return true;
    return this.hasGrant(plugin.id, absolute, 'read');
  }

  isWriteAllowed(plugin, target) {
    const absolute = normalizePath(target);
    if (absolute === this.dataFileFor(plugin.id)) return true;
    return this.hasGrant(plugin.id, absolute, 'write');
  }

  removePlugin(pluginId) {
    this.cache.delete(pluginId);
    this.docsCache.delete(pluginId);
    this.grants.delete(pluginId);
    this.loadedGrants.delete(pluginId);
    for (const file of [this.fileFor(pluginId), this.docsFileFor(pluginId), this.grantsFileFor(pluginId)]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

module.exports = { PluginStore, within, normalizePath };

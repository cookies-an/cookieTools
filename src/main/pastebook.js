'use strict';

const { clipboard, Notification } = require('electron');
const { getPaths } = require('./paths');

const PLUGIN_ID = 'pastebook';
const PREFIX = 'snippet-';
const MAX_TEXT = 200000;

function previewOf(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

function noteOf(text) {
  const lines = String(text || '').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) return trimmed.length > 60 ? trimmed.slice(0, 59) + '…' : trimmed;
  }
  return '无标题片段';
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  try {
    new Notification({
      title,
      body: String(body || '').slice(0, 200),
      icon: getPaths().icon,
      silent: true,
    }).show();
  } catch {
    /* ignore */
  }
}

function pluginDisabled(config) {
  return !!(config && typeof config.isPluginDisabled === 'function' && config.isPluginDisabled(PLUGIN_ID));
}

function sortedSnippets(store) {
  return store
    .allDocs(PLUGIN_ID, PREFIX)
    .filter((doc) => doc && typeof doc._id === 'string' && typeof doc.text === 'string')
    .sort(
      (a, b) =>
        Number(!!b.pinned) - Number(!!a.pinned) || Number(b.updatedAt || 0) - Number(a.updatedAt || 0),
    );
}

async function captureClipboard({ store, config, notifyUser = true } = {}) {
  if (!store) return { ok: false, error: '插件存储未初始化' };
  if (pluginDisabled(config)) return { ok: false, error: '粘贴本插件已禁用' };

  let text = '';
  try {
    text = (await clipboard.readText()) || '';
  } catch (err) {
    return { ok: false, error: `读取剪贴板失败：${err.message || err}` };
  }
  if (typeof text !== 'string') {
    return { ok: false, error: '剪贴板内容不是文本' };
  }
  if (!text.trim()) {
    if (notifyUser) notify('粘贴本', '剪贴板是空的，未收录');
    return { ok: false, error: '剪贴板是空的' };
  }
  if (text.length > MAX_TEXT) {
    if (notifyUser) notify('粘贴本', `文本超过 ${MAX_TEXT} 字符，未收录`);
    return { ok: false, error: '文本过长，未收录' };
  }

  const clean = text;
  const now = Date.now();
  try {
    const existing = store.allDocs(PLUGIN_ID, PREFIX).find((doc) => doc && doc.text === clean);
    if (existing) {
      store.putDoc(PLUGIN_ID, {
        _id: existing._id,
        text: clean,
        note: typeof existing.note === 'string' ? existing.note : noteOf(clean),
        category: typeof existing.category === 'string' ? existing.category : '',
        pinned: !!existing.pinned,
        createdAt: Number(existing.createdAt) || now,
        updatedAt: now,
      });
    } else {
      store.putDoc(PLUGIN_ID, {
        _id: `${PREFIX}${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text: clean,
        note: noteOf(clean),
        category: '',
        pinned: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (notifyUser) {
      notify(existing ? '已更新粘贴本片段' : '已收录到粘贴本', previewOf(clean) || '剪贴板文本已保存');
    }
    return { ok: true, duplicate: !!existing, preview: previewOf(clean) };
  } catch (err) {
    if (notifyUser) notify('粘贴本保存失败', err.message || '未知错误');
    return { ok: false, error: err.message || '保存失败' };
  }
}

function listSnippets({ store, config, limit = 200 } = {}) {
  if (!store || pluginDisabled(config)) return [];
  return sortedSnippets(store)
    .slice(0, limit)
    .map((doc) => ({
      id: doc._id,
      text: String(doc.text),
      note: typeof doc.note === 'string' && doc.note ? doc.note : noteOf(doc.text),
      category: typeof doc.category === 'string' ? doc.category : '',
      preview: previewOf(doc.text),
      pinned: !!doc.pinned,
      updatedAt: Number(doc.updatedAt) || 0,
    }));
}

async function pickSnippet({ store, config, id, notifyUser = true } = {}) {
  if (!store) return { ok: false, error: '插件存储未初始化' };
  if (pluginDisabled(config)) return { ok: false, error: '粘贴本插件已禁用' };
  const doc = store.getDoc(PLUGIN_ID, String(id || ''));
  if (!doc || typeof doc.text !== 'string') return { ok: false, error: '片段不存在' };

  try {
    await clipboard.writeText(doc.text);
  } catch (err) {
    if (notifyUser) notify('粘贴本复制失败', err.message || '未知错误');
    return { ok: false, error: err.message || '复制失败' };
  }

  if (notifyUser) {
    const note = typeof doc.note === 'string' && doc.note ? doc.note : noteOf(doc.text);
    notify('已复制粘贴本片段', `${note}：${previewOf(doc.text)}，按 Ctrl+V 粘贴`);
  }
  return { ok: true, preview: previewOf(doc.text) };
}

module.exports = { captureClipboard, listSnippets, pickSnippet, PLUGIN_ID, PREFIX };

'use strict';

const { shell } = require('electron');

const PLUGIN_ID = 'quickweb';
const STORAGE_KEY = 'links';
const MAX_LINKS = 200;
const MAX_URLS_PER_GROUP = 20;
const MAX_URL_LENGTH = 2048;
const MAX_ALIAS_LENGTH = 32;
const PLACEHOLDER = '{query}';

const DEFAULT_LINKS = [
  {
    id: 'gh',
    name: 'GitHub 搜索',
    alias: 'gh',
    icon: '🐙',
    urls: ['https://github.com/search?q={query}'],
    enabled: true,
  },
  {
    id: 'bd',
    name: '百度搜索',
    alias: 'bd',
    icon: '🔍',
    urls: ['https://www.baidu.com/s?wd={query}'],
    enabled: true,
  },
  {
    id: 'g',
    name: 'Google 搜索',
    alias: 'g',
    icon: '🌍',
    urls: ['https://www.google.com/search?q={query}'],
    enabled: true,
  },
  {
    id: 'bili',
    name: 'B 站搜索',
    alias: 'bili',
    icon: '📺',
    urls: ['https://search.bilibili.com/all?keyword={query}'],
    enabled: true,
  },
  {
    id: 'zh',
    name: '知乎搜索',
    alias: 'zh',
    icon: '💬',
    urls: ['https://www.zhihu.com/search?type=content&q={query}'],
    enabled: true,
  },
  {
    id: 'xhs',
    name: '小红书搜索',
    alias: 'xhs',
    icon: '📕',
    urls: ['https://www.xiaohongshu.com/search_result?keyword={query}'],
    enabled: true,
  },
  {
    id: 'ds',
    name: 'DeepSeek',
    alias: 'ds',
    icon: '🧠',
    urls: ['https://chat.deepseek.com/'],
    enabled: true,
  },
];

function validateUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > MAX_URL_LENGTH) return '';
  if (/[\s<>"'`]/.test(text)) return '';
  const probe = text.split(PLACEHOLDER).join('QUERY_PLACEHOLDER');
  let url;
  try {
    url = new URL(probe);
  } catch {
    return '';
  }
  if (!/^https?:$/i.test(url.protocol)) return '';
  if (!url.hostname || (url.hostname !== 'localhost' && !url.hostname.includes('.'))) return '';
  if (url.username || url.password) return '';
  return text;
}

function resolveUrl(template, param) {
  const safe = validateUrl(template);
  if (!safe) return '';
  const value = String(param || '').trim();
  if (!value) {
    return safe
      .replace(/[?&][^&=]*=\{query\}(?=&|$)/gi, '')
      .replace(/[?&]$/, '')
      .split(PLACEHOLDER)
      .join('');
  }
  return safe.split(PLACEHOLDER).join(encodeURIComponent(value));
}

function normalizeLinks(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_LINKS) : [];
  const result = [];
  const usedIds = new Set();
  const usedAliases = new Set();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const alias = String(item.alias || '')
      .trim()
      .toLowerCase();
    if (!alias || alias.length > MAX_ALIAS_LENGTH || /\s/.test(alias)) continue;
    if (!/^[\w\u3400-\u9fff-]+$/.test(alias) || usedAliases.has(alias)) continue;

    const rawUrls = Array.isArray(item.urls)
      ? item.urls
      : item.url
        ? String(item.url)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        : [];
    const urls = [];
    for (const entry of rawUrls.slice(0, MAX_URLS_PER_GROUP)) {
      const safe = validateUrl(entry);
      if (safe && !urls.includes(safe)) urls.push(safe);
    }
    if (!urls.length) continue;

    let id =
      String(item.id || alias)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '') || alias;
    if (usedIds.has(id)) id = `${id}-${result.length + 1}`;
    usedIds.add(id);
    usedAliases.add(alias);

    result.push({
      id,
      name:
        String(item.name || alias)
          .trim()
          .slice(0, 40) || alias,
      alias,
      icon:
        String(item.icon || '🌐')
          .trim()
          .slice(0, 4) || '🌐',
      urls,
      enabled: item.enabled !== false,
    });
  }
  return result;
}

class QuickWeb {
  constructor({ store }) {
    this.store = store;
  }

  getLinks() {
    const saved = this.store.getItem(PLUGIN_ID, STORAGE_KEY);
    if (Array.isArray(saved) && saved.length) return normalizeLinks(saved);
    return DEFAULT_LINKS.map((item) => ({ ...item, urls: [...item.urls] }));
  }

  saveLinks(raw) {
    const links = normalizeLinks(raw);
    this.store.setItem(PLUGIN_ID, STORAGE_KEY, links);
    return links;
  }

  match(query, links = this.getLinks()) {
    const text = String(query || '').trim();
    const lower = text.toLowerCase();
    if (!lower) return [];
    const hits = [];
    for (const link of links) {
      if (!link.enabled) continue;
      const alias = String(link.alias || '').toLowerCase();
      if (!alias) continue;
      let param = null;
      if (lower === alias) param = '';
      else if (lower.startsWith(alias) && /^[\s:：]/.test(lower.slice(alias.length))) {
        param = text
          .slice(alias.length)
          .replace(/^[\s:：]+/, '')
          .trim();
      }
      if (param !== null) hits.push({ link, param, exact: lower === alias });
    }
    hits.sort((a, b) => Number(b.exact) - Number(a.exact) || b.link.alias.length - a.link.alias.length);
    return hits;
  }

  search(query) {
    return this.match(query).map(({ link, param }) => {
      const urls = Array.isArray(link.urls) ? link.urls : [];
      const hasQuery = urls.some((url) => url.includes(PLACEHOLDER));
      return {
        key: `quickweb:${link.id}`,
        kind: 'quickweb',
        title: param && hasQuery ? `${link.name}：${param}` : `打开 ${link.name}`,
        subtitle: `网页快开 · ${link.alias}${urls.length > 1 ? ` · ${urls.length} 个网址` : ''}`,
        icon: link.icon || '🌐',
        hint: '网页快开',
        pluginId: PLUGIN_ID,
        linkId: link.id,
        param,
      };
    });
  }

  async openUrls(urls, param = '') {
    const targets = urls.map((url) => resolveUrl(url, param)).filter(Boolean);
    if (!targets.length) return { ok: false, error: '没有有效的 http(s) 网址' };
    let opened = 0;
    let lastError = '';
    for (const target of targets) {
      try {
        const error = await shell.openExternal(target);
        if (error) lastError = error;
        else opened += 1;
      } catch (err) {
        lastError = err.message || '打开网址失败';
      }
    }
    if (!opened) return { ok: false, error: lastError || '打开网址失败' };
    return {
      ok: true,
      opened,
      total: targets.length,
      error: opened < targets.length ? `仅成功打开 ${opened}/${targets.length} 个网址：${lastError}` : '',
    };
  }

  async openResolved(link, param = '') {
    const urls = Array.isArray(link?.urls) ? link.urls : link?.url ? [link.url] : [];
    return this.openUrls(urls, param);
  }

  async openByKey(key, query = '') {
    const id = String(key || '').slice('quickweb:'.length);
    const link = this.getLinks().find((item) => item.id === id);
    if (!link) return { ok: false, error: '快捷链接已失效，请重新搜索' };
    const hit = this.match(query).find((item) => item.link.id === id);
    const param = hit ? hit.param : '';
    const urls = Array.isArray(link.urls) ? link.urls : link.url ? [link.url] : [];
    return this.openUrls(urls, param);
  }
}

module.exports = { QuickWeb, DEFAULT_LINKS, validateUrl, resolveUrl, normalizeLinks, PLUGIN_ID };

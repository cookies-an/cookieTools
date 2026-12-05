'use strict';

const { pinyin } = require('pinyin-pro');

const HAN_PATTERN = /[\u4e00-\u9fff]/;

function pinyinVariants(text) {
  if (!text || !HAN_PATTERN.test(text)) return [];
  try {
    const full = pinyin(text, { toneType: 'none', type: 'array' }).join('');
    const initials = pinyin(text, { pattern: 'first', toneType: 'none', type: 'array' }).join('');
    return [...new Set([full, initials])].filter(Boolean);
  } catch {
    return [];
  }
}

function fuzzyScore(text, token) {
  if (!text) return 0;
  const source = String(text).toLowerCase();
  if (source === token) return 1000;
  if (source.startsWith(token)) return 920 - Math.min(120, source.length - token.length);
  const index = source.indexOf(token);
  if (index >= 0) return 760 - Math.min(160, index * 4);
  return 0;
}

function buildFields(entry) {
  const fields = [];
  const push = (text, weight, source) => {
    if (!text) return;
    const value = String(text).trim();
    if (!value) return;
    fields.push({ text: value, weight, source });
    for (const variant of pinyinVariants(value)) {
      fields.push({ text: variant, weight: weight * 0.82, source: `${source}:py`, pinyin: true });
    }
  };
  push(entry.title, 1, 'title');
  for (const cmd of entry.cmds || []) push(cmd, 1, 'cmd');
  if (entry.pluginName && entry.pluginName !== entry.title) push(entry.pluginName, 0.86, 'plugin');
  if (entry.keywords?.length) push(entry.keywords.join(' '), 0.7, 'keyword');
  if (entry.subtitle) push(entry.subtitle, 0.42, 'desc');
  return fields;
}

function makeEntry(source, extra) {
  const entry = {
    key: source.key,
    kind: source.kind,
    title: source.title,
    subtitle: source.subtitle || '',
    icon: source.icon || '🧩',
    logo: source.logo || null,
    pluginId: source.pluginId || null,
    pluginName: source.pluginName || '',
    code: source.code || '',
    commandId: source.commandId || '',
    cmds: source.cmds || [],
    keywords: source.keywords || [],
  };
  entry.fields = buildFields(entry);
  return Object.assign(entry, extra);
}

class SearchService {
  constructor({ plugins, commands }) {
    this.plugins = plugins;
    this.commands = commands;
    this.entries = [];
    this.byKey = new Map();
    this.rebuild();
  }

  rebuild() {
    const entries = [];
    const byKey = new Map();

    for (const plugin of this.plugins.enabledList()) {
      const logo = this.plugins.toPublic(plugin).logo;
      if (plugin.features.length === 0) {
        entries.push(
          makeEntry(
            {
              key: `plugin:${plugin.id}`,
              kind: 'plugin',
              title: plugin.name,
              subtitle: plugin.description,
              icon: plugin.icon,
              logo,
              pluginId: plugin.id,
              pluginName: plugin.name,
              keywords: plugin.keywords,
            },
            { plugin },
          ),
        );
      } else {
        for (const feature of plugin.features) {
          entries.push(
            makeEntry(
              {
                key: `feature:${plugin.id}:${feature.code}`,
                kind: 'feature',
                title: feature.explain,
                subtitle: plugin.name,
                icon: feature.icon || plugin.icon,
                logo,
                pluginId: plugin.id,
                pluginName: plugin.name,
                code: feature.code,
                cmds: feature.cmds,
                keywords: plugin.keywords,
              },
              { plugin, feature },
            ),
          );
        }
      }
    }

    for (const command of this.commands) {
      entries.push(
        makeEntry(
          {
            key: `command:${command.id}`,
            kind: 'command',
            title: command.title,
            subtitle: command.subtitle || '',
            icon: command.icon || '⚡',
            commandId: command.id,
            cmds: command.cmds || [],
          },
          { command },
        ),
      );
    }

    for (const entry of entries) byKey.set(entry.key, entry);
    this.entries = entries;
    this.byKey = byKey;
    return entries;
  }

  get(key) {
    return this.byKey.get(key) || null;
  }

  pluginEntries() {
    return this.entries.filter((entry) => entry.kind !== 'command');
  }

  recents(keys) {
    const result = [];
    const seen = new Set();
    for (const key of keys || []) {
      const entry = this.get(key);
      if (!entry || seen.has(key)) continue;
      seen.add(key);
      result.push(this.toResult(entry));
      if (result.length >= 6) break;
    }
    return result;
  }

  search(rawQuery, limit = 30) {
    const query = String(rawQuery || '')
      .trim()
      .toLowerCase();
    if (!query) return [];
    const tokens = query.split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];

    const scored = [];
    for (const entry of this.entries) {
      // 支持「命令词 + 参数」的即时输入，例如「时间戳 1796214455」「json {...}」
      let prefixScore = 0;
      let prefixCmd = '';
      for (const cmd of entry.cmds) {
        const needle = String(cmd).toLowerCase();
        if (!needle || !query.startsWith(needle)) continue;
        const rest = query.slice(needle.length);
        if (!rest) {
          prefixScore = Math.max(prefixScore, 1000);
          if (!prefixCmd) prefixCmd = cmd;
        } else if (/^[\s:：,，]/.test(rest) || /^[0-9"'[{]/.test(rest)) {
          prefixScore = Math.max(prefixScore, 980);
          if (!prefixCmd) prefixCmd = cmd;
        }
      }
      if (prefixScore > 0) {
        scored.push({ entry, score: prefixScore, hint: prefixCmd });
        continue;
      }

      let total = 0;
      let hint = '';
      let hintScore = 0;
      let failed = false;
      for (const token of tokens) {
        let best = 0;
        let bestField = null;
        for (const field of entry.fields) {
          const score = fuzzyScore(field.text, token) * field.weight;
          if (score > best) {
            best = score;
            bestField = field;
          }
        }
        if (best <= 0) {
          failed = true;
          break;
        }
        total += best;
        if (bestField && bestField.source === 'cmd' && best > hintScore) {
          hintScore = best;
          hint = bestField.text;
        }
      }
      if (failed) continue;
      const preferTitle = tokens.every((token) => fuzzyScore(entry.title, token) > 0);
      scored.push({ entry, score: total + (preferTitle ? 30 : 0), hint: preferTitle ? '' : hint });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.entry.title.localeCompare(b.entry.title, 'zh-Hans-CN');
    });

    return scored.slice(0, limit).map(({ entry, score, hint }) => ({
      ...this.toResult(entry),
      score,
      hint,
    }));
  }

  toResult(entry) {
    return {
      key: entry.key,
      kind: entry.kind,
      title: entry.title,
      subtitle: entry.subtitle,
      icon: entry.icon,
      logo: entry.logo,
      pluginId: entry.pluginId,
      pluginName: entry.pluginName,
      code: entry.code,
      commandId: entry.commandId,
    };
  }
}

module.exports = { SearchService };

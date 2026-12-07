'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_HOTKEY, DEFAULT_PASTEBOOK_HOTKEY, DEFAULT_PASTEBOOK_PASTE_HOTKEY } = require('./constants');

const DEFAULTS = {
  hotkey: DEFAULT_HOTKEY,
  pastebookHotkey: DEFAULT_PASTEBOOK_HOTKEY,
  pastebookPasteHotkey: DEFAULT_PASTEBOOK_PASTE_HOTKEY,
  autoLaunch: false,
  disabledPlugins: [],
  recents: [],
  firstRun: true,
  everythingPath: '',
};

class Config {
  constructor(file) {
    this.file = file;
    this.data = { ...DEFAULTS };
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = {
        ...DEFAULTS,
        ...raw,
        disabledPlugins: Array.isArray(raw.disabledPlugins)
          ? raw.disabledPlugins.filter((v) => typeof v === 'string')
          : [],
        recents: Array.isArray(raw.recents)
          ? raw.recents.filter((v) => typeof v === 'string').slice(0, 12)
          : [],
      };
      if (
        this.data.pastebookHotkey === 'Control+Shift+Alt+V' ||
        this.data.pastebookHotkey === 'Control+Alt+C'
      ) {
        this.data.pastebookHotkey = DEFAULT_PASTEBOOK_HOTKEY;
      }
      if (this.data.pastebookPasteHotkey === 'Control+Alt+V') {
        this.data.pastebookPasteHotkey = DEFAULT_PASTEBOOK_PASTE_HOTKEY;
      }
    } catch {
      this.data = { ...DEFAULTS, disabledPlugins: [], recents: [] };
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[config] 保存配置失败:', err);
    }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  isPluginDisabled(id) {
    return this.data.disabledPlugins.includes(id);
  }

  setPluginDisabled(id, disabled) {
    const list = new Set(this.data.disabledPlugins);
    if (disabled) list.add(id);
    else list.delete(id);
    this.data.disabledPlugins = [...list];
    this.save();
  }

  addRecent(key) {
    const list = this.data.recents.filter((item) => item !== key);
    list.unshift(key);
    this.data.recents = list.slice(0, 10);
    this.save();
  }

  removeRecentsForPlugin(pluginId) {
    const suffix = `:${pluginId}`;
    this.data.recents = this.data.recents.filter((key) => {
      return !(
        key === `plugin:${pluginId}` ||
        (key.startsWith('feature:') && key.split(':')[1] === pluginId) ||
        key.endsWith(suffix)
      );
    });
    this.save();
  }
}

module.exports = { Config, DEFAULTS };

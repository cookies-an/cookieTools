'use strict';

const { globalShortcut } = require('electron');

const ACCELERATOR_PATTERN = /^[A-Za-z0-9+\-]+$/;

class HotkeyManager {
  constructor() {
    this.records = new Map();
  }

  normalize(accelerator) {
    if (typeof accelerator !== 'string') return null;
    const value = accelerator.trim().replace(/\s+/g, '');
    if (!value || value.length > 60 || !ACCELERATOR_PATTERN.test(value)) return null;
    const parts = value.split('+').filter(Boolean);
    if (parts.length < 2) return null;
    return parts.join('+');
  }

  register(id, accelerator, handler) {
    const key = String(id || 'default');
    const normalized = this.normalize(accelerator);
    if (!normalized) return { ok: false, error: '快捷键格式不正确' };
    if (/^\+|\+$/.test(normalized)) return { ok: false, error: '快捷键格式不正确' };
    if (typeof handler !== 'function') return { ok: false, error: '快捷键回调无效' };

    const previous = this.records.get(key) || null;
    if (previous && previous.accelerator !== normalized) {
      try {
        globalShortcut.unregister(previous.accelerator);
      } catch {
        /* ignore */
      }
      this.records.delete(key);
    }

    try {
      const success = globalShortcut.register(normalized, handler);
      if (!success) {
        this.restore(key, previous);
        return { ok: false, error: '快捷键已被其他程序占用，请换一个组合' };
      }
    } catch (err) {
      this.restore(key, previous);
      return { ok: false, error: `快捷键注册失败: ${err.message}` };
    }

    this.records.set(key, { accelerator: normalized, handler });
    return { ok: true, accelerator: normalized };
  }

  restore(key, previous) {
    if (!previous) return;
    try {
      if (globalShortcut.register(previous.accelerator, previous.handler)) {
        this.records.set(key, previous);
      }
    } catch {
      /* ignore */
    }
  }

  unregister(id) {
    const key = String(id || 'default');
    const previous = this.records.get(key);
    if (!previous) return { ok: true };
    try {
      globalShortcut.unregister(previous.accelerator);
    } catch {
      /* ignore */
    }
    this.records.delete(key);
    return { ok: true };
  }

  unregisterAll() {
    for (const record of this.records.values()) {
      try {
        globalShortcut.unregister(record.accelerator);
      } catch {
        /* ignore */
      }
    }
    this.records.clear();
  }
}

module.exports = { HotkeyManager };

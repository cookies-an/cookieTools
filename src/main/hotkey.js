'use strict';

const { globalShortcut } = require('electron');

const ACCELERATOR_PATTERN = /^[A-Za-z0-9+\-]+$/;

class HotkeyManager {
  constructor() {
    this.current = null;
    this.handler = null;
  }

  normalize(accelerator) {
    if (typeof accelerator !== 'string') return null;
    const value = accelerator.trim().replace(/\s+/g, '');
    if (!value || value.length > 60 || !ACCELERATOR_PATTERN.test(value)) return null;
    const parts = value.split('+').filter(Boolean);
    if (parts.length < 2) return null;
    return parts.join('+');
  }

  register(accelerator, handler) {
    const normalized = this.normalize(accelerator);
    if (!normalized) return { ok: false, error: '快捷键格式不正确' };
    if (/^\+|\+$/.test(normalized)) return { ok: false, error: '快捷键格式不正确' };

    const previous = this.current;
    const previousHandler = this.handler;
    if (previous) {
      try {
        globalShortcut.unregister(previous);
      } catch {
        /* ignore */
      }
      this.current = null;
    }

    try {
      const success = globalShortcut.register(normalized, handler);
      if (!success) {
        this.restore(previous, previousHandler);
        return { ok: false, error: '快捷键已被其他程序占用，请换一个组合' };
      }
    } catch (err) {
      this.restore(previous, previousHandler);
      return { ok: false, error: `快捷键注册失败: ${err.message}` };
    }

    this.current = normalized;
    this.handler = handler;
    return { ok: true, accelerator: normalized };
  }

  restore(accelerator, handler) {
    if (!accelerator || !handler) return;
    try {
      if (globalShortcut.register(accelerator, handler)) {
        this.current = accelerator;
        this.handler = handler;
      }
    } catch {
      /* ignore */
    }
  }

  unregisterAll() {
    if (this.current) {
      try {
        globalShortcut.unregister(this.current);
      } catch {
        /* ignore */
      }
    }
    this.current = null;
    this.handler = null;
  }
}

module.exports = { HotkeyManager };

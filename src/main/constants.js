'use strict';

const APP_NAME = 'CookieTools';
const APP_ID = 'com.cookietools.app';
const SCHEME = 'ctplugin';
const DEFAULT_HOTKEY = 'Alt+Space';
const DEFAULT_PASTEBOOK_HOTKEY = 'Control+Alt+C';
const DEFAULT_PASTEBOOK_PASTE_HOTKEY = 'Control+Alt+V';
const VERSION = require('../../package.json').version;

module.exports = {
  APP_NAME,
  APP_ID,
  SCHEME,
  DEFAULT_HOTKEY,
  DEFAULT_PASTEBOOK_HOTKEY,
  DEFAULT_PASTEBOOK_PASTE_HOTKEY,
  VERSION,
};

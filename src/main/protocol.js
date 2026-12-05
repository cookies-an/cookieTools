'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { protocol } = require('electron');
const { SCHEME } = require('./constants');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function textResponse(status, message) {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' },
  });
}

function registerProtocolHandler(plugins) {
  protocol.handle(SCHEME, async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return textResponse(400, 'Bad request');
    }

    const plugin = plugins.get(url.hostname);
    if (!plugin) return textResponse(404, 'Plugin not found');

    let relative = '';
    try {
      relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } catch {
      return textResponse(400, 'Bad path');
    }
    if (relative.includes('\0')) return textResponse(400, 'Bad path');
    if (!relative) relative = plugin.main;

    const root = path.resolve(plugin.dir);
    let file = path.resolve(root, relative);
    if (file !== root && !file.startsWith(root + path.sep)) {
      return textResponse(403, 'Forbidden');
    }

    try {
      let stat = await fsp.stat(file);
      if (stat.isDirectory()) {
        file = path.join(file, 'index.html');
        stat = await fsp.stat(file);
      }
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) return textResponse(404, 'Not found');

      // 防止通过符号链接读取插件目录之外的文件
      let realRoot = root;
      let realFile = file;
      try {
        realRoot = await fsp.realpath(root);
      } catch {
        realRoot = root;
      }
      try {
        realFile = await fsp.realpath(file);
      } catch {
        realFile = file;
      }
      if (realFile !== realRoot && !realFile.startsWith(realRoot + path.sep)) {
        return textResponse(403, 'Forbidden');
      }

      const data = await fsp.readFile(file);
      const mime = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
      return new Response(data, {
        status: 200,
        headers: {
          'content-type': mime,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return textResponse(404, 'Not found');
    }
  });
}

module.exports = { registerScheme, registerProtocolHandler, MIME_TYPES };

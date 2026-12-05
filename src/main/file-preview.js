'use strict';

const fsp = require('fs/promises');
const path = require('path');

const MAX_TEXT_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_HEX_BYTES = 2048;

const IMAGE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
};

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'log',
  'json',
  'jsonc',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'xml',
  'yml',
  'yaml',
  'toml',
  'ini',
  'conf',
  'cfg',
  'env',
  'csv',
  'tsv',
  'sql',
  'py',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'go',
  'rs',
  'rb',
  'php',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'bat',
  'cmd',
  'gitignore',
  'dockerignore',
  'editorconfig',
]);

const OFFICE_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp']);

const SQLITE_MAGIC = Buffer.from('SQLite format 3\u0000', 'binary');

function isProbablyText(buffer) {
  if (!buffer.length) return true;
  if (buffer.includes(0)) return false;
  let control = 0;
  for (const byte of buffer) {
    if (byte === 9 || byte === 10 || byte === 13) continue;
    if (byte < 7 || (byte > 14 && byte < 32)) control += 1;
  }
  return control / buffer.length < 0.02;
}

function decodeText(buffer) {
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function hexDump(buffer) {
  const lines = [];
  const view = buffer.subarray(0, MAX_HEX_BYTES);
  for (let offset = 0; offset < view.length; offset += 16) {
    const chunk = view.subarray(offset, offset + 16);
    const hex = [...chunk].map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
    const ascii = [...chunk]
      .map((byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.'))
      .join('');
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex.padEnd(47, ' ')}  ${ascii}`);
  }
  return lines.join('\n');
}

async function readPrefix(filePath, length) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const size = Math.max(0, length);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function previewFile(target) {
  const absolute = path.resolve(String(target || ''));
  let stat;
  try {
    stat = await fsp.stat(absolute);
  } catch {
    return { ok: false, error: '文件不存在或无法访问' };
  }
  if (!stat.isFile()) return { ok: false, error: '目标不是文件' };

  const name = path.basename(absolute);
  const ext = path.extname(name).slice(1).toLowerCase();
  const base = {
    path: absolute,
    name,
    ext,
    size: stat.size,
    mtime: stat.mtimeMs,
  };

  const header = await readPrefix(absolute, 16);
  const isSqlite = header.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);

  if (IMAGE_TYPES[ext]) {
    if (stat.size > MAX_IMAGE_BYTES) {
      return {
        ok: true,
        preview: {
          ...base,
          kind: 'binary',
          note: '图片超过 12MB，未加载内嵌预览',
          hex: hexDump(await readPrefix(absolute, MAX_HEX_BYTES)),
        },
      };
    }
    const data = await fsp.readFile(absolute);
    return {
      ok: true,
      preview: {
        ...base,
        kind: 'image',
        mime: IMAGE_TYPES[ext],
        dataUrl: `data:${IMAGE_TYPES[ext]};base64,${data.toString('base64')}`,
      },
    };
  }

  const prefix = await readPrefix(absolute, MAX_TEXT_BYTES + 1);
  const textLike = TEXT_EXTENSIONS.has(ext) || (!OFFICE_EXTENSIONS.has(ext) && isProbablyText(prefix));

  if (textLike && !isSqlite) {
    return {
      ok: true,
      preview: {
        ...base,
        kind: 'text',
        text: decodeText(prefix.subarray(0, MAX_TEXT_BYTES)),
        truncated: stat.size > MAX_TEXT_BYTES,
      },
    };
  }

  return {
    ok: true,
    preview: {
      ...base,
      kind: isSqlite ? 'sqlite' : OFFICE_EXTENSIONS.has(ext) ? 'binary' : 'binary',
      note: isSqlite
        ? 'SQLite 数据库文件，暂不支持结构化预览'
        : OFFICE_EXTENSIONS.has(ext)
          ? '该文件类型暂不支持内嵌预览'
          : '二进制文件，仅显示开头字节',
      hex: hexDump(await readPrefix(absolute, MAX_HEX_BYTES)),
    },
  };
}

module.exports = { previewFile };

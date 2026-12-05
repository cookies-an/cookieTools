'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const MAX_RESULTS = 40;
const MAX_BUFFER = 8 * 1024 * 1024;

function normalizePath(value) {
  return String(value || '')
    .replace(/^"|"$/g, '')
    .trim();
}

function parseEsJson(stdout, limit = MAX_RESULTS) {
  const text = String(stdout || '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (!text) return [];

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    const lineRows = text
      .split(/\r?\n/)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    if (lineRows.length) {
      payload = lineRows;
    } else {
      // 极少数 ES 版本可能仍输出纯文本；兼容一行一个路径的情况
      return text
        .split(/\r?\n/)
        .map(normalizePath)
        .filter((line) => line && !/^(name|filename|path)$/i.test(line))
        .slice(0, limit)
        .map((filePath) => ({
          path: filePath,
          name: path.basename(filePath),
          isDir: false,
          size: 0,
        }));
    }
  }

  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.results)
      ? payload.results
      : Array.isArray(payload.items)
        ? payload.items
        : Array.isArray(payload.data)
          ? payload.data
          : [];

  const seen = new Set();
  const result = [];
  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const row = {};
    for (const [key, value] of Object.entries(rawRow)) {
      row[key.toLowerCase().replace(/[_\s]+/g, '-')] = value;
    }

    const pathValue = normalizePath(row.path || row.directory || row.folder || '');
    let name = normalizePath(row.name || row['file-name'] || '');
    if (/[\\/]/.test(name)) name = path.basename(name);
    let fullPath = normalizePath(
      row['full-path-and-name'] || row.fullpath || row['full-path'] || row.filename || row.name || '',
    );

    if (pathValue && name && path.basename(pathValue).toLowerCase() === name.toLowerCase()) {
      fullPath = pathValue;
    } else if (pathValue && name && (!fullPath || fullPath === name)) {
      fullPath = path.join(pathValue, name);
    } else if (!fullPath && pathValue) {
      fullPath = pathValue;
    }
    if (!fullPath) continue;
    if (!name) name = path.basename(fullPath);

    const normalized = path.resolve(fullPath);
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const type = String(row.type || row.filetype || '').toLowerCase();
    const isDir =
      type === 'folder' ||
      type === 'directory' ||
      /^d/i.test(String(row.attributes || '')) ||
      /[\\/]$/.test(fullPath);

    result.push({
      path: normalized,
      name: name || path.basename(normalized),
      isDir,
      size: Number(row.size) || 0,
    });
    if (result.length >= limit) break;
  }
  return result;
}

class EverythingSearch {
  constructor({ config, logger = console, execFileImpl = execFile } = {}) {
    this.config = config;
    this.logger = logger;
    this.execFile = execFileImpl;
    this.esPath = '';
    this.available = false;
    this.currentChild = null;
    this.detect();
  }

  candidatePaths() {
    const candidates = [];
    const configured = String((this.config && this.config.get('everythingPath')) || '').trim();
    if (configured) candidates.push(configured);
    if (process.platform !== 'win32') return candidates;

    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      path.join(programFiles, 'Everything', 'es.exe'),
      path.join(programFiles, 'Everything 1.5a', 'es.exe'),
      path.join(programFilesX86, 'Everything', 'es.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Everything', 'es.exe'),
      path.join(process.env.APPDATA || '', 'Everything', 'es.exe'),
      path.join(process.resourcesPath || '', 'es.exe'),
    );

    for (const directory of String(process.env.PATH || '').split(path.delimiter)) {
      if (directory) candidates.push(path.join(directory, 'es.exe'));
    }
    return candidates;
  }

  detect() {
    if (process.platform !== 'win32') {
      this.esPath = '';
      this.available = false;
      return false;
    }
    for (const candidate of this.candidatePaths()) {
      if (!candidate) continue;
      try {
        if (fs.statSync(candidate).isFile()) {
          this.esPath = path.resolve(candidate);
          this.available = true;
          return true;
        }
      } catch {
        /* 继续尝试下一个路径 */
      }
    }
    this.esPath = '';
    this.available = false;
    return false;
  }

  status() {
    this.detect();
    return {
      available: this.available,
      path: this.esPath,
    };
  }

  setPath(target) {
    const value = String(target || '').trim();
    if (this.config) this.config.set('everythingPath', value);
    this.esPath = value;
    this.available = false;
    if (value && fs.existsSync(value)) {
      this.esPath = path.resolve(value);
      this.available = true;
    }
    return this.status();
  }

  async search(rawQuery, limit = MAX_RESULTS) {
    const query = String(rawQuery || '')
      .trim()
      .slice(0, 500);
    if (!query) return [];
    if (!this.detect()) {
      throw new Error('未找到 Everything 命令行工具 es.exe，请在偏好设置中选择');
    }
    if (process.platform !== 'win32') {
      throw new Error('Everything 文件搜索仅支持 Windows');
    }

    if (this.currentChild) {
      try {
        this.currentChild.kill();
      } catch {
        /* ignore */
      }
    }

    const count = Math.min(MAX_RESULTS, Math.max(1, Number(limit) || MAX_RESULTS));
    const args = ['-json', '-full-path', '-n', String(count), '-timeout', '500', '--', query];

    const stdout = await new Promise((resolve, reject) => {
      const child = this.execFile(
        this.esPath,
        args,
        {
          windowsHide: true,
          timeout: 6000,
          maxBuffer: MAX_BUFFER,
          encoding: 'utf8',
        },
        (error, output, stderr) => {
          if (this.currentChild === child) this.currentChild = null;
          if (!error) {
            resolve(String(output || ''));
            return;
          }

          const rawCode = error.code ?? error.exitCode;
          const code = Number(rawCode);
          if (error.code === 'ENOENT') {
            reject(new Error('未找到 es.exe，请在偏好设置中重新选择'));
          } else if (code === 8) {
            reject(new Error('Everything 未运行，请先启动 Everything'));
          } else if (code === 6) {
            reject(new Error('当前 es.exe 不支持 JSON 输出，请升级 Everything ES'));
          } else if (code === 7) {
            reject(new Error('Everything IPC 查询失败，请重启 Everything'));
          } else if (error.killed) {
            reject(new Error('Everything 搜索超时'));
          } else {
            reject(new Error(String(stderr || '').trim() || error.message || 'Everything 搜索失败'));
          }
        },
      );
      this.currentChild = child;
    });

    return parseEsJson(stdout, count);
  }

  async searchExecutables(rawQuery, limit = 8) {
    const query = String(rawQuery || '')
      .trim()
      .replace(/\.exe$/i, '');
    if (!query) return [];
    const rows = await this.search(`${query}*.exe`, Math.min(MAX_RESULTS, Math.max(limit * 4, 12)));
    const seen = new Set();
    const result = [];
    for (const row of rows) {
      const filePath = row.path;
      const lower = filePath.toLowerCase();
      if (!lower.endsWith('.exe')) continue;
      if (
        /[\\/](windows|prefetch|node_modules|\$recycle\.bin)[\\/]/.test(lower) ||
        /(?:^|[\\/])(?:unins[^\\/]*|uninstall|setup|update)\.exe$/.test(lower) ||
        /\\appdata\\local\\temp\\/.test(lower)
      ) {
        continue;
      }
      if (seen.has(lower)) continue;
      seen.add(lower);
      result.push({ path: filePath, name: path.basename(filePath, path.extname(filePath)) });
      if (result.length >= limit) break;
    }
    return result;
  }
}

module.exports = { EverythingSearch, parseEsJson };

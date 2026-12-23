'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const env = { ...process.env };
delete env.NODE_OPTIONS;

const binary = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
);

// IDE/杀毒软件可能瞬时锁定刚解压的 exe，导致写入图标资源失败；偶发时自动重试。
const maxAttempts = 3;
const transientLock = /(EPERM|EBUSY|EACCES|being used by another process|unknown error, open|safe-delete|rcedit)/i;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
  const result = spawnSync(binary, ['--win', '--x64'], {
    cwd: root,
    env,
    stdio: ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);

  if (!result.error && result.status === 0) process.exit(0);

  const detail = `${result.stdout || ''}\n${result.stderr || ''}\n${result.error || ''}`;
  if (attempt < maxAttempts && transientLock.test(detail)) {
    console.warn(`[dist:win] 检测到 exe 文件瞬时占用，1.5 秒后重试（第 ${attempt + 1} 次尝试）…`);
    sleep(1500);
    continue;
  }

  if (result.error) console.error(result.error);
  process.exit(result.status ?? 1);
}

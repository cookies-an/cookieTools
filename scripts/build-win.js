'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Data, NtExecutable, NtExecutableResource, Resource } = require('resedit');

const root = path.join(__dirname, '..');
const env = { ...process.env };
delete env.NODE_OPTIONS;

const binary = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
);
const exePath = path.join(root, 'release', 'win-unpacked', 'CookieTools.exe');
const icoPath = path.join(root, 'assets', 'icon.ico');
const pkg = require(path.join(root, 'package.json'));

const transientLock = /(EPERM|EBUSY|EACCES|being used by another process|unknown error, open|safe-delete|rcedit)/i;

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function generateInstallerAssets() {
  if (process.platform !== 'win32') return;

  const script = path.join(root, 'build', 'generate-installer-assets.ps1');
  const outDir = path.join(root, 'build', 'installer-assets');
  if (!fs.existsSync(script)) return;

  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const powershell = path.join(
    systemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const result = spawnSync(
    powershell,
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-Icon',
      path.join(root, 'assets', 'icon.png'),
      '-OutDir',
      outDir,
      '-ProductName',
      String(pkg.productName || pkg.name || 'CookieTools'),
      '-InstallLabel',
      '立即安装',
      '-FinishLabel',
      '立即启动',
    ],
    { cwd: root, encoding: 'utf8' },
  );

  if (result.error || result.status !== 0) {
    throw new Error(
      `生成安装界面资源失败：${result.error ? result.error.message : ''}\n${result.stderr || ''}`.trim(),
    );
  }
  if (result.stdout) process.stdout.write(result.stdout);
}

function buildWithRetry() {
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = spawnSync(binary, ['--win', '--x64', '--publish', 'never'], {
      cwd: root,
      env,
      stdio: ['inherit', 'pipe', 'pipe'],
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });

    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);

    if (!result.error && result.status === 0) return;

    const detail = `${result.stdout || ''}\n${result.stderr || ''}\n${result.error || ''}`;
    if (attempt < maxAttempts && transientLock.test(detail)) {
      console.warn(`[dist:win] 检测到 exe 文件瞬时占用，3 秒后重试（第 ${attempt + 1} 次尝试）…`);
      sleep(3000);
      continue;
    }

    if (result.error) throw result.error;
    throw new Error(detail.trim().slice(-4000) || `electron-builder 退出码 ${result.status}`);
  }
}

function applyIconWithRetry() {
  if (!fs.existsSync(exePath)) throw new Error(`未找到 ${exePath}`);
  if (!fs.existsSync(icoPath)) throw new Error(`未找到图标文件 ${icoPath}`);

  const iconFile = Data.IconFile.from(fs.readFileSync(icoPath));
  const version = String(pkg.version || '0.0.0');
  const maxAttempts = 10;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const executable = NtExecutable.from(fs.readFileSync(exePath));
      const res = NtExecutableResource.from(executable);
      const viList = Resource.VersionInfo.fromEntries(res.entries);
      const vi = viList.length > 0 ? viList[0] : Resource.VersionInfo.createEmpty();
      const languages = vi.getAllLanguagesForStringValues();
      const lang = languages.length > 0 ? languages[0] : { lang: 0x0409, codepage: 1200 };

      vi.setStringValues(lang, {
        CompanyName: pkg.author || pkg.productName,
        FileDescription: pkg.description || pkg.productName,
        ProductName: pkg.productName || pkg.name,
      });
      vi.setFileVersion(version);
      vi.setProductVersion(version);
      vi.setStringValues(lang, { FileVersion: version });
      vi.outputToResourceEntries(res.entries);

      Resource.IconGroupEntry.replaceIconsForResource(
        res.entries,
        1,
        lang.lang,
        iconFile.icons.map((icon) => icon.data),
      );
      res.outputResource(executable);
      fs.writeFileSync(exePath, Buffer.from(executable.generate()));
      console.log(`[dist:win] 已写入应用图标：${path.relative(root, exePath)}`);
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.warn(`[dist:win] 写入 exe 图标失败（第 ${attempt} 次），2 秒后重试：${err.message}`);
      sleep(2000);
    }
  }
}

try {
  generateInstallerAssets();
  buildWithRetry();
  applyIconWithRetry();
} catch (err) {
  const detail = err && (err.stack || err.message) ? err.stack || err.message : String(err);
  console.error(`[dist:win] 构建失败：\n${detail}`);
  if (process.env.GITHUB_ACTIONS) {
    console.error(`::error::dist:win 构建失败：${detail.replace(/\r?\n/g, ' ').slice(-700)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### dist:win 构建失败\n\n\`\`\`\n${detail.slice(0, 4000)}\n\`\`\`\n`,
      );
    }
  }
  process.exit(1);
}

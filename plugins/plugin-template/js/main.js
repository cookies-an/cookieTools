'use strict';

const api = window.ct;

const outputEl = document.getElementById('output');
const counterEl = document.getElementById('counter');
const toastEl = document.getElementById('toast');
const enterPayloadEl = document.getElementById('enterPayload');

let storedCount = 0;
let toastTimer = 0;
let windowHeight = window.innerHeight;

const MANIFEST_SAMPLE = `{
  "pluginName": "我的插件",
  "version": "1.0.0",
  "main": "index.html",
  "icon": "🧩",
  "window": { "width": 800, "height": 600 },
  "features": [
    {
      "code": "demo",
      "explain": "示例功能",
      "cmds": ["demo", "示例"]
    }
  ]
}`;

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
}

function log(message) {
  outputEl.textContent = message;
}

function updateEnterInfo(action) {
  if (!action) {
    enterPayloadEl.textContent = '（无）';
    return;
  }
  const code = action.code || '（无 code）';
  const payload = action.payload ? action.payload : '（空）';
  enterPayloadEl.textContent = `${code} · ${payload}`;
  enterPayloadEl.title = enterPayloadEl.textContent;
}

async function init() {
  document.getElementById('pluginId').textContent = api.pluginId || '-';
  document.getElementById('appVersion').textContent = `v${api.version}`;
  document.getElementById('pluginPath').textContent = api.getPath() || '-';
  document.getElementById('dataPath').textContent = api.getDataPath() || '-';
  document.getElementById('envBadge').textContent = `${api.platform} · ${api.arch}`;

  try {
    const stored = await api.dbStorage.getItem('demo-count');
    storedCount = Number(stored) || 0;
  } catch (err) {
    log(`读取插件存储失败：${err.message}`);
  }
  counterEl.textContent = String(storedCount);

  updateEnterInfo(api.getEnterAction());
  api.onEnter(updateEnterInfo);
}

document.getElementById('copyManifest').addEventListener('click', async () => {
  try {
    await api.copyText(MANIFEST_SAMPLE);
    showToast('示例 plugin.json 已复制');
  } catch (err) {
    showToast(err.message || '复制失败');
  }
});

document.querySelector('.actions').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-demo]');
  if (!button) return;
  const demo = button.dataset.demo;

  try {
    if (demo === 'copy') {
      const text = `CookieTools 插件 API 演示 ${new Date().toLocaleString()}`;
      await api.copyText(text);
      log(`copyText 成功：${text}`);
      showToast('已复制到剪贴板');
    } else if (demo === 'notify') {
      await api.showNotification({
        title: '来自示例插件',
        body: '这是一条由插件通过 showNotification 发出的系统通知。',
      });
      log('showNotification 已调用');
    } else if (demo === 'storage') {
      storedCount += 1;
      await api.dbStorage.setItem('demo-count', storedCount);
      counterEl.textContent = String(storedCount);
      log(`dbStorage.setItem("demo-count", ${storedCount}) 成功，重启后仍会保留。`);
    } else if (demo === 'clipboard') {
      const text = await api.readText();
      log(text ? `剪贴板内容：\n${text}` : '剪贴板当前为空。');
    } else if (demo === 'grow') {
      windowHeight = Math.min(1100, windowHeight + 80);
      await api.setHeight(windowHeight);
      log(`setHeight(${windowHeight}) 已调用`);
    } else if (demo === 'shrink') {
      windowHeight = Math.max(360, windowHeight - 80);
      await api.setHeight(windowHeight);
      log(`setHeight(${windowHeight}) 已调用`);
    }
  } catch (err) {
    log(`调用失败：${err.message}`);
    showToast(err.message || '调用失败');
  }
});

init();

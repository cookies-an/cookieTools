'use strict';

const api = window.cookieTools;

const refs = {
  app: document.getElementById('app'),
  searchInput: document.getElementById('searchInput'),
  hotkeyChip: document.getElementById('hotkeyChip'),
  settingsButton: document.getElementById('settingsButton'),
  resultList: document.getElementById('resultList'),
  emptyState: document.getElementById('emptyState'),
  emptyIcon: document.getElementById('emptyIcon'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  emptyActions: document.getElementById('emptyActions'),
  emptyInstall: document.getElementById('emptyInstall'),
  emptyOpenDir: document.getElementById('emptyOpenDir'),
  pluginCount: document.getElementById('pluginCount'),
  settingsPanel: document.getElementById('settingsPanel'),
  settingsSubtitle: document.getElementById('settingsSubtitle'),
  settingsClose: document.getElementById('settingsClose'),
  hotkeyButton: document.getElementById('hotkeyButton'),
  hotkeyNote: document.getElementById('hotkeyNote'),
  pastebookHotkeyButton: document.getElementById('pastebookHotkeyButton'),
  pastebookHotkeyNote: document.getElementById('pastebookHotkeyNote'),
  pastebookHotkeyOff: document.getElementById('pastebookHotkeyOff'),
  pastebookPasteHotkeyButton: document.getElementById('pastebookPasteHotkeyButton'),
  pastebookPasteHotkeyNote: document.getElementById('pastebookPasteHotkeyNote'),
  pastebookPasteHotkeyOff: document.getElementById('pastebookPasteHotkeyOff'),
  autoLaunchInput: document.getElementById('autoLaunchInput'),
  autoLaunchNote: document.getElementById('autoLaunchNote'),
  pluginsPath: document.getElementById('pluginsPath'),
  dataPath: document.getElementById('dataPath'),
  openPluginsDir: document.getElementById('openPluginsDir'),
  openDataDir: document.getElementById('openDataDir'),
  everythingPath: document.getElementById('everythingPath'),
  pickEverything: document.getElementById('pickEverything'),
  settingsPluginCount: document.getElementById('settingsPluginCount'),
  settingsPluginList: document.getElementById('settingsPluginList'),
  appVersion: document.getElementById('appVersion'),
  quitButton: document.getElementById('quitButton'),
  toast: document.getElementById('toast'),
  dropMask: document.getElementById('dropMask'),
  previewOverlay: document.getElementById('previewOverlay'),
  previewTitle: document.getElementById('previewTitle'),
  previewPath: document.getElementById('previewPath'),
  previewMeta: document.getElementById('previewMeta'),
  previewBody: document.getElementById('previewBody'),
  previewIcon: document.getElementById('previewIcon'),
  previewClose: document.getElementById('previewClose'),
  previewReveal: document.getElementById('previewReveal'),
  previewOpen: document.getElementById('previewOpen'),
};

let state = null;
let rawPaste = '';
let results = [];
let selectedIndex = 0;
let query = '';
let searchTimer = 0;
let searchSeq = 0;
let portableTimer = 0;
let portableHits = [];
let fileQuery = '';
let fileError = '';
let previewOpen = false;
let previewEntry = null;
let settingsOpen = false;
let recordingHotkey = false;
let recordingPastebookHotkey = false;
let recordingPastebookPasteHotkey = false;
let toastTimer = 0;
let dragDepth = 0;
let refreshing = null;

init();

async function init() {
  bindEvents();
  await refreshState();
  refs.app.classList.add('is-visible');
  refs.searchInput.focus();
}

/* ---------------------------------------------------------------- 数据 */

async function refreshState() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      state = await api.getState();
    } catch (err) {
      showToast('error', err.message || '无法读取应用状态');
      return;
    }
    const enabledCount = state.plugins.filter((plugin) => plugin.enabled).length;
    refs.hotkeyChip.textContent = state.hotkey;
    refs.pluginCount.textContent = `${enabledCount} 个插件`;
    refs.hotkeyChip.title = state.hotkeyError || '全局快捷键';

    if (settingsOpen) renderSettings();
    if (query) await runSearch(query);
    else renderHome();
  })();
  try {
    await refreshing;
  } finally {
    refreshing = null;
  }
}

function renderHome() {
  if (!state) return;
  const recents = state.recents || [];
  const recentKeys = new Set(recents.map((entry) => entry.key));
  const rest = state.entries.filter((entry) => !recentKeys.has(entry.key));
  const sections = [];
  if (recents.length) sections.push({ title: '最近使用', entries: recents });
  if (rest.length) sections.push({ title: '全部插件', entries: rest });
  renderSections(sections, { emptyMode: 'onboarding' });
}

function detectFileQuery(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  if (text.startsWith('?') || text.startsWith('？')) return text.slice(1).trim();
  if (/^file:/i.test(text)) return text.slice(5).trim();
  return null;
}

async function runSearch(value) {
  const seq = ++searchSeq;
  const file = detectFileQuery(value);
  if (file !== null) {
    fileQuery = file;
    await runFileSearch(file, seq);
    return;
  }

  fileQuery = '';
  fileError = '';
  clearTimeout(portableTimer);
  const smart = detectSmart(getSmartText(value));
  let list = [];
  try {
    list = await api.search(value.slice(0, 500));
  } catch (err) {
    if (seq === searchSeq) showToast('error', err.message || '搜索失败');
    return;
  }
  if (seq !== searchSeq) return;

  const baseApps = list.filter((item) => item.kind === 'app');
  const apps = [
    ...portableHits,
    ...baseApps.filter((item) => !portableHits.some((hit) => hit.key === item.key)),
  ];
  const actions = list.filter((item) => item.kind === 'everything-action');
  const quickweb = list.filter((item) => item.kind === 'quickweb');
  const pluginItems = list.filter((item) => !['app', 'everything-action', 'quickweb'].includes(item.kind));
  // 命中网页快开别名或应用名时，不把翻译智能识别排在最前面
  const activeSmart =
    smart && smart.smartType === 'translate' && (quickweb.length || hasStrongAppMatch(apps, value))
      ? null
      : smart;
  const filtered = activeSmart
    ? pluginItems.filter(
        (item) =>
          !(
            item.kind === 'feature' &&
            item.pluginId === activeSmart.pluginId &&
            item.code === activeSmart.code
          ),
      )
    : pluginItems;

  const tokens = value.length <= 200 ? value.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const sections = [];
  if (activeSmart) sections.push({ title: '智能识别', entries: [activeSmart] });
  if (quickweb.length) sections.push({ title: '网页快开', entries: quickweb });
  if (apps.length) sections.push({ title: '应用', entries: apps, layout: 'grid' });
  if (actions.length) sections.push({ title: '文件搜索', entries: actions });
  if (filtered.length) sections.push({ title: activeSmart ? '搜索结果' : '插件与功能', entries: filtered });
  renderSections(sections, { tokens, emptyMode: 'noresult' });

  // 先显示结果，图标随后异步补齐，避免首个搜索被系统图标提取阻塞。
  if (apps.length) {
    enrichAppIcons(apps, seq).catch(() => {});
  } else if (!quickweb.length && !filtered.length && /^[\p{L}\p{N}_ .-]{2,48}$/u.test(value)) {
    // 无匹配时再空闲查找便携软件，避免 es.exe 阻塞每次按键
    portableTimer = setTimeout(async () => {
      try {
        const hits = await api.portableApps(value);
        if (seq !== searchSeq || !hits.length) return;
        portableHits = hits;
        runSearch(value);
      } catch {
        /* 忽略便携应用搜索失败 */
      }
    }, 300);
  }
}

async function enrichAppIcons(apps, seq) {
  const pending = apps.filter((app) => app.id && (!app.logo || !app.highRes));
  if (!pending.length) return;
  const icons = await Promise.all(
    pending.map(async (app) => {
      try {
        return { app, icon: await api.appIcon(app.id) };
      } catch {
        return null;
      }
    }),
  );
  if (seq !== searchSeq) return;
  for (const item of icons) {
    if (item) {
      item.app.highRes = true;
      if (item.icon) item.app.logo = item.icon;
    }
  }
  applyAppIcons(apps);
}

function applyAppIcons(apps) {
  for (const app of apps) {
    if (!app.id || !app.logo) continue;
    const tile = refs.resultList.querySelector(`.app-tile[data-app-id="${app.id}"]`);
    if (!tile) continue;
    const icon = tile.querySelector('.app-tile-icon');
    if (!icon) continue;

    const img = document.createElement('img');
    img.alt = '';
    img.src = app.logo;
    img.addEventListener('error', () => {
      img.remove();
      icon.textContent = app.icon || '🖥️';
      icon.style.background = iconBackground(app.key);
    });
    icon.replaceChildren(img);
    icon.style.background = '';
  }
}

async function runFileSearch(searchText, seq) {
  fileError = '';
  if (!searchText) {
    renderSections([], { emptyMode: 'file-hint' });
    return;
  }

  if (seq !== searchSeq) return;
  renderSections([], { emptyMode: 'file-loading' });

  let rows = [];
  try {
    rows = await api.searchFiles(searchText, 30);
  } catch (err) {
    if (seq !== searchSeq) return;
    fileError = err.message || '文件搜索失败';
    showToast('error', fileError);
    renderSections([], { emptyMode: 'file-error' });
    return;
  }
  if (seq !== searchSeq) return;

  const entries = rows.map((row, index) => ({
    key: `file:${index}:${row.path}`,
    kind: 'file',
    title: row.name || fileName(row.path),
    subtitle: row.path,
    icon: fileIcon(row.path, row.isDir),
    path: row.path,
    isDir: !!row.isDir,
    hint: row.isDir ? '文件夹' : '预览',
  }));
  const tokens = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  renderSections([{ title: `文件搜索 · ${entries.length} 个结果`, entries }], {
    tokens,
    emptyMode: 'files',
  });
}

function fileName(filePath) {
  return (
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || filePath
  );
}

function fileIcon(filePath, isDir) {
  if (isDir) return '📁';
  const ext = String(filePath || '')
    .split('.')
    .pop()
    .toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes(ext)) return '🖼️';
  if (['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm'].includes(ext)) return '🎬';
  if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'].includes(ext)) return '🎵';
  if (['pdf'].includes(ext)) return '📕';
  if (['doc', 'docx', 'rtf'].includes(ext)) return '📄';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return '📊';
  if (['ppt', 'pptx'].includes(ext)) return '📽️';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '🗜️';
  if (['js', 'ts', 'json', 'html', 'css', 'py', 'java', 'go', 'rs', 'c', 'cpp'].includes(ext)) return '⌨️';
  return '📄';
}

/* ---------------------------------------------------------------- 文件预览 */

function formatFileSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 100 ? size.toFixed(0) : size.toFixed(1)} ${units[index]}`;
}

function formatFileTime(value) {
  const date = new Date(Number(value) || Date.now());
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
}

function previewKindLabel(preview) {
  if (preview.kind === 'image') return '图片';
  if (preview.kind === 'text') return '文本';
  if (preview.kind === 'sqlite') return 'SQLite 数据库';
  return '二进制文件';
}

function renderPreviewMessage(text) {
  refs.previewBody.replaceChildren();
  const note = document.createElement('p');
  note.className = 'preview-note';
  note.textContent = text;
  refs.previewBody.appendChild(note);
}

function renderPreview(preview) {
  const entry = previewEntry;
  if (!entry) return;
  const name = preview.name || entry.title;
  refs.previewTitle.textContent = name;
  refs.previewPath.textContent = preview.path || entry.path;
  refs.previewPath.title = preview.path || entry.path;
  refs.previewIcon.textContent =
    preview.kind === 'image'
      ? '🖼️'
      : preview.kind === 'sqlite'
        ? '🗄️'
        : preview.kind === 'text'
          ? '📄'
          : '📦';

  const meta = [
    previewKindLabel(preview),
    formatFileSize(preview.size),
    formatFileTime(preview.mtime),
    preview.ext ? preview.ext.toUpperCase() : '',
  ].filter(Boolean);
  refs.previewMeta.textContent = meta.join(' · ');
  refs.previewBody.replaceChildren();

  if (preview.kind === 'image' && preview.dataUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'preview-image-wrap';
    const image = document.createElement('img');
    image.className = 'preview-image';
    image.alt = name;
    image.src = preview.dataUrl;
    image.addEventListener('error', () => {
      wrap.replaceChildren();
      const note = document.createElement('p');
      note.className = 'preview-note';
      note.textContent = '图片加载失败';
      wrap.appendChild(note);
    });
    wrap.appendChild(image);
    refs.previewBody.appendChild(wrap);
    return;
  }

  if (preview.kind === 'text') {
    const pre = document.createElement('pre');
    pre.className = 'preview-text';
    pre.textContent = preview.text || '（空文件）';
    refs.previewBody.appendChild(pre);
    if (preview.truncated) {
      const note = document.createElement('p');
      note.className = 'preview-note';
      note.textContent = '文件较大，仅显示前 256KB。';
      refs.previewBody.appendChild(note);
    }
    return;
  }

  if (preview.note) {
    const note = document.createElement('p');
    note.className = 'preview-note';
    note.textContent = preview.note;
    refs.previewBody.appendChild(note);
  }
  if (preview.hex) {
    const pre = document.createElement('pre');
    pre.className = 'preview-hex';
    pre.textContent = preview.hex;
    refs.previewBody.appendChild(pre);
  } else if (!preview.note) {
    renderPreviewMessage('无法预览这个文件。');
  }
}

async function openFilePreview(entry) {
  previewOpen = true;
  previewEntry = entry;
  refs.previewOverlay.classList.remove('hidden');
  refs.previewTitle.textContent = entry.title;
  refs.previewPath.textContent = entry.path;
  refs.previewPath.title = entry.path;
  refs.previewIcon.textContent = entry.icon || '📄';
  refs.previewMeta.textContent = '正在读取…';
  renderPreviewMessage('正在读取文件…');
  refs.previewReveal.disabled = false;
  refs.previewOpen.disabled = false;

  try {
    const result = await api.previewFile(entry.path);
    if (!previewOpen || previewEntry !== entry) return;
    if (!result || result.ok === false) {
      renderPreviewMessage((result && result.error) || '无法读取文件');
      refs.previewMeta.textContent = '';
      return;
    }
    renderPreview(result.preview);
  } catch (err) {
    if (!previewOpen || previewEntry !== entry) return;
    renderPreviewMessage(err.message || '读取文件失败');
    refs.previewMeta.textContent = '';
  }
}

function closePreview() {
  if (!previewOpen) return;
  previewOpen = false;
  previewEntry = null;
  refs.previewOverlay.classList.add('hidden');
  refs.searchInput.focus();
}

async function revealPreviewFile() {
  const entry = previewEntry;
  if (!entry) return;
  closePreview();
  try {
    const result = await api.revealFile(entry.path);
    if (result && result.ok === false && result.error) showToast('error', result.error);
  } catch (err) {
    showToast('error', err.message || '打开目录失败');
  }
}

async function openPreviewExternal() {
  const entry = previewEntry;
  if (!entry) return;
  closePreview();
  try {
    const result = await api.openFile(entry.path);
    if (result && result.ok === false && result.error) showToast('error', result.error);
  } catch (err) {
    showToast('error', err.message || '打开文件失败');
  }
}

/* ---------------------------------------------------------------- 智能识别 */

const SMART_TEXT_LIMIT = 512 * 1024;

function collapseNewlines(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s*\n\s*/g, ' ')
    .trim();
}

// 单行搜索框显示折叠后的文本，但智能识别与 payload 使用粘贴时的原始多行文本。
function getSmartText(value) {
  if (rawPaste && collapseNewlines(rawPaste) === String(value || '').trim()) return rawPaste;
  return String(value || '');
}

// 仅在繁体中文中出现的常用字，用于区分「非简体中文」与已是简体中文的文本。
const TRADITIONAL_ONLY = new Set(
  '體國灣電車書話語說讀寫學會時來這裏裡點經與無為開關門問間聽見歲數對規範標準齊齒龍龜億萬專業東絲兩嚴喪個豐臨麗舉義樂習鄉買亂爭虧雲亞產畝親鎮鏈嗎員圓圖團場壩塊堅壇壞壽夾奪妝婦媽嬌孫寧寶實寵審憲宮寬賓寢導將爾塵堯噴嚀囑嚇嚐聖樹樸機檢欄樣橋權歐陽離難響頁頂項順須頌預領頭題額顏願類顧顯風飄飛飲飯飽飾養餘館馬馳駐駕駭驗驚髮鬥鬧鬱魯鮮鳥鳴鴨鵝鶴鷹鹹鹽麥黃黨黴鼻齡龐幫們麼樣種處許訴論設訪証評識請課誰調談謝讓變還進遠運達選遺邁聲軍農載較輔輕輛輝輩輪軟軸輸轉辦辭辯邊遼後複臺麵隻係歷劃幹準'.split(
    '',
  ),
);
const FOREIGN_SCRIPT =
  /[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0370-\u03ff\u0600-\u06ff\u0590-\u05ff\u0e00-\u0e7f\u0900-\u097f\u3400-\u4dbf]/u;
const ANY_LANGUAGE_CHAR =
  /[A-Za-z\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0370-\u03ff\u0600-\u06ff\u0590-\u05ff\u0e00-\u0e7f\u0900-\u097f]/u;
const TEXT_LIMIT = 20 * 1024;

function isTraditionalChinese(text) {
  for (const char of text) {
    if (TRADITIONAL_ONLY.has(char)) return true;
  }
  return false;
}

function isNonLanguageText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length > TEXT_LIMIT) return true;
  if (!ANY_LANGUAGE_CHAR.test(trimmed)) return true;
  // URL、邮箱、磁盘路径与文件路径
  if (/^(https?|ftp|file):\/\//i.test(trimmed) || /^www\./i.test(trimmed)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || /^\\\\[^\\\s]+\\[^\\\s]+/.test(trimmed)) return true;
  if (/^~\/[\w.-]+/.test(trimmed) || /^\/[\w.@~+-]+(?:\/[\w.@~+-]*)*$/.test(trimmed)) return true;
  // 无空白的字符串：路径片段、文件名、标识符、代码、命令行等
  if (!/\s/.test(trimmed)) {
    if (/[\\/]/.test(trimmed) && /^[\w.\/\\:@~$#()[\]{}-]+$/.test(trimmed)) return true;
    if (
      /^[\w.-]+\.(json|js|ts|tsx|jsx|html|css|md|txt|png|jpe?g|gif|webp|svg|ico|zip|exe|dll|pdf|docx?|xlsx?|py|java|cpp|h|go|rs|ya?ml|toml|ini|log|lock|mp3|mp4)$/i.test(
        trimmed,
      )
    ) {
      return true;
    }
    if (/^[a-f0-9-]{8,}$/i.test(trimmed) || /^[A-Z0-9_]{2,}$/.test(trimmed)) return true;
    if (/^[\w$.:\/\\@#+\-~*^&|!?=<>[\]{}()'",`]+$/.test(trimmed)) {
      if (/[_.:\/\\@#=<>{}()[\]~*^&|]/.test(trimmed)) return true;
      if (/[A-Z]/.test(trimmed.slice(1)) || trimmed.length > 24) return true;
    }
  }
  if (
    /[{}<>]=|=>|::|\(\)\s*\{|<\/?[a-z][\w-]*\s*\/?>/i.test(trimmed) ||
    /\b(const|let|var|function|return|import|export|class|def|public|private|async)\b|[\w$)\]]\s*=\s*[\d"'`[{]/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (!/[a-z]{2,}/i.test(trimmed) && !/[^\x00-\x7f]/.test(trimmed)) return true;
  return false;
}

// 中英混排的错误报告/日志：虽然有少量中文，但主体为英文，仍值得翻译。
function isForeignDominant(text) {
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (text.match(/[A-Za-z]{2,}/g) || []).length;
  return latin >= 60 && words >= 12 && latin >= cjk * 2.5;
}

// 单个简短英文词/别名（如 work、feature）通常是应用名或网页快开别名，不触发翻译推荐
function isKeywordLikeLatin(text) {
  const trimmed = String(text || '').trim();
  if (FOREIGN_SCRIPT.test(trimmed) || /[\u3400-\u9fff]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length <= 1 && trimmed.length <= 20 && !/[.,!?;:'"()\-]/.test(trimmed);
}

function detectTranslateCandidate(text) {
  const trimmed = String(text || '').trim();
  if (isNonLanguageText(trimmed)) return null;
  if (FOREIGN_SCRIPT.test(trimmed)) return { label: '翻译为简体中文' };
  if (isTraditionalChinese(trimmed) && /[\u3400-\u9fff]/.test(trimmed)) {
    return { label: '繁体转简体中文' };
  }
  if (/[\u3400-\u9fff]/.test(trimmed)) {
    // 已是简体中文且只夹杂少量术语时不推荐；英文占主体的混排文本仍推荐翻译
    if (!isForeignDominant(trimmed)) return null;
    return { label: '翻译为简体中文' };
  }
  if (/[a-z]{2,}/i.test(trimmed)) {
    if (isKeywordLikeLatin(trimmed)) return null;
    return { label: '翻译为简体中文' };
  }
  return null;
}

function hasStrongAppMatch(apps, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return false;
  return apps.some((app) => {
    const name = String(app.title || '').toLowerCase();
    return name === q || name.startsWith(q);
  });
}

function findSmartFeature(type) {
  if (!state) return null;
  for (const plugin of state.plugins) {
    if (!plugin.enabled) continue;
    for (const feature of plugin.features || []) {
      if (Array.isArray(feature.smart) && feature.smart.includes(type)) {
        return { plugin, feature };
      }
    }
  }
  return null;
}

function buildSmartEntry(type, match, payload, title) {
  const { plugin, feature } = match;
  return {
    key: `smart:${type}:${plugin.id}:${feature.code}`,
    kind: 'smart',
    title,
    subtitle: `${plugin.name} · 智能识别`,
    icon: plugin.icon || '🧩',
    logo: plugin.logo,
    pluginId: plugin.id,
    pluginName: plugin.name,
    code: feature.code,
    payload,
    smartType: type,
  };
}

function normalizeMathExpression(raw) {
  const text = String(raw || '')
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.')
    .replace(/＋/g, '+')
    .replace(/[－—–]/g, '-')
    .replace(/[×✕]/g, '*')
    .replace(/÷/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/＝/g, '=')
    .trim();
  const expression = text.replace(/[=\s]+$/g, '').trim();
  if (!expression || expression.length > 120) return null;
  if (!/^[\d\s.()+\-*/%^]+$/.test(expression)) return null;
  if (!/\d/.test(expression)) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(expression)) return null;
  const withoutLeadingSign = expression.replace(/^[+-]/, '');
  if (!/[+\-*/%^]/.test(withoutLeadingSign)) return null;
  return {
    value: expression,
    display: expression.replace(/\*/g, '×').replace(/\//g, '÷'),
  };
}

function detectSmart(raw) {
  const text = String(raw || '');
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > SMART_TEXT_LIMIT) return null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      const match = findSmartFeature('json');
      if (match) return buildSmartEntry('json', match, text, '格式化这段 JSON');
    } catch {
      /* 不是合法 JSON，继续尝试其他类型 */
    }
  }

  const math = normalizeMathExpression(trimmed);
  if (math) {
    const match = findSmartFeature('math');
    if (match) return buildSmartEntry('math', match, text, `计算 ${math.display}`);
  }

  if (/^\d{10}$/.test(trimmed) || /^\d{13}$/.test(trimmed)) {
    const match = findSmartFeature('timestamp');
    if (match) return buildSmartEntry('timestamp', match, trimmed, `转换时间戳 ${trimmed}`);
  }

  const translate = detectTranslateCandidate(trimmed);
  if (translate) {
    const match = findSmartFeature('translate');
    if (match) return buildSmartEntry('translate', match, text, translate.label);
  }

  return null;
}

/* ---------------------------------------------------------------- 渲染 */

function renderSections(sections, options = {}) {
  refs.resultList.innerHTML = '';
  results = [];

  for (const section of sections) {
    if (!section.entries || !section.entries.length) continue;
    if (section.title) {
      const title = document.createElement('div');
      title.className = 'section-title';
      title.textContent = section.title;
      refs.resultList.appendChild(title);
    }
    if (section.layout === 'grid') {
      const grid = document.createElement('div');
      grid.className = 'app-grid';
      for (const entry of section.entries) {
        const index = results.length;
        results.push(entry);
        grid.appendChild(createAppTile(entry, index, options.tokens));
      }
      refs.resultList.appendChild(grid);
      continue;
    }

    for (const entry of section.entries) {
      const index = results.length;
      results.push(entry);
      refs.resultList.appendChild(createRow(entry, index, options.tokens));
    }
  }

  if (results.length) {
    hideEmptyState();
    refs.resultList.classList.remove('hidden');
    selectedIndex = 0;
    updateSelection(false);
  } else {
    showEmptyState(options.emptyMode || 'noresult');
  }
}

function createAppTile(entry, index, tokens) {
  const tile = document.createElement('div');
  tile.className = 'app-tile';
  tile.dataset.index = String(index);
  tile.dataset.appId = entry.id || '';
  tile.setAttribute('role', 'option');
  tile.setAttribute('aria-selected', 'false');
  tile.title = entry.subtitle ? `${entry.title}\n${entry.subtitle}` : entry.title;

  const icon = document.createElement('div');
  icon.className = 'app-tile-icon';
  if (entry.logo) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = entry.logo;
    img.addEventListener('error', () => {
      img.remove();
      icon.textContent = entry.icon || '🖥️';
      icon.style.background = iconBackground(entry.key);
    });
    icon.appendChild(img);
  } else {
    icon.textContent = entry.icon || '🖥️';
    icon.style.background = iconBackground(entry.key);
  }
  tile.appendChild(icon);

  const title = document.createElement('div');
  title.className = 'app-tile-title';
  if (tokens && tokens.length) highlightInto(title, entry.title, tokens);
  else title.textContent = entry.title;
  tile.appendChild(title);

  tile.addEventListener('mouseenter', () => {
    if (selectedIndex === index) return;
    selectedIndex = index;
    updateSelection(false);
  });
  tile.addEventListener('click', () => {
    selectedIndex = index;
    updateSelection(false);
    activate();
  });
  return tile;
}

function createRow(entry, index, tokens) {
  const row = document.createElement('div');
  row.className = 'result-row';
  row.dataset.index = String(index);
  row.setAttribute('role', 'option');
  row.setAttribute('aria-selected', 'false');

  row.appendChild(createIcon(entry));

  const main = document.createElement('div');
  main.className = 'row-main';

  const title = document.createElement('div');
  title.className = 'row-title';
  if (tokens && tokens.length) highlightInto(title, entry.title, tokens);
  else title.textContent = entry.title;
  main.appendChild(title);

  if (entry.subtitle) {
    const subtitle = document.createElement('div');
    subtitle.className = 'row-subtitle';
    if (tokens && tokens.length) highlightInto(subtitle, entry.subtitle, tokens);
    else subtitle.textContent = entry.subtitle;
    main.appendChild(subtitle);
  }
  row.appendChild(main);

  if (entry.hint) {
    const hint = document.createElement('div');
    hint.className = 'row-hint';
    hint.textContent = entry.hint;
    row.appendChild(hint);
  } else if (entry.kind === 'command') {
    const hint = document.createElement('div');
    hint.className = 'row-hint';
    hint.textContent = '命令';
    row.appendChild(hint);
  }

  if (entry.pluginId) {
    const menu = document.createElement('button');
    menu.className = 'row-menu';
    menu.type = 'button';
    menu.title = '更多操作';
    menu.setAttribute('aria-label', '更多操作');
    menu.textContent = '⋯';
    menu.addEventListener('click', (event) => {
      event.stopPropagation();
      api.pluginMenu(entry.pluginId).catch(() => {});
    });
    row.appendChild(menu);
  }

  row.addEventListener('mouseenter', () => {
    if (selectedIndex === index) return;
    selectedIndex = index;
    updateSelection(false);
  });
  row.addEventListener('click', () => {
    selectedIndex = index;
    updateSelection(false);
    activate();
  });
  row.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (entry.kind === 'file') {
      api.revealFile(entry.path).catch((err) => showToast('error', err.message || '打开目录失败'));
      return;
    }
    if (entry.pluginId) api.pluginMenu(entry.pluginId).catch(() => {});
  });

  return row;
}

function createIcon(entry) {
  const wrap = document.createElement('div');
  wrap.className = 'row-icon';
  if (entry.logo) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = entry.logo;
    img.addEventListener('error', () => {
      img.remove();
      wrap.textContent = entry.icon || '🧩';
      wrap.style.background = iconBackground(entry.key);
    });
    wrap.appendChild(img);
  } else {
    wrap.textContent = entry.icon || '🧩';
    wrap.style.background = iconBackground(entry.key);
  }
  return wrap;
}

function iconBackground(seed) {
  let hash = 0;
  const text = String(seed || '');
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 360;
  const hue = hash;
  return `linear-gradient(135deg, hsla(${hue}, 72%, 62%, 0.24), hsla(${(hue + 45) % 360}, 72%, 55%, 0.14))`;
}

function highlightInto(container, text, tokens) {
  const source = String(text || '');
  const lower = source.toLowerCase();
  const ranges = [];
  for (const token of tokens) {
    if (!token) continue;
    let from = 0;
    while (ranges.length < 24) {
      const index = lower.indexOf(token, from);
      if (index < 0) break;
      ranges.push([index, index + token.length]);
      from = index + token.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) container.appendChild(document.createTextNode(source.slice(cursor, start)));
    const mark = document.createElement('mark');
    mark.textContent = source.slice(start, end);
    container.appendChild(mark);
    cursor = end;
  }
  if (cursor < source.length) container.appendChild(document.createTextNode(source.slice(cursor)));
}

function updateSelection(scroll = true) {
  const rows = refs.resultList.querySelectorAll('.result-row, .app-tile');
  rows.forEach((row, index) => {
    const active = index === selectedIndex;
    row.classList.toggle('selected', active);
    row.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (scroll) {
    const activeRow = rows[selectedIndex];
    if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
  }
}

function moveSelection(delta) {
  if (!results.length) return;
  selectedIndex = (selectedIndex + delta + results.length) % results.length;
  updateSelection(true);
}

function gridColumnCount(grid) {
  const template = window.getComputedStyle(grid).gridTemplateColumns;
  return Math.max(1, template.split(' ').filter(Boolean).length);
}

// 应用图标是二维网格：左右在同一行移动，上下跨行；离开最后一排后进入下一个结果区域。
function moveGridSelection(dx, dy) {
  const rows = [...refs.resultList.querySelectorAll('.result-row, .app-tile')];
  const current = rows[selectedIndex];
  if (!current || !current.classList.contains('app-tile')) return false;

  const grid = current.closest('.app-grid');
  if (!grid) return false;
  const tiles = [...grid.querySelectorAll('.app-tile')];
  const pos = tiles.indexOf(current);
  if (pos < 0) return false;

  const cols = gridColumnCount(grid);
  const row = Math.floor(pos / cols);
  const rowCount = Math.ceil(tiles.length / cols);

  const selectTile = (target) => {
    const globalIndex = rows.indexOf(target);
    if (globalIndex < 0) return;
    selectedIndex = globalIndex;
    updateSelection(true);
  };

  if (dx) {
    const next = pos + dx;
    if (next >= 0 && next < tiles.length && Math.floor(next / cols) === row) {
      selectTile(tiles[next]);
    }
    return true;
  }

  if (!dy) return false;
  const targetRow = row + dy;
  if (targetRow >= 0 && targetRow < rowCount) {
    const targetPos = Math.min(targetRow * cols + (pos % cols), tiles.length - 1);
    selectTile(tiles[targetPos]);
    return true;
  }

  if (dy > 0) {
    const lastGlobal = rows.indexOf(tiles[tiles.length - 1]);
    if (lastGlobal >= 0 && lastGlobal + 1 < rows.length) {
      selectedIndex = lastGlobal + 1;
      updateSelection(true);
    }
    return true;
  }

  const firstGlobal = rows.indexOf(tiles[0]);
  if (firstGlobal > 0) {
    selectedIndex = firstGlobal - 1;
    updateSelection(true);
  }
  return true;
}

/* ---------------------------------------------------------------- 执行 */

async function activate() {
  if (!results.length) return;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = 0;
    await runSearch(query);
  }
  const entry = results[selectedIndex];
  if (!entry) return;

  if (entry.kind === 'everything-action') {
    const next = `?${entry.query || query}`;
    refs.searchInput.value = next;
    query = next;
    refs.searchInput.focus();
    await runSearch(next);
    return;
  }

  if (entry.kind === 'file') {
    if (entry.isDir) {
      try {
        const result = await api.openFile(entry.path);
        if (result && result.ok === false && result.error) showToast('error', result.error);
      } catch (err) {
        showToast('error', err.message || '打开文件夹失败');
      }
      return;
    }
    await openFilePreview(entry);
    return;
  }

  if (entry.kind === 'smart') {
    try {
      const result = await api.openSmart(entry.pluginId, entry.code, entry.payload);
      if (result && result.ok === false && result.error) showToast('error', result.error);
    } catch (err) {
      showToast('error', err.message || '打开插件失败');
    }
    return;
  }

  try {
    const result = await api.execute(entry.key, query);
    if (result && result.ok === false && result.error) showToast('error', result.error);
  } catch (err) {
    showToast('error', err.message || '执行失败');
  }
}

function handleEscape() {
  if (previewOpen) {
    closePreview();
    return;
  }
  if (settingsOpen) {
    closeSettings();
    return;
  }
  if (query) {
    query = '';
    searchSeq += 1;
    portableHits = [];
    clearTimeout(portableTimer);
    refs.searchInput.value = '';
    renderHome();
    refs.searchInput.focus();
    return;
  }
  api.hide().catch(() => {});
}

/* ---------------------------------------------------------------- 空状态 */

function showEmptyState(mode) {
  refs.emptyState.classList.remove('hidden');
  refs.resultList.classList.add('hidden');
  const nothingInstalled = !state || state.plugins.length === 0;

  if (mode === 'onboarding') {
    refs.emptyIcon.textContent = '🧩';
    if (nothingInstalled) {
      refs.emptyTitle.textContent = '还没有安装插件';
      refs.emptyDesc.textContent = '把插件文件夹或 zip 插件包拖进窗口即可安装，也可以先使用内置示例插件。';
    } else {
      refs.emptyTitle.textContent = '没有可用的插件';
      refs.emptyDesc.textContent = '所有插件可能都被禁用了，可以在偏好设置中重新启用。';
    }
    refs.emptyActions.classList.remove('hidden');
    return;
  }

  refs.emptyActions.classList.add('hidden');
  results = [];

  if (mode === 'file-loading') {
    refs.emptyIcon.textContent = '⏳';
    refs.emptyTitle.textContent = '正在搜索文件…';
    refs.emptyDesc.textContent = '正在查询 Everything 索引，请稍候。';
    return;
  }

  if (mode === 'file-hint') {
    refs.emptyIcon.textContent = '🔍';
    refs.emptyTitle.textContent = '输入文件名搜索本机文件';
    refs.emptyDesc.textContent =
      '支持 Everything 搜索语法，例如 ext:pdf dm:today；输入 ? 后可继续输入关键词。';
    return;
  }

  if (mode === 'files') {
    refs.emptyIcon.textContent = '🔍';
    refs.emptyTitle.textContent = '没有找到文件';
    refs.emptyDesc.textContent = `没有与「${fileQuery}」匹配的文件，换个关键词，或确认 Everything 正在运行。`;
    return;
  }

  if (mode === 'file-error') {
    refs.emptyIcon.textContent = '⚠️';
    refs.emptyTitle.textContent = '文件搜索不可用';
    refs.emptyDesc.textContent = fileError || '请确认 Everything 正在运行，并在偏好设置中选择 es.exe。';
    return;
  }

  refs.emptyIcon.textContent = '🔍';
  refs.emptyTitle.textContent = '没有找到匹配项';
  refs.emptyDesc.textContent = query
    ? `没有与「${query}」匹配的插件或命令，换个关键词试试。`
    : '换个关键词试试。';
}

function hideEmptyState() {
  refs.emptyState.classList.add('hidden');
}

/* ---------------------------------------------------------------- 设置 */

function openSettings() {
  if (!state) return;
  settingsOpen = true;
  refs.settingsPanel.classList.remove('hidden');
  refs.searchInput.blur();
  renderSettings();
}

function closeSettings() {
  stopHotkeyRecording();
  settingsOpen = false;
  refs.settingsPanel.classList.add('hidden');
  refs.searchInput.focus();
}

function renderSettings() {
  if (!state) return;
  const enabledCount = state.plugins.filter((plugin) => plugin.enabled).length;
  refs.settingsSubtitle.textContent = `${state.plugins.length} 个插件 · ${enabledCount} 个已启用 · ${state.isPackaged ? '正式版' : '开发模式'}`;
  refs.hotkeyButton.textContent = recordingHotkey ? '请按下组合键…' : state.hotkey;
  refs.hotkeyButton.classList.toggle('recording', recordingHotkey);
  refs.hotkeyNote.textContent = state.hotkeyError || '点击后按下新的组合键';
  refs.hotkeyNote.style.color = state.hotkeyError ? 'var(--danger)' : '';
  refs.pastebookHotkeyButton.textContent = recordingPastebookHotkey
    ? '请按下组合键…'
    : state.pastebookHotkey || '未设置';
  refs.pastebookHotkeyButton.classList.toggle('recording', recordingPastebookHotkey);
  refs.pastebookHotkeyNote.textContent =
    state.pastebookHotkeyError ||
    (state.pastebookHotkey
      ? '按下即把剪贴板文本存入粘贴本'
      : state.pastebookAvailable
        ? '已关闭，点击右侧按钮可重新设置'
        : '粘贴本插件不可用');
  refs.pastebookHotkeyNote.style.color = state.pastebookHotkeyError ? 'var(--danger)' : '';
  refs.pastebookPasteHotkeyButton.textContent = recordingPastebookPasteHotkey
    ? '请按下组合键…'
    : state.pastebookPasteHotkey || '未设置';
  refs.pastebookPasteHotkeyButton.classList.toggle('recording', recordingPastebookPasteHotkey);
  refs.pastebookPasteHotkeyNote.textContent =
    state.pastebookPasteHotkeyError ||
    (state.pastebookPasteHotkey
      ? '打开片段选择弹窗，选中后按 Ctrl+V 粘贴'
      : state.pastebookAvailable
        ? '已关闭，点击右侧按钮可重新设置'
        : '粘贴本插件不可用');
  refs.pastebookPasteHotkeyNote.style.color = state.pastebookPasteHotkeyError ? 'var(--danger)' : '';
  const autoLaunchWanted = !!state.autoLaunch;
  refs.autoLaunchInput.checked = autoLaunchWanted;
  if (!state.isPackaged) {
    refs.autoLaunchNote.textContent = '开发模式下仅记录设置，运行安装包后生效';
    refs.autoLaunchNote.style.color = '';
  } else if (state.autoLaunchActual !== autoLaunchWanted) {
    refs.autoLaunchNote.textContent = '系统启动项与设置不一致，请关闭后重新开启';
    refs.autoLaunchNote.style.color = 'var(--danger)';
  } else {
    refs.autoLaunchNote.textContent = autoLaunchWanted ? '开机后自动启动 CookieTools' : '当前已关闭开机自启';
    refs.autoLaunchNote.style.color = '';
  }
  const everything = state.everything || {};
  refs.everythingPath.textContent = everything.available
    ? `已找到：${everything.path}`
    : '未检测到 es.exe，点击右侧选择';
  refs.everythingPath.title = everything.path || 'Everything 命令行工具 es.exe';
  refs.pluginsPath.textContent = state.dirs.plugins;
  refs.pluginsPath.title = state.dirs.plugins;
  refs.dataPath.textContent = state.dirs.data;
  refs.dataPath.title = state.dirs.data;
  refs.settingsPluginCount.textContent = String(state.plugins.length);
  refs.appVersion.textContent = `v${state.version}`;
  renderPluginManager();
}

function renderPluginManager() {
  refs.settingsPluginList.innerHTML = '';
  if (!state.plugins.length) {
    const empty = document.createElement('div');
    empty.className = 'manager-empty';
    empty.textContent = '还没有安装插件，拖入插件包即可安装';
    refs.settingsPluginList.appendChild(empty);
    return;
  }

  const sorted = [...state.plugins].sort((a, b) => {
    if (a.builtin !== b.builtin) return a.builtin ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-Hans-CN');
  });

  for (const plugin of sorted) {
    const row = document.createElement('div');
    row.className = 'manager-row';
    row.dataset.pluginId = plugin.id;
    if (!plugin.enabled) row.classList.add('plugin-disabled');

    const icon = document.createElement('div');
    icon.className = 'manager-icon';
    if (plugin.logo) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = plugin.logo;
      img.addEventListener('error', () => {
        img.remove();
        icon.textContent = plugin.icon || '🧩';
      });
      icon.appendChild(img);
    } else {
      icon.textContent = plugin.icon || '🧩';
    }
    row.appendChild(icon);

    const main = document.createElement('div');
    main.className = 'manager-main';

    const title = document.createElement('div');
    title.className = 'manager-title';
    title.appendChild(document.createTextNode(plugin.name));
    if (plugin.builtin) title.appendChild(createBadge('内置'));
    if (!plugin.enabled) title.appendChild(createBadge('已禁用'));
    main.appendChild(title);

    const sub = document.createElement('div');
    sub.className = 'manager-sub';
    sub.textContent = `v${plugin.version} · ${plugin.id} · ${plugin.description || '暂无描述'}`;
    sub.title = sub.textContent;
    main.appendChild(sub);
    row.appendChild(main);

    const actions = document.createElement('div');
    actions.className = 'manager-actions';

    actions.appendChild(createMiniButton('toggle', plugin.enabled ? '禁用' : '启用'));
    actions.appendChild(createMiniButton('reveal', '目录'));
    if (!plugin.builtin) actions.appendChild(createMiniButton('uninstall', '卸载', 'danger'));
    row.appendChild(actions);

    refs.settingsPluginList.appendChild(row);
  }
}

function createBadge(text) {
  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = text;
  return badge;
}

function createMiniButton(action, label, extraClass = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `mini-button ${extraClass}`.trim();
  button.dataset.action = action;
  button.textContent = label;
  return button;
}

/* ---------------------------------------------------------------- 快捷键录制 */

function startHotkeyRecording(target) {
  stopHotkeyRecording();
  if (target === 'pastebook') recordingPastebookHotkey = true;
  else if (target === 'pastebook-paste') recordingPastebookPasteHotkey = true;
  else recordingHotkey = true;
  renderSettings();
  window.addEventListener('keydown', handleHotkeyCapture, true);
}

function stopHotkeyRecording() {
  if (!recordingHotkey && !recordingPastebookHotkey && !recordingPastebookPasteHotkey) return;
  recordingHotkey = false;
  recordingPastebookHotkey = false;
  recordingPastebookPasteHotkey = false;
  window.removeEventListener('keydown', handleHotkeyCapture, true);
}

function accelerateKey(event) {
  const code = event.code || '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  const map = {
    Space: 'Space',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
  };
  return map[code] || null;
}

function handleHotkeyCapture(event) {
  event.preventDefault();
  event.stopPropagation();

  if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
    stopHotkeyRecording();
    renderSettings();
    return;
  }
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'CapsLock'].includes(event.key)) return;

  const key = accelerateKey(event);
  if (!key) {
    showToast('error', '这个按键暂不支持，请换一个');
    return;
  }
  if (!event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
    showToast('error', '请至少配合一个修饰键（Ctrl / Alt / Shift / Win）');
    return;
  }

  const parts = [];
  if (event.ctrlKey) parts.push('Control');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');
  parts.push(key);
  const accelerator = parts.join('+');

  const target = recordingPastebookPasteHotkey
    ? 'pastebook-paste'
    : recordingPastebookHotkey
      ? 'pastebook'
      : 'launcher';
  stopHotkeyRecording();
  const requests = {
    launcher: () => api.setHotkey(accelerator),
    pastebook: () => api.setPastebookHotkey(accelerator),
    'pastebook-paste': () => api.setPastebookPasteHotkey(accelerator),
  };
  const messages = {
    launcher: '全局快捷键已更新为',
    pastebook: '粘贴本快速收录已设为',
    'pastebook-paste': '粘贴本快捷粘贴已设为',
  };
  requests[target]()
    .then(async (result) => {
      if (!result.ok) {
        showToast('error', result.error || '快捷键设置失败');
      } else {
        showToast('success', `${messages[target]} ${result.accelerator}`);
      }
      await refreshState();
    })
    .catch(async (err) => {
      showToast('error', err.message || '快捷键设置失败');
      await refreshState();
    });
}

/* ---------------------------------------------------------------- 提示 / 拖拽 */

function showToast(type, message) {
  if (!message) return;
  clearTimeout(toastTimer);
  refs.toast.textContent = message;
  refs.toast.className = 'toast';
  if (type === 'success') refs.toast.classList.add('success');
  if (type === 'error') refs.toast.classList.add('error');
  refs.toast.classList.remove('hidden');
  void refs.toast.offsetWidth;
  refs.toast.classList.add('visible');
  toastTimer = setTimeout(() => refs.toast.classList.remove('visible'), 2800);
}

function showDropMask() {
  refs.dropMask.classList.remove('hidden');
}

function hideDropMask() {
  refs.dropMask.classList.add('hidden');
}

async function handleDrop(event) {
  event.preventDefault();
  dragDepth = 0;
  hideDropMask();
  const files = Array.from(event.dataTransfer?.files || []);
  if (!files.length) return;
  for (const file of files) {
    const droppedPath = api.droppedFilePath(file);
    if (!droppedPath) {
      showToast('error', '无法读取拖入的文件路径');
      continue;
    }
    try {
      const result = await api.installPath(droppedPath);
      if (result && result.ok === false && !result.canceled) {
        showToast('error', result.error || '安装失败');
      }
    } catch (err) {
      showToast('error', err.message || '安装失败');
    }
  }
  await refreshState();
}

/* ---------------------------------------------------------------- 事件绑定 */

function bindEvents() {
  refs.searchInput.addEventListener('paste', (event) => {
    const pasted = String(event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
    if (!/[\r\n]/.test(pasted)) {
      rawPaste = '';
      return;
    }
    event.preventDefault();
    rawPaste = pasted;
    const collapsed = collapseNewlines(pasted);
    const input = refs.searchInput;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + collapsed + input.value.slice(end);
    input.setSelectionRange(start + collapsed.length, start + collapsed.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  refs.searchInput.addEventListener('input', () => {
    const value = refs.searchInput.value.trim();
    if (rawPaste && collapseNewlines(rawPaste) !== value) rawPaste = '';
    query = value;
    searchSeq += 1;
    portableHits = [];
    clearTimeout(portableTimer);
    clearTimeout(searchTimer);
    searchTimer = 0;
    if (!query) {
      renderHome();
      return;
    }
    const fileSearch = query.startsWith('?') || query.startsWith('？') || /^file:/i.test(query);
    if (fileSearch) {
      const text =
        query.startsWith('?') || query.startsWith('？') ? query.slice(1).trim() : query.slice(5).trim();
      showEmptyState(text ? 'file-loading' : 'file-hint');
    }
    searchTimer = setTimeout(
      () => {
        searchTimer = 0;
        runSearch(query);
      },
      fileSearch ? 240 : 35,
    );
  });

  document.addEventListener('keydown', (event) => {
    if (recordingHotkey) return;

    if (previewOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePreview();
      }
      return;
    }

    if (settingsOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSettings();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === ',') {
      event.preventDefault();
      openSettings();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!moveGridSelection(0, 1)) moveSelection(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!moveGridSelection(0, -1)) moveSelection(-1);
    } else if (event.key === 'ArrowLeft') {
      if (moveGridSelection(-1, 0)) event.preventDefault();
    } else if (event.key === 'ArrowRight') {
      if (moveGridSelection(1, 0)) event.preventDefault();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      activate();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      handleEscape();
    }
  });

  refs.previewClose.addEventListener('click', closePreview);
  refs.previewReveal.addEventListener('click', revealPreviewFile);
  refs.previewOpen.addEventListener('click', openPreviewExternal);
  refs.previewOverlay.addEventListener('click', (event) => {
    if (event.target === refs.previewOverlay) closePreview();
  });

  refs.settingsButton.addEventListener('click', openSettings);
  refs.settingsClose.addEventListener('click', closeSettings);
  refs.hotkeyButton.addEventListener('click', () => {
    if (recordingHotkey) {
      stopHotkeyRecording();
      renderSettings();
    } else {
      startHotkeyRecording('launcher');
    }
  });
  refs.pastebookHotkeyButton.addEventListener('click', () => {
    if (recordingPastebookHotkey) {
      stopHotkeyRecording();
      renderSettings();
    } else {
      startHotkeyRecording('pastebook');
    }
  });
  refs.pastebookHotkeyOff.addEventListener('click', async () => {
    stopHotkeyRecording();
    try {
      const result = await api.setPastebookHotkey('');
      if (!result.ok) showToast('error', result.error || '关闭失败');
      else showToast('info', '已关闭粘贴本快速收录');
    } catch (err) {
      showToast('error', err.message || '关闭失败');
    }
    await refreshState();
  });
  refs.pastebookPasteHotkeyButton.addEventListener('click', () => {
    if (recordingPastebookPasteHotkey) {
      stopHotkeyRecording();
      renderSettings();
    } else {
      startHotkeyRecording('pastebook-paste');
    }
  });
  refs.pastebookPasteHotkeyOff.addEventListener('click', async () => {
    stopHotkeyRecording();
    try {
      const result = await api.setPastebookPasteHotkey('');
      if (!result.ok) showToast('error', result.error || '关闭失败');
      else showToast('info', '已关闭粘贴本快捷粘贴');
    } catch (err) {
      showToast('error', err.message || '关闭失败');
    }
    await refreshState();
  });

  refs.autoLaunchInput.addEventListener('change', async () => {
    try {
      const result = await api.setAutoLaunch(refs.autoLaunchInput.checked);
      if (!result.ok) showToast('error', result.error || '设置失败');
      else if (result.note) showToast('info', result.note);
    } catch (err) {
      showToast('error', err.message || '设置失败');
    }
    await refreshState();
  });

  refs.openPluginsDir.addEventListener('click', () => api.openPath('plugins').catch(() => {}));
  refs.openDataDir.addEventListener('click', () => api.openPath('data').catch(() => {}));
  refs.pickEverything.addEventListener('click', async () => {
    try {
      const result = await api.pickEverything();
      if (result && result.canceled) return;
      if (!result || result.ok === false) {
        showToast('error', (result && result.error) || '未找到 es.exe');
        return;
      }
      showToast('success', 'Everything 文件搜索已启用');
      await refreshState();
    } catch (err) {
      showToast('error', err.message || '设置 Everything 失败');
    }
  });
  refs.quitButton.addEventListener('click', () => api.quit().catch(() => {}));
  refs.emptyInstall.addEventListener('click', async () => {
    try {
      const result = await api.install();
      if (result && result.ok === false && !result.canceled) showToast('error', result.error || '安装失败');
    } catch (err) {
      showToast('error', err.message || '安装失败');
    }
    await refreshState();
  });
  refs.emptyOpenDir.addEventListener('click', () => api.openPath('plugins').catch(() => {}));

  refs.settingsPluginList.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const row = button.closest('.manager-row');
    const pluginId = row?.dataset.pluginId;
    if (!pluginId) return;
    const action = button.dataset.action;
    const plugin = state?.plugins.find((item) => item.id === pluginId);
    if (!plugin) return;

    button.disabled = true;
    try {
      if (action === 'toggle') {
        const result = await api.setPluginEnabled(pluginId, !plugin.enabled);
        if (!result.ok) showToast('error', result.error || '操作失败');
      } else if (action === 'reveal') {
        await api.revealPlugin(pluginId);
      } else if (action === 'uninstall') {
        const result = await api.uninstallPlugin(pluginId);
        if (result?.ok === false && !result.canceled) showToast('error', result.error || '卸载失败');
      }
    } catch (err) {
      showToast('error', err.message || '操作失败');
    } finally {
      button.disabled = false;
    }
    await refreshState();
  });

  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer) return;
    if (!Array.from(event.dataTransfer.types || []).includes('Files')) return;
    event.preventDefault();
    dragDepth += 1;
    showDropMask();
  });
  window.addEventListener('dragover', (event) => {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideDropMask();
  });
  window.addEventListener('drop', handleDrop);

  api.onShow(() => {
    stopHotkeyRecording();
    settingsOpen = false;
    refs.settingsPanel.classList.add('hidden');
    query = '';
    portableHits = [];
    clearTimeout(portableTimer);
    refs.searchInput.value = '';
    searchSeq += 1;
    refs.app.classList.remove('is-visible');
    void refs.app.offsetWidth;
    refs.app.classList.add('is-visible');
    refreshState().finally(() => refs.searchInput.focus());
  });

  api.onChanged(() => {
    refreshState().catch(() => {});
  });
  api.onToast((payload) => {
    if (payload) showToast(payload.type, payload.message);
  });
  api.onOpenSettings(() => openSettings());
}

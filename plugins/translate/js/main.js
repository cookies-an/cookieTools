'use strict';

const api = window.ct;
const detect = window.ctTranslateDetect;

const refs = {
  providerSelect: document.getElementById('providerSelect'),
  sourceSelect: document.getElementById('sourceSelect'),
  targetSelect: document.getElementById('targetSelect'),
  swapButton: document.getElementById('swapButton'),
  translateButton: document.getElementById('translateButton'),
  clearButton: document.getElementById('clearButton'),
  pasteButton: document.getElementById('pasteButton'),
  settingsButton: document.getElementById('settingsButton'),
  settingsPanel: document.getElementById('settingsPanel'),
  emailInput: document.getElementById('emailInput'),
  libreUrlInput: document.getElementById('libreUrlInput'),
  libreKeyInput: document.getElementById('libreKeyInput'),
  autoPasteCheck: document.getElementById('autoPasteCheck'),
  copyButton: document.getElementById('copyButton'),
  status: document.getElementById('status'),
  input: document.getElementById('inputArea'),
  output: document.getElementById('outputArea'),
  inputMeta: document.getElementById('inputMeta'),
  outputMeta: document.getElementById('outputMeta'),
  toast: document.getElementById('toast'),
};

const SETTINGS_KEY = 'translate:settings';
const DEFAULT_SETTINGS = {
  provider: 'mymemory',
  source: 'auto',
  target: 'zh-CN',
  autoPaste: true,
  email: '',
  libreUrl: '',
  libreKey: '',
};

const PROVIDERS = {
  mymemory: {
    name: 'MyMemory',
    limit: 460,
    async translateChunk(text, source, target, settings) {
      const src = source === 'auto' ? detect.guessLanguage(text).code : source;
      const params = new URLSearchParams({
        q: text,
        langpair: `${src}|${target}`,
      });
      if (settings.email) params.set('de', settings.email);
      const data = await fetchJson(`https://api.mymemory.translated.net/get?${params}`);
      const status = Number(data.responseStatus);
      const detail = String(data.responseDetails || '');
      const translated = String(data.responseData?.translatedText || '').trim();
      if (status !== 200 || /INVALID SOURCE LANGUAGE|TOO LONG|QUOTA/i.test(detail) || !translated) {
        throw new Error(detail || `接口返回状态 ${status}`);
      }
      if (/MYMEMORY WARNING/i.test(translated)) throw new Error(translated);
      return { translated };
    },
  },
  google: {
    name: 'Google 免费端点',
    limit: 4500,
    async translateChunk(text, source, target) {
      const params = new URLSearchParams({
        client: 'gtx',
        sl: source,
        tl: target,
        dt: 't',
        q: text,
      });
      const data = await fetchJson(`https://translate.googleapis.com/translate_a/single?${params}`);
      const segments = Array.isArray(data?.[0]) ? data[0] : [];
      const translated = segments
        .map((item) => String(item?.[0] || ''))
        .join('')
        .trim();
      if (!translated) throw new Error('接口未返回译文');
      return { translated, detected: typeof data[2] === 'string' ? data[2] : '' };
    },
  },
  libretranslate: {
    name: 'LibreTranslate',
    limit: 3000,
    async translateChunk(text, source, target, settings) {
      const endpoint = String(settings.libreUrl || 'https://libretranslate.com')
        .trim()
        .replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(endpoint)) throw new Error('请填写有效的 LibreTranslate 实例地址');
      const body = {
        q: text,
        source,
        target: normalizeLibreLang(target),
        format: 'text',
      };
      if (settings.libreKey) body.api_key = settings.libreKey;
      const data = await fetchJson(`${endpoint}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const translated = String(data?.translatedText || '').trim();
      if (!translated) throw new Error('接口未返回译文');
      if (data.detectedLanguage) {
        return { translated, detected: mapLibreLangBack(data.detectedLanguage) };
      }
      return { translated };
    },
  },
};

let settings = { ...DEFAULT_SETTINGS };
let requestSeq = 0;
let toastTimer = 0;
const cache = new Map();

function normalizeLibreLang(code) {
  if (code === 'zh-CN') return 'zh';
  if (code === 'zh-Hant') return 'zt';
  return code;
}

function mapLibreLangBack(code) {
  if (code === 'zh') return 'zh-CN';
  if (code === 'zt') return 'zh-Hant';
  return code;
}

function setStatus(text, kind) {
  refs.status.textContent = text;
  refs.status.className = `status ${kind || ''}`.trim();
}

function showToast(message) {
  clearTimeout(toastTimer);
  refs.toast.textContent = message;
  refs.toast.classList.add('visible');
  toastTimer = setTimeout(() => refs.toast.classList.remove('visible'), 1800);
}

function updateMeta() {
  const input = refs.input.value;
  refs.inputMeta.textContent = input ? `${input.split(/\r?\n/).length} 行 · ${input.length} 字符` : '0 字符';
  const output = refs.output.value;
  refs.outputMeta.textContent = output ? `${output.split(/\r?\n/).length} 行 · ${output.length} 字符` : '';
}

function syncControls() {
  refs.providerSelect.value = PROVIDERS[settings.provider] ? settings.provider : DEFAULT_SETTINGS.provider;
  refs.sourceSelect.value = settings.source || 'auto';
  refs.targetSelect.value = settings.target || 'zh-CN';
  refs.autoPasteCheck.checked = settings.autoPaste !== false;
  refs.emailInput.value = settings.email || '';
  refs.libreUrlInput.value = settings.libreUrl || '';
  refs.libreKeyInput.value = settings.libreKey || '';
}

async function loadSettings() {
  try {
    const saved = await api.dbStorage.getItem(SETTINGS_KEY);
    if (saved && typeof saved === 'object') {
      settings = { ...DEFAULT_SETTINGS, ...saved };
    }
  } catch {
    /* 使用默认设置 */
  }
  syncControls();
}

function saveSettings() {
  api.dbStorage.setItem(SETTINGS_KEY, settings).catch(() => {});
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 160);
      } catch {
        /* ignore */
      }
      throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    return await response.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('请求超时，请检查网络或切换翻译源');
    if (err instanceof TypeError) throw new Error('无法连接翻译服务，请检查网络或切换翻译源');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

function sliceByBytes(text, maxBytes) {
  let bytes = 0;
  let chars = 0;
  for (const char of text) {
    const size = byteLength(char);
    if (bytes + size > maxBytes) break;
    bytes += size;
    chars += char.length;
  }
  return { text: text.slice(0, chars), chars };
}

// 按行切分以保留换行结构；超长行再按自然标点/空格切分，并记录与原文本的拼接方式。
function splitChunks(text, maxBytes) {
  const chunks = [];
  let current = '';
  const push = (value, sep) => chunks.push({ text: value, sep });
  for (const line of text.split('\n')) {
    if (current && byteLength(`${current}\n${line}`) > maxBytes) {
      push(current, '\n');
      current = '';
    }
    if (byteLength(line) <= maxBytes) {
      current = current ? `${current}\n${line}` : line;
      continue;
    }
    let rest = line;
    while (byteLength(rest) > maxBytes) {
      const { text: prefix, chars: maxChars } = sliceByBytes(rest, maxBytes);
      let cut = -1;
      for (const sep of ['. ', ', ', '; ', ': ', ' ', '，', '。', '；', '：']) {
        const idx = prefix.lastIndexOf(sep);
        if (idx >= maxChars * 0.55) {
          cut = idx + sep.length;
          break;
        }
      }
      if (cut < 0) cut = maxChars;
      push(rest.slice(0, cut), ' ');
      rest = rest.slice(cut);
    }
    current = rest;
  }
  if (current) push(current, '');
  else if (chunks.length) chunks[chunks.length - 1].sep = '';
  return chunks;
}

async function translateWithProvider(key, text, source, target) {
  const provider = PROVIDERS[key];
  const cacheKey = `${key}|${source}|${target}|${text}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const chunks = splitChunks(text, provider.limit);
  const parts = [];
  let detected = '';
  for (const chunk of chunks) {
    const result = await provider.translateChunk(chunk.text, source, target, settings);
    parts.push(result.translated + chunk.sep);
    if (!detected && result.detected) detected = result.detected;
  }
  const output = { translated: parts.join(''), detected };
  cache.set(cacheKey, output);
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return output;
}

async function requestTranslation(text, source, target, primary) {
  const chain = [primary, ...Object.keys(PROVIDERS).filter((key) => key !== primary)];
  let firstError = null;
  for (const key of chain) {
    try {
      const result = await translateWithProvider(key, text, source, target);
      if (
        source === 'auto' &&
        target === 'zh-CN' &&
        detect.classify(text).kind === 'translatable' &&
        result.translated === text
      ) {
        throw new Error('该接口未返回译文');
      }
      return { ...result, provider: key, providerName: PROVIDERS[key].name, fallback: key !== primary };
    } catch (err) {
      if (!firstError) firstError = err;
    }
  }
  throw firstError || new Error('所有翻译接口均不可用');
}

async function translateNow({ auto = false } = {}) {
  const text = refs.input.value.trim();
  if (!text) {
    setStatus('请输入或粘贴需要翻译的文本', 'muted');
    return;
  }

  const classification = detect.classify(text);
  if (auto) {
    if (classification.kind === 'ignored') {
      refs.output.value = '';
      updateMeta();
      setStatus(`${classification.reason}；如需强制翻译请点击「翻译」`, 'muted');
      return;
    }
    if (classification.kind === 'simplified' && settings.target === 'zh-CN') {
      refs.output.value = '';
      updateMeta();
      setStatus('已是简体中文，无需翻译（可切换目标语言后手动翻译）', 'muted');
      return;
    }
  }

  const seq = ++requestSeq;
  refs.translateButton.disabled = true;
  setStatus('正在翻译…', 'muted');

  try {
    const result = await requestTranslation(text, settings.source, settings.target, settings.provider);
    if (seq !== requestSeq) return;
    refs.output.value = result.translated;
    updateMeta();
    const sourceName =
      settings.source === 'auto'
        ? detect.LANGUAGES[result.detected] || classification.name || '自动检测'
        : detect.LANGUAGES[settings.source] || settings.source;
    const targetName = detect.LANGUAGES[settings.target] || settings.target;
    const prefix = result.fallback ? `${result.providerName} 备用成功` : result.providerName;
    setStatus(`${prefix} · ${sourceName} → ${targetName}`, 'ok');
  } catch (err) {
    if (seq !== requestSeq) return;
    refs.output.value = '';
    updateMeta();
    setStatus(`翻译失败：${err.message}`, 'error');
  } finally {
    if (seq === requestSeq) refs.translateButton.disabled = false;
  }
}

function bindEvents() {
  refs.translateButton.addEventListener('click', () => translateNow());
  refs.clearButton.addEventListener('click', () => {
    requestSeq += 1;
    refs.input.value = '';
    refs.output.value = '';
    updateMeta();
    setStatus('已清空', 'muted');
    refs.input.focus();
  });

  refs.pasteButton.addEventListener('click', async () => {
    try {
      const text = await api.readText();
      if (!text) {
        showToast('剪贴板为空');
        return;
      }
      refs.input.value = text;
      updateMeta();
      if (settings.autoPaste) await translateNow({ auto: true });
      else setStatus('已粘贴，按 Ctrl+Enter 翻译', 'muted');
    } catch (err) {
      setStatus(`读取剪贴板失败：${err.message}`, 'error');
    }
  });

  refs.copyButton.addEventListener('click', async () => {
    const text = refs.output.value;
    if (!text) {
      showToast('暂无译文');
      return;
    }
    try {
      await api.copyText(text);
      showToast('译文已复制');
    } catch (err) {
      showToast(`复制失败：${err.message}`);
    }
  });

  refs.settingsButton.addEventListener('click', () => {
    refs.settingsPanel.classList.toggle('hidden');
  });

  refs.providerSelect.addEventListener('change', () => {
    settings.provider = refs.providerSelect.value;
    saveSettings();
  });
  refs.sourceSelect.addEventListener('change', () => {
    settings.source = refs.sourceSelect.value;
    saveSettings();
  });
  refs.targetSelect.addEventListener('change', () => {
    settings.target = refs.targetSelect.value;
    saveSettings();
  });
  refs.autoPasteCheck.addEventListener('change', () => {
    settings.autoPaste = refs.autoPasteCheck.checked;
    saveSettings();
  });
  refs.emailInput.addEventListener('change', () => {
    settings.email = refs.emailInput.value.trim();
    saveSettings();
  });
  refs.libreUrlInput.addEventListener('change', () => {
    settings.libreUrl = refs.libreUrlInput.value.trim();
    saveSettings();
  });
  refs.libreKeyInput.addEventListener('change', () => {
    settings.libreKey = refs.libreKeyInput.value.trim();
    saveSettings();
  });

  refs.swapButton.addEventListener('click', () => {
    if (settings.source === 'auto') {
      showToast('源语言为自动检测，请先指定源语言');
      return;
    }
    const previous = settings.source;
    settings.source = settings.target;
    settings.target = previous;
    syncControls();
    saveSettings();
  });

  refs.input.addEventListener('input', updateMeta);
  refs.input.addEventListener('paste', () => {
    if (!settings.autoPaste) return;
    setTimeout(() => {
      if (refs.input.value.trim()) translateNow({ auto: true });
    }, 0);
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      translateNow();
    }
  });
}

async function init() {
  bindEvents();
  await loadSettings();
  api.onEnter((action) => {
    const payload = String(action?.payload || '');
    if (!payload) return;
    refs.input.value = payload;
    updateMeta();
    if (action.from === 'smart') {
      // 智能识别命中：非简体中文默认翻译为简体中文
      settings.source = 'auto';
      settings.target = 'zh-CN';
      syncControls();
      saveSettings();
    }
    if (settings.autoPaste) translateNow({ auto: true });
    else setStatus('已填入文本，按 Ctrl+Enter 翻译', 'muted');
  });
}

init();

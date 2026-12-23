'use strict';

const api = window.ct;

const inputArea = document.getElementById('inputArea');
const outputArea = document.getElementById('outputArea');
const statusEl = document.getElementById('status');
const inputMeta = document.getElementById('inputMeta');
const outputMeta = document.getElementById('outputMeta');
const searchInput = document.getElementById('searchInput');
const searchCount = document.getElementById('searchCount');
const searchPrev = document.getElementById('searchPrev');
const searchNext = document.getElementById('searchNext');
const searchClear = document.getElementById('searchClear');
const toastEl = document.getElementById('toast');

let toastTimer = 0;
let searchTimer = 0;
let outputText = '';
let searchMarks = [];
let searchIndex = -1;

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = `status ${kind || ''}`.trim();
}

function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function describe(value) {
  if (Array.isArray(value)) return `数组（${value.length} 项）`;
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'object') return `对象（${Object.keys(value).length} 个键）`;
  return type;
}

function updateInputMeta() {
  const value = inputArea.value;
  const lines = value ? value.split(/\r?\n/).length : 0;
  inputMeta.textContent = lines > 1 ? `${lines} 行 · ${value.length} 字符` : `${value.length} 字符`;
}

function updateOutputMeta(text) {
  outputMeta.textContent = text ? `${text.split('\n').length} 行 · ${formatSize(byteLength(text))}` : '';
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 1800);
}

function parse(text) {
  try {
    return { ok: true, format: 'json', data: JSON.parse(text) };
  } catch (jsonError) {
    const lines = text.split(/\r?\n/);
    const records = [];
    let firstError = null;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        records.push(JSON.parse(line));
      } catch (err) {
        if (!firstError) firstError = { line: i + 1, error: err.message };
      }
    }

    // 至少两行可独立解析，才按 JSONL 处理，避免把缩进出错的普通 JSON 误判为 JSONL。
    if (records.length >= 2) {
      if (firstError) {
        return {
          ok: false,
          format: 'jsonl',
          error: `第 ${firstError.line} 行解析失败：${firstError.error}`,
        };
      }
      return { ok: true, format: 'jsonl', data: records };
    }
    return { ok: false, format: 'json', error: jsonError.message };
  }
}

/* ---------------------------------------------------------------- 输出与搜索 */

function setOutput(text, isError = false) {
  outputText = text;
  outputArea.classList.toggle('error', !!isError);
  renderOutput(false);
}

function updateSearchCount() {
  const term = searchInput.value.trim();
  if (!term) {
    searchCount.textContent = '';
    searchCount.classList.remove('none');
  } else if (!searchMarks.length) {
    searchCount.textContent = '无匹配';
    searchCount.classList.add('none');
  } else {
    searchCount.textContent = `${searchIndex + 1} / ${searchMarks.length}`;
    searchCount.classList.remove('none');
  }
  searchPrev.disabled = !searchMarks.length;
  searchNext.disabled = !searchMarks.length;
}

function setCurrentMatch(index, scroll) {
  searchMarks.forEach((mark, i) => mark.classList.toggle('current', i === index));
  searchIndex = index;
  updateSearchCount();
  if (scroll && searchMarks[index]) {
    searchMarks[index].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function renderOutput(scrollToFirst) {
  outputArea.textContent = '';
  const term = searchInput.value.trim();
  searchMarks = [];
  searchIndex = -1;

  if (!outputText) {
    updateSearchCount();
    return;
  }

  if (!term) {
    outputArea.textContent = outputText;
    updateSearchCount();
    return;
  }

  const lowerText = outputText.toLowerCase();
  const lowerTerm = term.toLowerCase();
  const fragment = document.createDocumentFragment();
  let cursor = 0;
  let guard = 0;

  while (guard < 2000) {
    const index = lowerText.indexOf(lowerTerm, cursor);
    if (index < 0) break;
    if (index > cursor) fragment.appendChild(document.createTextNode(outputText.slice(cursor, index)));
    const mark = document.createElement('mark');
    mark.textContent = outputText.slice(index, index + term.length);
    fragment.appendChild(mark);
    cursor = index + term.length;
    guard += 1;
  }

  if (cursor < outputText.length) fragment.appendChild(document.createTextNode(outputText.slice(cursor)));
  outputArea.appendChild(fragment);
  searchMarks = Array.from(outputArea.querySelectorAll('mark'));

  if (searchMarks.length) {
    setCurrentMatch(0, scrollToFirst);
    if (scrollToFirst) searchMarks[0].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else {
    updateSearchCount();
  }
}

function stepSearch(delta) {
  if (!searchMarks.length) return;
  const next = (searchIndex + delta + searchMarks.length) % searchMarks.length;
  setCurrentMatch(next, true);
}

function run(mode) {
  const text = inputArea.value.trim();
  if (!text) {
    setStatus('等待输入');
    setOutput('');
    updateOutputMeta('');
    return;
  }

  const result = parse(text);
  if (!result.ok) {
    const label = result.format === 'jsonl' ? 'JSONL' : 'JSON';
    setStatus(`${label} 解析失败`, 'error');
    setOutput(`解析失败：\n${result.error}`, true);
    updateOutputMeta('');
    return;
  }

  const isJsonl = result.format === 'jsonl';
  const label = isJsonl ? 'JSONL' : 'JSON';
  const summary = isJsonl ? `${result.data.length} 行记录` : describe(result.data);

  if (mode === 'validate') {
    setStatus(`${label} 校验通过 · ${summary} · ${formatSize(byteLength(text))}`, 'ok');
    return;
  }

  let formatted;
  if (isJsonl) {
    const itemSpace = mode === 'minify' ? undefined : 2;
    formatted = result.data
      .map((item) => JSON.stringify(item, null, itemSpace))
      .join(mode === 'minify' ? '\n' : '\n\n');
  } else {
    formatted = mode === 'minify' ? JSON.stringify(result.data) : JSON.stringify(result.data, null, 2);
  }
  setOutput(formatted);
  updateOutputMeta(formatted);
  setStatus(
    `${mode === 'minify' ? '已压缩' : '已格式化'} ${label} · ${summary} · ${formatSize(byteLength(formatted))}`,
    'ok',
  );
}

/* ---------------------------------------------------------------- 事件 */

document.getElementById('formatButton').addEventListener('click', () => run('format'));
document.getElementById('minifyButton').addEventListener('click', () => run('minify'));
document.getElementById('validateButton').addEventListener('click', () => run('validate'));
document.getElementById('clearButton').addEventListener('click', () => {
  inputArea.value = '';
  searchInput.value = '';
  setOutput('');
  updateInputMeta();
  updateOutputMeta('');
  setStatus('等待输入');
  inputArea.focus();
});

document.getElementById('copyButton').addEventListener('click', () => {
  if (!outputText) {
    showToast('还没有可复制的内容');
    return;
  }
  api.copyText(outputText).then(() => showToast('已复制输出内容'));
});

document.getElementById('openButton').addEventListener('click', () => {
  let picked;
  try {
    picked = api.fs.openDialog({
      title: '打开 JSON / JSONL 文件',
      properties: ['openFile'],
      filters: [
        { name: 'JSON / JSONL', extensions: ['json', 'jsonl', 'ndjson', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
  } catch (err) {
    showToast(`打开文件失败：${err.message || err}`);
    return;
  }
  if (!picked || !picked.length) return;
  try {
    const content = api.fs.readTextFile(picked[0]).replace(/^\uFEFF/, '');
    inputArea.value = content;
    updateInputMeta();
    run('format');
    const name = picked[0].split(/[\\/]/).pop() || '文件';
    showToast(`已打开 ${name}`);
  } catch (err) {
    showToast(`读取文件失败：${err.message || err}`);
  }
});

document.getElementById('pasteButton').addEventListener('click', async () => {
  try {
    const text = await api.readText();
    if (!text || !text.trim()) {
      showToast('剪贴板是空的');
      return;
    }
    inputArea.value = text;
    updateInputMeta();
    run('format');
    showToast('已粘贴剪贴板内容');
  } catch (err) {
    showToast(err.message || '读取剪贴板失败');
  }
});

inputArea.addEventListener('input', updateInputMeta);
inputArea.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    run('format');
  }
});

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => renderOutput(true), 60);
});

searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    stepSearch(event.shiftKey ? -1 : 1);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    searchInput.value = '';
    renderOutput(false);
  }
});

searchPrev.addEventListener('click', () => stepSearch(-1));
searchNext.addEventListener('click', () => stepSearch(1));
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  renderOutput(false);
  searchInput.focus();
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'f') {
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  }
});

api.onEnter((action) => {
  const payload = String((action && action.payload) || '').trim();
  if (!payload || !parse(payload).ok) return;
  inputArea.value = payload;
  updateInputMeta();
  run('format');
});

updateInputMeta();
updateSearchCount();

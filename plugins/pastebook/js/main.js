'use strict';

(function () {
  const host = window.ct || {};
  const docsApi = host.docs || null;
  const PREFIX = 'snippet-';
  const LS_KEY = 'pastebook.fallback.snippets';
  const MAX_TEXT = 200000;

  const ui = {
    input: document.getElementById('inputArea'),
    inputMeta: document.getElementById('inputMeta'),
    pasteButton: document.getElementById('pasteButton'),
    saveButton: document.getElementById('saveButton'),
    clearInputButton: document.getElementById('clearInputButton'),
    searchInput: document.getElementById('searchInput'),
    pinFilterButton: document.getElementById('pinFilterButton'),
    list: document.getElementById('list'),
    itemCount: document.getElementById('itemCount'),
    toast: document.getElementById('toast'),
  };

  let snippets = [];
  let keyword = '';
  let pinnedOnly = false;
  let editingId = null;
  let toastTimer = 0;
  let deleteArmedId = null;
  let deleteTimer = 0;

  function showToast(message) {
    clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.add('visible');
    toastTimer = setTimeout(() => ui.toast.classList.remove('visible'), 1900);
  }

  function titleOf(text) {
    const lines = String(text || '').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) return trimmed.length > 60 ? trimmed.slice(0, 59) + '…' : trimmed;
    }
    return '无标题片段';
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === yesterday.toDateString()) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return d.getMonth() + 1 + '月' + d.getDate() + '日';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function newId() {
    return PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeDoc(doc) {
    const created = Number(doc.createdAt) || Date.now();
    return {
      _id: String(doc._id || ''),
      _rev: doc._rev,
      text: String(doc.text || ''),
      createdAt: created,
      updatedAt: Number(doc.updatedAt) || created,
      pinned: !!doc.pinned,
    };
  }

  function sortItems(list) {
    return list.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  }

  /* 数据层：优先使用 CookieTools 文档数据库，浏览器环境下用 localStorage 兜底 */
  function fallbackAll() {
    try {
      const list = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (err) {
      return [];
    }
  }

  function fallbackSave(list) {
    localStorage.setItem(LS_KEY, JSON.stringify(list));
  }

  async function dbAll() {
    if (docsApi) return (await docsApi.allDocs(PREFIX)) || [];
    return fallbackAll().filter((doc) => doc && typeof doc._id === 'string' && doc._id.startsWith(PREFIX));
  }

  async function dbPut(doc) {
    if (!docsApi) {
      const list = fallbackAll();
      const idx = list.findIndex((item) => item && item._id === doc._id);
      const copy = JSON.parse(JSON.stringify(doc));
      copy._rev = '1-' + Date.now().toString(36);
      if (idx >= 0) list[idx] = copy;
      else list.push(copy);
      fallbackSave(list);
      doc._rev = copy._rev;
      return;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await docsApi.put(doc);
      if (res && res.ok) {
        doc._rev = res.rev;
        return;
      }
      if (res && res.name === 'conflict') {
        const latest = await docsApi.get(doc._id);
        if (latest) {
          doc._rev = latest._rev;
          continue;
        }
      }
      throw new Error((res && res.message) || '写入数据库失败');
    }
    throw new Error('数据版本冲突，保存失败');
  }

  async function dbRemove(doc) {
    if (!docsApi) {
      fallbackSave(fallbackAll().filter((item) => !item || item._id !== doc._id));
      return;
    }
    await docsApi.remove(doc);
  }

  async function persistSnippet(item) {
    const doc = {
      _id: item._id,
      text: item.text,
      pinned: !!item.pinned,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
    if (item._rev) doc._rev = item._rev;
    await dbPut(doc);
    item._rev = doc._rev;
  }

  async function loadSnippets() {
    try {
      const docs = await dbAll();
      snippets = sortItems(
        docs
          .filter((doc) => doc && typeof doc._id === 'string' && doc._id.startsWith(PREFIX))
          .map(normalizeDoc),
      );
    } catch (err) {
      showToast('读取本地片段失败：' + (err.message || err));
      snippets = [];
    }
    render();
  }

  async function readClipboard() {
    if (host && typeof host.readText === 'function') return await host.readText();
    if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      return await navigator.clipboard.readText();
    }
    throw new Error('当前环境不支持读取剪贴板');
  }

  async function writeClipboard(text) {
    if (host && typeof host.copyText === 'function') return await host.copyText(text);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return await navigator.clipboard.writeText(text);
    }
    throw new Error('当前环境不支持复制');
  }

  async function addSnippet(text) {
    const clean = String(text ?? '');
    if (!clean.trim()) {
      showToast('内容为空，未保存');
      return false;
    }
    if (clean.length > MAX_TEXT) {
      showToast('文本过长，最多保存 ' + MAX_TEXT + ' 个字符');
      return false;
    }

    const existing = snippets.find((item) => item.text === clean);
    if (existing) {
      const previous = existing.updatedAt;
      existing.updatedAt = Date.now();
      try {
        await persistSnippet(existing);
        await loadSnippets();
        showToast('相同片段已存在，已更新到顶部');
        return true;
      } catch (err) {
        existing.updatedAt = previous;
        showToast('保存失败：' + (err.message || err));
        return false;
      }
    }

    const now = Date.now();
    const item = normalizeDoc({
      _id: newId(),
      text: clean,
      createdAt: now,
      updatedAt: now,
      pinned: false,
    });
    try {
      await persistSnippet(item);
      snippets = sortItems([...snippets, item]);
      render();
      showToast('已保存到粘贴本');
      return true;
    } catch (err) {
      showToast('保存失败：' + (err.message || err));
      return false;
    }
  }

  function makeButton(label, action, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mini' + (className ? ' ' + className : '');
    button.dataset.action = action;
    button.textContent = label;
    return button;
  }

  function createItem(item) {
    const card = document.createElement('article');
    card.className = 'item' + (item.pinned ? ' pinned' : '');
    card.dataset.id = item._id;

    const head = document.createElement('div');
    head.className = 'item-head';
    const title = document.createElement('span');
    title.className = 'item-title';
    title.textContent = titleOf(item.text);
    title.title = item.text.slice(0, 500);
    const time = document.createElement('span');
    time.className = 'item-time';
    time.textContent = formatTime(item.updatedAt);
    time.title = new Date(item.updatedAt).toLocaleString();
    head.append(title, time);

    let body;
    if (editingId === item._id) {
      body = document.createElement('textarea');
      body.className = 'edit-area';
      body.spellcheck = false;
      body.value = item.text;
    } else {
      body = document.createElement('pre');
      body.className = 'preview';
      body.textContent = item.text;
      body.title = '点击展开 / 收起';
    }

    const actions = document.createElement('div');
    actions.className = 'item-actions';
    if (editingId === item._id) {
      actions.appendChild(makeButton('保存', 'save-edit', 'primary'));
      actions.appendChild(makeButton('取消', 'cancel-edit'));
    } else {
      actions.appendChild(makeButton('复制', 'copy', 'primary'));
      actions.appendChild(makeButton('编辑', 'edit'));
      actions.appendChild(makeButton(item.pinned ? '取消置顶' : '置顶', 'pin'));
      const remove = makeButton(deleteArmedId === item._id ? '确认删除' : '删除', 'delete', 'danger');
      if (deleteArmedId === item._id) remove.classList.add('armed');
      actions.appendChild(remove);
    }

    card.append(head, body, actions);
    return card;
  }

  function render() {
    ui.itemCount.textContent = snippets.length + ' 条片段';
    const visible = snippets.filter((item) => {
      if (pinnedOnly && !item.pinned) return false;
      return !keyword || item.text.toLowerCase().indexOf(keyword) >= 0;
    });

    ui.list.textContent = '';
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      if (!snippets.length) {
        empty.textContent = '还没有片段。复制一段文本，点击「粘贴剪贴板」就能收进来。';
      } else if (keyword) {
        empty.textContent = '没有找到匹配的片段。';
      } else {
        empty.textContent = '还没有置顶的片段。';
      }
      ui.list.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    visible.forEach((item) => fragment.appendChild(createItem(item)));
    ui.list.appendChild(fragment);
  }

  function updateMeta() {
    ui.inputMeta.textContent = ui.input.value.length + ' 字符';
  }

  async function handleAction(action, item, button) {
    if (action === 'copy') {
      try {
        await writeClipboard(item.text);
        showToast('已复制到剪贴板');
      } catch (err) {
        showToast('复制失败：' + (err.message || err));
      }
      return;
    }

    if (action === 'edit') {
      editingId = item._id;
      render();
      const area = ui.list.querySelector('.edit-area');
      if (area) {
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
      }
      return;
    }

    if (action === 'cancel-edit') {
      editingId = null;
      render();
      return;
    }

    if (action === 'save-edit') {
      const card = button.closest('.item');
      const area = card && card.querySelector('.edit-area');
      if (!area) return;
      const text = area.value;
      if (!text.trim()) {
        showToast('内容为空，未保存');
        return;
      }
      if (text.length > MAX_TEXT) {
        showToast('文本过长，最多保存 ' + MAX_TEXT + ' 个字符');
        return;
      }
      if (text !== item.text) {
        const previousText = item.text;
        const previousTime = item.updatedAt;
        item.text = text;
        item.updatedAt = Date.now();
        try {
          await persistSnippet(item);
          showToast('片段已更新');
        } catch (err) {
          item.text = previousText;
          item.updatedAt = previousTime;
          showToast('保存失败：' + (err.message || err));
        }
      }
      editingId = null;
      render();
      return;
    }

    if (action === 'pin') {
      const previous = item.pinned;
      item.pinned = !item.pinned;
      try {
        await persistSnippet(item);
        render();
        showToast(item.pinned ? '已置顶' : '已取消置顶');
      } catch (err) {
        item.pinned = previous;
        render();
        showToast('操作失败：' + (err.message || err));
      }
      return;
    }

    if (action === 'delete') {
      if (deleteArmedId !== item._id) {
        deleteArmedId = item._id;
        render();
        clearTimeout(deleteTimer);
        deleteTimer = setTimeout(() => {
          deleteArmedId = null;
          render();
        }, 3000);
        return;
      }
      clearTimeout(deleteTimer);
      deleteArmedId = null;
      try {
        await dbRemove(item);
        snippets = snippets.filter((entry) => entry._id !== item._id);
        render();
        showToast('已删除片段');
      } catch (err) {
        showToast('删除失败：' + (err.message || err));
      }
    }
  }

  ui.pasteButton.addEventListener('click', async () => {
    await ready;
    try {
      const text = await readClipboard();
      if (!text || !text.trim()) {
        showToast('剪贴板是空的');
        return;
      }
      await addSnippet(text);
    } catch (err) {
      showToast('读取剪贴板失败：' + (err.message || err));
    }
  });

  ui.saveButton.addEventListener('click', async () => {
    await ready;
    const saved = await addSnippet(ui.input.value);
    if (saved) {
      ui.input.value = '';
      updateMeta();
    }
  });

  ui.clearInputButton.addEventListener('click', () => {
    ui.input.value = '';
    updateMeta();
    ui.input.focus();
  });

  ui.input.addEventListener('input', updateMeta);
  ui.input.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      ui.saveButton.click();
    }
  });

  ui.searchInput.addEventListener('input', () => {
    keyword = ui.searchInput.value.trim().toLowerCase();
    render();
  });

  ui.pinFilterButton.addEventListener('click', () => {
    pinnedOnly = !pinnedOnly;
    ui.pinFilterButton.classList.toggle('active', pinnedOnly);
    ui.pinFilterButton.setAttribute('aria-pressed', String(pinnedOnly));
    render();
  });

  ui.list.addEventListener('click', async (event) => {
    await ready;
    const button = event.target.closest('button[data-action]');
    if (button) {
      const card = button.closest('.item');
      const item = snippets.find((entry) => entry._id === (card && card.dataset.id));
      if (item) await handleAction(button.dataset.action, item, button);
      return;
    }
    const preview = event.target.closest('.preview');
    if (preview) preview.classList.toggle('expanded');
  });

  updateMeta();
  const ready = loadSnippets();

  if (typeof host.onPastebookChanged === 'function') {
    host.onPastebookChanged(() => {
      loadSnippets();
    });
  }

  if (typeof host.onEnter === 'function') {
    host.onEnter((action) => {
      const payload = action && typeof action.payload === 'string' ? action.payload.trim() : '';
      if (!payload) return;
      ui.input.value = payload;
      updateMeta();
      ui.input.focus();
    });
  }
})();

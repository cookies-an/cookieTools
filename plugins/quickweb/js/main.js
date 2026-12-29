'use strict';

const api = window.ct;

const refs = {
  list: document.getElementById('linkList'),
  filter: document.getElementById('filterInput'),
  status: document.getElementById('status'),
  addButton: document.getElementById('addButton'),
  resetButton: document.getElementById('resetButton'),
  editor: document.getElementById('editorPanel'),
  editorTitle: document.getElementById('editorTitle'),
  nameInput: document.getElementById('nameInput'),
  aliasInput: document.getElementById('aliasInput'),
  iconInput: document.getElementById('iconInput'),
  enabledInput: document.getElementById('enabledInput'),
  urlInput: document.getElementById('urlInput'),
  formError: document.getElementById('formError'),
  saveButton: document.getElementById('saveButton'),
  cancelButton: document.getElementById('cancelButton'),
  toast: document.getElementById('toast'),
};

let links = [];
let editingId = '';
let toastTimer = 0;

function showToast(message) {
  clearTimeout(toastTimer);
  refs.toast.textContent = message;
  refs.toast.classList.add('visible');
  toastTimer = setTimeout(() => refs.toast.classList.remove('visible'), 1800);
}

function statusText() {
  const enabled = links.filter((item) => item.enabled !== false).length;
  refs.status.textContent = `共 ${links.length} 条 · 已启用 ${enabled} 条`;
}

function makeButton(label, className, onClick) {
  const button = document.createElement('button');
  button.className = `button mini ${className || ''}`.trim();
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

function render() {
  refs.list.innerHTML = '';
  statusText();
  const keyword = refs.filter.value.trim().toLowerCase();
  const visible = links.filter((item) => {
    if (!keyword) return true;
    return [item.name, item.alias, ...(item.urls || [])].join(' ').toLowerCase().includes(keyword);
  });

  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = links.length ? '没有匹配的快捷链接' : '暂无快捷链接，点击右上角新建';
    refs.list.appendChild(empty);
    return;
  }

  for (const link of visible) {
    const row = document.createElement('div');
    row.className = `row ${link.enabled === false ? 'disabled' : ''}`.trim();

    const icon = document.createElement('div');
    icon.className = 'row-icon';
    icon.textContent = link.icon || '🌐';
    row.appendChild(icon);

    const main = document.createElement('div');
    main.className = 'row-main';
    const title = document.createElement('div');
    title.className = 'row-title';
    title.appendChild(document.createTextNode(link.name));
    const alias = document.createElement('span');
    alias.className = 'alias';
    alias.textContent = link.alias;
    title.appendChild(alias);
    main.appendChild(title);

    const url = document.createElement('div');
    url.className = 'row-url';
    url.textContent = (link.urls || []).join('  |  ');
    url.title = url.textContent;
    main.appendChild(url);
    row.appendChild(main);

    const actions = document.createElement('div');
    actions.className = 'row-actions';
    actions.appendChild(
      makeButton('打开', '', async () => {
        try {
          const result = await api.quickweb.open(link, '');
          if (result && result.ok === false) showToast(result.error || '打开失败');
        } catch (err) {
          showToast(`打开失败：${err.message}`);
        }
      }),
    );
    actions.appendChild(makeButton('编辑', '', () => openEditor(link)));
    actions.appendChild(
      makeButton(link.enabled === false ? '启用' : '停用', '', async () => {
        link.enabled = link.enabled === false;
        await persist();
      }),
    );
    actions.appendChild(
      makeButton('删除', 'danger', async () => {
        if (!window.confirm(`确定删除「${link.name}」吗？`)) return;
        links = links.filter((item) => item.id !== link.id);
        await persist();
      }),
    );
    row.appendChild(actions);
    refs.list.appendChild(row);
  }
}

function validateUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > 2048 || /[\s<>"'`]/.test(text)) return '';
  const probe = text.split('{query}').join('QUERY_PLACEHOLDER');
  try {
    const url = new URL(probe);
    if (!/^https?:$/i.test(url.protocol)) return '';
    if (!url.hostname || (url.hostname !== 'localhost' && !url.hostname.includes('.'))) return '';
    if (url.username || url.password) return '';
    return text;
  } catch {
    return '';
  }
}

async function persist() {
  try {
    links = await api.quickweb.saveLinks(links);
    render();
  } catch (err) {
    showToast(`保存失败：${err.message}`);
  }
}

function openEditor(link) {
  editingId = link ? link.id : '';
  refs.editorTitle.textContent = link ? `编辑「${link.name}」` : '新建快捷链接';
  refs.nameInput.value = link ? link.name : '';
  refs.aliasInput.value = link ? link.alias : '';
  refs.iconInput.value = link ? link.icon : '🌐';
  refs.enabledInput.checked = !link || link.enabled !== false;
  refs.urlInput.value = link ? (link.urls || []).join('\n') : '';
  refs.formError.textContent = '';
  refs.editor.classList.remove('hidden');
  refs.aliasInput.focus();
}

function closeEditor() {
  refs.editor.classList.add('hidden');
  editingId = '';
}

async function saveEditor() {
  const name = refs.nameInput.value.trim().slice(0, 40);
  const alias = refs.aliasInput.value.trim().toLowerCase();
  const icon = refs.iconInput.value.trim().slice(0, 4) || '🌐';
  const urls = refs.urlInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(validateUrl)
    .filter(Boolean);

  if (!alias || alias.length > 32 || /\s/.test(alias) || !/^[\w\u3400-\u9fff-]+$/.test(alias)) {
    refs.formError.textContent = '别名不能为空、不能含空格，仅支持字母、数字、汉字、- 和 _';
    return;
  }
  if (links.some((item) => item.id !== editingId && item.alias === alias)) {
    refs.formError.textContent = `别名「${alias}」已被占用`;
    return;
  }
  if (!urls.length) {
    refs.formError.textContent = '请至少填写一个有效的 http(s) 网址（可用 {query} 占位符）';
    return;
  }

  const payload = {
    id: editingId || alias,
    name: name || alias,
    alias,
    icon,
    urls,
    enabled: refs.enabledInput.checked,
  };
  if (editingId) {
    links = links.map((item) => (item.id === editingId ? payload : item));
  } else {
    links.push(payload);
  }
  closeEditor();
  await persist();
  showToast('已保存');
}

function bindEvents() {
  refs.filter.addEventListener('input', render);
  refs.addButton.addEventListener('click', () => openEditor(null));
  refs.cancelButton.addEventListener('click', closeEditor);
  refs.saveButton.addEventListener('click', saveEditor);
  refs.resetButton.addEventListener('click', async () => {
    if (!window.confirm('恢复默认预设会替换当前全部快捷链接，确定继续吗？')) return;
    links = [];
    await persist();
    showToast('已恢复默认预设');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !refs.editor.classList.contains('hidden')) {
      event.preventDefault();
      closeEditor();
    }
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key === 'Enter' &&
      !refs.editor.classList.contains('hidden')
    ) {
      event.preventDefault();
      saveEditor();
    }
  });
}

async function init() {
  bindEvents();
  try {
    links = await api.quickweb.getLinks();
  } catch {
    links = [];
  }
  render();
}

init();

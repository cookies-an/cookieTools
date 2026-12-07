'use strict';

(function () {
  const api = window.pastebookPicker || {};

  const ui = {
    search: document.getElementById('searchInput'),
    list: document.getElementById('list'),
    count: document.getElementById('count'),
  };

  let items = [];
  let visible = [];
  let selected = 0;
  let picking = false;
  let loadError = '';

  function titleOf(text) {
    const lines = String(text || '').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) return trimmed.length > 60 ? trimmed.slice(0, 59) + '…' : trimmed;
    }
    return '无标题片段';
  }

  function render() {
    const keyword = ui.search.value.trim().toLowerCase();
    visible = items.filter((item) => !keyword || item.text.toLowerCase().indexOf(keyword) >= 0);
    if (selected >= visible.length) selected = 0;
    ui.count.textContent = `${visible.length} 条`;
    ui.list.textContent = '';

    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = loadError || (items.length ? '没有匹配的片段' : '粘贴本还没有片段');
      ui.list.appendChild(empty);
      return;
    }

    visible.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'item' + (index === selected ? ' selected' : '');
      button.dataset.id = item.id;

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = titleOf(item.text);
      const preview = document.createElement('span');
      preview.className = 'item-preview';
      preview.textContent = item.preview || item.text.slice(0, 90);
      button.append(title, preview);
      ui.list.appendChild(button);
    });

    const active = ui.list.children[selected];
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' });
    }
  }

  async function pick(id) {
    if (picking || !api.pick) return;
    picking = true;
    try {
      await api.pick(id);
    } catch (err) {
      picking = false;
      loadError = err.message || '复制失败';
      render();
    }
  }

  ui.search.addEventListener('input', () => {
    selected = 0;
    render();
  });

  ui.list.addEventListener('click', (event) => {
    const button = event.target.closest('.item');
    if (button) pick(button.dataset.id);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (api.close) api.close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!visible.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selected = (selected + step + visible.length) % visible.length;
      render();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (visible[selected]) pick(visible[selected].id);
    }
  });

  async function init() {
    try {
      items = (await api.getItems()) || [];
    } catch (err) {
      loadError = err.message || '读取粘贴本失败';
    }
    render();
    ui.search.focus();
  }

  init();
})();

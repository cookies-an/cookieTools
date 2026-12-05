/**
 * app.js —— 备忘录主逻辑
 *
 * 数据全部保存在本机（CookieTools 本地文档数据库），不上传任何服务器。
 * 所有数据库操作均为异步，进入插件时不做同步 I/O，避免阻塞渲染进程。
 */
(function () {
  'use strict';

  var host = window.ct || {};
  var fs = host.fs || {};
  var md = window.MarkdownLite;

  var DOC_PREFIX = 'memo-note-';
  var GROUP_PREFIX = 'memo-group-';
  var LS_CURRENT = 'memo.current';
  var LS_VIEW = 'memo.view';
  var LS_GROUP = 'memo.group';

  var notes = []; // 已排序的笔记列表（按 updatedAt / pinned）
  var groups = []; // 分组列表（按 createdAt）
  var currentGroup = 'all'; // 'all' | 'none' | 分组 id
  var currentId = null;
  var keyword = '';
  var dirtyIds = Object.create(null);
  var saveTimer = null;
  var previewTimer = null;
  var toastTimer = null;
  var menuState = { items: [], onPick: null, anchor: null };

  function el(id) {
    return document.getElementById(id);
  }

  /* ================================================================ *
   * 数据层：CookieTools 文档数据库（异步） / 浏览器 localStorage 兜底
   * ================================================================ */
  var dbPromises = host.docs || null;

  function hasDb() {
    return !!dbPromises;
  }

  var fallback = {
    key: 'memo.fallback.notes',
    all: function () {
      try {
        return JSON.parse(localStorage.getItem(this.key) || '[]');
      } catch (e) {
        return [];
      }
    },
    save: function (list) {
      localStorage.setItem(this.key, JSON.stringify(list));
    },
  };

  async function dbAll(prefix) {
    if (dbPromises) return (await dbPromises.allDocs(prefix)) || [];
    return fallback.all().filter(function (d) {
      return d._id.indexOf(prefix) === 0;
    });
  }

  async function dbGet(id) {
    if (dbPromises) return await dbPromises.get(id);
    return (
      fallback.all().filter(function (d) {
        return d._id === id;
      })[0] || null
    );
  }

  /** 写入文档，遇到 _rev 冲突时自动合并重试 */
  async function dbSave(doc) {
    if (!hasDb()) {
      var list = fallback.all();
      var idx = -1;
      for (var k = 0; k < list.length; k++) if (list[k]._id === doc._id) idx = k;
      var copy = JSON.parse(JSON.stringify(doc));
      copy._rev = '1-' + Date.now().toString(36);
      if (idx >= 0) list[idx] = copy;
      else list.push(copy);
      fallback.save(list);
      doc._rev = copy._rev;
      return doc;
    }

    for (var attempt = 0; attempt < 3; attempt++) {
      var res = await dbPromises.put(doc);
      if (res && res.ok) {
        doc._rev = res.rev;
        return doc;
      }
      if (res && res.name === 'conflict') {
        var latest = await dbGet(doc._id);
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
    if (!hasDb()) {
      fallback.save(
        fallback.all().filter(function (d) {
          return d._id !== doc._id;
        }),
      );
      return;
    }
    try {
      await dbPromises.remove(doc);
    } catch (e) {
      // 删除失败不阻塞 UI
      console.warn('删除失败', e);
    }
  }

  /* ================================================================ *
   * 工具函数
   * ================================================================ */
  function escapeHtml(s) {
    return md ? md.escapeHtml(s) : String(s == null ? '' : s);
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var now = new Date();
    var yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (d.toDateString() === yest.toDateString()) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return d.getMonth() + 1 + '月' + d.getDate() + '日';
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
  }

  function deriveTitle(content) {
    var lines = String(content || '').split('\n');
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t) {
        t = t
          .replace(/^#{1,6}\s+/, '')
          .replace(/^[>\-*+]\s+/, '')
          .replace(/[*_`~]/g, '')
          .trim();
        if (t) return t.slice(0, 60);
      }
    }
    return '无标题笔记';
  }

  function snippetOf(note) {
    var content = String(note.content || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, ' ') // 表格分隔行
      .replace(/^\s*#{1,6}\s+/gm, '')
      .replace(/^\s*([-*+>]|\d+[.)])\s+/gm, '')
      .replace(/^\[[ xX]\]\s*/gm, '')
      .replace(/[*_~`|]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    // 首行通常就是标题来源，避免列表里重复展示
    var title = String(note.title || '').trim();
    if (title && title !== '无标题笔记' && content.indexOf(title) === 0) {
      content = content.slice(title.length).replace(/^[\s:：,，.。、]+/, '');
    }
    return content.slice(0, 90);
  }

  function toast(text) {
    var node = el('toast');
    node.textContent = text;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.classList.remove('show');
    }, 1900);
  }

  function getNote(id) {
    for (var i = 0; i < notes.length; i++) if (notes[i]._id === id) return notes[i];
    return null;
  }

  function getGroup(id) {
    if (!id) return null;
    for (var i = 0; i < groups.length; i++) if (groups[i]._id === id) return groups[i];
    return null;
  }

  function groupNameOf(note) {
    if (!note || !note.groupId) return '';
    var g = getGroup(note.groupId);
    return g ? g.name : '';
  }

  function sortNotes() {
    notes.sort(function (a, b) {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });
  }

  function applyTheme() {
    document.documentElement.classList.toggle('dark', host.theme !== 'light');
  }

  /* ================================================================ *
   * 列表渲染
   * ================================================================ */
  function inGroup(note, group) {
    if (group === 'all') return true;
    if (group === 'none') return !note.groupId;
    return note.groupId === group;
  }

  function visibleNotes() {
    var list = notes.filter(function (n) {
      return inGroup(n, currentGroup);
    });
    if (!keyword) return list;
    var kw = keyword.toLowerCase();
    return list.filter(function (n) {
      return (
        String(n.title || '')
          .toLowerCase()
          .indexOf(kw) !== -1 ||
        String(n.content || '')
          .toLowerCase()
          .indexOf(kw) !== -1
      );
    });
  }

  /* ---------- 分组条 ---------- */
  function chipHtml(id, name, count) {
    var on = currentGroup === id ? ' on' : '';
    return (
      '<button class="group-chip' +
      on +
      '" data-group="' +
      id +
      '" type="button" title="' +
      escapeHtml(name) +
      '">' +
      '<span class="chip-name">' +
      escapeHtml(name) +
      '</span>' +
      '<span class="chip-count">' +
      count +
      '</span>' +
      '</button>'
    );
  }

  function renderGroupBar() {
    var html = '';
    html += chipHtml('all', '全部', notes.length);
    html += chipHtml(
      'none',
      '未分组',
      notes.filter(function (n) {
        return !n.groupId;
      }).length,
    );
    groups.forEach(function (g) {
      html += chipHtml(
        g._id,
        g.name,
        notes.filter(function (n) {
          return n.groupId === g._id;
        }).length,
      );
    });
    el('group-chips').innerHTML = html;

    // 内容溢出时给右侧加渐隐，提示可横向滚动
    var box = el('group-chips');
    box.classList.toggle('overflowing', box.scrollWidth > box.clientWidth + 1);
  }

  function noteItemHtml(note) {
    var title = escapeHtml(note.title || '无标题笔记');
    var snippet = escapeHtml(snippetOf(note));
    var time = formatTime(note.updatedAt || note.createdAt);
    var active = note._id === currentId ? ' active' : '';
    var pin = note.pinned ? '<span class="note-item-pin">置顶</span>' : '';
    // 仅在「全部」视图下标注分组，其他视图内分组信息是冗余的
    var gname = currentGroup === 'all' ? groupNameOf(note) : '';
    var tag = gname ? '<span class="note-item-group">' + escapeHtml(gname) + '</span>' : '';

    return (
      '<div class="note-item' +
      active +
      '" data-id="' +
      note._id +
      '" role="listitem">' +
      '<div class="note-item-head"><span class="note-item-title">' +
      title +
      '</span>' +
      pin +
      '</div>' +
      (snippet ? '<div class="note-item-snippet">' + snippet + '</div>' : '') +
      (time || tag
        ? '<div class="note-item-meta"><span class="note-item-time">' + time + '</span>' + tag + '</div>'
        : '') +
      '</div>'
    );
  }

  function renderList() {
    renderGroupBar();

    var list = el('note-list');
    var data = visibleNotes();

    if (!data.length) {
      var tip = keyword
        ? '没有匹配的笔记'
        : currentGroup === 'all'
          ? '暂无笔记，点击右上角 + 新建'
          : '这个分组还没有笔记';
      list.innerHTML = '<div class="list-empty">' + tip + '</div>';
      return;
    }

    var html = '';
    for (var i = 0; i < data.length; i++) html += noteItemHtml(data[i]);
    list.innerHTML = html;
    el('note-count').textContent = notes.length + ' 条笔记';
  }

  function updateListItem(note) {
    var node = el('note-list').querySelector('[data-id="' + note._id + '"]');
    if (!node) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = noteItemHtml(note);
    if (tmp.firstElementChild) node.replaceWith(tmp.firstElementChild);
  }

  function updateCount() {
    el('note-count').textContent = notes.length + ' 条笔记';
  }

  /* ================================================================ *
   * 笔记操作
   * ================================================================ */
  function newId() {
    return DOC_PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  async function createNote(seed) {
    await flushSave();
    var now = Date.now();
    // 在某个分组下新建时，默认归入该分组
    var defaultGroup = currentGroup !== 'all' && currentGroup !== 'none' ? currentGroup : null;
    var note = {
      _id: newId(),
      type: 'memo',
      title: seed && seed.title ? seed.title : '',
      content: seed && seed.content ? seed.content : '',
      customTitle: !!(seed && seed.title),
      pinned: false,
      groupId: seed && 'groupId' in seed ? seed.groupId : defaultGroup,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await dbSave(note);
    } catch (e) {
      toast('新建失败：' + e.message);
      return null;
    }
    notes.unshift(note);
    dirtyIds[note._id] = false;
    sortNotes();
    selectNote(note._id, true);
    renderList();
    updateCount();
    el('empty-state').classList.add('hidden');
    el('title').focus();
    return note;
  }

  function selectNote(id, force) {
    if (!force && id === currentId) return;
    var note = getNote(id);
    if (!note) return;

    // 切换前先落盘上一条
    flushSave();

    currentId = id;
    try {
      localStorage.setItem(LS_CURRENT, id);
    } catch (e) {}

    el('title').value = note.title || '';
    el('editor').value = note.content || '';
    el('btn-pin').classList.toggle('on', !!note.pinned);
    el('btn-move').title = '当前分组：' + (groupNameOf(note) || '未分组') + '（点击移动）';
    el('empty-state').classList.add('hidden');

    renderPreview(true);
    updateStats();
    renderList();
    el('status').textContent = '已保存 ' + formatTime(note.updatedAt);
  }

  function markDirty(note) {
    note.updatedAt = Date.now();
    dirtyIds[note._id] = true;
    el('status').textContent = '编辑中…';
    scheduleSave();
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      flushSave();
    }, 450);
  }

  async function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;

    var pending = notes.filter(function (n) {
      return dirtyIds[n._id];
    });
    if (!pending.length) return;

    for (var i = 0; i < pending.length; i++) {
      var note = pending[i];
      try {
        await dbSave(note);
        dirtyIds[note._id] = false;
      } catch (e) {
        el('status').textContent = '保存失败';
        toast('保存失败：' + e.message);
        return;
      }
    }
    el('status').textContent = '已保存 ' + formatTime(Date.now());
  }

  async function deleteCurrent() {
    var note = getNote(currentId);
    if (!note) return;

    var ok = await askConfirm({
      title: '删除笔记',
      desc: '「' + (note.title || '无标题笔记') + '」将被永久删除，且无法恢复。',
      okText: '删除',
    });
    if (!ok) return;

    await dbRemove(note);
    notes = notes.filter(function (n) {
      return n._id !== note._id;
    });
    delete dirtyIds[note._id];
    currentId = null;
    try {
      localStorage.removeItem(LS_CURRENT);
    } catch (e) {}

    updateCount();
    renderList();

    if (notes.length) {
      selectNote(notes[0]._id, true);
    } else {
      clearEditor();
      el('status').textContent = '就绪';
      el('empty-state').classList.remove('hidden');
    }
    toast('已删除');
  }

  async function togglePin() {
    var note = getNote(currentId);
    if (!note) return;
    note.pinned = !note.pinned;
    note.updatedAt = Date.now();
    dirtyIds[note._id] = true;
    await flushSave();
    sortNotes();
    renderList();
    el('btn-pin').classList.toggle('on', note.pinned);
    toast(note.pinned ? '已置顶' : '已取消置顶');
  }

  function clearEditor() {
    flushSave();
    currentId = null;
    el('title').value = '';
    el('editor').value = '';
    el('preview').innerHTML = '';
    el('stats').textContent = '';
    el('btn-pin').classList.remove('on');
    el('btn-move').title = '移动到分组';
  }

  /* ================================================================ *
   * 分组
   * ================================================================ */
  function setGroup(groupId) {
    if (groupId === currentGroup) return;
    currentGroup = groupId;
    try {
      localStorage.setItem(LS_GROUP, groupId);
    } catch (e) {}

    renderList();

    var vis = visibleNotes();
    var inView = vis.some(function (n) {
      return n._id === currentId;
    });
    // 分组内有笔记时优先展示第一条；为空则保留当前内容，避免编辑区突然清空
    if (vis.length && !inView) selectNote(vis[0]._id, true);
  }

  async function createGroup(presetName) {
    var name = presetName || (await askInput({ title: '新建分组', placeholder: '例如：工作、读书、灵感' }));
    if (!name) return null;
    name = String(name).trim();
    if (!name) return null;
    if (
      groups.some(function (g) {
        return g.name === name;
      })
    ) {
      toast('已存在同名分组');
      return null;
    }

    var g = {
      _id: GROUP_PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      type: 'memo-group',
      name: name,
      createdAt: Date.now(),
    };
    try {
      await dbSave(g);
    } catch (e) {
      toast('创建分组失败：' + e.message);
      return null;
    }
    groups.push(g);
    groups.sort(function (a, b) {
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    renderList();
    setGroup(g._id);
    toast('已创建分组「' + name + '」');
    return g;
  }

  async function renameGroup(gid) {
    var g = getGroup(gid);
    if (!g) return;
    var name = await askInput({ title: '重命名分组', value: g.name });
    if (!name) return;
    name = String(name).trim();
    if (!name || name === g.name) return;
    if (
      groups.some(function (x) {
        return x.name === name && x._id !== gid;
      })
    ) {
      toast('已存在同名分组');
      return;
    }
    g.name = name;
    try {
      await dbSave(g);
    } catch (e) {
      toast('重命名失败：' + e.message);
      return;
    }
    renderList();
    var note = getNote(currentId);
    if (note) el('btn-move').title = '当前分组：' + (groupNameOf(note) || '未分组') + '（点击移动）';
    toast('已重命名为「' + name + '」');
  }

  async function deleteGroup(gid) {
    var g = getGroup(gid);
    if (!g) return;

    var affected = notes.filter(function (n) {
      return n.groupId === gid;
    });
    var ok = await askConfirm({
      title: '删除分组',
      desc: affected.length
        ? '「' + g.name + '」下的 ' + affected.length + ' 条笔记会移到「未分组」，笔记内容不会被删除。'
        : '确定删除空分组「' + g.name + '」？',
      okText: '删除',
    });
    if (!ok) return;

    affected.forEach(function (n) {
      n.groupId = null;
      n.updatedAt = Date.now();
      dirtyIds[n._id] = true;
    });
    await flushSave();
    await dbRemove(g);

    groups = groups.filter(function (x) {
      return x._id !== gid;
    });
    if (currentGroup === gid) {
      currentGroup = 'none';
      try {
        localStorage.setItem(LS_GROUP, 'none');
      } catch (e) {}
    }
    renderList();
    if (currentId) {
      var note = getNote(currentId);
      if (note) el('btn-move').title = '当前分组：' + (groupNameOf(note) || '未分组') + '（点击移动）';
    }
    toast('已删除分组');
  }

  async function moveNote(note, gid) {
    var target = gid || null;
    if ((note.groupId || null) === target) {
      toast('笔记已在该分组');
      return;
    }
    note.groupId = target;
    note.updatedAt = Date.now();
    dirtyIds[note._id] = true;
    await flushSave();

    renderList();
    var g = getGroup(target);
    el('btn-move').title = '当前分组：' + (g ? g.name : '未分组') + '（点击移动）';
    toast('已移动到「' + (g ? g.name : '未分组') + '」');

    // 当前视图若不再包含这条笔记，切到「全部」，避免它看起来凭空消失
    var stillVisible = visibleNotes().some(function (n) {
      return n._id === note._id;
    });
    if (!stillVisible) setGroup('all');
  }

  function openMoveMenu(anchor) {
    var menuEl = el('ctx-menu');
    if (!menuEl.classList.contains('hidden') && menuState.anchor === anchor) {
      hideMenu();
      return;
    }

    var note = getNote(currentId);
    if (!note) {
      toast('请先选择一条笔记');
      return;
    }

    var items = [{ label: '未分组', value: null, checked: !note.groupId, act: 'move' }];
    groups.forEach(function (g) {
      items.push({ label: g.name, value: g._id, checked: note.groupId === g._id, act: 'move' });
    });
    items.push({ sep: true });
    items.push({ label: '＋ 新建分组…', act: 'create' });

    showMenu(anchor, items, async function (item) {
      if (item.act === 'create') {
        var g = await createGroup();
        if (g) await moveNote(note, g._id);
        return;
      }
      await moveNote(note, item.value);
    });
  }

  /* ================================================================ *
   * Markdown 语法插入（中文面板）
   * ================================================================ */
  var MD_GROUPS = [
    {
      name: '标题',
      items: [
        {
          id: 'h1',
          label: '一级标题',
          sample: '# 标题',
          kind: 'line',
          heading: true,
          level: 1,
          prefix: '# ',
          placeholder: '标题',
        },
        {
          id: 'h2',
          label: '二级标题',
          sample: '## 标题',
          kind: 'line',
          heading: true,
          level: 2,
          prefix: '## ',
          placeholder: '标题',
        },
        {
          id: 'h3',
          label: '三级标题',
          sample: '### 标题',
          kind: 'line',
          heading: true,
          level: 3,
          prefix: '### ',
          placeholder: '标题',
        },
      ],
    },
    {
      name: '文字样式',
      items: [
        {
          id: 'bold',
          label: '加粗',
          sample: '**文字**',
          kind: 'wrap',
          before: '**',
          after: '**',
          placeholder: '文字',
        },
        {
          id: 'italic',
          label: '斜体',
          sample: '*文字*',
          kind: 'wrap',
          before: '*',
          after: '*',
          placeholder: '文字',
        },
        {
          id: 'strike',
          label: '删除线',
          sample: '~~文字~~',
          kind: 'wrap',
          before: '~~',
          after: '~~',
          placeholder: '文字',
        },
        {
          id: 'code',
          label: '行内代码',
          sample: '`代码`',
          kind: 'wrap',
          before: '`',
          after: '`',
          placeholder: '代码',
        },
        { id: 'link', label: '链接', sample: '[文字](地址)', kind: 'link' },
        { id: 'image', label: '图片', sample: '![说明](地址)', kind: 'image' },
      ],
    },
    {
      name: '列表与引用',
      items: [
        {
          id: 'ul',
          label: '无序列表',
          sample: '- 列表项',
          kind: 'line',
          prefix: '- ',
          list: /^\s*[-*+]\s+(?!\[[ xX]\]\s)/,
          placeholder: '列表项',
        },
        {
          id: 'ol',
          label: '有序列表',
          sample: '1. 列表项',
          kind: 'line',
          ordered: true,
          prefix: '1. ',
          list: /^\s*\d+[.)]\s/,
          placeholder: '列表项',
        },
        {
          id: 'task',
          label: '任务列表',
          sample: '- [ ] 待办',
          kind: 'line',
          prefix: '- [ ] ',
          list: /^\s*[-*+]\s+\[[ xX]\]\s/,
          placeholder: '待办事项',
        },
        {
          id: 'quote',
          label: '引用',
          sample: '> 引用内容',
          kind: 'line',
          prefix: '> ',
          placeholder: '引用内容',
        },
      ],
    },
    {
      name: '块级内容',
      items: [
        {
          id: 'table',
          label: '表格',
          sample: '| 列1 | 列2 |',
          kind: 'block',
          placeholder: '列1',
          template:
            '| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |',
        },
        {
          id: 'codeblock',
          label: '代码块',
          sample: '```代码```',
          kind: 'block',
          placeholder: '代码',
          template: '```js\n代码\n```',
        },
        { id: 'hr', label: '分割线', sample: '---', kind: 'block', template: '---' },
      ],
    },
  ];

  function findMdItem(id) {
    for (var g = 0; g < MD_GROUPS.length; g++) {
      var items = MD_GROUPS[g].items;
      for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i];
    }
    return null;
  }

  function renderMdPanel() {
    var html = '';
    MD_GROUPS.forEach(function (group) {
      html += '<div class="md-panel-group-title">' + escapeHtml(group.name) + '</div>';
      html += '<div class="md-panel-grid">';
      group.items.forEach(function (item) {
        html +=
          '<button class="md-panel-item" type="button" data-md="' +
          item.id +
          '" title="' +
          escapeHtml(item.label + '：' + item.sample) +
          '"><span class="md-panel-name">' +
          escapeHtml(item.label) +
          '</span><span class="md-panel-code">' +
          escapeHtml(item.sample) +
          '</span></button>';
      });
      html += '</div>';
    });
    el('md-panel-body').innerHTML = html;
  }

  function showMdPanel() {
    var panel = el('md-panel');
    var btn = el('btn-md-insert');
    hideMenu();
    // 预览视图下编辑区不可见，先切回分栏才能看到插入结果
    if (el('workspace').classList.contains('view-preview')) setView('split');

    panel.classList.remove('hidden');
    btn.classList.add('on');
    btn.setAttribute('aria-expanded', 'true');

    var rect = btn.getBoundingClientRect();
    var w = panel.offsetWidth;
    var h = panel.offsetHeight;
    var left = Math.max(8, Math.min(rect.right - w, window.innerWidth - w - 8));
    var top = rect.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 6);
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }

  function hideMdPanel() {
    el('md-panel').classList.add('hidden');
    el('btn-md-insert').classList.remove('on');
    el('btn-md-insert').setAttribute('aria-expanded', 'false');
  }

  function toggleMdPanel() {
    if (!el('md-panel').classList.contains('hidden')) {
      hideMdPanel();
      return;
    }
    if (!getNote(currentId)) {
      toast('请先新建一条笔记');
      return;
    }
    showMdPanel();
  }

  /** 统一改写编辑器内容，复用 input 事件驱动保存 / 预览 / 统计 */
  function applyEditorEdit(value, start, end) {
    var editor = el('editor');
    editor.value = value;
    editor.focus();
    editor.setSelectionRange(start, end);
    editor.dispatchEvent(new Event('input'));
  }

  /** 行内样式：有选区则包裹选区，否则插入带中文占位符的语法 */
  function insertWrap(item) {
    var editor = el('editor');
    var value = editor.value;
    var start = editor.selectionStart;
    var end = editor.selectionEnd;
    var selected = value.slice(start, end);

    if (item.kind === 'link' || item.kind === 'image') {
      var label = selected || (item.kind === 'link' ? '链接文字' : '图片说明');
      var text = (item.kind === 'image' ? '!' : '') + '[' + label + '](https://)';
      var from;
      if (selected) {
        from = start + text.indexOf('https://');
        applyEditorEdit(value.slice(0, start) + text + value.slice(end), from, from + 'https://'.length);
      } else {
        from = start + (item.kind === 'image' ? 2 : 1);
        applyEditorEdit(value.slice(0, start) + text + value.slice(end), from, from + label.length);
      }
      return;
    }

    var body = selected || item.placeholder;
    var wrapped = item.before + body + item.after;
    var selStart = start + item.before.length;
    applyEditorEdit(value.slice(0, start) + wrapped + value.slice(end), selStart, selStart + body.length);
  }

  /** 行级语法：作用于当前行或选区覆盖的所有行，重复点击同一项可取消 */
  function insertLineSyntax(item) {
    var editor = el('editor');
    var value = editor.value;
    var start = editor.selectionStart;
    var end = editor.selectionEnd;
    var lineStart = start > 0 ? value.lastIndexOf('\n', start - 1) + 1 : 0;
    var nextBreak = value.indexOf('\n', end);
    var lineEnd = nextBreak === -1 ? value.length : nextBreak;
    // 选区末尾正好落在下一行行首时，不把下一行算进来
    if (end > lineStart && value.charAt(end - 1) === '\n') lineEnd = end - 1;

    var lines = value.slice(lineStart, lineEnd).split('\n');
    var multiple = lines.length > 1;
    var ordinal = 0;

    function nextPrefix() {
      ordinal++;
      return item.ordered ? ordinal + '. ' : item.prefix;
    }
    var RE_LIST_MARK = /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)([\s\S]*)$/;
    function hasPrefix(line) {
      if (item.heading) {
        var m = line.match(/^\s{0,3}(#{1,6})\s+/);
        return !!m && m[1].length === item.level;
      }
      if (item.list) return item.list.test(line);
      return line.indexOf(item.prefix) === 0;
    }
    function removePrefix(line) {
      if (item.heading) return line.replace(/^(\s{0,3})#{1,6}\s+/, '$1');
      if (item.list) return line.replace(RE_LIST_MARK, '$1$2');
      return line.slice(item.prefix.length);
    }

    // 空行不参与判断；所有非空行都已带该语法时，整体取消
    var allPrefixed =
      lines.some(function (l) {
        return !!l.trim();
      }) &&
      lines.every(function (l) {
        return !l.trim() || hasPrefix(l);
      });

    var placeholderLine = -1;
    var newLines = lines.map(function (line, index) {
      if (multiple && !line.trim()) return line;
      if (allPrefixed) return hasPrefix(line) ? removePrefix(line) : line;

      var indent = '';
      var content = line;
      if (item.heading) {
        var m = line.match(/^(\s{0,3})#{1,6}\s+([\s\S]*)$/);
        if (m) {
          indent = m[1];
          content = m[2];
        }
      } else if (item.list) {
        // 列表之间互相转换时替换旧标记，避免叠加成 "- [ ] - 文本"
        var lm = line.match(RE_LIST_MARK);
        if (lm) {
          indent = lm[1];
          content = lm[2];
        }
      }
      var prefix = nextPrefix();
      if (!multiple && !content.trim()) {
        placeholderLine = index;
        return indent + prefix + item.placeholder;
      }
      return indent + prefix + content;
    });

    var newBlock = newLines.join('\n');
    var newValue = value.slice(0, lineStart) + newBlock + value.slice(lineEnd);

    if (placeholderLine >= 0) {
      var pos = lineStart + newBlock.indexOf(item.placeholder);
      applyEditorEdit(newValue, pos, pos + item.placeholder.length);
    } else if (multiple) {
      applyEditorEdit(newValue, lineStart, lineStart + newBlock.length);
    } else {
      var delta = newLines[0].length - lines[0].length;
      var caret = Math.max(lineStart, start + delta);
      applyEditorEdit(newValue, caret, caret);
    }
  }

  /** 块级语法：自动与前后内容空一行，插入后选中第一个中文占位符 */
  function insertBlock(item) {
    var editor = el('editor');
    var value = editor.value;
    var start = editor.selectionStart;
    var end = editor.selectionEnd;
    var head = value.slice(0, start);
    var tail = value.slice(end);

    var before = '';
    if (head.trim()) before = /\n\n$/.test(head) ? '' : /\n$/.test(head) ? '\n' : '\n\n';
    var after = '';
    if (!tail) after = '\n';
    else if (tail.trim()) after = /^\n\n/.test(tail) ? '' : /^\n/.test(tail) ? '\n' : '\n\n';

    var text = before + item.template + after;
    var newValue = head + text + tail;
    var posInTemplate = item.placeholder ? item.template.indexOf(item.placeholder) : -1;
    if (posInTemplate >= 0) {
      var from = head.length + before.length + posInTemplate;
      applyEditorEdit(newValue, from, from + item.placeholder.length);
    } else {
      var caret = head.length + text.length;
      applyEditorEdit(newValue, caret, caret);
    }
  }

  function insertMdItem(item) {
    if (!item || !getNote(currentId)) return;
    if (item.kind === 'wrap' || item.kind === 'link' || item.kind === 'image') insertWrap(item);
    else if (item.kind === 'line') insertLineSyntax(item);
    else if (item.kind === 'block') insertBlock(item);
  }

  /* ================================================================ *
   * 预览与统计
   * ================================================================ */
  function renderPreview(immediate) {
    clearTimeout(previewTimer);
    var run = function () {
      var note = getNote(currentId);
      var content = note ? note.content : '';
      if (!String(content || '').trim()) {
        el('preview').innerHTML =
          '<p class="md-placeholder">空白笔记 —— 在左侧输入内容，这里会实时渲染 Markdown。</p>';
        return;
      }
      el('preview').innerHTML = md ? md.render(content) : '<pre>' + escapeHtml(content) + '</pre>';
    };
    if (immediate) run();
    else previewTimer = setTimeout(run, 90);
  }

  function updateStats() {
    var note = getNote(currentId);
    if (!note) {
      el('stats').textContent = '';
      return;
    }
    var content = note.content || '';
    var cjk = (content.match(/[\u4e00-\u9fa5]/g) || []).length;
    var words = (content.match(/[A-Za-z0-9_]+/g) || []).length;
    el('stats').textContent = cjk + words + ' 字 · ' + content.length + ' 字符';
  }

  /* ================================================================ *
   * 导入 / 导出 / 复制
   * ================================================================ */
  async function importPaths(paths) {
    if (!paths || !paths.length) return;
    var count = 0;
    for (var i = 0; i < paths.length; i++) {
      var p = paths[i];
      var text;
      try {
        text = fs.readTextFile(p);
      } catch (err) {
        toast('读取失败：' + (err.message || p));
        continue;
      }
      var name = fs.baseName(p);
      await createNote({ title: name, content: text });
      count++;
    }
    if (count) toast('已导入 ' + count + ' 条笔记');
  }

  function importFromDialog() {
    var paths = fs.openDialog({
      title: '选择 Markdown 文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Markdown / 文本', extensions: ['md', 'markdown', 'txt'] }],
    });
    if (paths && paths.length) importPaths(paths);
  }

  async function exportCurrent() {
    var note = getNote(currentId);
    if (!note) {
      toast('还没有笔记可导出');
      return;
    }
    await flushSave();

    var safeName = String(note.title || '未命名笔记')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 60);
    var text = note.content || '';

    var target = fs.saveDialog({
      title: '导出 Markdown',
      defaultPath: safeName + '.md',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (!target) return;
    try {
      fs.writeTextFile(target, text);
      toast('已导出');
    } catch (err) {
      toast('导出失败：' + (err.message || err));
    }
  }

  async function copyCurrent() {
    var note = getNote(currentId);
    if (!note) return;
    try {
      await navigator.clipboard.writeText(note.content || '');
      toast('已复制 Markdown 源码');
    } catch (e) {
      try {
        await host.copyText(note.content || '');
        toast('已复制 Markdown 源码');
      } catch (err) {
        toast('复制失败');
      }
    }
  }

  /* ================================================================ *
   * 确认弹层
   * ================================================================ */
  function askConfirm(opts) {
    return new Promise(function (resolve) {
      var mask = el('mask');
      el('dialog-title').textContent = opts.title;
      el('dialog-desc').textContent = opts.desc;
      el('dialog-ok').textContent = opts.okText || '确定';
      mask.classList.remove('hidden');

      function finish(value) {
        mask.classList.add('hidden');
        el('dialog-ok').removeEventListener('click', onOk);
        el('dialog-cancel').removeEventListener('click', onCancel);
        mask.removeEventListener('click', onMask);
        document.removeEventListener('keydown', onKey, true);
        resolve(value);
      }
      function onOk() {
        finish(true);
      }
      function onCancel() {
        finish(false);
      }
      function onMask(e) {
        if (e.target === mask) finish(false);
      }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish(false);
        } else if (e.key === 'Enter') {
          e.stopPropagation();
          finish(true);
        }
      }

      el('dialog-ok').addEventListener('click', onOk);
      el('dialog-cancel').addEventListener('click', onCancel);
      mask.addEventListener('click', onMask);
      document.addEventListener('keydown', onKey, true);
      el('dialog-cancel').focus();
    });
  }

  /** 输入弹层：返回名称字符串，取消返回 null */
  function askInput(opts) {
    return new Promise(function (resolve) {
      var mask = el('input-mask');
      var field = el('input-field');
      var errNode = el('input-error');

      el('input-title').textContent = opts.title || '请输入';
      field.value = opts.value || '';
      field.placeholder = opts.placeholder || '';
      errNode.classList.add('hidden');
      mask.classList.remove('hidden');

      setTimeout(function () {
        field.focus();
        field.select();
      }, 30);

      function finish(value) {
        mask.classList.add('hidden');
        field.removeEventListener('keydown', onKey);
        el('input-ok').removeEventListener('click', onOk);
        el('input-cancel').removeEventListener('click', onCancel);
        mask.removeEventListener('click', onMask);
        resolve(value);
      }
      function submit() {
        var v = field.value.trim();
        if (!v) {
          errNode.textContent = '名称不能为空';
          errNode.classList.remove('hidden');
          field.focus();
          return;
        }
        finish(v);
      }
      function onOk() {
        submit();
      }
      function onCancel() {
        finish(null);
      }
      function onMask(e) {
        if (e.target === mask) finish(null);
      }
      function onKey(e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          finish(null);
        }
      }

      el('input-ok').addEventListener('click', onOk);
      el('input-cancel').addEventListener('click', onCancel);
      mask.addEventListener('click', onMask);
      field.addEventListener('keydown', onKey);
    });
  }

  /* ================================================================ *
   * 浮动菜单
   * ================================================================ */
  function getRect(node) {
    var r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, bottom: r.bottom, right: r.right, width: r.width, height: r.height };
  }

  function hideMenu() {
    el('ctx-menu').classList.add('hidden');
    menuState.items = [];
    menuState.onPick = null;
    menuState.anchor = null;
  }

  function showMenu(anchor, items, onPick) {
    var menu = el('ctx-menu');
    var html = '';
    items.forEach(function (it, i) {
      if (it.sep) {
        html += '<div class="menu-sep"></div>';
        return;
      }
      html +=
        '<button type="button" data-i="' +
        i +
        '" class="' +
        (it.checked ? 'checked ' : '') +
        (it.danger ? 'danger' : '') +
        '">' +
        escapeHtml(it.label) +
        '</button>';
    });
    menu.innerHTML = html;
    menu.classList.remove('hidden');

    // 定位：默认在锚点下方，空间不足时上翻；横向自动收进视口
    var rect =
      anchor && anchor.getBoundingClientRect
        ? anchor.getBoundingClientRect()
        : { left: 12, top: 40, bottom: 44 };
    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left = rect.left;
    var top = rect.bottom + 4;
    if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 4);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    menuState.items = items;
    menuState.onPick = onPick;
    menuState.anchor = anchor && anchor.contains ? anchor : null;
  }

  /* ================================================================ *
   * 视图模式
   * ================================================================ */
  function setView(view) {
    var v = ['edit', 'split', 'preview'].indexOf(view) >= 0 ? view : 'split';
    el('workspace').className = 'workspace view-' + v;
    var btns = el('view-switch').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('on', btns[i].getAttribute('data-view') === v);
    }
    try {
      localStorage.setItem(LS_VIEW, v);
    } catch (e) {}
    if (v !== 'edit') renderPreview(true);
  }

  /* ================================================================ *
   * 事件绑定
   * ================================================================ */
  function bindEvents() {
    renderMdPanel();

    // 搜索
    el('search').addEventListener('input', function (e) {
      keyword = e.target.value.trim();
      renderList();
    });

    // 新建
    el('btn-new').addEventListener('click', function () {
      createNote();
    });
    el('btn-empty-new').addEventListener('click', function () {
      createNote();
    });
    el('btn-empty-import').addEventListener('click', importFromDialog);

    // 列表点击
    el('note-list').addEventListener('click', function (e) {
      var item = e.target.closest('.note-item');
      if (item) selectNote(item.getAttribute('data-id'));
    });

    // 分组：切换 / 新建 / 右键管理
    el('group-chips').addEventListener('click', function (e) {
      var chip = e.target.closest('.group-chip');
      if (chip) setGroup(chip.getAttribute('data-group'));
    });

    el('group-chips').addEventListener('contextmenu', function (e) {
      var chip = e.target.closest('.group-chip');
      if (!chip) return;
      e.preventDefault();
      var gid = chip.getAttribute('data-group');
      if (gid === 'all' || gid === 'none') return;
      showMenu(
        chip,
        [
          { label: '重命名分组', act: 'rename' },
          { label: '删除分组', act: 'delete', danger: true },
        ],
        function (item) {
          if (item.act === 'rename') renameGroup(gid);
          else deleteGroup(gid);
        },
      );
    });

    el('btn-group-add').addEventListener('click', function () {
      createGroup();
    });

    // 滚轮横向滚分组条
    el('group-chips').addEventListener(
      'wheel',
      function (e) {
        var box = el('group-chips');
        if (box.scrollWidth <= box.clientWidth || e.deltaY === 0) return;
        e.preventDefault();
        box.scrollLeft += e.deltaY;
      },
      { passive: false },
    );

    // 标题
    el('title').addEventListener('input', function (e) {
      var note = getNote(currentId);
      if (!note) return;
      note.title = e.target.value;
      note.customTitle = true;
      markDirty(note);
      updateListItem(note);
    });

    // 正文
    var editor = el('editor');
    editor.addEventListener('input', function () {
      var note = getNote(currentId);
      if (!note) return;
      note.content = editor.value;
      if (!note.customTitle) {
        note.title = deriveTitle(note.content);
        el('title').value = note.title;
      }
      markDirty(note);
      updateStats();
      updateListItem(note);
      renderPreview(false);
    });

    // Tab 插入缩进
    editor.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var start = editor.selectionStart;
        var end = editor.selectionEnd;
        editor.value = editor.value.slice(0, start) + '  ' + editor.value.slice(end);
        editor.selectionStart = editor.selectionEnd = start + 2;
        editor.dispatchEvent(new Event('input'));
      }
    });

    // Markdown 语法插入面板
    el('btn-md-insert').addEventListener('click', toggleMdPanel);
    el('md-panel-body').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-md]');
      if (!btn) return;
      var item = findMdItem(btn.getAttribute('data-md'));
      hideMdPanel();
      insertMdItem(item);
    });

    // 工具栏
    el('btn-move').addEventListener('click', function (e) {
      openMoveMenu(e.currentTarget);
    });
    el('btn-pin').addEventListener('click', togglePin);
    el('btn-copy').addEventListener('click', copyCurrent);
    el('btn-export').addEventListener('click', exportCurrent);
    el('btn-delete').addEventListener('click', deleteCurrent);
    el('btn-import').addEventListener('click', importFromDialog);

    // 浮动菜单：点击项 / 点击外部关闭
    el('ctx-menu').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-i]');
      if (!btn) return;
      var item = menuState.items[Number(btn.getAttribute('data-i'))];
      var cb = menuState.onPick;
      hideMenu();
      if (item && cb) cb(item);
    });

    document.addEventListener('mousedown', function (e) {
      if (el('ctx-menu').classList.contains('hidden')) return;
      // 点在触发按钮上时不关闭，交给按钮自己的 click 处理（实现再点一次收起）
      if (menuState.anchor && menuState.anchor.contains(e.target)) return;
      if (!e.target.closest('#ctx-menu')) hideMenu();
    });

    document.addEventListener('mousedown', function (e) {
      if (el('md-panel').classList.contains('hidden')) return;
      if (e.target.closest('#md-panel') || e.target.closest('#btn-md-insert')) return;
      hideMdPanel();
    });

    // 视图切换
    el('view-switch').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-view]');
      if (btn) setView(btn.getAttribute('data-view'));
    });

    // 预览区：链接用系统浏览器打开，避免插件页面被跳走
    el('preview').addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (!a) return;
      e.preventDefault();
      var href = a.getAttribute('href');
      if (!href || href === '#') return;
      if (typeof host.openExternal === 'function') host.openExternal(href);
      else window.open(href, '_blank');
    });

    // 快捷键
    document.addEventListener('keydown', function (e) {
      var meta = e.metaKey || e.ctrlKey;
      var key = (e.key || '').toLowerCase();
      if (meta && key === 'n') {
        e.preventDefault();
        createNote();
      } else if (meta && key === 's') {
        e.preventDefault();
        flushSave().then(function () {
          toast('已保存');
        });
      } else if (meta && key === 'f') {
        e.preventDefault();
        el('search').focus();
        el('search').select();
      } else if (e.key === 'Escape') {
        if (!el('md-panel').classList.contains('hidden')) {
          hideMdPanel();
          return;
        }
        if (!el('ctx-menu').classList.contains('hidden')) {
          hideMenu();
          return;
        }
        var dialogOpen =
          !el('mask').classList.contains('hidden') || !el('input-mask').classList.contains('hidden');
        if (!dialogOpen) {
          flushSave();
          if (typeof host.outPlugin === 'function') host.outPlugin();
        }
      }
    });

    // 拖拽导入
    var dragTimer = null;
    document.addEventListener('dragover', function (e) {
      e.preventDefault();
      document.body.classList.add('dragging');
      clearTimeout(dragTimer);
      dragTimer = setTimeout(function () {
        document.body.classList.remove('dragging');
      }, 200);
    });
    document.addEventListener('drop', async function (e) {
      e.preventDefault();
      document.body.classList.remove('dragging');
      var files = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (!files.length) return;
      var count = 0;
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        if (!/\.(md|markdown|txt)$/i.test(f.name)) {
          toast('仅支持 .md / .markdown / .txt');
          continue;
        }
        if (f.size > 2 * 1024 * 1024) {
          toast(f.name + ' 超过 2MB，已跳过');
          continue;
        }
        var text = await f.text();
        await createNote({ title: f.name.replace(/\.[^.]+$/, ''), content: text });
        count++;
      }
      if (count) toast('已导入 ' + count + ' 条笔记');
    });

    // 插件生命周期
    if (typeof host.onEnter === 'function') {
      host.onEnter(function () {
        applyTheme();
        setTimeout(function () {
          el('search').focus();
        }, 50);
      });
    }

    if (typeof host.onExit === 'function') {
      host.onExit(function () {
        return flushSave();
      });
    }
  }

  /* ================================================================ *
   * 启动
   * ================================================================ */
  async function init() {
    applyTheme();
    bindEvents();

    var view = 'split';
    var savedView = null;
    try {
      savedView = localStorage.getItem(LS_VIEW);
    } catch (e) {}
    if (savedView) view = savedView;
    setView(view);

    try {
      // 笔记与分组并行读取，减少进入等待
      var results = await Promise.all([dbAll(DOC_PREFIX), dbAll(GROUP_PREFIX)]);
      notes = (results[0] || []).filter(function (d) {
        return d && d._id && d._id.indexOf(DOC_PREFIX) === 0;
      });
      groups = (results[1] || []).filter(function (d) {
        return d && d._id && d._id.indexOf(GROUP_PREFIX) === 0;
      });
      groups.sort(function (a, b) {
        return (a.createdAt || 0) - (b.createdAt || 0);
      });
    } catch (e) {
      notes = [];
      groups = [];
      toast('读取本地数据失败');
    }

    // 恢复上次选中的分组
    var savedGroup = null;
    try {
      savedGroup = localStorage.getItem(LS_GROUP);
    } catch (e) {}
    if (savedGroup && (savedGroup === 'all' || savedGroup === 'none' || getGroup(savedGroup))) {
      currentGroup = savedGroup;
    }

    sortNotes();
    renderList();
    updateCount();

    var target = null;
    try {
      target = localStorage.getItem(LS_CURRENT);
    } catch (e) {}

    // 优先恢复上次的笔记，但必须落在当前分组视图内
    var vis = visibleNotes();
    var inView = function (id) {
      return vis.some(function (n) {
        return n._id === id;
      });
    };
    if (!target || !getNote(target) || !inView(target)) {
      target = vis.length ? vis[0]._id : null;
    }

    if (target) {
      selectNote(target, true);
    } else {
      el('empty-state').classList.remove('hidden');
      el('status').textContent = '就绪';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

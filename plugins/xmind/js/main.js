/**
 * app.js —— 主逻辑
 *
 * 流程：读文件字节 → 解 ZIP → 解析 content.json / content.xml → 布局 → 画 SVG
 * 全程本地完成，不访问网络。
 */
(function () {
  'use strict';

  var host = window.ct || {};
  var fs = host.fs || {};
  var Zip = window.XmindZip;
  var Parser = window.XmindParser;
  var Layout = window.XmindLayout;
  var Render = window.XmindRender;

  var LS_RECENT = 'xmind.recent';
  var LS_PREFS = 'xmind.prefs';
  var MAX_RECENT = 8;

  var el = function (id) {
    return document.getElementById(id);
  };

  /* ---------------- 状态 ---------------- */

  var state = {
    filePath: '',
    fileName: '',
    doc: null,
    sheetIndex: 0,
    structure: 'auto',
    view: 'map',
    dark: false,
    selectedTopic: null,
    currentMatch: -1,
    matchTopics: [],
    matchIndex: -1,
    matchSet: new Set(),
    indexMap: new Map(),
    parents: new Map(),
    prefs: { structure: 'auto' },
  };

  var view = null;
  var toastTimer = 0;

  /* ---------------- 小工具 ---------------- */

  function toast(message, isError) {
    var node = el('toast');
    node.textContent = message;
    node.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      function () {
        node.className = 'toast';
      },
      isError ? 4200 : 2000,
    );
  }

  function setStatus(text, kind) {
    el('status-text').textContent = text;
    el('status-dot').className = 'dot' + (kind ? ' ' + kind : '');
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  function baseNameOf(filePath) {
    var name =
      String(filePath || '')
        .split(/[\\/]/)
        .pop() || '';
    var dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
  }

  function fileNameOf(filePath) {
    return (
      String(filePath || '')
        .split(/[\\/]/)
        .pop() || ''
    );
  }

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(LS_PREFS);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && typeof data.structure === 'string') state.prefs.structure = data.structure;
    } catch (e) {
      /* 偏好坏了不影响使用 */
    }
    state.structure = state.prefs.structure;
    var select = el('structure-select');
    if (select) select.value = state.structure;
  }

  function savePrefs() {
    try {
      localStorage.setItem(LS_PREFS, JSON.stringify({ structure: state.structure }));
    } catch (e) {
      /* 忽略配额错误 */
    }
  }

  /* ---------------- 主题 ---------------- */

  function detectDark() {
    return host.theme !== 'light';
  }

  function applyTheme() {
    var dark = detectDark();
    var changed = dark !== state.dark;
    state.dark = dark;
    document.documentElement.classList.toggle('dark', dark);
    if (changed && state.doc) renderCurrent(false);
  }

  /* ---------------- 解压 ---------------- */

  function inflateRaw(bytes) {
    if (typeof fs.inflateRaw === 'function') {
      try {
        return Promise.resolve(fs.inflateRaw(bytes));
      } catch (err) {
        return Promise.reject(err);
      }
    }
    if (typeof DecompressionStream === 'function') {
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).arrayBuffer().then(function (buf) {
        return new Uint8Array(buf);
      });
    }
    return Promise.reject(new Error('当前环境不支持解压 ZIP'));
  }

  /* ---------------- 打开文件 ---------------- */

  async function openByPath(filePath, options) {
    if (!filePath) return false;
    setStatus('正在读取 ' + fileNameOf(filePath) + ' …');
    var bytes;
    try {
      bytes = fs.readFile(filePath);
    } catch (err) {
      fail('读取失败：' + (err.message || err), options && options.silent);
      return false;
    }
    return openBytes(bytes, baseNameOf(filePath), filePath, options);
  }

  async function openFileObject(file) {
    if (!file) return false;
    try {
      var buf = await file.arrayBuffer();
      return await openBytes(new Uint8Array(buf), baseNameOf(file.name), '');
    } catch (err) {
      fail('读取失败：' + (err && err.message ? err.message : err));
      return false;
    }
  }

  /**
   * @param {Uint8Array} bytes
   * @param {string} name
   * @param {string} filePath 空字符串表示来自拖拽的 File 对象，无法监视变更
   * @param {{keepView?: boolean, silent?: boolean}} [options]
   *   keepView：保留当前缩放 / 画布，用于「文件更新后自动刷新」
   *   silent：失败时不弹 toast（自动刷新失败时不打扰）
   * @returns {Promise<boolean>} 是否成功
   */
  async function openBytes(bytes, name, filePath, options) {
    var opts = options || {};
    var keepView = !!opts.keepView && !!state.doc;
    var prevSheet = state.sheetIndex;
    var keyword = keepView ? el('search').value : '';

    try {
      var zip = await Zip.open(bytes, inflateRaw);

      var contentJson = zip.has('content.json') ? await zip.readText('content.json') : null;
      var contentXml = null;
      if (!contentJson && zip.has('content.xml')) contentXml = await zip.readText('content.xml');
      if (!contentJson && !contentXml) {
        throw new Error('压缩包里没有 content.json / content.xml，不是 XMind 文件');
      }
      var metadataJson = zip.has('metadata.json') ? await zip.readText('metadata.json') : null;

      var doc = Parser.parseXmind({
        contentJson: contentJson,
        contentXml: contentXml,
        metadataJson: metadataJson,
      });

      state.doc = doc;
      state.filePath = filePath || '';
      state.fileName = name || '未命名';
      state.sheetIndex = keepView ? Math.min(prevSheet, doc.sheets.length - 1) : 0;
      state.selectedTopic = null;
      state.matchTopics = [];
      state.matchIndex = -1;
      state.matchSet = new Set();
      state.currentMatch = -1;

      buildParents();
      buildSheetSelect();
      el('empty').classList.add('hidden');
      el('floating-tools').classList.remove('hidden');
      el('btn-close').classList.remove('hidden');
      el('btn-reload').classList.remove('hidden');
      el('search-count').textContent = '';
      el('btn-fold-all').textContent = '全部折叠';
      if (!keepView) el('search').value = '';

      if (keepView) {
        // 文件更新：用户手动缩放过就保持原样；停在「适应窗口」就继续适应
        renderCurrent(false);
        if (view.autoFit || !contentVisible()) view.fit();
        if (keyword) runSearch(keyword);
      } else {
        renderCurrent(true);
        if (filePath) addRecent(filePath, state.fileName);
      }

      startWatch(state.filePath);

      var meta =
        doc.meta && doc.meta.creator
          ? doc.meta.creator + (doc.meta.version ? ' ' + doc.meta.version : '')
          : '';
      var kind = doc.format === 'xml' ? 'XMind 8' : 'XMind';
      var message =
        (keepView ? '已同步 ' : '已打开 ') +
        state.fileName +
        ' · ' +
        doc.sheets.length +
        ' 个画布 · ' +
        doc.totalCount +
        ' 个主题' +
        (meta ? ' · ' + kind + ' ' + meta : '');
      setStatus(message, 'ok');

      var watching = !!state.filePath && !!fs.watchFile;
      el('status-right').textContent =
        (doc.format === 'xml' ? '旧版 content.xml' : 'content.json') +
        (watching ? ' · 已监视文件变更' : ' · 仅本地解析');
      if (doc.warnings && doc.warnings.length) toast(doc.warnings[0]);
      return true;
    } catch (err) {
      fail('打开失败：' + (err && err.message ? err.message : err), opts.silent);
      return false;
    }
  }

  function fail(message, silent) {
    setStatus(message, 'err');
    if (!silent) toast(message, true);
    if (!state.doc) {
      el('empty').classList.remove('hidden');
      el('floating-tools').classList.add('hidden');
      el('btn-close').classList.add('hidden');
      el('btn-reload').classList.add('hidden');
    }
  }

  /* ---------------- 关闭 / 重新读取 ---------------- */

  function closeFile() {
    if (!state.doc) return;
    stopWatch();
    view.clear();

    state.doc = null;
    state.filePath = '';
    state.fileName = '';
    state.sheetIndex = 0;
    state.selectedTopic = null;
    state.matchTopics = [];
    state.matchIndex = -1;
    state.matchSet = new Set();
    state.currentMatch = -1;
    state.indexMap = new Map();
    state.parents = new Map();

    el('sheet-select').innerHTML = '';
    el('sheet-select').classList.add('hidden');
    el('sheet-select').disabled = true;
    el('structure-select').disabled = true;
    el('search').value = '';
    el('search-count').textContent = '';
    el('outline').innerHTML = '';
    el('btn-close').classList.add('hidden');
    el('btn-reload').classList.add('hidden');
    el('floating-tools').classList.add('hidden');
    el('btn-fold-all').textContent = '全部折叠';
    el('status-right').textContent = '仅在本地解析，不联网';

    if (state.view === 'outline') setViewMode('map');
    toggleDetail(false);
    el('empty').classList.remove('hidden');
    renderRecent();
    setStatus('等待打开文件');
  }

  /** 内容在视口里的可见比例是否还够看（文件更新后决定要不要重新适应） */
  function contentVisible() {
    if (!view.result) return false;
    var b = view.result.bounds;
    if (b.w <= 0 || b.h <= 0) return false;
    var size = view.size();
    var x1 = b.x * view.scale + view.tx;
    var y1 = b.y * view.scale + view.ty;
    var x2 = (b.x + b.w) * view.scale + view.tx;
    var y2 = (b.y + b.h) * view.scale + view.ty;
    var ox = Math.max(0, Math.min(x2, size.w) - Math.max(x1, 0));
    var oy = Math.max(0, Math.min(y2, size.h) - Math.max(y1, 0));
    return (ox * oy) / (b.w * view.scale * b.h * view.scale) > 0.35;
  }

  /**
   * 重新从磁盘读取当前文件
   * @param {number} [attempt] 1 表示已经重试过一次（文件可能正在写入）
   */
  async function reloadFromDisk(attempt) {
    if (!state.filePath) {
      toast('这个文件是拖进来的，没有路径，无法重新读取', true);
      return false;
    }

    var bytes;
    try {
      bytes = fs.readFile(state.filePath);
    } catch (err) {
      setStatus('重新读取失败：' + (err.message || err), 'err');
      return false;
    }

    var ok = await openBytes(bytes, baseNameOf(state.filePath), state.filePath, {
      keepView: true,
      silent: true,
    });

    if (ok) {
      updateZoomLabel();
      toast('文件已更新');
      return true;
    }
    // 很可能刚好读到一半（编辑器正在写），稍等再试一次
    if (!attempt) {
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve(reloadFromDisk(1));
        }, 420);
      });
    }
    return false;
  }

  /* ---------------- 文件变更监视 ---------------- */

  var watchState = { path: '', timer: 0, missing: false };

  function startWatch(filePath) {
    stopWatch();
    if (!filePath || !fs.watchFile) return;
    var target = filePath;
    var res;
    try {
      res = fs.watchFile(target, function (event) {
        // 已经切到别的文件了，忽略旧 watcher 的回调
        if (state.filePath !== target) return;
        if (!event.exists) {
          if (!watchState.missing) {
            watchState.missing = true;
            setStatus('文件已被移动或删除，画布仍显示最后一次内容', 'err');
          }
          return;
        }
        watchState.missing = false;
        scheduleReload();
      });
    } catch (err) {
      setStatus('无法监视文件变更：' + (err.message || err), 'err');
      return;
    }
    if (res && res.ok) {
      watchState.path = target;
      watchState.missing = false;
    }
  }

  function stopWatch() {
    if (watchState.timer) {
      clearTimeout(watchState.timer);
      watchState.timer = 0;
    }
    if (watchState.path && fs.unwatchFile) fs.unwatchFile(watchState.path);
    watchState.path = '';
    watchState.missing = false;
  }

  /** 编辑器保存会连续触发多次，合并成一次重载 */
  function scheduleReload() {
    if (watchState.timer) clearTimeout(watchState.timer);
    watchState.timer = setTimeout(function () {
      watchState.timer = 0;
      reloadFromDisk();
    }, 450);
  }

  function buildParents() {
    state.parents = new Map();
    var walk = function (topic, parent) {
      state.parents.set(topic, parent);
      for (var i = 0; i < topic.children.length; i++) walk(topic.children[i], topic);
    };
    for (var s = 0; s < state.doc.sheets.length; s++) walk(state.doc.sheets[s].root, null);
  }

  function currentSheet() {
    if (!state.doc) return null;
    return state.doc.sheets[state.sheetIndex] || state.doc.sheets[0] || null;
  }

  /* ---------------- 渲染 ---------------- */

  function buildSheetSelect() {
    var select = el('sheet-select');
    select.innerHTML = '';
    state.doc.sheets.forEach(function (sheet, i) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = sheet.title + '（' + sheet.count + '）';
      select.appendChild(opt);
    });
    select.value = String(state.sheetIndex);
    select.disabled = state.doc.sheets.length <= 1;
    select.classList.remove('hidden');
    el('structure-select').disabled = false;
  }

  function renderCurrent(fit) {
    var sheet = currentSheet();
    if (!sheet) return;
    var structure = state.structure === 'auto' ? sheet.layout : state.structure;

    view.render(sheet.root, {
      structure: structure,
      dark: state.dark,
      selected: -1,
    });

    var result = view.result;
    state.indexMap = new Map();
    for (var i = 0; i < result.nodes.length; i++) state.indexMap.set(result.nodes[i].topic, i);

    state.matchSet = new Set();
    for (var m = 0; m < state.matchTopics.length; m++) {
      var idx = state.indexMap.get(state.matchTopics[m]);
      if (idx !== undefined) state.matchSet.add(idx);
    }

    var selectedIdx = state.selectedTopic ? state.indexMap.get(state.selectedTopic) : -1;
    var currentIdx =
      state.matchIndex >= 0 && state.matchTopics[state.matchIndex]
        ? state.indexMap.get(state.matchTopics[state.matchIndex])
        : -1;
    state.currentMatch = currentIdx === undefined ? -1 : currentIdx;

    view.updateHighlight(selectedIdx === undefined ? -1 : selectedIdx, state.matchSet, state.currentMatch);

    if (fit) view.fit();
    if (state.view === 'outline') renderOutline();
    if (state.selectedTopic) renderDetail(state.selectedTopic);
  }

  /* ---------------- 交互：画布 ---------------- */

  function setupCanvas() {
    var svg = el('canvas');
    var dragging = false;
    var moved = false;
    var lastX = 0;
    var lastY = 0;
    var startX = 0;
    var startY = 0;

    svg.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      lastX = startX = e.clientX;
      lastY = startY = e.clientY;
      svg.classList.add('panning');
      svg.setPointerCapture && svg.setPointerCapture(e.pointerId);
    });

    svg.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      // 累计位移超过 4px 才算拖拽，避免点选时误判
      if (Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY) > 4) moved = true;
      var dx = e.clientX - lastX;
      var dy = e.clientY - lastY;
      if (dx || dy) {
        view.panBy(dx, dy);
        lastX = e.clientX;
        lastY = e.clientY;
      }
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      svg.classList.remove('panning');
    }

    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', function () {
      if (dragging) endDrag();
    });

    svg.addEventListener('click', function (e) {
      if (moved) {
        moved = false;
        return;
      }
      var badge = e.target.closest && e.target.closest('.fold-badge');
      if (badge) {
        var bi = parseInt(badge.getAttribute('data-i'), 10);
        toggleFold(bi);
        return;
      }
      var nodeEl = e.target.closest && e.target.closest('.node');
      if (!nodeEl) return;
      var idx = parseInt(nodeEl.getAttribute('data-i'), 10);
      selectNode(idx);
    });

    svg.addEventListener('dblclick', function (e) {
      var nodeEl = e.target.closest && e.target.closest('.node');
      if (!nodeEl) return;
      var idx = parseInt(nodeEl.getAttribute('data-i'), 10);
      toggleFold(idx);
    });

    svg.addEventListener(
      'wheel',
      function (e) {
        if (!state.doc) return;
        e.preventDefault();
        var rect = svg.getBoundingClientRect();
        var factor = Math.exp(-e.deltaY * 0.0016);
        view.zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
        updateZoomLabel();
      },
      { passive: false },
    );
  }

  /** 主题在屏幕上的中心点（用于折叠前后保持视觉位置不变） */
  function topicScreenPos(topic) {
    if (!view.result || !topic) return null;
    var idx = state.indexMap.get(topic);
    if (idx === undefined) return null;
    var node = view.result.nodes[idx];
    if (!node) return null;
    return {
      x: (node.x + node.w / 2) * view.scale + view.tx,
      y: (node.y + node.h / 2) * view.scale + view.ty,
    };
  }

  function toggleFold(index) {
    var node = view.result && view.result.nodes[index];
    if (!node) return;
    var topic = node.topic;
    if (!topic.children.length) return;
    var before = topicScreenPos(topic);
    topic.collapsed = !topic.collapsed;
    renderCurrent(false);
    var after = topicScreenPos(topic);
    if (before && after) view.panBy(before.x - after.x, before.y - after.y);
  }

  function selectNode(index) {
    var node = view.result && view.result.nodes[index];
    if (!node) return;
    state.selectedTopic = node.topic;
    view.updateHighlight(index, state.matchSet, state.currentMatch);
    if (isDetailOpen()) renderDetail(node.topic);
  }

  function updateZoomLabel() {
    el('btn-zoom-reset').textContent = Math.round(view.scale * 100) + '%';
  }

  /* ---------------- 详情面板 ---------------- */

  function isDetailOpen() {
    return !el('detail').classList.contains('hidden');
  }

  function toggleDetail(open) {
    var panel = el('detail');
    var show = typeof open === 'boolean' ? open : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !show);
    el('btn-detail').classList.toggle('active', show);
    if (show && state.selectedTopic) renderDetail(state.selectedTopic);
  }

  var MARKER_NAMES = {
    'task-done': '已完成',
    'task-start': '进行中',
    'task-oct': '进度 1/8',
  };

  function markerLabel(markerId) {
    var m = /^priority-([1-7])$/.exec(markerId);
    if (m) return '优先级 P' + m[1];
    if (MARKER_NAMES[markerId]) return MARKER_NAMES[markerId];
    var glyph = Render.markerGlyphs({ markers: [markerId], title: '' }).trim();
    return glyph ? glyph + ' ' + markerId : markerId;
  }

  function renderDetail(topic) {
    var body = el('detail-body');
    if (!topic) {
      body.innerHTML = '<div class="hint">点击画布上的任意主题查看详情</div>';
      return;
    }

    var parts = [];
    parts.push(
      '<div class="field"><span class="label">主题</span><div class="value title">' +
        (topic.title ? esc(topic.title) : '<span style="color:var(--text-weak)">（无标题）</span>') +
        '</div></div>',
    );

    // 路径
    var path = [];
    var cur = topic;
    var guard = 0;
    while (cur && guard++ < 200) {
      path.unshift(cur.title || '（无标题）');
      cur = state.parents.get(cur);
    }
    if (path.length > 1) {
      parts.push(
        '<div class="field"><span class="label">路径</span><div class="breadcrumb">' +
          path
            .map(function (p) {
              return esc(p);
            })
            .join(' / ') +
          '</div></div>',
      );
    }

    if (topic.note) {
      parts.push(
        '<div class="field"><span class="label">备注</span><div class="value">' +
          esc(topic.note) +
          '</div></div>',
      );
    }

    if (topic.labels && topic.labels.length) {
      parts.push(
        '<div class="field"><span class="label">标签</span><div class="chips">' +
          topic.labels
            .map(function (l) {
              return '<span class="chip">#' + esc(l) + '</span>';
            })
            .join('') +
          '</div></div>',
      );
    }

    if (topic.markers && topic.markers.length) {
      parts.push(
        '<div class="field"><span class="label">标记</span><div class="chips">' +
          topic.markers
            .map(function (m) {
              return '<span class="chip mark">' + esc(markerLabel(m)) + '</span>';
            })
            .join('') +
          '</div></div>',
      );
    }

    if (topic.href) {
      var safe = /^https?:\/\//i.test(topic.href);
      parts.push(
        '<div class="field"><span class="label">链接</span><div class="value">' +
          (safe
            ? '<a class="link" href="#" data-href="' + esc(topic.href) + '">' + esc(topic.href) + '</a>'
            : esc(topic.href)) +
          '</div></div>',
      );
    }

    if (topic.children.length) {
      parts.push(
        '<div class="field"><span class="label">子主题</span><div class="value muted">' +
          topic.children.length +
          ' 个' +
          (topic.collapsed ? '（已折叠）' : '') +
          '</div></div>',
      );
    }

    body.innerHTML = parts.join('');

    var link = body.querySelector('a.link');
    if (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        var href = link.getAttribute('data-href');
        if (!href) return;
        if (typeof host.openExternal === 'function') host.openExternal(href);
        else window.open(href, '_blank', 'noopener');
      });
    }
  }

  /* ---------------- 大纲视图 ---------------- */

  function renderOutline() {
    var sheet = currentSheet();
    var container = el('outline');
    if (!sheet) {
      container.innerHTML = '';
      return;
    }

    var html = ['<h2>' + esc(sheet.title) + '</h2>'];
    html.push('<ul>' + outlineItem(sheet.root, 0) + '</ul>');
    container.innerHTML = html.join('');

    function outlineItem(topic, depth) {
      var hasKids = topic.children.length > 0;
      var text = topic.title ? esc(topic.title) : '<span class="text blank">（无标题）</span>';
      var row =
        '<div class="row" data-depth="' +
        depth +
        '">' +
        '<span class="caret' +
        (hasKids ? '' : ' empty') +
        '">▾</span>' +
        '<span class="text">' +
        text +
        '</span>' +
        (topic.note ? '<span class="note-flag">备注</span>' : '') +
        '</div>';

      var children = '';
      if (hasKids) {
        var items = [];
        for (var i = 0; i < topic.children.length; i++) items.push(outlineItem(topic.children[i], depth + 1));
        children = '<ul>' + items.join('') + '</ul>';
      }
      return (
        '<li class="depth-' +
        depth +
        (topic.collapsed ? ' collapsed' : '') +
        '" data-key="' +
        outlineKey(topic) +
        '">' +
        row +
        children +
        '</li>'
      );
    }

    // 用节点在父数组里的位置当 key，避免给模型塞额外字段
    function outlineKey(topic) {
      var parent = state.parents.get(topic);
      if (!parent) return 'r';
      return outlineKey(parent) + '-' + parent.children.indexOf(topic);
    }
  }

  function findTopicByKey(key) {
    var sheet = currentSheet();
    if (!sheet) return null;
    if (key === 'r') return sheet.root;
    var parts = key.split('-');
    var node = sheet.root;
    for (var i = 1; i < parts.length; i++) {
      var idx = parseInt(parts[i], 10);
      if (!node.children || !node.children[idx]) return null;
      node = node.children[idx];
    }
    return node;
  }

  function setupOutline() {
    var container = el('outline');
    container.addEventListener('click', function (e) {
      var row = e.target.closest('.row');
      if (!row) return;
      var li = row.parentElement;
      var topic = findTopicByKey(li.getAttribute('data-key'));
      if (!topic) return;

      var isCaret = e.target.classList.contains('caret');

      if (isCaret || e.detail === 2) {
        // 双击或点箭头：折叠 / 展开
        if (!topic.children.length) return;
        topic.collapsed = !topic.collapsed;
        li.classList.toggle('collapsed', !!topic.collapsed);
        if (state.view === 'map') renderCurrent(false);
        return;
      }
      state.selectedTopic = topic;
      container.querySelectorAll('.row.sel').forEach(function (n) {
        n.classList.remove('sel');
      });
      row.classList.add('sel');
      if (isDetailOpen()) renderDetail(topic);
      if (state.view === 'map') {
        var idx = state.indexMap.get(topic);
        if (idx !== undefined) {
          view.updateHighlight(idx, state.matchSet, state.currentMatch);
          view.focusNode(idx);
        }
      }
    });
  }

  /* ---------------- 搜索 ---------------- */

  var searchTimer = 0;

  function runSearch(keyword) {
    var sheet = currentSheet();
    if (!sheet) return;
    var text = String(keyword || '')
      .trim()
      .toLowerCase();

    if (!text) {
      state.matchTopics = [];
      state.matchIndex = -1;
      el('search-count').textContent = '';
      renderCurrent(false);
      return;
    }

    var matches = [];
    (function walk(topic, chain) {
      var hit =
        (topic.title && topic.title.toLowerCase().indexOf(text) >= 0) ||
        (topic.note && topic.note.toLowerCase().indexOf(text) >= 0) ||
        (topic.labels &&
          topic.labels.some(function (l) {
            return l.toLowerCase().indexOf(text) >= 0;
          }));
      if (hit) {
        matches.push(topic);
        // 命中节点若被折叠的祖先挡住，自动展开
        for (var a = 0; a < chain.length; a++) chain[a].collapsed = false;
      }
      for (var i = 0; i < topic.children.length; i++) walk(topic.children[i], chain.concat(topic));
    })(sheet.root, []);

    state.matchTopics = matches;
    state.matchIndex = matches.length ? 0 : -1;
    renderCurrent(false);

    el('search-count').textContent = matches.length ? '1/' + matches.length : '0';
    if (matches.length) {
      jumpToMatch();
    } else {
      toast('没有找到包含「' + keyword.trim() + '」的主题');
    }
  }

  function jumpToMatch() {
    var topic = state.matchTopics[state.matchIndex];
    if (!topic) return;
    var idx = state.indexMap.get(topic);
    if (idx === undefined) return;
    state.selectedTopic = topic;
    state.currentMatch = idx;
    view.updateHighlight(idx, state.matchSet, idx);
    view.focusNode(idx);
    renderDetail(topic);
    if (state.view === 'outline') highlightOutlineRow(topic);
    el('search-count').textContent = state.matchIndex + 1 + '/' + state.matchTopics.length;
  }

  function highlightOutlineRow(topic) {
    var key = outlineKeyOf(topic);
    if (!key) return;
    var container = el('outline');
    container.querySelectorAll('.row.sel').forEach(function (n) {
      n.classList.remove('sel');
    });
    var li = container.querySelector('li[data-key="' + key + '"]');
    if (li) {
      var row = li.querySelector('.row');
      if (row) {
        row.classList.add('sel');
        row.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function outlineKeyOf(topic) {
    var chain = [];
    var cur = topic;
    var guard = 0;
    while (cur && guard++ < 500) {
      chain.unshift(cur);
      cur = state.parents.get(cur);
    }
    if (!chain.length) return '';
    if (state.parents.get(chain[0]) !== null) return '';
    var key = 'r';
    for (var i = 1; i < chain.length; i++) {
      var parent = state.parents.get(chain[i]);
      var idx = parent ? parent.children.indexOf(chain[i]) : -1;
      if (idx < 0) return '';
      key += '-' + idx;
    }
    return key;
  }

  function stepMatch(delta) {
    if (!state.matchTopics.length) return;
    var n = state.matchTopics.length;
    state.matchIndex = (state.matchIndex + delta + n) % n;
    jumpToMatch();
  }

  /* ---------------- 导出 ---------------- */

  function toMarkdown(sheet) {
    var out = [];
    out.push('# ' + (sheet.title || '画布'));
    out.push('');
    out.push('## ' + (sheet.root.title || '（无标题）'));
    out.push('');

    (function walk(topic, depth) {
      for (var i = 0; i < topic.children.length; i++) {
        var child = topic.children[i];
        var indent = new Array(depth).join('  ');
        var line = indent + '- ' + (child.title || '（无标题）');
        var extras = [];
        if (child.note) {
          var note = child.note.replace(/\s+/g, ' ').trim();
          if (note.length > 60) note = note.slice(0, 60) + '…';
          extras.push('备注：' + note);
        }
        if (child.labels && child.labels.length)
          extras.push(
            child.labels
              .map(function (l) {
                return '#' + l;
              })
              .join(' '),
          );
        if (extras.length) line += '（' + extras.join('；') + '）';
        out.push(line);
        walk(child, depth + 1);
      }
    })(sheet.root, 1);

    return out.join('\n') + '\n';
  }

  function browserDownload(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function saveContent(defaultName, content, mime, ext) {
    var picked;
    try {
      picked = fs.saveDialog({
        title: '导出',
        defaultPath: defaultName,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
    } catch (e) {
      picked = '';
    }
    if (!picked) return false;
    try {
      fs.writeFile(picked, content);
      toast('已保存到 ' + picked);
      return true;
    } catch (err) {
      toast('保存失败：' + (err.message || err), true);
      return false;
    }
  }

  function svgToPng(svgText, background) {
    return new Promise(function (resolve, reject) {
      var blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var img = new Image();

      img.onload = function () {
        var w = img.naturalWidth || img.width;
        var h = img.naturalHeight || img.height;
        var maxSide = 8000;
        var scale = Math.min(2, maxSide / Math.max(w, h, 1));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, w, h);

        canvas.toBlob(function (pngBlob) {
          URL.revokeObjectURL(url);
          if (!pngBlob) {
            reject(new Error('生成 PNG 失败'));
            return;
          }
          pngBlob.arrayBuffer().then(resolve, reject);
        }, 'image/png');
      };

      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('SVG 转图片失败'));
      };

      img.src = url;
    });
  }

  async function doExport(kind) {
    var sheet = currentSheet();
    if (!sheet) {
      toast('先打开一个 .xmind 文件', true);
      return;
    }
    var base = state.fileName || 'xmind';
    el('export-menu').classList.add('hidden');

    try {
      if (kind === 'md') {
        saveContent(base + '.md', toMarkdown(sheet), 'text/markdown;charset=utf-8', 'md');
        return;
      }

      var svgText = view.exportSvg(sheet.title);
      if (kind === 'svg') {
        saveContent(base + '.svg', svgText, 'image/svg+xml;charset=utf-8', 'svg');
        return;
      }

      if (kind === 'png') {
        toast('正在生成 PNG…');
        var png = await svgToPng(svgText, view.theme.background);
        saveContent(base + '.png', png, 'image/png', 'png');
      }
    } catch (err) {
      toast('导出失败：' + (err && err.message ? err.message : err), true);
    }
  }

  /* ---------------- 最近打开 ---------------- */

  function loadRecent() {
    try {
      var raw = localStorage.getItem(LS_RECENT);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        return item && typeof item.path === 'string';
      });
    } catch (e) {
      return [];
    }
  }

  function addRecent(filePath, name) {
    var list = loadRecent().filter(function (item) {
      return item.path !== filePath;
    });
    list.unshift({ path: filePath, name: name, time: Date.now() });
    try {
      localStorage.setItem(LS_RECENT, JSON.stringify(list.slice(0, MAX_RECENT)));
    } catch (e) {
      /* 忽略 */
    }
    renderRecent();
  }

  function renderRecent() {
    var wrap = el('recent');
    var list = loadRecent();
    if (!list.length) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    var box = el('recent-list');
    box.innerHTML = list
      .map(function (item, i) {
        return (
          '<button type="button" class="recent-item" data-i="' +
          i +
          '" title="' +
          esc(item.path) +
          '">' +
          '<span class="name">' +
          esc(item.name || fileNameOf(item.path)) +
          '</span>' +
          '<span class="path">' +
          esc(item.path) +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  /* ---------------- 打开文件入口 ---------------- */

  function pickFile() {
    var picked;
    try {
      picked = fs.openDialog({
        title: '打开 XMind 文件',
        properties: ['openFile'],
        filters: [{ name: 'XMind', extensions: ['xmind'] }],
      });
    } catch (err) {
      toast('打开文件失败：' + (err.message || err), true);
      return;
    }
    if (picked && picked.length) openByPath(picked[0]);
  }

  /* ---------------- 事件绑定 ---------------- */

  function bindEvents() {
    el('btn-pick').addEventListener('click', pickFile);
    el('btn-open').addEventListener('click', pickFile);
    el('btn-close').addEventListener('click', closeFile);
    el('btn-reload').addEventListener('click', function () {
      reloadFromDisk();
    });

    el('file-input').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (file) openFileObject(file);
      e.target.value = '';
    });

    el('recent-list').addEventListener('click', function (e) {
      var item = e.target.closest('.recent-item');
      if (!item) return;
      var list = loadRecent();
      var entry = list[parseInt(item.getAttribute('data-i'), 10)];
      if (entry) openByPath(entry.path);
    });

    // 拖入文件
    var stage = document.querySelector('.stage');
    ['dragenter', 'dragover'].forEach(function (type) {
      stage.addEventListener(type, function (e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      });
    });
    stage.addEventListener('drop', function (e) {
      e.preventDefault();
      var file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      if (!/\.xmind$/i.test(file.name)) {
        toast('请拖入 .xmind 文件', true);
        return;
      }
      openFileObject(file);
    });

    el('seg-view').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-view]');
      if (!btn) return;
      setViewMode(btn.getAttribute('data-view'));
    });

    el('sheet-select').addEventListener('change', function (e) {
      state.sheetIndex = parseInt(e.target.value, 10) || 0;
      state.selectedTopic = null;
      state.matchTopics = [];
      state.matchIndex = -1;
      el('search').value = '';
      el('search-count').textContent = '';
      renderCurrent(true);
    });

    el('structure-select').addEventListener('change', function (e) {
      state.structure = e.target.value;
      savePrefs();
      renderCurrent(true);
    });

    el('search').addEventListener('input', function (e) {
      var value = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        runSearch(value);
      }, 220);
    });

    el('search').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (state.matchTopics.length) stepMatch(e.shiftKey ? -1 : 1);
        else runSearch(e.target.value);
      } else if (e.key === 'Escape') {
        e.target.value = '';
        runSearch('');
        e.target.blur();
      }
    });

    el('btn-zoom-in').addEventListener('click', function () {
      view.zoomAt(1.2);
      updateZoomLabel();
    });
    el('btn-zoom-out').addEventListener('click', function () {
      view.zoomAt(1 / 1.2);
      updateZoomLabel();
    });
    el('btn-zoom-reset').addEventListener('click', function () {
      view.zoomAt(1 / view.scale);
      updateZoomLabel();
    });
    el('btn-fit').addEventListener('click', function () {
      view.fit();
      updateZoomLabel();
    });

    el('btn-fold-all').addEventListener('click', function () {
      var sheet = currentSheet();
      if (!sheet) return;
      var anyOpen = false;
      (function check(topic, depth) {
        if (depth >= 1 && topic.children.length && !topic.collapsed) anyOpen = true;
        topic.children.forEach(function (c) {
          check(c, depth + 1);
        });
      })(sheet.root, 0);

      (function apply(topic, depth) {
        if (depth >= 1 && topic.children.length) topic.collapsed = anyOpen;
        topic.children.forEach(function (c) {
          apply(c, depth + 1);
        });
      })(sheet.root, 0);

      el('btn-fold-all').textContent = anyOpen ? '全部展开' : '全部折叠';
      var before = topicScreenPos(sheet.root);
      renderCurrent(false);
      var after = topicScreenPos(sheet.root);
      if (before && after) view.panBy(before.x - after.x, before.y - after.y);
    });

    el('btn-detail').addEventListener('click', function () {
      toggleDetail();
    });
    el('btn-detail-close').addEventListener('click', function () {
      toggleDetail(false);
    });

    el('btn-export').addEventListener('click', function (e) {
      e.stopPropagation();
      el('export-menu').classList.toggle('hidden');
    });

    el('export-menu').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-export]');
      if (!btn) return;
      doExport(btn.getAttribute('data-export'));
    });

    document.addEventListener('click', function (e) {
      if (!e.target.closest('.menu-wrap')) el('export-menu').classList.add('hidden');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        el('export-menu').classList.add('hidden');
        if (isDetailOpen()) toggleDetail(false);
        return;
      }
      var meta = e.ctrlKey || e.metaKey;
      if (meta && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        el('search').focus();
        el('search').select();
        return;
      }
      if (meta && (e.key === 'o' || e.key === 'O')) {
        e.preventDefault();
        pickFile();
        return;
      }
      if (e.key === 'F5' || (meta && (e.key === 'r' || e.key === 'R'))) {
        e.preventDefault();
        reloadFromDisk();
        return;
      }
      if (meta && e.key === '0') {
        e.preventDefault();
        view.zoomAt(1 / view.scale);
        updateZoomLabel();
      }
      if (e.key === 'F3' || (meta && e.key === 'g')) {
        e.preventDefault();
        stepMatch(e.shiftKey ? -1 : 1);
      }
    });

    window.addEventListener('resize', function () {
      if (view.scale) updateZoomLabel();
    });

    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        applyTheme();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  function setViewMode(mode) {
    state.view = mode === 'outline' ? 'outline' : 'map';
    var buttons = el('seg-view').querySelectorAll('button[data-view]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('active', buttons[i].getAttribute('data-view') === state.view);
    }
    el('map-view').classList.toggle('hidden', state.view !== 'map');
    el('outline-view').classList.toggle('hidden', state.view !== 'outline');
    if (state.view === 'outline') renderOutline();
    else if (state.doc) view.fit();
    updateZoomLabel();
  }

  /* ---------------- 初始化 ---------------- */

  function init() {
    if (!Zip || !Parser || !Layout || !Render) {
      setStatus('插件资源缺失，请重新安装', 'err');
      return;
    }

    view = new Render.View(el('canvas'));
    view.onTransform = function (scale) {
      el('btn-zoom-reset').textContent = Math.round(scale * 100) + '%';
    };
    state.dark = !detectDark(); // 先置反，让 applyTheme 触发一次
    applyTheme();

    loadPrefs();
    renderRecent();
    bindEvents();
    setupCanvas();
    setupOutline();
    setViewMode('map');
    toggleDetail(false);
    updateZoomLabel();

    el('empty').classList.remove('hidden');
    el('floating-tools').classList.add('hidden');
    setStatus('等待打开文件');

    if (typeof host.onEnter === 'function') {
      host.onEnter(function (enter) {
        applyTheme();
        if (!enter || !enter.payload) return;
        var filePath = enter.payload;
        if (typeof filePath === 'string') openByPath(filePath);
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

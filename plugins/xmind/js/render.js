/**
 * render.js —— 把布局结果画成 SVG，并管理缩放 / 平移视口
 *
 * 纯字符串拼 SVG（比逐个 createElementNS 快一个数量级），
 * 所有来自文件的文本都经过转义，杜绝注入。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.XmindRender = api;
})(typeof window !== 'undefined' ? window : global, function () {
  'use strict';

  var FONT_STACK = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';

  // 每一层级的字号 / 内边距 / 最大文本宽度
  var LEVELS = [
    { size: 16, line: 24, padX: 22, padY: 11, radius: 12, max: 300, weight: 600 },
    { size: 14, line: 21, padX: 15, padY: 7, radius: 8, max: 280, weight: 500 },
    { size: 13, line: 20, padX: 5, padY: 5, radius: 6, max: 260, weight: 400 },
  ];

  var THEMES = {
    light: {
      branches: ['#2f6bff', '#e07b26', '#1d9c69', '#9157d9', '#d63a57', '#0e93b8', '#b07d16', '#5c7186'],
      rootFill: '#35405c',
      rootText: '#ffffff',
      firstText: '#ffffff',
      text: '#2c3346',
      badgeFill: '#ffffff',
      badgeText: '#5b6070',
      badgeStroke: '#d8dbe4',
      noteDot: '#2f6bff',
      background: '#fbfbfd',
    },
    dark: {
      branches: ['#6f95ff', '#f0a05a', '#38cd92', '#b98cf5', '#f4687d', '#3fc0e0', '#e2c069', '#8fa4bd'],
      rootFill: '#4a5b8f',
      rootText: '#ffffff',
      firstText: '#ffffff',
      text: '#d3d8e4',
      badgeFill: '#22242a',
      badgeText: '#a9b0c0',
      badgeStroke: '#3a3d46',
      noteDot: '#7c8bff',
      background: '#17181b',
    },
  };

  /* ---------------- 文本测量 ---------------- */

  var canvasCtx = null;
  var widthCache = new Map();

  function getCtx() {
    if (!canvasCtx) {
      var canvas = document.createElement('canvas');
      canvasCtx = canvas.getContext('2d');
    }
    return canvasCtx;
  }

  function makeStyle(depth) {
    var level = LEVELS[Math.min(depth, LEVELS.length - 1)];
    return {
      size: level.size,
      line: level.line,
      padX: level.padX,
      padY: level.padY,
      radius: level.radius,
      max: level.max,
      weight: level.weight,
      font:
        (level.weight >= 600 ? '600 ' : level.weight >= 500 ? '500 ' : '') + level.size + 'px ' + FONT_STACK,
      key: 'f' + level.size + 'w' + level.weight,
    };
  }

  function textWidth(text, st) {
    var key = st.key + '|' + text;
    var hit = widthCache.get(key);
    if (hit !== undefined) return hit;
    var ctx = getCtx();
    ctx.font = st.font;
    var w = ctx.measureText(text).width;
    if (widthCache.size > 20000) widthCache.clear();
    widthCache.set(key, w);
    return w;
  }

  /** 中文 / 全角按单字断，英文按词断，空格单独成 token */
  var TOKEN_RE =
    /[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]|[^\s\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+|\s+/g;

  function wrapParagraph(para, st, maxWidth, out) {
    var tokens = para.match(TOKEN_RE) || [];
    var line = '';

    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i];
      if (/^\s+$/.test(token) && !line) continue;

      if (textWidth(line + token, st) <= maxWidth) {
        line += token;
        continue;
      }
      if (line) {
        out.push(line);
        line = '';
      }
      if (/^\s+$/.test(token)) continue;

      if (textWidth(token, st) <= maxWidth) {
        line = token;
        continue;
      }

      // 超长单词 / 超长 URL：逐字符拆
      var chars = token.split('');
      for (var c = 0; c < chars.length; c++) {
        if (line && textWidth(line + chars[c], st) > maxWidth) {
          out.push(line);
          line = chars[c];
        } else {
          line += chars[c];
        }
      }
    }
    if (line || !out.length) out.push(line);
  }

  var MAX_LINES = 8;

  function wrapText(text, st) {
    var maxWidth = st.max;
    var lines = [];
    var paras = String(text).split('\n');
    for (var p = 0; p < paras.length; p++) {
      if (paras[p] === '') lines.push('');
      else wrapParagraph(paras[p], st, maxWidth, lines);
      if (lines.length > MAX_LINES) break;
    }
    if (lines.length > MAX_LINES) {
      lines = lines.slice(0, MAX_LINES);
      lines[MAX_LINES - 1] = lines[MAX_LINES - 1].replace(/\s+$/, '') + '…';
    }
    return lines;
  }

  /* ---------------- 标记 ---------------- */

  var MARKER_GLYPHS = {
    'priority-1': '①',
    'priority-2': '②',
    'priority-3': '③',
    'priority-4': '④',
    'priority-5': '⑤',
    'priority-6': '⑥',
    'priority-7': '⑦',
    'task-done': '✔',
    'task-start': '▶',
    'task-oct': '◐',
    'flag-red': '⚑',
    'flag-orange': '⚑',
    'flag-yellow': '⚑',
    'flag-green': '⚑',
    'flag-blue': '⚑',
    'flag-purple': '⚑',
    'star-red': '★',
    'star-orange': '★',
    'star-yellow': '★',
    'star-green': '★',
    'star-blue': '★',
    'star-purple': '★',
    'smiley-smile': '☺',
    'smiley-laugh': '☺',
    'smiley-angry': '☹',
    'smiley-cry': '☹',
    'symbol-plus': '✚',
    'symbol-minus': '－',
    'symbol-question': '?',
    'symbol-exclam': '!',
    'symbol-wrong': '✘',
    'symbol-right': '✔',
  };

  function markerGlyphs(topic) {
    if (!topic.markers || !topic.markers.length) return '';
    var out = '';
    for (var i = 0; i < topic.markers.length && i < 3; i++) {
      var g = MARKER_GLYPHS[topic.markers[i]];
      if (g) out += g;
    }
    return out ? out + ' ' : '';
  }

  /* ---------------- 转义 ---------------- */

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      if (ch === '&') return '&amp;';
      if (ch === '<') return '&lt;';
      if (ch === '>') return '&gt;';
      if (ch === '"') return '&quot;';
      return '&#39;';
    });
  }

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  /* ---------------- 视图 ---------------- */

  var MIN_ZOOM = 0.08;
  var MAX_ZOOM = 4;

  function View(svg) {
    this.svg = svg;
    this.svg.innerHTML = '';

    this.tx = 0;
    this.ty = 0;
    this.scale = 1;
    this.autoFit = true;

    this.theme = THEMES.light;
    this.result = null;
    this.bodyMarkup = '';
    this.nodeInfo = new Map();
    this.viewport = null;

    var self = this;
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () {
        if (self.autoFit && self.result) self.fit();
      });
      ro.observe(svg);
    }
  }

  /** 视口尺寸（拿不到布局时给个兜底，避免除零） */
  View.prototype.size = function () {
    var w = this.svg.clientWidth || this.svg.getBoundingClientRect().width || 800;
    var h = this.svg.clientHeight || this.svg.getBoundingClientRect().height || 560;
    return { w: Math.max(w, 40), h: Math.max(h, 40) };
  };

  View.prototype.measureTopic = function (topic, depth) {
    var st = makeStyle(depth);
    var display = markerGlyphs(topic) + (topic.title || '');
    var lines = wrapText(display, st);
    var maxLine = 0;
    for (var i = 0; i < lines.length; i++) {
      var w = textWidth(lines[i], st);
      if (w > maxLine) maxLine = w;
    }
    var minWidth = depth === 0 ? 96 : depth === 1 ? 56 : 20;
    var w = Math.max(minWidth, Math.ceil(maxLine) + st.padX * 2);
    var h = Math.ceil(lines.length * st.line + st.padY * 2);

    this.nodeInfo.set(topic, { lines: lines, st: st, textWidth: maxLine });

    return { w: w, h: h };
  };

  /**
   * @param {Object} rootTopic
   * @param {{structure: string, dark: boolean, selected: number, matches: Set<number>, current: number}} options
   */
  View.prototype.render = function (rootTopic, options) {
    var opts = options || {};
    this.theme = opts.dark ? THEMES.dark : THEMES.light;
    this.nodeInfo = new Map();

    var self = this;
    var result = XmindLayout.layout(rootTopic, {
      structure: opts.structure || 'balanced',
      measure: function (topic, depth) {
        return self.measureTopic(topic, depth);
      },
    });
    this.result = result;
    this.structure = result.structure;

    this.bodyMarkup = this.buildMarkup(result, opts);
    this.svg.innerHTML = '<g class="viewport">' + this.bodyMarkup + '</g>';
    this.viewport = this.svg.querySelector('.viewport');
    this.applyTransform();
    return result;
  };

  View.prototype.buildMarkup = function (result, opts) {
    var theme = this.theme;
    var selected = typeof opts.selected === 'number' ? opts.selected : -1;
    var parts = [];
    var i;

    /* 连线 */
    var edgeParts = [];
    for (i = 0; i < result.edges.length; i++) {
      var e = result.edges[i];
      var color = theme.branches[(e.colorIndex >= 0 ? e.colorIndex : 0) % theme.branches.length];
      var width = e.depth <= 1 ? 2.4 : 1.5;
      edgeParts.push(
        '<path d="' +
          edgePath(e) +
          '" fill="none" stroke="' +
          color +
          '" stroke-width="' +
          width +
          '" stroke-linecap="round" stroke-linejoin="round" opacity="' +
          (e.depth <= 1 ? 0.85 : 0.62) +
          '"/>',
      );
    }
    parts.push('<g class="edges">' + edgeParts.join('') + '</g>');

    /* 节点 */
    var nodeParts = [];
    for (i = 0; i < result.nodes.length; i++) {
      nodeParts.push(this.nodeMarkup(result.nodes[i], selected === i));
    }
    parts.push('<g class="nodes">' + nodeParts.join('') + '</g>');

    return parts.join('');
  };

  View.prototype.nodeMarkup = function (node, isSelected) {
    var topic = node.topic;
    var depth = node.depth;
    var info = this.nodeInfo.get(topic);
    if (!info) return '';

    var theme = this.theme;
    var st = info.st;
    var x = round(node.x);
    var y = round(node.y);
    var w = round(node.w);
    var h = round(node.h);
    var color = theme.branches[(node.colorIndex >= 0 ? node.colorIndex : 0) % theme.branches.length];

    var isRoot = depth === 0;
    var isFirst = depth === 1;
    var fill = 'none';
    var textColor = theme.text;
    var shape = '';

    if (isRoot) {
      fill = theme.rootFill;
      textColor = theme.rootText;
      shape =
        '<rect class="node-shape" x="0" y="0" width="' +
        w +
        '" height="' +
        h +
        '" rx="' +
        st.radius +
        '" fill="' +
        fill +
        '"/>';
    } else if (isFirst) {
      fill = color;
      textColor = theme.firstText;
      shape =
        '<rect class="node-shape" x="0" y="0" width="' +
        w +
        '" height="' +
        h +
        '" rx="' +
        st.radius +
        '" fill="' +
        fill +
        '"/>';
    } else {
      shape =
        '<rect class="node-underline" x="0" y="' +
        round(node.h - 1.4) +
        '" width="' +
        w +
        '" height="1.4" rx="0.7" fill="' +
        color +
        '" opacity="0.55"/>';
    }

    /* 文本行：第一行左对齐（带标记的居中补偿不做，保持左对齐更好读） */
    var spans = [];
    var baseY = st.padY + st.line / 2 + st.size * 0.34;
    for (var li = 0; li < info.lines.length; li++) {
      var line = info.lines[li];
      if (!line) continue;
      spans.push(
        '<tspan x="' + round(st.padX) + '" y="' + round(baseY + li * st.line) + '">' + esc(line) + '</tspan>',
      );
    }

    /* 折叠徽章 */
    var badge = '';
    if (node.hiddenChildren > 0) {
      var bx;
      var by;
      var br = 9.5;
      if (this.structure === 'down') {
        bx = w / 2;
        by = h + br + 2;
      } else {
        var leftSide = node.parent && node.x + node.w / 2 < node.parent.x + node.parent.w / 2;
        bx = leftSide ? -br - 3 : w + br + 3;
        by = h / 2;
      }
      badge =
        '<g class="fold-badge" data-i="' +
        node.index +
        '">' +
        '<circle cx="' +
        round(bx) +
        '" cy="' +
        round(by) +
        '" r="' +
        br +
        '" fill="' +
        theme.badgeFill +
        '" stroke="' +
        theme.badgeStroke +
        '" stroke-width="1.2"/>' +
        '<text x="' +
        round(bx) +
        '" y="' +
        round(by + 3.6) +
        '" text-anchor="middle" font-size="10.5" font-family="' +
        esc(FONT_STACK) +
        '" fill="' +
        theme.badgeText +
        '">' +
        Math.min(node.hiddenChildren, 99) +
        '</text>' +
        '</g>';
    }

    /* 有备注时在节点右上角外侧点一个小圆点（不压住文字） */
    var noteDot = '';
    if (topic.note) {
      noteDot =
        '<circle cx="' +
        round(node.w + 2) +
        '" cy="-2" r="3" fill="' +
        theme.noteDot +
        '" stroke="' +
        theme.background +
        '" stroke-width="1.8"/>';
    }

    var classes = 'node depth-' + depth + (isSelected ? ' selected' : '');

    return (
      '<g class="' +
      classes +
      '" data-i="' +
      node.index +
      '" transform="translate(' +
      x +
      ' ' +
      y +
      ')">' +
      shape +
      '<text font-family="' +
      esc(FONT_STACK) +
      '" font-size="' +
      st.size +
      '" font-weight="' +
      st.weight +
      '" fill="' +
      textColor +
      '">' +
      spans.join('') +
      '</text>' +
      noteDot +
      badge +
      // 点击热区放最上层，才能盖住整个节点（含文字）
      '<rect class="node-hit" x="-5" y="-5" width="' +
      round(node.w + 10) +
      '" height="' +
      round(node.h + 10) +
      '" rx="' +
      (st.radius + 3) +
      '" fill="transparent"/>' +
      '</g>'
    );
  };

  function round(v) {
    return Math.round(v * 100) / 100;
  }

  /** 连线路径：水平布局用 S 形曲线，垂直布局用带圆角的折线 */
  function edgePath(e) {
    if (e.kind === 'elbow') {
      var dx = Math.abs(e.x2 - e.x1);
      var midY = (e.y1 + e.y2) / 2;
      if (dx < 1) return 'M' + round(e.x1) + ' ' + round(e.y1) + 'L' + round(e.x2) + ' ' + round(e.y2);
      var r = Math.min(12, dx / 2, Math.abs(e.y2 - e.y1) / 3);
      var dir = e.x2 > e.x1 ? 1 : -1;
      return (
        'M' +
        round(e.x1) +
        ' ' +
        round(e.y1) +
        'L' +
        round(e.x1) +
        ' ' +
        round(midY - r) +
        'Q' +
        round(e.x1) +
        ' ' +
        round(midY) +
        ' ' +
        round(e.x1 + dir * r) +
        ' ' +
        round(midY) +
        'L' +
        round(e.x2 - dir * r) +
        ' ' +
        round(midY) +
        'Q' +
        round(e.x2) +
        ' ' +
        round(midY) +
        ' ' +
        round(e.x2) +
        ' ' +
        round(midY + r) +
        'L' +
        round(e.x2) +
        ' ' +
        round(e.y2)
      );
    }
    return (
      'M' +
      round(e.x1) +
      ' ' +
      round(e.y1) +
      'C' +
      round(e.c1x) +
      ' ' +
      round(e.c1y) +
      ' ' +
      round(e.c2x) +
      ' ' +
      round(e.c2y) +
      ' ' +
      round(e.x2) +
      ' ' +
      round(e.y2)
    );
  }

  /* ---------------- 视口 ---------------- */

  View.prototype.applyTransform = function () {
    if (!this.viewport) return;
    this.viewport.setAttribute(
      'transform',
      'translate(' + round(this.tx) + ' ' + round(this.ty) + ') scale(' + this.scale.toFixed(4) + ')',
    );
    if (this.onTransform) this.onTransform(this.scale);
  };

  /** 清空画布（关闭文件时用） */
  View.prototype.clear = function () {
    this.result = null;
    this.bodyMarkup = '';
    this.structure = '';
    this.nodeInfo = new Map();
    this.viewport = null;
    this.svg.innerHTML = '';
    this.tx = 0;
    this.ty = 0;
    this.scale = 1;
    this.autoFit = true;
    if (this.onTransform) this.onTransform(1);
  };

  View.prototype.fit = function () {
    if (!this.result) return;
    var size = this.size();
    var b = this.result.bounds;
    var pad = 56;
    var scale = Math.min((size.w - pad * 2) / Math.max(b.w, 1), (size.h - pad * 2) / Math.max(b.h, 1), 1.5);
    scale = clamp(scale, MIN_ZOOM, MAX_ZOOM);
    this.scale = scale;
    this.tx = size.w / 2 - (b.x + b.w / 2) * scale;
    this.ty = size.h / 2 - (b.y + b.h / 2) * scale;
    this.autoFit = true;
    this.applyTransform();
    return scale;
  };

  View.prototype.zoomAt = function (factor, cx, cy) {
    var size = this.size();
    var px = typeof cx === 'number' ? cx : size.w / 2;
    var py = typeof cy === 'number' ? cy : size.h / 2;
    var next = clamp(this.scale * factor, MIN_ZOOM, MAX_ZOOM);
    if (next === this.scale) return this.scale;
    var k = next / this.scale;
    this.tx = px - (px - this.tx) * k;
    this.ty = py - (py - this.ty) * k;
    this.scale = next;
    this.autoFit = false;
    this.applyTransform();
    return this.scale;
  };

  View.prototype.setScale = function (scale, cx, cy) {
    return this.zoomAt(clamp(scale, MIN_ZOOM, MAX_ZOOM) / this.scale, cx, cy);
  };

  View.prototype.panBy = function (dx, dy) {
    if (!dx && !dy) return;
    this.tx += dx;
    this.ty += dy;
    this.autoFit = false;
    this.applyTransform();
  };

  /** 把某个节点挪到视口中心（缩放不变） */
  View.prototype.focusNode = function (index) {
    if (!this.result) return;
    var node = this.result.nodes[index];
    if (!node) return;
    var size = this.size();
    var cx = node.x + node.w / 2;
    var cy = node.y + node.h / 2;
    this.tx = size.w / 2 - cx * this.scale;
    this.ty = size.h / 2 - cy * this.scale;
    this.autoFit = false;
    this.applyTransform();
  };

  /* ---------------- 高亮 ---------------- */

  View.prototype.updateHighlight = function (selected, matches, current) {
    var els = this.svg.querySelectorAll('.node');
    var matchSet = matches || new Set();
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var idx = parseInt(el.getAttribute('data-i'), 10);
      el.classList.toggle('selected', idx === selected);
      el.classList.toggle('match', matchSet.has(idx));
      el.classList.toggle('current-match', idx === current);
    }
  };

  /* ---------------- 导出 ---------------- */

  /** 生成独立可用的 SVG 文档（含背景，不受当前缩放影响） */
  View.prototype.exportSvg = function (title) {
    if (!this.result) return '';
    var b = this.result.bounds;
    var pad = 36;
    var w = Math.ceil(b.w + pad * 2);
    var h = Math.ceil(b.h + pad * 2);
    var gx = round(-b.x + pad);
    var gy = round(-b.y + pad);

    return (
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '" viewBox="0 0 ' +
      w +
      ' ' +
      h +
      '">\n' +
      '<title>' +
      esc(title || 'XMind') +
      '</title>\n' +
      '<rect width="' +
      w +
      '" height="' +
      h +
      '" fill="' +
      this.theme.background +
      '"/>\n' +
      '<g transform="translate(' +
      gx +
      ' ' +
      gy +
      ')">' +
      this.bodyMarkup +
      '</g>\n' +
      '</svg>\n'
    );
  };

  return { View: View, THEMES: THEMES, markerGlyphs: markerGlyphs };
});

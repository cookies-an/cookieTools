/**
 * xmind.js —— .xmind 内容解析（把两种格式统一成同一棵树）
 *
 * 新版 XMind（Zen / 2020 及以后）包内是 content.json；
 * 旧版 XMind 8 是 content.xml。
 * 这里只做「解析成模型」，不碰 DOM，方便在 Node 里单测。
 *
 * 模型：
 *   { format, sheets: [{ id, title, layout, root, count }], meta, warnings }
 *   topic: { id, title, note, labels, markers, href, folded, children }
 */
(function (root, factory) {
  var deps = {};
  if (typeof module !== 'undefined' && module.exports) {
    deps.xml = require('./xml.js');
  } else if (root) {
    deps.xml = root.XmindXml;
  }
  var api = factory(deps);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.XmindParser = api;
})(typeof window !== 'undefined' ? window : global, function (deps) {
  'use strict';

  var MAX_NODES = 20000; // 单份文件最多保留这么多主题，超出截断
  var MAX_DEPTH = 64; // 递归深度上限，防畸形文件爆栈
  var MAX_TEXT = 20000; // 单个主题标题 / 备注的字符上限

  /* ---------------- 小工具 ---------------- */

  function cleanText(value, max) {
    if (typeof value === 'number') return String(value);
    if (typeof value !== 'string') return '';
    return value.replace(/\r\n?/g, '\n').slice(0, max || MAX_TEXT);
  }

  function stripHtml(html) {
    return cleanText(html)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** XMind 的结构类 → 布局方向 */
  function structureToLayout(cls) {
    var s = String(cls || '').toLowerCase();
    if (!s) return 'balanced';
    if (/logic\.right|tree\.right|org-?chart\.right|timeline\.horizontal|spreadsheet/.test(s)) return 'right';
    if (/logic\.left|tree\.left|org-?chart\.left|timeline\.vertical/.test(s)) return 'left';
    if (/logic\.down|tree\.down|org-?chart\.down|vertical/.test(s)) return 'down';
    return 'balanced';
  }

  function emptyTopic(title) {
    return {
      id: '',
      title: title || '（空主题）',
      note: '',
      labels: [],
      markers: [],
      href: '',
      folded: false,
      children: [],
    };
  }

  function countTopics(topic) {
    var n = 1;
    for (var i = 0; i < topic.children.length; i++) n += countTopics(topic.children[i]);
    return n;
  }

  /* ---------------- content.json（XMind Zen / 2020+） ---------------- */

  function topicFromJson(raw, depth, stats) {
    stats.nodes++;
    if (stats.nodes > MAX_NODES) {
      stats.truncated = true;
      return null;
    }

    var title = cleanText(raw.title);
    var note = '';
    if (raw.notes) {
      if (typeof raw.notes === 'string') {
        note = cleanText(raw.notes);
      } else if (raw.notes.plain && typeof raw.notes.plain.content === 'string') {
        note = cleanText(raw.notes.plain.content);
      } else if (raw.notes.realHTML && typeof raw.notes.realHTML.content === 'string') {
        note = stripHtml(raw.notes.realHTML.content);
      }
    }

    var labels = [];
    if (Array.isArray(raw.labels)) {
      raw.labels.forEach(function (label) {
        var text = cleanText(label, 200).trim();
        if (text) labels.push(text);
      });
    }

    var markers = [];
    if (Array.isArray(raw.markers)) {
      raw.markers.forEach(function (m) {
        if (typeof m === 'string' && m) markers.push(m);
        else if (m && typeof m.markerId === 'string' && m.markerId) markers.push(m.markerId);
      });
    }

    var topic = {
      id: typeof raw.id === 'string' ? raw.id : '',
      title: title || '',
      note: note,
      labels: labels,
      markers: markers,
      href: typeof raw.href === 'string' ? raw.href : '',
      folded: raw.branch === 'folded',
      children: [],
    };

    // XMind 支持节点自定义底色 / 字色
    if (raw.style && raw.style.properties && typeof raw.style.properties === 'object') {
      var p = raw.style.properties;
      if (typeof p['svg:fill'] === 'string') topic.fill = p['svg:fill'];
      if (typeof p['fo:color'] === 'string') topic.color = p['fo:color'];
    }
    // 标题允许为空：XMind 里带图片 / 挂件的主题常常没有文字
    if (!topic.title && raw.image) topic.hasImage = true;

    if (depth < MAX_DEPTH && raw.children && typeof raw.children === 'object') {
      var groups = ['attached', 'detached'];
      for (var g = 0; g < groups.length; g++) {
        var list = raw.children[groups[g]];
        if (!Array.isArray(list)) continue;
        for (var i = 0; i < list.length; i++) {
          var child = list[i];
          if (!child || typeof child !== 'object') continue;
          var parsed = topicFromJson(child, depth + 1, stats);
          if (!parsed) return topic;
          if (groups[g] === 'detached') parsed.detached = true;
          topic.children.push(parsed);
        }
      }
    } else if (depth >= MAX_DEPTH && raw.children) {
      stats.truncated = true;
    }

    return topic;
  }

  function parseJsonContent(text, warnings) {
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('content.json 不是合法 JSON：' + e.message);
    }

    var rawSheets = null;
    if (Array.isArray(data)) rawSheets = data;
    else if (data && Array.isArray(data.sheets)) rawSheets = data.sheets;
    if (!rawSheets) throw new Error('content.json 结构无法识别（找不到画布数组）');

    var stats = { nodes: 0, truncated: false };
    var sheets = [];

    for (var i = 0; i < rawSheets.length; i++) {
      var raw = rawSheets[i];
      if (!raw || typeof raw !== 'object') continue;
      var rootRaw = raw.rootTopic || raw.root;
      if (!rootRaw || typeof rootRaw !== 'object') continue;

      var root = topicFromJson(rootRaw, 0, stats);
      if (!root) break;
      // rootTopic 上的 structureClass 决定整体布局
      var layout = structureToLayout(rootRaw.structureClass || raw.structureClass);
      sheets.push({
        id: typeof raw.id === 'string' ? raw.id : 'sheet-' + i,
        title: cleanText(raw.title, 200).trim() || '画布 ' + (i + 1),
        layout: layout,
        root: root,
        count: countTopics(root),
      });
      if (stats.truncated) break;
    }

    if (stats.truncated) warnings.push('主题数量超过 ' + MAX_NODES + '，只保留了前一部分');
    return sheets;
  }

  /* ---------------- content.xml（XMind 8 及更早） ---------------- */

  function topicFromXml(node, depth, stats, xml) {
    stats.nodes++;
    if (stats.nodes > MAX_NODES) {
      stats.truncated = true;
      return null;
    }

    var titleNode = xml.childOf(node, 'title');
    var title = titleNode ? cleanText(xml.decodeEntities(titleNode.text)).trim() : '';

    var note = '';
    var notesNode = xml.childOf(node, 'notes');
    if (notesNode) {
      var plain = xml.childOf(notesNode, 'plain');
      note = cleanText(plain ? plain.text : notesNode.text).trim();
    }

    var labels = [];
    var labelsNode = xml.childOf(node, 'labels');
    if (labelsNode) {
      xml.childrenOf(labelsNode, 'label').forEach(function (l) {
        var text = cleanText(l.text, 200).trim();
        if (text) labels.push(text);
      });
    }

    var markers = [];
    var markerRefs = xml.childOf(node, 'marker-refs');
    if (markerRefs) {
      xml.childrenOf(markerRefs, 'marker-ref').forEach(function (m) {
        if (m.attrs['marker-id']) markers.push(m.attrs['marker-id']);
      });
    }

    var topic = {
      id: node.attrs.id || '',
      title: title,
      note: note,
      labels: labels,
      markers: markers,
      href: node.attrs.href || node.attrs['xlink:href'] || '',
      folded: node.attrs.branch === 'folded',
      children: [],
    };

    var childrenNode = xml.childOf(node, 'children');
    if (childrenNode && depth < MAX_DEPTH) {
      var groups = xml.childrenOf(childrenNode, 'topics');
      for (var g = 0; g < groups.length; g++) {
        var type = groups[g].attrs.type || 'attached';
        var list = xml.childrenOf(groups[g], 'topic');
        for (var i = 0; i < list.length; i++) {
          var parsed = topicFromXml(list[i], depth + 1, stats, xml);
          if (!parsed) return topic;
          if (type === 'detached') parsed.detached = true;
          topic.children.push(parsed);
        }
      }
    } else if (childrenNode) {
      stats.truncated = true;
    }

    return topic;
  }

  function parseXmlContent(text, warnings) {
    if (!deps.xml) throw new Error('内部错误：缺少 XML 解析器');
    var xml = deps.xml;
    var doc = xml.parse(text, { maxNodes: 400000, maxDepth: 512 });
    var contentNode = xml.findFirst(doc, 'xmap-content') || doc;

    var sheetNodes = [];
    (function collect(node) {
      for (var i = 0; i < node.children.length; i++) {
        var c = node.children[i];
        if (xml.localName(c) === 'sheet') sheetNodes.push(c);
        else if (xml.localName(c) !== 'topic') collect(c);
      }
    })(contentNode);

    if (!sheetNodes.length) throw new Error('content.xml 里找不到画布（sheet）');

    var stats = { nodes: 0, truncated: false };
    var sheets = [];

    for (var i = 0; i < sheetNodes.length; i++) {
      var sheetNode = sheetNodes[i];
      var topicNodes = xml.childrenOf(sheetNode, 'topic');
      if (!topicNodes.length) continue;

      var rootNode = topicNodes[0];
      var root = topicFromXml(rootNode, 0, stats, xml);
      if (!root) break;

      // sheet 自己的标题在 sheet 的直接子元素 title 上
      var sheetTitleNode = xml.childOf(sheetNode, 'title');
      var sheetTitle = sheetTitleNode ? cleanText(sheetTitleNode.text).trim() : '';

      sheets.push({
        id: sheetNode.attrs.id || 'sheet-' + i,
        title: sheetTitle || '画布 ' + (i + 1),
        layout: structureToLayout(rootNode.attrs['structure-class']),
        root: root,
        count: countTopics(root),
      });
      if (stats.truncated) break;
    }

    if (!sheets.length) throw new Error('content.xml 里没有可展示的主题');
    if (stats.truncated) warnings.push('主题数量超过 ' + MAX_NODES + '，只保留了前一部分');
    return sheets;
  }

  /* ---------------- 对外入口 ---------------- */

  function parseMetadata(text) {
    var meta = { creator: '', version: '', activeSheetId: '' };
    if (!text) return meta;
    try {
      var data = JSON.parse(text);
      if (data && data.creator) {
        if (typeof data.creator.name === 'string') meta.creator = data.creator.name;
        if (typeof data.creator.version === 'string') meta.version = data.creator.version;
      }
      if (data && typeof data.activeSheetId === 'string') meta.activeSheetId = data.activeSheetId;
    } catch (e) {
      /* metadata 坏了不影响主流程 */
    }
    return meta;
  }

  /**
   * @param {{contentJson?: string, contentXml?: string, metadataJson?: string}} input
   */
  function parseXmind(input) {
    var files = input || {};
    var warnings = [];
    var meta = parseMetadata(files.metadataJson);
    var format = '';
    var sheets = [];

    if (files.contentJson) {
      format = 'json';
      sheets = parseJsonContent(files.contentJson, warnings);
    } else if (files.contentXml) {
      format = 'xml';
      sheets = parseXmlContent(files.contentXml, warnings);
    } else {
      throw new Error('压缩包里既没有 content.json 也没有 content.xml，不是可识别的 XMind 文件');
    }

    // 过滤掉空标题的根节点情况
    sheets = sheets.filter(function (s) {
      return s && s.root;
    });

    if (!sheets.length) throw new Error('没有解析到任何画布');

    return {
      format: format,
      sheets: sheets,
      meta: meta,
      warnings: warnings,
      totalCount: sheets.reduce(function (sum, s) {
        return sum + s.count;
      }, 0),
    };
  }

  return {
    parseXmind: parseXmind,
    structureToLayout: structureToLayout,
    countTopics: countTopics,
    stripHtml: stripHtml,
    emptyTopic: emptyTopic,
  };
});

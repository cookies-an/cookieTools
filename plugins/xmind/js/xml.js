/**
 * xml.js —— 极简 XML 解析器
 *
 * 只覆盖 XMind 的 content.xml 用到的语法：元素、属性、文本、CDATA、注释、自闭合。
 * 不处理 DTD / 外部实体（遇到 <!DOCTYPE> 直接跳过），因此不存在 XXE 风险。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.XmindXml = api;
})(typeof window !== 'undefined' ? window : global, function () {
  'use strict';

  var ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  var ATTR_RE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

  function decodeEntities(text) {
    if (text.indexOf('&') < 0) return text;
    return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, function (raw, body) {
      if (body.charAt(0) === '#') {
        var code =
          body.charAt(1) === 'x' || body.charAt(1) === 'X'
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        if (!isFinite(code) || code < 0 || code > 0x10ffff) return raw;
        try {
          return String.fromCodePoint(code);
        } catch (e) {
          return raw;
        }
      }
      var v = ENTITIES[body];
      return v === undefined ? raw : v;
    });
  }

  /** 找标签结束的 '>'，跳过属性值里的引号内容 */
  function findTagEnd(text, start) {
    var quote = 0;
    for (var i = start; i < text.length; i++) {
      var ch = text.charCodeAt(i);
      if (quote) {
        if (ch === quote) quote = 0;
      } else if (ch === 34 || ch === 39) {
        quote = ch;
      } else if (ch === 62) {
        return i;
      }
    }
    return -1;
  }

  function parseAttrs(raw) {
    var attrs = {};
    ATTR_RE.lastIndex = 0;
    var m;
    while ((m = ATTR_RE.exec(raw))) {
      var value = m[2] !== undefined ? m[2] : m[3];
      if (attrs[m[1]] === undefined) attrs[m[1]] = decodeEntities(value);
    }
    return attrs;
  }

  /**
   * @param {string} text
   * @param {{maxNodes?: number, maxDepth?: number}} [options]
   * @returns {{name: string, attrs: Object, children: Array, text: string}}
   */
  function parse(text, options) {
    var maxNodes = (options && options.maxNodes) || 200000;
    var maxDepth = (options && options.maxDepth) || 512;
    var src = String(text).replace(/^\uFEFF/, '');

    var doc = { name: '#document', attrs: {}, children: [], text: '' };
    var stack = [doc];
    var i = 0;
    var n = src.length;
    var nodeCount = 0;

    function appendText(raw) {
      if (!raw) return;
      var top = stack[stack.length - 1];
      if (top) top.text += decodeEntities(raw);
    }

    while (i < n) {
      var lt = src.indexOf('<', i);
      if (lt < 0) {
        appendText(src.slice(i));
        break;
      }
      if (lt > i) appendText(src.slice(i, lt));

      if (src.startsWith('<!--', lt)) {
        var endComment = src.indexOf('-->', lt + 4);
        i = endComment < 0 ? n : endComment + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', lt)) {
        var endCdata = src.indexOf(']]>', lt + 9);
        if (endCdata < 0) {
          appendText(src.slice(lt + 9));
          break;
        }
        var top = stack[stack.length - 1];
        if (top) top.text += src.slice(lt + 9, endCdata);
        i = endCdata + 3;
        continue;
      }
      if (src.startsWith('<?', lt)) {
        var endPi = src.indexOf('?>', lt + 2);
        i = endPi < 0 ? n : endPi + 2;
        continue;
      }
      if (src.startsWith('<!', lt)) {
        // DOCTYPE 等：一律忽略，避免外部实体解析
        var endDecl = src.indexOf('>', lt + 2);
        i = endDecl < 0 ? n : endDecl + 1;
        continue;
      }

      var gt = findTagEnd(src, lt + 1);
      if (gt < 0) break;
      var raw = src.slice(lt + 1, gt);
      i = gt + 1;

      if (raw.charAt(0) === '/') {
        var closeName = raw.slice(1).trim();
        for (var s = stack.length - 1; s > 0; s--) {
          if (stack[s].name === closeName) {
            stack.length = s;
            break;
          }
        }
        continue;
      }

      var selfClose = raw.charAt(raw.length - 1) === '/';
      if (selfClose) raw = raw.slice(0, -1);

      var nameEnd = raw.search(/[\s/]/);
      var name = nameEnd < 0 ? raw : raw.slice(0, nameEnd);
      if (!name) continue;

      nodeCount++;
      if (nodeCount > maxNodes) throw new Error('XML 节点过多（超过 ' + maxNodes + '）');

      var node = {
        name: name,
        attrs: nameEnd < 0 ? {} : parseAttrs(raw.slice(nameEnd)),
        children: [],
        text: '',
      };
      stack[stack.length - 1].children.push(node);

      if (!selfClose && stack.length <= maxDepth) stack.push(node);
    }

    return doc;
  }

  /* ---------------- 查询辅助 ---------------- */

  function localName(node) {
    var name = (node && node.name) || '';
    var idx = name.indexOf(':');
    return idx < 0 ? name : name.slice(idx + 1);
  }

  /** 直接子元素里按 localName 过滤 */
  function childrenOf(node, name) {
    if (!node) return [];
    return node.children.filter(function (c) {
      return localName(c) === name;
    });
  }

  function childOf(node, name) {
    if (!node) return null;
    for (var i = 0; i < node.children.length; i++) {
      if (localName(node.children[i]) === name) return node.children[i];
    }
    return null;
  }

  /** 深度优先找第一个匹配元素 */
  function findFirst(node, name) {
    if (!node) return null;
    for (var i = 0; i < node.children.length; i++) {
      var c = node.children[i];
      if (localName(c) === name) return c;
      var found = findFirst(c, name);
      if (found) return found;
    }
    return null;
  }

  return {
    parse: parse,
    localName: localName,
    childrenOf: childrenOf,
    childOf: childOf,
    findFirst: findFirst,
    decodeEntities: decodeEntities,
  };
});

/**
 * markdown.js —— 轻量 Markdown 渲染器（零依赖，打包后无需网络）
 *
 * 支持：标题、粗体/斜体/删除线、行内代码、代码块、引用、有序/无序/任务列表、
 *      表格、分割线、链接、图片、裸链接。
 * 安全：所有文本先做 HTML 转义，链接只放行 http(s)/mailto/锚点/相对路径。
 */
(function (global) {
  'use strict';

  var ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return ESCAPE_MAP[c];
    });
  }

  // 只允许安全协议，阻断 javascript: / data: 等
  function safeUrl(url) {
    var u = String(url || '').trim();
    if (/^(https?:\/\/|mailto:|#|\/|\.{1,2}\/)/i.test(u)) {
      return u.replace(/"/g, '%22').replace(/\s/g, '%20');
    }
    return '#';
  }

  /* ------------------------------------------------------------------ *
   * 行内渲染
   * ------------------------------------------------------------------ */
  function renderInline(raw) {
    var slots = [];
    function stash(html) {
      slots.push(html);
      return '\u0000' + (slots.length - 1) + '\u0000';
    }

    var s = escapeHtml(raw);

    // 行内代码优先吃掉，避免内部被当成强调语法
    s = s.replace(/`([^`\n]+)`/g, function (m, code) {
      return stash('<code>' + code + '</code>');
    });

    // 图片
    s = s.replace(
      /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\s*\)/g,
      function (m, alt, src, title) {
        return stash(
          '<img src="' + safeUrl(src) + '" alt="' + alt + '"' + (title ? ' title="' + title + '"' : '') + '>',
        );
      },
    );

    // 链接
    s = s.replace(
      /\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\s*\)/g,
      function (m, text, href, title) {
        return stash(
          '<a href="' + safeUrl(href) + '"' + (title ? ' title="' + title + '"' : '') + '>' + text + '</a>',
        );
      },
    );

    // 强调
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/(^|[^_\w])_([^_\n]+)_/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 裸链接
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, function (m, pre, url) {
      return pre + stash('<a href="' + safeUrl(url) + '">' + url + '</a>');
    });

    // 段内换行保留
    s = s.replace(/\n/g, '<br>');

    return s.replace(/\u0000(\d+)\u0000/g, function (m, i) {
      return slots[Number(i)];
    });
  }

  /* ------------------------------------------------------------------ *
   * 块级解析
   * ------------------------------------------------------------------ */
  var RE_FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
  var RE_HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
  var RE_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  var RE_QUOTE = /^\s{0,3}>\s?/;
  var RE_LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  var RE_TABLE_DIVIDER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;

  function isBlockStart(line) {
    return (
      RE_FENCE.test(line) ||
      RE_HR.test(line) ||
      RE_HEADING.test(line) ||
      RE_QUOTE.test(line) ||
      RE_LIST_ITEM.test(line)
    );
  }

  function isTableStart(lines, i) {
    return (
      i + 1 < lines.length &&
      lines[i].indexOf('|') !== -1 &&
      RE_TABLE_DIVIDER.test(lines[i + 1]) &&
      lines[i].trim() !== ''
    );
  }

  function splitRow(line) {
    var s = line.trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
    return s.split('|').map(function (c) {
      return c.trim();
    });
  }

  function renderTable(lines, start) {
    var header = splitRow(lines[start]);
    var aligns = splitRow(lines[start + 1]).map(function (c) {
      var left = c.charAt(0) === ':';
      var right = c.charAt(c.length - 1) === ':';
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });

    var html = '<table><thead><tr>';
    header.forEach(function (cell, idx) {
      var a = aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
      html += '<th' + a + '>' + renderInline(cell) + '</th>';
    });
    html += '</tr></thead><tbody>';

    var i = start + 2;
    while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
      var cells = splitRow(lines[i]);
      html += '<tr>';
      for (var c = 0; c < header.length; c++) {
        var a2 = aligns[c] ? ' style="text-align:' + aligns[c] + '"' : '';
        html += '<td' + a2 + '>' + renderInline(cells[c] || '') + '</td>';
      }
      html += '</tr>';
      i++;
    }
    html += '</tbody></table>';
    return { html: html, next: i };
  }

  // 收集列表项，支持缩进嵌套与懒惰续行
  function collectListItems(lines, start) {
    var items = [];
    var i = start;
    while (i < lines.length) {
      var line = lines[i];
      var m = line.match(RE_LIST_ITEM);
      if (m) {
        items.push({
          indent: m[1].replace(/\t/g, '  ').length,
          ordered: /^\d/.test(m[2]),
          text: m[3],
        });
        i++;
        continue;
      }
      // 空行之后若仍是列表项，继续收集
      if (!line.trim()) {
        if (i + 1 < lines.length && RE_LIST_ITEM.test(lines[i + 1])) {
          i++;
          continue;
        }
        break;
      }
      // 缩进的续行，归属上一项
      if (items.length && /^\s{2,}\S/.test(line)) {
        items[items.length - 1].text += '\n' + line.trim();
        i++;
        continue;
      }
      break;
    }
    return { items: items, next: i };
  }

  function renderListItems(items, start, indent) {
    var ordered = items[start].ordered;
    var tag = ordered ? 'ol' : 'ul';
    var html = '<' + tag + '>';
    var i = start;

    while (i < items.length && items[i].indent >= indent) {
      if (items[i].indent > indent) break;

      var item = items[i];
      var inner = '';
      i++;

      // 更深缩进 => 子列表
      if (i < items.length && items[i].indent > indent) {
        var sub = renderListItems(items, i, items[i].indent);
        inner = sub.html;
        i = sub.next;
      }

      var task = item.text.match(/^\[([ xX])\]\s+([\s\S]*)$/);
      if (task) {
        var checked = task[1].toLowerCase() === 'x' ? ' checked' : '';
        html +=
          '<li class="task-item"><input type="checkbox" disabled' +
          checked +
          '><span>' +
          renderInline(task[2]) +
          '</span>' +
          inner +
          '</li>';
      } else {
        html += '<li>' + renderInline(item.text) + inner + '</li>';
      }
    }

    html += '</' + tag + '>';
    return { html: html, next: i };
  }

  function render(markdown) {
    var lines = String(markdown == null ? '' : markdown)
      .replace(/\r\n?/g, '\n')
      .split('\n');
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      // 代码块
      var fence = line.match(RE_FENCE);
      if (fence) {
        var marker = fence[1].charAt(0);
        var lang = fence[2];
        var buf = [];
        i++;
        var RE_CLOSE = new RegExp('^\\s{0,3}' + marker + '{3,}\\s*$');
        while (i < lines.length && !RE_CLOSE.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        i++; // 跳过结束围栏
        out.push(
          '<pre><code' +
            (lang ? ' class="language-' + escapeHtml(lang) + '"' : '') +
            '>' +
            escapeHtml(buf.join('\n')) +
            '</code></pre>',
        );
        continue;
      }

      // 分割线
      if (RE_HR.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 标题
      var heading = line.match(RE_HEADING);
      if (heading) {
        var level = heading[1].length;
        out.push('<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>');
        i++;
        continue;
      }

      // 引用
      if (RE_QUOTE.test(line)) {
        var quoted = [];
        while (i < lines.length && RE_QUOTE.test(lines[i])) {
          quoted.push(lines[i].replace(RE_QUOTE, ''));
          i++;
        }
        out.push('<blockquote>' + render(quoted.join('\n')) + '</blockquote>');
        continue;
      }

      // 表格
      if (isTableStart(lines, i)) {
        var table = renderTable(lines, i);
        out.push(table.html);
        i = table.next;
        continue;
      }

      // 列表
      if (RE_LIST_ITEM.test(line)) {
        var collected = collectListItems(lines, i);
        if (collected.items.length) {
          var list = renderListItems(collected.items, 0, collected.items[0].indent);
          out.push(list.html);
        }
        i = collected.next;
        continue;
      }

      // 段落
      var para = [];
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && !isTableStart(lines, i)) {
        para.push(lines[i]);
        i++;
      }
      if (para.length) {
        out.push('<p>' + renderInline(para.join('\n')) + '</p>');
      }
    }

    return out.join('\n');
  }

  global.MarkdownLite = { render: render, escapeHtml: escapeHtml };
})(window);

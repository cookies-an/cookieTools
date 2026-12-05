/**
 * layout.js —— 思维导图布局（tidy tree）
 *
 * 四种结构：
 *   right    —— 逻辑图 / 树状图，向右展开
 *   left     —— 向左展开
 *   down     —— 组织结构图，向下展开
 *   balanced —— 脑图，中心主题居中，分支左右分布
 *
 * 只做几何计算，不碰 DOM：节点宽高由外部 measure 提供，因此可以在 Node 里单测。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.XmindLayout = api;
})(typeof window !== 'undefined' ? window : global, function () {
  'use strict';

  var DEFAULT_GAP_Y = function (depth) {
    return depth <= 1 ? 18 : 10;
  };
  var DEFAULT_GAP_X = function (depth) {
    return depth === 0 ? 64 : 44;
  };

  /**
   * @param {Object} root 根主题（children 里是子主题，collapsed 表示折叠）
   * @param {Object} options
   * @param {(topic: Object, depth: number) => {w: number, h: number}} options.measure
   * @param {(depth: number) => number} [options.gapY]
   * @param {(depth: number) => number} [options.gapX]
   * @param {'balanced'|'right'|'left'|'down'} [options.structure]
   */
  function layout(root, options) {
    var opts = options || {};
    var measure = opts.measure;
    if (typeof measure !== 'function') throw new Error('layout 需要 measure 函数');
    var gapY = opts.gapY || DEFAULT_GAP_Y;
    var gapX = opts.gapX || DEFAULT_GAP_X;
    var structure = opts.structure || 'balanced';
    var vertical = structure === 'down';
    var mirrorAll = structure === 'left';

    var nodes = [];
    var sizes = new Map();
    var rowIndex = 0;

    function childrenOf(topic) {
      return topic.collapsed ? [] : topic.children || [];
    }

    /** 后序遍历：算出每棵子树在「横轴」方向占用的空间 */
    function measureTree(topic, depth) {
      var box = measure(topic, depth);
      var m = {
        main: vertical ? box.h : box.w,
        cross: vertical ? box.w : box.h,
        w: box.w,
        h: box.h,
      };
      var kids = childrenOf(topic);
      var total = 0;
      for (var i = 0; i < kids.length; i++) {
        var km = measureTree(kids[i], depth + 1);
        total += km.sub;
        if (i < kids.length - 1) total += gapY(depth + 1);
      }
      m.total = total;
      m.sub = Math.max(m.cross, total);
      sizes.set(topic, m);
      return m;
    }

    function makeNode(topic, depth, mainPos, crossCenter, parent, colorIndex, side) {
      var m = sizes.get(topic);
      var node = {
        topic: topic,
        depth: depth,
        parent: parent,
        mainPos: mainPos,
        mainSize: m.main,
        crossPos: crossCenter - m.cross / 2,
        crossSize: m.cross,
        side: side,
        colorIndex: colorIndex,
        collapsed: !!topic.collapsed,
        hiddenChildren: topic.collapsed ? (topic.children || []).length : 0,
        index: rowIndex++,
        // 最终坐标，finish() 里填充
        x: 0,
        y: 0,
        w: 0,
        h: 0,
      };
      nodes.push(node);
      return node;
    }

    /** 沿主轴摆放一棵子树（不含平衡脑图的左右分组） */
    function place(topic, depth, mainPos, crossCenter, parent, colorIndex, side) {
      var node = makeNode(topic, depth, mainPos, crossCenter, parent, colorIndex, side);
      var m = sizes.get(topic);
      var kids = childrenOf(topic);
      if (!kids.length) return node;

      var cross = crossCenter - m.total / 2;
      var childMain = mainPos + m.main + gapX(depth);
      for (var i = 0; i < kids.length; i++) {
        var kid = kids[i];
        var km = sizes.get(kid);
        var ci = depth === 0 ? i : colorIndex;
        place(kid, depth + 1, childMain, cross + km.sub / 2, node, ci, side);
        cross += km.sub + gapY(depth + 1);
      }
      return node;
    }

    var rootNode = null;

    if (structure === 'balanced') {
      // 根节点居中，子节点按顺序前一半在右、后一半在左
      var rootBox = measure(root, 0);
      var rootM = {
        main: rootBox.w,
        cross: rootBox.h,
        w: rootBox.w,
        h: rootBox.h,
        total: 0,
        sub: rootBox.h,
      };
      sizes.set(root, rootM);
      var rootKids = childrenOf(root);
      var each = [];
      for (var k = 0; k < rootKids.length; k++) each.push(measureTree(rootKids[k], 1));

      rootNode = makeNode(root, 0, 0, 0, null, -1, 1);

      var rightCount = Math.ceil(rootKids.length / 2);
      var groups = [
        { start: 0, end: rightCount, side: 1 },
        { start: rightCount, end: rootKids.length, side: -1 },
      ];

      groups.forEach(function (group) {
        if (group.start >= group.end) return;
        var total = 0;
        for (var i = group.start; i < group.end; i++) {
          total += each[i].sub;
          if (i < group.end - 1) total += gapY(1);
        }
        var cross = -total / 2;
        var mainPos = rootM.main + gapX(0);
        for (var j = group.start; j < group.end; j++) {
          var kid = rootKids[j];
          place(kid, 1, mainPos, cross + each[j].sub / 2, rootNode, j, group.side);
          cross += each[j].sub + gapY(1);
        }
      });
    } else {
      measureTree(root, 0);
      var side = mirrorAll ? -1 : 1;
      rootNode = place(root, 0, 0, 0, null, -1, side);
    }

    /* 把 (main, cross) 映射成 SVG 的 (x, y) */
    nodes.forEach(function (n) {
      if (vertical) {
        n.x = n.crossPos;
        n.y = n.mainPos;
        n.w = n.crossSize;
        n.h = n.mainSize;
      } else if (n.side === -1) {
        n.x = -n.mainPos - n.mainSize;
        n.y = n.crossPos;
        n.w = n.mainSize;
        n.h = n.crossSize;
      } else {
        n.x = n.mainPos;
        n.y = n.crossPos;
        n.w = n.mainSize;
        n.h = n.crossSize;
      }
    });

    /* 连线：从父节点边缘到子节点边缘的平滑曲线 */
    var edges = [];
    nodes.forEach(function (node) {
      if (!node.parent) return;
      var p = node.parent;
      var fromX, fromY, toX, toY, c1x, c1y, c2x, c2y;
      if (vertical) {
        fromX = p.x + p.w / 2;
        fromY = p.y + p.h;
        toX = node.x + node.w / 2;
        toY = node.y;
        var midY = (fromY + toY) / 2;
        c1x = fromX;
        c1y = midY;
        c2x = toX;
        c2y = midY;
      } else {
        var toRight = node.x + node.w / 2 >= p.x + p.w / 2;
        fromX = toRight ? p.x + p.w : p.x;
        fromY = p.y + p.h / 2;
        toX = toRight ? node.x : node.x + node.w;
        toY = node.y + node.h / 2;
        var midX = (fromX + toX) / 2;
        c1x = midX;
        c1y = fromY;
        c2x = midX;
        c2y = toY;
      }
      edges.push({
        from: p.index,
        to: node.index,
        kind: vertical ? 'elbow' : 'curve',
        x1: fromX,
        y1: fromY,
        c1x: c1x,
        c1y: c1y,
        c2x: c2x,
        c2y: c2y,
        x2: toX,
        y2: toY,
        depth: node.depth,
        colorIndex: node.colorIndex,
      });
    });

    /* 内容边界 */
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    nodes.forEach(function (n) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    });
    if (!nodes.length) {
      minX = minY = 0;
      maxX = maxY = 0;
    }

    return {
      nodes: nodes,
      edges: edges,
      root: rootNode,
      structure: structure,
      bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    };
  }

  return { layout: layout };
});

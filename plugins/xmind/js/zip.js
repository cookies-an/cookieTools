/**
 * zip.js —— 最小 ZIP 读取器
 *
 * .xmind 本质上是一个 ZIP 包（里面装着 content.json / content.xml 等）。
 * 这里只做「读中央目录 + 按需解压单个条目」，不写文件、不联网、不落地临时文件。
 *
 * 解压算法由调用方注入（本地运行时用 zlib，普通浏览器用 DecompressionStream）。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.XmindZip = api;
})(typeof window !== 'undefined' ? window : global, function () {
  'use strict';

  var SIG_LOCAL = 0x04034b50;
  var SIG_CENTRAL = 0x02014b50;
  var SIG_EOCD = 0x06054b50;
  var SIG_EOCD64 = 0x06064b50;
  var SIG_EOCD64_LOCATOR = 0x07064b50;

  var MAX_ENTRIES = 4096; // 条目数上限，避免畸形包把内存撑爆
  var MAX_ENTRY_BYTES = 64 * 1024 * 1024; // 单个条目解压上限
  var MAX_TOTAL_BYTES = 256 * 1024 * 1024; // 全部条目解压上限

  /* ---------------- 基础读取 ---------------- */

  function need(view, offset, length) {
    if (offset < 0 || offset + length > view.byteLength) {
      throw new Error('ZIP 结构不完整（越界读取）');
    }
  }

  function readU64(view, offset) {
    need(view, offset, 8);
    var lo = view.getUint32(offset, true);
    var hi = view.getUint32(offset + 4, true);
    return hi * 0x100000000 + lo;
  }

  var CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC_TABLE[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ -1) >>> 0;
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      try {
        return new TextDecoder('utf-8').decode(bytes);
      } catch (e) {
        /* 退回到逐字节解码 */
      }
    }
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  /* ---------------- 中央目录 ---------------- */

  function findEocd(view) {
    var len = view.byteLength;
    var floor = Math.max(0, len - 65535 - 22);
    for (var off = len - 22; off >= floor; off--) {
      if (view.getUint32(off, true) === SIG_EOCD) return off;
    }
    return -1;
  }

  function readZip64End(view, eocdOffset) {
    // EOCD 之前紧挨着 Zip64 locator（可选）
    var locator = eocdOffset - 20;
    if (locator < 0 || view.getUint32(locator, true) !== SIG_EOCD64_LOCATOR) return null;
    var eocd64 = readU64(view, locator + 8);
    need(view, eocd64, 56);
    if (view.getUint32(eocd64, true) !== SIG_EOCD64) return null;
    return {
      count: readU64(view, eocd64 + 32),
      offset: readU64(view, eocd64 + 48),
    };
  }

  function readExtraZip64(extra, wanted) {
    // 在 extra field 里找 0x0001（Zip64），按需取 uncompressed / compressed / offset
    var p = 0;
    var found = {};
    while (p + 4 <= extra.length) {
      var id = extra[p] | (extra[p + 1] << 8);
      var size = extra[p + 2] | (extra[p + 3] << 8);
      var start = p + 4;
      if (start + size > extra.length) break;
      if (id === 0x0001) {
        var q = start;
        if (wanted.uncomp && q + 8 <= start + size) {
          found.uncomp = readU64FromBytes(extra, q);
          q += 8;
        }
        if (wanted.comp && q + 8 <= start + size) {
          found.comp = readU64FromBytes(extra, q);
          q += 8;
        }
        if (wanted.offset && q + 8 <= start + size) {
          found.offset = readU64FromBytes(extra, q);
          q += 8;
        }
        break;
      }
      p = start + size;
    }
    return found;
  }

  function readU64FromBytes(bytes, offset) {
    var lo = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24);
    var hi =
      bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24);
    return (hi >>> 0) * 0x100000000 + (lo >>> 0);
  }

  /**
   * 打开一个 ZIP
   * @param {ArrayBuffer|Uint8Array} input
   * @param {(bytes: Uint8Array, maxOutputLength: number) => Promise<Uint8Array>} inflateRaw
   * @returns {Promise<ZipArchive>}
   */
  async function open(input, inflateRaw) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (!bytes.length) throw new Error('文件是空的');
    if (typeof inflateRaw !== 'function') throw new Error('缺少解压实现');

    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = findEocd(view);
    if (eocd < 0) throw new Error('不是有效的 ZIP 文件（找不到中央目录）');

    var count = view.getUint16(eocd + 10, true);
    var cdOffset = view.getUint32(eocd + 16, true);
    var cdSize = view.getUint32(eocd + 12, true);

    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      var z64 = readZip64End(view, eocd);
      if (z64) {
        count = z64.count;
        cdOffset = z64.offset;
      }
    }

    if (count > MAX_ENTRIES) throw new Error('ZIP 条目过多（' + count + '），疑似异常文件');

    var entries = [];
    var offset = cdOffset;
    for (var i = 0; i < count; i++) {
      need(view, offset, 46);
      if (view.getUint32(offset, true) !== SIG_CENTRAL) {
        throw new Error('中央目录损坏（第 ' + (i + 1) + ' 项）');
      }

      var flags = view.getUint16(offset + 8, true);
      var method = view.getUint16(offset + 10, true);
      var crc = view.getUint32(offset + 16, true);
      var compSize = view.getUint32(offset + 20, true);
      var uncompSize = view.getUint32(offset + 24, true);
      var nameLen = view.getUint16(offset + 28, true);
      var extraLen = view.getUint16(offset + 30, true);
      var commentLen = view.getUint16(offset + 32, true);
      var localOffset = view.getUint32(offset + 42, true);

      need(view, offset + 46, nameLen + extraLen);
      var name = decodeUtf8(bytes.subarray(offset + 46, offset + 46 + nameLen));
      var extra = bytes.subarray(offset + 46 + nameLen, offset + 46 + nameLen + extraLen);

      if (uncompSize === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
        var z = readExtraZip64(extra, {
          uncomp: uncompSize === 0xffffffff,
          comp: compSize === 0xffffffff,
          offset: localOffset === 0xffffffff,
        });
        if (z.uncomp !== undefined) uncompSize = z.uncomp;
        if (z.comp !== undefined) compSize = z.comp;
        if (z.offset !== undefined) localOffset = z.offset;
      }

      entries.push({
        name: name,
        flags: flags,
        method: method,
        crc: crc,
        compSize: compSize,
        uncompSize: uncompSize,
        offset: localOffset,
        isDir: name.charAt(name.length - 1) === '/',
      });

      offset += 46 + nameLen + extraLen + commentLen;
    }

    var totalOut = 0;
    var byName = {};
    entries.forEach(function (e) {
      if (!e.isDir && !byName[e.name]) byName[e.name] = e;
    });

    /** 解压单个条目 */
    async function readEntry(entry) {
      if (entry.isDir) return new Uint8Array(0);
      if (entry.flags & 0x1) throw new Error('不支持加密的 ZIP 条目：' + entry.name);
      if (entry.uncompSize > MAX_ENTRY_BYTES) {
        throw new Error('条目过大：' + entry.name + '（' + entry.uncompSize + ' 字节）');
      }

      need(view, entry.offset, 30);
      if (view.getUint32(entry.offset, true) !== SIG_LOCAL) {
        throw new Error('本地文件头损坏：' + entry.name);
      }
      var nameLen = view.getUint16(entry.offset + 26, true);
      var extraLen = view.getUint16(entry.offset + 28, true);
      var start = entry.offset + 30 + nameLen + extraLen;
      need(view, start, entry.compSize);

      var raw = bytes.subarray(start, start + entry.compSize);
      var out;
      if (entry.method === 0) {
        out = raw.slice();
      } else if (entry.method === 8) {
        out = await inflateRaw(raw, MAX_ENTRY_BYTES);
        out = out instanceof Uint8Array ? out : new Uint8Array(out);
      } else {
        throw new Error('不支持的压缩方式（method=' + entry.method + '）：' + entry.name);
      }

      if (entry.uncompSize && out.length !== entry.uncompSize) {
        throw new Error('解压长度不符：' + entry.name);
      }
      if (crc32(out) !== entry.crc) {
        throw new Error('数据校验失败（CRC 不匹配）：' + entry.name);
      }

      totalOut += out.length;
      if (totalOut > MAX_TOTAL_BYTES) throw new Error('解压总量超过上限，已中止');
      return out;
    }

    return {
      names: function () {
        return entries
          .filter(function (e) {
            return !e.isDir;
          })
          .map(function (e) {
            return e.name;
          });
      },
      has: function (name) {
        return !!byName[name];
      },
      /** 条目大小（未解压前即可判断，可用于跳过超大资源） */
      sizeOf: function (name) {
        return byName[name] ? byName[name].uncompSize : -1;
      },
      read: async function (name) {
        var entry = byName[name];
        if (!entry) return null;
        return readEntry(entry);
      },
      readText: async function (name) {
        var data = await this.read(name);
        return data === null ? null : decodeUtf8(data);
      },
    };
  }

  return { open: open, crc32: crc32 };
});

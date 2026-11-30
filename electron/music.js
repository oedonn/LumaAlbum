'use strict';

/**
 * 本地音乐 · 主进程
 * 负责：音乐目录扫描、标签解析（ID3v2 / FLAC / M4A / Ogg）、封面提取与缓存、歌词识别
 * 只处理本地文件，不接入任何在线音乐平台。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

/* Chromium 自带解码器能直接播的格式 */
const PLAY_EXT = new Set(['mp3', 'flac', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus']);
/* 能收录、但需要确认能否播放的格式 */
const AUDIO_EXT = new Set([...PLAY_EXT, 'wma', 'ape', 'aiff', 'aif', 'wv', 'mid', 'midi', 'mka', 'alac']);

const COVER_NAMES = ['cover', 'folder', 'front', 'album', 'albumart', 'artwork', '封面'];
const COVER_EXT = ['.jpg', '.jpeg', '.png', '.webp'];
const LRC_MAX = 512 * 1024;
const HEAD_CAP = 8 * 1024 * 1024;

let ctx = null;
let SETTINGS_FILE = '';
let CACHE_FILE = '';
let ART_DIR = '';
let LRC_DIR = '';

const dirCache = new Map();

/* ───────────────────────────── 文本工具 ───────────────────────────── */

function clean(s) {
  return String(s == null ? '' : s).replace(/\u0000/g, '').trim();
}

/* 中文老文件大量用 GBK 写 ID3v1，latin1 读出来是乱码，这里兜一层 */
const GBK = (() => { try { return new TextDecoder('gbk'); } catch { return null; } })();
function legacyText(buf) {
  const s = clean(buf.toString('latin1'));
  if (!/[^\x00-\x7f]/.test(s) || /[\u4e00-\u9fff]/.test(s) || !GBK) return s;
  const g = clean(GBK.decode(buf));
  return /[\u4e00-\u9fff]/.test(g) ? g : s;
}

function swap16(buf) {
  const b = Buffer.from(buf);
  if (b.length % 2) return b.subarray(0, b.length - 1).swap16();
  return b.swap16();
}

function decodeStr(buf, enc) {
  if (!buf || !buf.length) return '';
  if (enc === 0) return clean(buf.toString('latin1'));
  if (enc === 1) {
    if (buf[0] === 0xff && buf[1] === 0xfe) {
      const b = buf.subarray(2);
      return clean(b.subarray(0, b.length - (b.length % 2)).toString('utf16le'));
    }
    if (buf[0] === 0xfe && buf[1] === 0xff) return clean(swap16(buf.subarray(2)).toString('utf16le'));
    return clean(swap16(buf).toString('utf16le'));
  }
  if (enc === 2) return clean(swap16(buf).toString('utf16le'));
  return clean(buf.toString('utf8'));
}

/* 读一个以 \0 结尾的字符串，返回 [文本, 之后的偏移]（偏移相对原 buffer 起点） */
function readTerm(buf, start, enc, base = 0) {
  const wide = enc === 1 || enc === 2;
  for (let i = start; i + (wide ? 1 : 0) < buf.length; i += wide ? 2 : 1) {
    if (wide) {
      if (buf[i] === 0 && buf[i + 1] === 0) {
        return [decodeStr(buf.subarray(start, i), enc), i + 2 - base];
      }
    } else if (buf[i] === 0) {
      return [decodeStr(buf.subarray(start, i), enc), i + 1 - base];
    }
  }
  return [decodeStr(buf.subarray(start), enc), buf.length - base];
}

function syncsafe(b, o) {
  return (b[o] & 0x7f) * 0x200000 + (b[o + 1] & 0x7f) * 0x4000 + (b[o + 2] & 0x7f) * 0x80 + (b[o + 3] & 0x7f);
}

function deUnsync(b) {
  const out = Buffer.allocUnsafe(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

/* ───────────────────────────── ID3v2 ───────────────────────────── */

const ID3_FIELDS = {
  TIT2: 'title', TPE1: 'artist', TPE2: 'albumArtist', TALB: 'album', TRCK: 'track',
  TPOS: 'disc', TYER: 'year', TDRC: 'year', TCON: 'genre', TCOM: 'composer', TBPM: 'bpm'
};

function parsePicturePayload(data, base) {
  const enc = data[0];
  let p = 1;
  let mime = '';
  while (p < data.length && data[p] !== 0) mime += String.fromCharCode(data[p++]);
  p++;
  p++; // picture type
  const t = readTerm(data, p, enc, base);
  p = t[1];
  let buf = data.subarray(p);
  if (!buf.length) return null;
  return { mime: mime || 'image/jpeg', buf: Buffer.from(buf) };
}

function parseId3(body) {
  const out = {};
  if (body.length < 10 || body.toString('latin1', 0, 3) !== 'ID3') return out;
  const ver = body[3];
  const flags = body[5];
  let off = 10;
  const total = 10 + syncsafe(body, 6);
  const end = Math.min(total, body.length);
  if (flags & 0x40) {
    if (ver === 4) off += syncsafe(body, off);
    else off += body.readUInt32BE(off) + 4;
  }
  while (off + 10 <= end) {
    const id = body.toString('latin1', off, off + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = ver === 4 ? syncsafe(body, off + 4) : body.readUInt32BE(off + 4);
    const fflags = body.readUInt16BE(off + 8);
    const begin = off + 10;
    const stop = Math.min(begin + size, end);
    off = begin + size;
    if (size <= 0 || stop <= begin) break;
    let data = body.subarray(begin, stop);
    if (fflags & 0x0002) data = deUnsync(data);
    if (data.length > 1 && (fflags & 0x0001)) data = data.subarray(1); // 只处理无压缩帧
    try {
      if (id === 'APIC') {
        if (!out.art) {
          const pic = parsePicturePayload(data, 0);
          if (pic) out.art = pic;
        }
      } else if (id === 'USLT') {
        const enc = data[0];
        const t = readTerm(data, 4, enc, 0);
        out.lyrics = t[0];
      } else if (id === 'TXXX') {
        const enc = data[0];
        const d = readTerm(data, 1, enc, 0);
        const v = readTerm(data, d[1], enc, 0);
        const key = String(d[0] || '').toLowerCase();
        if (v[0] && (key === 'lyrics' || key === 'unsyncedlyrics' || key === 'unsynced lyrics')) out.lyrics = v[0];
      } else if (ID3_FIELDS[id]) {
        const enc = data[0];
        const v = decodeStr(data.subarray(1), enc);
        if (v) out[ID3_FIELDS[id]] = v;
      }
    } catch { /* 单帧损坏不影响整体 */ }
  }
  return out;
}

/* ID3v1 兜底（老 MP3） */
function parseId3v1(tail) {
  const out = {};
  if (tail.length < 128) return out;
  const b = tail.subarray(tail.length - 128);
  if (b.toString('latin1', 0, 3) !== 'TAG') return out;
  const f = (from, len) => legacyText(b.subarray(from, from + len));
  if (f(3, 30)) out.title = f(3, 30);
  if (f(33, 30)) out.artist = f(33, 30);
  if (f(63, 30)) out.album = f(63, 30);
  if (f(93, 4)) out.year = f(93, 4);
  return out;
}

/* ───────────────────────────── FLAC / Ogg ───────────────────────────── */

function parseVorbisComments(buf, start) {
  const out = {};
  let p = start;
  try {
    const vlen = buf.readUInt32LE(p); p += 4 + vlen;
    const count = buf.readUInt32LE(p); p += 4;
    for (let i = 0; i < count && p + 4 <= buf.length; i++) {
      const len = buf.readUInt32LE(p); p += 4;
      if (len < 0 || p + len > buf.length) break;
      const kv = buf.toString('utf8', p, p + len);
      p += len;
      const eq = kv.indexOf('=');
      if (eq < 0) continue;
      const k = kv.slice(0, eq).toUpperCase();
      const v = clean(kv.slice(eq + 1));
      if (!v) continue;
      if (k === 'TITLE') out.title = v;
      else if (k === 'ARTIST') out.artist = v;
      else if (k === 'ALBUM') out.album = v;
      else if (k === 'ALBUMARTIST') out.albumArtist = v;
      else if (k === 'TRACKNUMBER') out.track = v;
      else if (k === 'DISCNUMBER') out.disc = v;
      else if (k === 'DATE' || k === 'YEAR') out.year = out.year || v;
      else if (k === 'GENRE') out.genre = v;
      else if (k === 'LYRICS' || k === 'UNSYNCEDLYRICS') out.lyrics = v;
    }
  } catch { /* 忽略 */ }
  return out;
}

function readFlac(head, stat) {
  const out = {};
  if (head.toString('latin1', 0, 4) !== 'fLaC') return out;
  let p = 4;
  while (p + 4 <= head.length) {
    const h = head[p];
    const last = h & 0x80;
    const type = h & 0x7f;
    const len = (head[p + 1] << 16) | (head[p + 2] << 8) | head[p + 3];
    const body = head.subarray(p + 4, p + 4 + len);
    p += 4 + len;
    if (type === 0 && body.length >= 18) {
      const rate = (body[10] << 12) | (body[11] << 4) | (body[12] >> 4);
      const total = (body[13] & 0x0f) * 4294967296 + body.readUInt32BE(14);
      if (rate > 0 && total > 0) out.duration = total / rate;
    } else if (type === 4) {
      Object.assign(out, parseVorbisComments(body, 0));
    } else if (type === 6) {
      let q = 0;
      q += 4; // picture type
      const mlen = body.readUInt32BE(q); q += 4;
      const mime = clean(body.toString('latin1', q, q + mlen)); q += mlen;
      const dlen = body.readUInt32BE(q); q += 4 + dlen;
      q += 16; // w h depth colors
      const plen = body.readUInt32BE(q); q += 4;
      if (!out.art && plen > 0 && q + plen <= body.length) {
        out.art = { mime: mime || 'image/jpeg', buf: Buffer.from(body.subarray(q, q + plen)) };
      }
      if (out.art) break;
    }
    if (last) break;
  }
  return out;
}

function readOgg(head, tail) {
  const out = {};
  const i = head.indexOf('OpusHead', 0, 'latin1');
  const v = i >= 0 ? -1 : head.indexOf(Buffer.from([0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]));
  let rate = 0;
  if (v >= 0) {
    try {
      rate = head.readUInt32LE(v + 12);
      const tag = head.indexOf(Buffer.from([0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]));
      if (tag >= 0) Object.assign(out, parseVorbisComments(head, tag + 7));
    } catch { /* 忽略 */ }
  } else if (i >= 0) {
    rate = 48000;
    const tag = head.indexOf('OpusTags', 0, 'latin1');
    if (tag >= 0) Object.assign(out, parseVorbisComments(head, tag + 8));
  }
  if (rate > 0 && tail && tail.length > 32) {
    const last = tail.lastIndexOf('OggS', undefined, 'latin1');
    if (last >= 0 && last + 14 <= tail.length) {
      const gran = Number(tail.readBigUInt64LE(last + 6));
      if (gran > 0) out.duration = gran / rate;
    }
  }
  return out;
}

/* ───────────────────────────── MP4 / M4A ───────────────────────────── */

function atomList(buf, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(p + 8)); head = 16; }
    if (size === 0) size = end - p;
    if (size < head || p + size > end) break;
    out.push({ type, start: p + head, end: p + size, bodyStart: p });
    p += size;
  }
  return out;
}

function readM4a(buf) {
  const out = {};
  let moov = null;
  for (const a of atomList(buf, 0, buf.length)) {
    if (a.type === 'moov') moov = a;
    if (a.type === 'mvhd' && !out.duration) {
      const v = buf[a.start];
      const ts = v === 1 ? buf.readUInt32BE(a.start + 20) : buf.readUInt32BE(a.start + 12);
      const du = v === 1 ? Number(buf.readBigUInt64BE(a.start + 24)) : buf.readUInt32BE(a.start + 16);
      if (ts > 0 && du > 0) out.duration = du / ts;
    }
  }
  if (!moov) return out;
  const moovKids = atomList(buf, moov.start, moov.end);
  for (const mvhd of moovKids) {
    if (mvhd.type === 'mvhd' && !out.duration) {
      const v = buf[mvhd.start];
      const ts = v === 1 ? buf.readUInt32BE(mvhd.start + 20) : buf.readUInt32BE(mvhd.start + 12);
      const du = v === 1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
      if (ts > 0 && du > 0) out.duration = du / ts;
    }
  }
  const udta = moovKids.find((x) => x.type === 'udta');
  if (!udta) return out;
  const meta = atomList(buf, udta.start, udta.end).find((x) => x.type === 'meta');
  if (!meta) return out;
  const ilst = atomList(buf, meta.start + 4, meta.end).find((x) => x.type === 'ilst');
  if (!ilst) return out;
  const map = { '\u00a9nam': 'title', '\u00a9ART': 'artist', '\u00a9alb': 'album', '\u00a9day': 'year', 'aART': 'albumArtist', '\u00a9lyr': 'lyrics', '\u00a9wrt': 'composer' };
  for (const item of atomList(buf, ilst.start, ilst.end)) {
    const field = map[item.type];
    if (!field) continue;
    const data = atomList(buf, item.start, item.end).find((x) => x.type === 'data');
    if (!data) continue;
    const kind = buf.readUInt32BE(data.start) & 0x00ffffff;
    const payload = buf.subarray(data.start + 8, data.end);
    if (kind === 1) out[field] = clean(payload.toString('utf8'));
    else if (kind === 13 || kind === 14) {
      if (!out.art) out.art = { mime: kind === 14 ? 'image/png' : 'image/jpeg', buf: Buffer.from(payload) };
    }
  }
  return out;
}

/* ────────────────── MP3 / WAV 帧头 → 时长 ────────────────── */

const MP3_BITRATES = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const MP3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function mp3Info(head) {
  const out = {};
  let p = 0;
  if (head.toString('latin1', 0, 3) === 'ID3') p = 10 + syncsafe(head, 6);
  while (p + 4 < head.length && p < 200000) {
    if (head[p] !== 0xff || (head[p + 1] & 0xe0) !== 0xe0) { p++; continue; }
    const verBits = (head[p + 1] >> 3) & 3;
    const layer = (head[p + 1] >> 1) & 3;
    const brIdx = (head[p + 2] >> 4) & 15;
    const srIdx = (head[p + 2] >> 2) & 3;
    const rate = MP3_RATES[verBits] && MP3_RATES[verBits][srIdx];
    if (!rate || layer !== 1 || brIdx === 0 || brIdx === 15) { p++; continue; }
    out.sampleRate = rate;
    const side = verBits === 3 ? 32 : 17;
    const xing = head.indexOf('Xing', p + 4 + side, 'latin1');
    const info = xing >= 0 ? xing : head.indexOf('Info', p + 4 + side, 'latin1');
    if (info > 0) {
      const flags = head.readUInt32BE(info + 4);
      if (flags & 1) {
        const frames = head.readUInt32BE(info + 8);
        out.duration = (frames * 1152) / rate;
      }
      break;
    }
    const vbri = head.indexOf('VBRI', p + 36, 'latin1');
    if (vbri > 0) {
      const frames = head.readUInt32BE(vbri + 14);
      out.duration = (frames * 1152) / rate;
      break;
    }
    break;
  }
  return out;
}

function wavInfo(head) {
  const out = {};
  if (head.toString('latin1', 0, 4) !== 'RIFF') return out;
  let p = 12;
  let rate = 0;
  let byteRate = 0;
  let bytes = 0;
  while (p + 8 <= head.length) {
    const id = head.toString('latin1', p, p + 4);
    const len = head.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      rate = head.readUInt32LE(p + 12);
      byteRate = head.readUInt32LE(p + 16);
    } else if (id === 'data') {
      bytes = len;
      break;
    }
    p += 8 + len + (len % 2);
  }
  if (bytes > 0 && (byteRate > 0 || rate > 0)) out.duration = bytes / (byteRate || rate * 4);
  return out;
}

/* ───────────────────────────── 单文件解析 ───────────────────────────── */

function readHeadFile(file, cap) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const size = Math.min(stat.size, cap || HEAD_CAP);
    const buf = Buffer.allocUnsafe(size);
    fs.readSync(fd, buf, 0, size, 0);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

function readTailFile(file, cap) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const size = Math.min(stat.size, cap);
    const buf = Buffer.allocUnsafe(size);
    fs.readSync(fd, buf, 0, size, stat.size - size);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

function listDir(dir) {
  if (dirCache.has(dir)) return dirCache.get(dir);
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { list = []; }
  const files = list.filter((d) => d.isFile()).map((d) => d.name);
  const byLower = new Map(files.map((n) => [n.toLowerCase(), n]));
  const dirs = list.filter((d) => d.isDirectory()).map((d) => d.name);
  const out = { files, byLower, dirs };
  dirCache.set(dir, out);
  return out;
}

function findArtFile(dir) {
  const d = listDir(dir);
  for (const name of COVER_NAMES) {
    for (const ext of COVER_EXT) {
      const hit = d.byLower.get(name + ext);
      if (hit) return path.join(dir, hit);
    }
  }
  /* 只认 cover/folder/front 这类明确的专辑图；不能把同目录的任意照片当成歌封面 */
  return '';
}

function findLrc(dir, base, title) {
  const d = listDir(dir);
  const cands = [base + '.lrc'];
  if (title) cands.push(title + '.lrc');
  for (const c of cands) {
    const hit = d.byLower.get(c.toLowerCase());
    if (hit) return path.join(dir, hit);
  }
  if (d.dirs.some((x) => x.toLowerCase() === 'lyrics')) {
    const sub = path.join(dir, 'lyrics');
    const s = listDir(sub);
    for (const c of cands) {
      const hit = s.byLower.get(c.toLowerCase());
      if (hit) return path.join(sub, hit);
    }
  }
  return '';
}

function readLrcFile(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > LRC_MAX) return '';
    let buf = fs.readFileSync(file);
    if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
    let text = buf.toString('utf8');
    /* 老歌词常是 GBK，utf8 解出替换字符时再按 GBK 试一次 */
    if (text.indexOf('\uFFFD') >= 0) {
      try { text = new TextDecoder('gbk').decode(buf); } catch { /* 保持 utf8 结果 */ }
    }
    return text;
  } catch {
    return '';
  }
}

function saveArt(buf, mime) {
  try {
    if (!buf || !buf.length || buf.length > 12 * 1024 * 1024) return '';
    const ext = /png/i.test(mime) ? '.png' : /webp/i.test(mime) ? '.webp' : '.jpg';
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
    const file = path.join(ART_DIR, hash + ext);
    if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
    return file;
  } catch {
    return '';
  }
}

/* 常见中文姓氏：用来判断「稻香-周杰伦」这种文件名哪一边更像歌手 */
const CN_SURNAMES = new Set('赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴郁胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍郤璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公'.split(''));

function stripCopySuffix(s) {
  return String(s == null ? '' : s)
    /* 下载站最常见的 (1) / （2） / [副本] / - 副本 */
    .replace(/\s*[\(（\[【]\s*(?:副本|copy|copy\s*\d+|\d{1,2})\s*[\)）\]】]\s*$/i, '')
    .replace(/\s*[-–—_]\s*副本(?:\s*\d+)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    /* 下载站还会把分隔符写成「+ +」「+ - +」，去掉边缘的杂符再做歌名/歌手拆分 */
    .replace(/^[\s+\-–—_·|]+/, '')
    .replace(/[\s+\-–—_·|]+$/, '')
    .trim();
}

function looksLikeArtist(s) {
  const x = stripCopySuffix(s);
  if (!x || /\s/.test(x)) return false;
  if (x.length < 2 || x.length > 5) return false;
  return CN_SURNAMES.has(x[0]);
}

/* 「稻香-周杰伦(1)」：没有标签时优先把像人名的另一边当歌手 */
function splitTrackName(base) {
  const s = stripCopySuffix(base);
  const m = /^(.{1,40}?)\s*[-–—_|]\s*(.{1,60})$/.exec(s);
  if (!m) return { title: s, artist: '', altTitle: '', altArtist: '' };
  const a = stripCopySuffix(m[1]);
  const b = stripCopySuffix(m[2]);
  if (!a || !b) return { title: s, artist: '', altTitle: '', altArtist: '' };
  let title = a;
  let artist = b;
  if (looksLikeArtist(b) && !looksLikeArtist(a)) {
    title = a;
    artist = b;
  } else if (looksLikeArtist(a) && !looksLikeArtist(b)) {
    title = b;
    artist = a;
  }
  return { title, artist, altTitle: artist, altArtist: title };
}

function probe(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const stat = fs.statSync(file);
  const base = path.basename(file, path.extname(file));
  const dir = path.dirname(file);
  let tags = {};
  try {
    const head = readHeadFile(file);
    if (ext === 'mp3') {
      tags = Object.assign(mp3Info(head), parseId3(head));
      if (!tags.title || !tags.artist) {
        try { tags = Object.assign(parseId3v1(readTailFile(file, 128)), tags); } catch { /* 忽略 */ }
      }
    } else if (ext === 'flac') {
      tags = readFlac(head, stat);
    } else if (ext === 'm4a' || ext === 'aac' || ext === 'alac') {
      tags = readM4a(readHeadFile(file, 32 * 1024 * 1024));
    } else if (ext === 'ogg' || ext === 'oga' || ext === 'opus') {
      tags = readOgg(head, readTailFile(file, 65536));
    } else if (ext === 'wav') {
      tags = wavInfo(head);
    }
  } catch { /* 标签失败仍然可以播放 */ }

  let art = '';
  if (tags.art) art = saveArt(tags.art.buf, tags.art.mime);
  if (!art) art = findArtFile(dir);

  /* 下载站/短视频常见「歌名-歌手.mp3」：标签缺失就从文件名拆，并同时保留反向组合给在线匹配打分 */
  let fnArtist = '';
  let fnTitle = '';
  let altTitle = '';
  let altArtist = '';
  if (!clean(tags.artist) || !clean(tags.title)) {
    const split = splitTrackName(base);
    fnArtist = split.artist;
    fnTitle = split.title;
    altTitle = split.altTitle;
    altArtist = split.altArtist;
  }

  const title = clean(tags.title) || fnTitle || stripCopySuffix(base) || base;
  let lyrics = null;
  const sidecar = findLrc(dir, base, title !== base ? title : '');
  if (sidecar) {
    const text = readLrcFile(sidecar);
    if (text) lyrics = { text, source: 'lrc' };
  }
  if (!lyrics && tags.lyrics) lyrics = { text: String(tags.lyrics), source: 'embed' };

  /* 文件夹命名像「艺人 - 专辑」且文件没标签时，拆成艺人 / 专辑，列表更好认 */
  let artistName = clean(tags.artist) || fnArtist;
  let albumName = clean(tags.album);
  const folderName = path.basename(dir) || '';
  if (!artistName && !albumName) {
    const split = /^(.{1,40}?)\s*[-–—_]\s*(.{1,80})$/.exec(folderName);
    if (split) { artistName = split[1].trim(); albumName = split[2].trim(); }
  }

  return {
    path: file,
    dir,
    name: path.basename(file),
    ext,
    size: stat.size,
    mtime: Math.round(stat.mtimeMs),
    title,
    artist: artistName || '未知艺术家',
    altTitle: altTitle || '',
    altArtist: altArtist || '',
    album: albumName || folderName || '未知专辑',
    albumArtist: clean(tags.albumArtist) || '',
    track: parseInt(tags.track, 10) || 0,
    disc: parseInt(tags.disc, 10) || 0,
    year: clean(tags.year).slice(0, 4),
    genre: clean(tags.genre) || '',
    duration: Number(tags.duration) > 0 ? Math.round(tags.duration * 10) / 10 : 0,
    art,
    lyrics,
    playable: PLAY_EXT.has(ext)
  };
}

/* ───────────────────────────── 目录扫描 ───────────────────────────── */

const SORT_COLL = new Intl.Collator('zh', { numeric: true });
const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', '.git', '__macosx']);

/* 让出一次事件循环：主进程被同步 IO 占住时窗口会整个卡住，扫描必须分片 */
function yieldLoop() { return new Promise((r) => setImmediate(r)); }

async function collect(root, out, depth, st) {
  if (depth > 12) return;
  let list = [];
  try { list = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
  for (const d of list) {
    const full = path.join(root, d.name);
    if (d.isDirectory()) {
      if (d.name.startsWith('.') || SKIP_DIRS.has(d.name.toLowerCase())) continue;
      await collect(full, out, depth + 1, st);
    } else if (d.isFile()) {
      const ext = path.extname(d.name).slice(1).toLowerCase();
      if (AUDIO_EXT.has(ext)) out.push(full);
    }
    if (++st.n % 40 === 0) await yieldLoop();
  }
}

function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function saveJson(file, data) {
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  } catch { /* 磁盘问题不阻断播放 */ }
}

let cacheData = null;
let cacheTimer = null;

/* 探测逻辑改了就换版本号，旧缓存整份作废（否则老条目会带着旧标题/旧字段混进来） */
const CACHE_VER = 4;

function getCache() {
  if (!cacheData) {
    const raw = loadJson(CACHE_FILE, {}) || {};
    cacheData = raw.v === CACHE_VER && raw.items ? raw.items : {};
  }
  return cacheData;
}

function flushCache() {
  clearTimeout(cacheTimer);
  saveJson(CACHE_FILE, { v: CACHE_VER, items: cacheData || {} });
}

function scheduleCache() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(flushCache, 1200);
}

async function scan(root) {
  const files = [];
  await collect(root, files, 0, { n: 0 });
  const cache = getCache();
  const tracks = [];
  let done = 0;
  for (const file of files) {
    if (++done % 30 === 0) await yieldLoop();
    let stat = null;
    try { stat = fs.statSync(file); } catch { continue; }
    const key = file;
    const old = cache[key];
    if (old && old.size === stat.size && old.mtime === Math.round(stat.mtimeMs)) {
      tracks.push(old);
      continue;
    }
    try {
      const t = probe(file);
      cache[key] = t;
      tracks.push(t);
    } catch { /* 坏文件跳过 */ }
  }
  /* 清掉已经不存在的缓存条目 */
  const alive = new Set(files);
  for (const k of Object.keys(cache)) if (!alive.has(k)) delete cache[k];
  scheduleCache();
  /* localeCompare 每次都新建 ICU 比较器，几千首排序能卡住主线程几百毫秒；复用一个 Collator */
  const coll = SORT_COLL;
  tracks.sort((a, b) => {
    if (a.dir !== b.dir) return coll.compare(a.dir, b.dir);
    if (a.disc !== b.disc) return a.disc - b.disc;
    if (a.track !== b.track) return a.track - b.track;
    return coll.compare(a.name, b.name);
  });
  return { root, tracks };
}

function defaultRoot(settings) {
  if (settings.root && fs.existsSync(settings.root)) return settings.root;
  const home = os.homedir();
  const cands = [path.join(home, 'Music'), path.join(home, '音乐'), path.join(home, 'Downloads')];
  for (const c of cands) {
    try { if (fs.statSync(c).isDirectory()) return c; } catch { /* 下一个 */ }
  }
  return '';
}

/* ───────────────────── 在线补齐：iTunes 封面 + LRCLIB 歌词 ───────────────────── */

const NET_TIMEOUT = 7000;
const netCache = new Map(); // path → 已查过（含失败），避免反复打网络

/* ── 识别结果落盘 ──
   歌名/歌手/封面路径存成 json，下次启动不用再等网络，主页标签和封面第一帧就是对的。 */
let META_FILE = '';
let metaStore = {};
let metaTimer = null;
const metaKeyOf = (t) => {
  try {
    const st = fs.statSync(t.path);
    return netHash('m2|' + t.path) + '|' + st.size + '|' + Math.round(st.mtimeMs);
  } catch {
    return netHash('m2|' + t.path);
  }
};
const metaSave = () => {
  if (metaTimer) return;
  metaTimer = setTimeout(() => {
    metaTimer = null;
    try { saveJson(META_FILE, metaStore); } catch { /* 忽略 */ }
  }, 900);
};

function netHash(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

async function httpJson(url, extra) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(NET_TIMEOUT),
    headers: Object.assign({ 'User-Agent': BROWSER_UA, Accept: 'application/json' }, extra || {})
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function normName(s) {
  return String(s || '').toLowerCase().replace(/[\s()（）\[\]【】\-–—_·.,，。]/g, '');
}

/* 候选组合：文件名顺序可能是「歌手-歌名」也可能是「歌名-歌手」，两边都查一遍再打分 */
function trackPairs(track) {
  const out = [];
  const add = (artist, title) => {
    const a = String(artist || '').trim();
    const t = String(title || '').trim();
    if (!t) return;
    const key = a + '|' + t;
    if (out.some((x) => x.key === key)) return;
    out.push({ key, artist: a === '未知艺术家' ? '' : a, title: t });
  };
  add(track.artist, track.title);
  add(track.altArtist, track.altTitle);
  add('', track.title);
  return out.slice(0, 3);
}

function scoreCandidate(want, gotTitle, gotArtist) {
  const wt = normName(want.title);
  const wa = normName(want.artist);
  const gt = normName(gotTitle);
  const ga = normName(gotArtist);
  let score = 0;
  if (wt && gt) {
    if (wt === gt) score += 6;
    else if (gt.includes(wt) || wt.includes(gt)) score += 3;
  }
   if (wa && ga) {
    if (wa === ga || ga.includes(wa) || wa.includes(ga)) score += 4;
  }
  return score;
}

/* 歌手名不可信（抖音导出的文件名常把话题标签当歌手）时，只要歌名精确命中就接受 */
function pairAccepted(score, pair) {
  if (score >= 8) return true;
  return score >= 6 && !normName(pair.artist);
}

/* 网易云的歌手名常是英文（周杰伦 → Jay），别名里才是中文名，打分时一起带上 */
function neArtistNames(song) {
  const out = [];
  for (const a of (song.ar || song.artists || [])) {
    if (!a) continue;
    if (a.name) out.push(a.name);
    for (const al of (a.alias || [])) out.push(al);
    for (const al of (a.alia || [])) out.push(al);
  }
  return out.join(' ');
}

/* 网易云：中文曲库命中率最高，还能顺带拿翻译行（LRCLIB 没有的它常有） */
async function neteaseSong(track, artist, title) {
  const a = artist || track.artist;
  const t = title || track.title;
  const kw = ((a && a !== '未知艺术家' ? a + ' ' : '') + (t || '')).trim();
  if (!kw) return null;
  /* 老接口已不稳定，走 cloudsearch；必须带浏览器 UA + Referer，否则拿到空结果 */
  const j = await httpJson('https://music.163.com/api/cloudsearch/pc?' + new URLSearchParams({ s: kw, type: '1', limit: '5' }).toString(), {
    Referer: 'https://music.163.com/'
  });
  const songs = (j && j.result && j.result.songs) || [];
  if (!songs.length) return null;
  const want = normName(t);
  return songs.find((s) => normName(s.name) === want) || songs[0];
}

/* 酷我：少数还对外开着的华语官方曲库，检索结果带专辑名和官方专辑封面，
   周杰伦这类在网易云只剩翻唱的歌，用它能拿到真正的《叶惠美》《魔杰座》原图。 */
function deEnt(s) {
  return String(s || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\\u0026/g, ' & ');
}

async function kuwoRows(keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return [];
  const q = new URLSearchParams({ all: kw, ft: 'music', rformat: 'json', encoding: 'utf8', rn: '8', pn: '0', vipver: '1' });
  const r = await fetch('https://search.kuwo.cn/r.s?' + q.toString(), {
    signal: AbortSignal.timeout(NET_TIMEOUT),
    headers: { 'User-Agent': BROWSER_UA, Referer: 'https://www.kuwo.cn/' }
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  /* 这接口返回的是「单引号的 json」，直接 replace 会误伤歌名里的撇号，这里只换键值引号 */
  const txt = (await r.text()).replace(/'/g, '"');
  const j = JSON.parse(txt);
  return (j && j.abslist) || [];
}

/* 封面地址：接口给的是 120/xxx/yyy.jpg，换成 500 就是官方大图 */
function kuwoArtUrl(short) {
  const raw = String(short || '').replace(/^\/+/, '');
  if (!raw) return '';
  return 'https://img1.kuwo.cn/star/albumcover/500/' + raw.replace(/^\d+\//, '');
}

/* QQ 音乐：华语曲库的专辑封面最稳，且搜索结果带 album.mid，直接拼官方封面地址。
   只接受标题和歌手同时命中的结果，避免把同名翻唱/现场版套到原曲上。 */
async function qqMusicRows(keyword) {
  const kw = String(keyword || '').trim();
  if (!kw) return [];
  const q = new URLSearchParams({
    w: kw, format: 'json', p: '1', n: '8', cr: '1', new_json: '1'
  });
  const j = await httpJson('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?' + q.toString());
  const rows = j && j.data && j.data.song && j.data.song.list;
  return Array.isArray(rows) ? rows : [];
}

/* 网易云的翻译是独立一份 lrc：把同时间戳的行接在原行后面，解析层会合成 tr */
function mergeTranslation(lrc, tlrc) {
  if (!tlrc) return lrc;
  const stamp = (line) => {
    const m = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/.exec(line);
    if (!m) return null;
    const t = +m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3]) : 0);
    return { t: Math.round(t * 100) / 100, tag: '[' + m[1] + ':' + m[2] + (m[3] ? '.' + m[3] : '') + ']' };
  };
  const map = new Map();
  for (const line of String(tlrc).split(/\r?\n/)) {
    const st = stamp(line);
    const text = line.replace(/^(\[[^\]]*\])+/, '').trim();
    if (st && text) map.set(st.t, text);
  }
  if (!map.size) return lrc;
  return String(lrc).split(/\r?\n/).map((line) => {
    const st = stamp(line);
    const tr = st && map.get(st.t);
    return tr ? line + '\n' + st.tag + tr : line;
  }).join('\n');
}

async function onlineLyric(track) {
  /* 用文件路径做缓存键：同名翻唱/不同版本不会互相串歌词 */
  const key = netHash('lrc|' + track.path);
  const file = path.join(LRC_DIR, key + '.lrc');
  if (fs.existsSync(file)) {
    const text = readLrcFile(file);
    return text ? { text, source: 'online' } : null;
  }
  const pairs = trackPairs(track);
  let hit = '';
  let best = -1;

  /* 源 1：LRCLIB（有同步轴时质量最好）—— 两种文件名顺序都查，按标题+歌手打分 */
  for (const pair of pairs) {
    try {
      const q = new URLSearchParams({ artist_name: pair.artist || '', track_name: pair.title || '' });
      if (track.duration > 0) q.set('duration', String(Math.round(track.duration)));
      const j = await httpJson('https://lrclib.net/api/get?' + q.toString());
      const text = j && (j.syncedLyrics || j.plainLyrics);
      if (text) {
        const score = scoreCandidate(pair, j.trackName || pair.title, j.artistName || pair.artist) + 2;
        if (score > best) { best = score; hit = text; }
      }
    } catch { /* 下一组 */ }
  }
  if (best < 5) {
    for (const pair of pairs) {
      try {
        const j = await httpJson('https://lrclib.net/api/search?' + new URLSearchParams({
          q: ((pair.artist || '') + ' ' + (pair.title || '')).trim()
        }).toString());
        const list = Array.isArray(j) ? j : [];
        for (const row of list) {
          const text = row && (row.syncedLyrics || row.plainLyrics);
          if (!text) continue;
          const score = scoreCandidate(pair, row.trackName, row.artistName);
          if (score > best) { best = score; hit = text; }
        }
      } catch { /* 下一组 */ }
    }
  }

  /* 源 2：网易云（中文歌 + 翻译）；文件名顺序错时靠打分纠正 */
  if (best < 5) {
    for (const pair of pairs) {
      try {
        const s = await neteaseSong(track, pair.artist, pair.title);
        if (!s) continue;
        const score = scoreCandidate(pair, s.name, neArtistNames(s));
        const j = await httpJson('https://music.163.com/api/song/lyric?id=' + s.id + '&lv=-1&kv=-1&tv=-1');
        const lrc = j && j.lrc && j.lrc.lyric;
        if (lrc && lrc.trim() && score >= best) {
          best = score;
          hit = mergeTranslation(lrc, j.tlyric && j.tlyric.lyric);
        }
        if (best >= 8) break;
      } catch { /* 无源匹配 */ }
    }
  }

  if (!hit) return null;
  try { fs.writeFileSync(file, hit, 'utf8'); } catch { /* 缓存失败不影响播放 */ }
  return { text: hit, source: 'online', match: best };
}

/* 公开曲库里确实没有这首（抖音热歌、自录片段）：去网上取一张合适的图，
   不再用渐变占位。先找「同名歌单封面」——那是音乐主题的正规封面；
   再退到随机摄影图，用文件路径做种子，同一首歌永远是同一张。 */
function cleanKeyword(track) {
  let t = String(track.title || track.name || '');
  t = t.replace(/\.(mp3|flac|m4a|wav|ogg|aac|wma|ape)$/i, '');
  t = t.replace(/\s*[-–—_]\s*#.*$/, '');
  t = t.replace(/#\S+/g, ' ');
  t = t.replace(/[\[\]【】()（）]/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return t || '热门音乐';
}

async function fallbackArtUrl(track) {
  const kw = cleanKeyword(track);
  try {
    const j = await httpJson('https://music.163.com/api/cloudsearch/pc?' + new URLSearchParams({ s: kw, type: '1000', limit: '3' }).toString(), {
      Referer: 'https://music.163.com/'
    });
    const pls = (j && j.result && j.result.playlists) || [];
    const hit = pls.find((p) => p && p.coverImgUrl);
    if (hit) return hit.coverImgUrl + '?param=500y500';
  } catch { /* 退到随机图 */ }
  const seed = netHash('cover|' + track.path).slice(0, 10);
  return 'https://picsum.photos/seed/' + seed + '/500/500';
}

async function onlineArt(track) {
  /* 同样按文件路径缓存，换标签后不会继续用错封面 */
  const key = netHash('art-v5|' + track.path);
  for (const ext of ['.jpg', '.png', '.webp']) {
    const f = path.join(ART_DIR, key + ext);
    if (fs.existsSync(f)) return f;
  }
  const pairs = trackPairs(track);
  let url = '';
  let best = -1;
  /* 源 -1：酷我。官方华语曲库，封面就是专辑原图，优先于只有翻唱的网易云 */
  for (const pair of pairs) {
    const kw = ((pair.artist || '') + ' ' + (pair.title || '')).trim() || track.name;
    try {
      const rows = await kuwoRows(kw);
      for (const row of rows) {
        const name = deEnt(row.SONGNAME);
        const singer = deEnt(row.ARTIST);
        const album = deEnt(row.ALBUM);
        const pic = kuwoArtUrl(row.web_albumpic_short);
        let score = scoreCandidate(pair, name, singer);
        if (score && album && normName(album) === normName(track.album)) score += 2;
        /* 标题+歌手都对上才用，宁可没图也不要张冠李戴 */
        if (pic && pairAccepted(score, pair) && score > best) {
          best = score;
          url = pic;
        }
      }
    } catch { /* 下一组 */ }
  }
  if (url) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT), headers: { 'User-Agent': BROWSER_UA, Referer: 'https://www.kuwo.cn/' } });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 1024) {
          const f0 = path.join(ART_DIR, key + '.jpg');
          fs.writeFileSync(f0, buf);
          return f0;
        }
      }
    } catch { /* 落到后面的源 */ }
    url = '';
    best = -1;
  }
  /* 源 0：网易云。QQ 的搜索接口近期经常直接 500，把网易云提到第一位 */
  for (const pair of pairs) {
    try {
      const s = await neteaseSong(track, pair.artist, pair.title);
      const score = s ? scoreCandidate(pair, s.name, neArtistNames(s)) : -1;
      const pic = s && ((s.album && s.album.picUrl) || (s.al && s.al.picUrl));
      if (pic && pairAccepted(score, pair) && score > best) {
        best = score;
        url = pic + '?param=600y600';
      }
    } catch { /* 无封面 */ }
  }
  if (url) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT), headers: { 'User-Agent': BROWSER_UA, Referer: 'https://music.163.com/' } });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 1024) {
          const f0 = path.join(ART_DIR, key + '.jpg');
          fs.writeFileSync(f0, buf);
          return f0;
        }
      }
    } catch { /* 继续试其它源 */ }
    url = '';
    best = -1;
  }
  /* 源 1：QQ 音乐。中文歌优先走这里，专辑封面通常是官方原图 */
  for (const pair of pairs) {
    const kw = ((pair.artist || '') + ' ' + (pair.title || '')).trim() || track.name;
    try {
      const rows = await qqMusicRows(kw);
      for (const row of rows) {
        const singer = (row.singer || []).map((x) => x.name).join(' ');
        const mid = row.album && row.album.mid;
        const score = scoreCandidate(pair, row.title, singer);
        if (mid && pairAccepted(score, pair) && score > best) {
          best = score;
          url = 'https://y.gtimg.cn/music/photo_new/T002R500x500M000' + mid + '.jpg';
        }
      }
    } catch { /* 下一组 */ }
  }
  /* 源 2：iTunes。取 6 条按标题/歌手打分，低分不采用 */

  for (const pair of pairs) {
    const term = ((pair.artist || '') + ' ' + (pair.title || '')).trim() || track.name;
    try {
      const j = await httpJson('https://itunes.apple.com/search?' + new URLSearchParams({
        term, entity: 'song', limit: '6'
      }).toString());
      const rows = (j && j.results) || [];
      for (const row of rows) {
        const score = scoreCandidate(pair, row.trackName, row.artistName);
        const art = row.artworkUrl100 || '';
        /* 苹果曲库没有华语歌时，常把同名的英文歌/翻唱排第一；分数太低宁可不要，交给网易云 */
        if (art && pairAccepted(score, pair) && score > best) {
          best = score;
          url = art.replace(/\/\d+x\d+bb\.(jpg|png)$/i, '/600x600bb.jpg');
        }
      }
    } catch { /* 下一组 */ }
  }
  /* 网易云对华语歌更准：即使苹果已经给了低分图，也用更高的标题命中覆盖它 */
  for (const pair of pairs) {
    try {
      const s = await neteaseSong(track, pair.artist, pair.title);
      const score = s ? scoreCandidate(pair, s.name, neArtistNames(s)) : -1;
      const pic = s && ((s.album && s.album.picUrl) || (s.al && s.al.picUrl));
      if (pic && pairAccepted(score, pair) && score > best) {
        best = score;
        url = pic + '?param=600y600';
      }
    } catch { /* 无封面 */ }
  }
  /* 所有正规源都没命中：用歌单封面 / 随机摄影图兜底，避免出现渐变空卡 */
  if (!url) {
    try { url = await fallbackArtUrl(track); } catch { url = ''; }
  }
  if (!url) return '';
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT), headers: { 'User-Agent': BROWSER_UA, Referer: 'https://music.163.com/' } });
    if (!r.ok) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1024) return '';
    const f = path.join(ART_DIR, key + '.jpg');
    fs.writeFileSync(f, buf);
    return f;
  } catch {
    return '';
  }
}

/* 接受路径或已经 probe 过的 track 对象：后台预热直接传对象，省掉一次同步文件解析 */
async function enrich(src) {
  let t = null;
  try { t = typeof src === 'string' ? probe(src) : src; } catch { return null; }
  if (!t) return null;
  const done = netCache.get(t.path);
  const mkey = metaKeyOf(t);
  const metaHit = !done ? metaStore[mkey] : null;
  if (metaHit && metaHit.art && fs.existsSync(metaHit.art)) {
    /* 上次已经拿到封面：直接秒回，不再打网络 */
    const fast = {
      path: t.path, art: metaHit.art, lyrics: metaHit.lyrics || null,
      title: metaHit.title || '', artist: metaHit.artist || '',
      album: metaHit.album || '', duration: metaHit.duration || 0
    };
    netCache.set(t.path, fast);
    return fast;
  }
  /* 有封面、或确认取图连败两次才直接吃缓存。
     封面下载偶发超时不能把「没有封面」永久钉死，否则界面会一直空着。 */
  if (done && (done.art || done._artDone)) return done;
  const out = {
    path: t.path, art: t.art || (done && done.art) || '',
    lyrics: t.lyrics || (done && done.lyrics) || null,
    title: t.title || (done && done.title) || '', artist: t.artist || (done && done.artist) || '',
    album: t.album || (done && done.album) || '', duration: t.duration || (done && done.duration) || 0
  };
  const jobs = [];
  if (!out.art) jobs.push(onlineArt(t).then((a) => { if (a) out.art = a; }));
  if (!out.lyrics) jobs.push(onlineLyric(t).then((l) => { if (l) out.lyrics = l; }));
  await Promise.all(jobs);
  if (!out.art) {
    out._artTries = ((done && done._artTries) || 0) + 1;
    if (out._artTries >= 2) out._artDone = true;
  }
  netCache.set(t.path, out);
  if (out.art || out.title) {
    metaStore[mkey] = {
      art: out.art || '', title: out.title || '', artist: out.artist || '',
      album: out.album || '', duration: out.duration || 0,
      lyrics: out.lyrics ? { text: out.lyrics.text, source: out.lyrics.source } : null
    };
    metaSave();
  }
  return out;
}

/* 后台预热：一次扫描最多补 40 首，串行 + 每首之间让出事件循环。
   两条 worker 全速跑网络请求时主进程仍要响应界面，宁可慢一点。 */
let prefetching = false;
async function prefetchTracks(tracks) {
  if (prefetching || !Array.isArray(tracks)) return;
  prefetching = true;
  try {
    const queue = tracks.filter((t) => t && t.playable && (!t.lyrics || !t.art)).slice(0, 40);
    for (const t of queue) {
      await yieldLoop();
      try {
        const r = await enrich(t);
        if (r) { t.art = r.art || t.art; t.lyrics = r.lyrics || t.lyrics; }
      } catch { /* 单曲失败继续下一首 */ }
    }
  } finally {
    prefetching = false;
  }
}


function install(options) {
  ctx = options;
  SETTINGS_FILE = path.join(ctx.dataDir, 'music.json');
  CACHE_FILE = path.join(ctx.dataDir, 'music-cache.json');
  META_FILE = path.join(ctx.dataDir, 'music-meta.json');
  try { metaStore = loadJson(META_FILE, {}) || {}; } catch { metaStore = {}; }
  ART_DIR = path.join(ctx.cacheDir, 'music-art');
  LRC_DIR = path.join(ctx.cacheDir, 'music-lrc');
  try { fs.mkdirSync(ART_DIR, { recursive: true }); } catch { /* 忽略 */ }
  try { fs.mkdirSync(LRC_DIR, { recursive: true }); } catch { /* 忽略 */ }

  /* ───────────────────────────── IPC 挂载 ───────────────────────────── */

  const readSettings = () => Object.assign({
    root: '', volume: 0.8, shuffle: false, repeat: 'all', lastPath: ''
  }, loadJson(SETTINGS_FILE, {}));

  ctx.ipcMain.handle('album:music:settings', () => {
    const s = readSettings();
    s.defaultRoot = defaultRoot(s);
    return s;
  });

  ctx.ipcMain.handle('album:music:save', (e, patch) => {
    const s = Object.assign(readSettings(), patch || {});
    saveJson(SETTINGS_FILE, s);
    return s;
  });

  ctx.ipcMain.handle('album:music:pick', async () => {
    const res = await ctx.dialog.showOpenDialog(ctx.getWindow(), {
      title: '选择音乐文件夹',
      properties: ['openDirectory'],
      defaultPath: readSettings().root || defaultRoot({})
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    return { canceled: false, root: res.filePaths[0] };
  });

  ctx.ipcMain.handle('album:music:scan', async (e, root) => {
    const s = readSettings();
    const dir = root && fs.existsSync(root) ? root : defaultRoot(s);
    if (!dir) return { root: '', tracks: [], error: '还没有选择音乐文件夹' };
    dirCache.clear();
    const data = await scan(dir);
    saveJson(SETTINGS_FILE, Object.assign(s, { root: dir }));
    flushCache();
    /* 扫完在后台把缺的歌词/封面补齐（两路并发、不挡列表刷出），点歌时多半已经有了 */
    prefetchTracks(data.tracks);
    return data;
  });

  ctx.ipcMain.handle('album:music:enrich', (e, file) => {
    if (!file || !fs.existsSync(file)) return null;
    return enrich(file).catch(() => null);
  });

  ctx.ipcMain.handle('album:music:probe', (e, file) => {
    try {
      if (!file || !fs.existsSync(file)) return null;
      dirCache.clear();
      return probe(file);
    } catch {
      return null;
    }
  });

  ctx.ipcMain.handle('album:music:reveal', (e, file) => {
    try { if (file) ctx.shell.showItemInFolder(file); return true; } catch { return false; }
  });
}

module.exports = { install, probe, scan, enrich, AUDIO_EXT, PLAY_EXT };

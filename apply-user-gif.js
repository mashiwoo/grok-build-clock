"use strict";

const fs = require("fs");
const net = require("net");
const path = require("path");
const zlib = require("zlib");
const { syncGif } = require("./weather-gif-store");

const OUT = path.join(__dirname, "out");
const NAME = "bluehair.gif";
const SIZE = 80;

function lzwDecode(minCode, data) {
  const clear = 1 << minCode;
  const end = clear + 1;
  let codeSize = minCode + 1;
  let dict = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict[i] = [i];
    dict[clear] = [];
    dict[end] = [];
    codeSize = minCode + 1;
  };
  reset();
  let buf = 0;
  let bits = 0;
  let pos = 0;
  const read = () => {
    while (bits < codeSize) {
      if (pos >= data.length) return end;
      buf |= data[pos++] << bits;
      bits += 8;
    }
    const code = buf & ((1 << codeSize) - 1);
    buf >>= codeSize;
    bits -= codeSize;
    return code;
  };
  const out = [];
  let prev = null;
  while (true) {
    const code = read();
    if (code === end) break;
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = prev.concat(prev[0]);
    else break;
    for (const v of entry) out.push(v);
    if (prev) {
      dict.push(prev.concat(entry[0]));
      if (dict.length === 1 << codeSize && codeSize < 12) codeSize++;
    }
    prev = entry;
  }
  return out;
}

function decodeGif(buf) {
  const w = buf.readUInt16LE(6);
  const h = buf.readUInt16LE(8);
  const packed = buf[10];
  let i = 13;
  let gct = null;
  if (packed & 0x80) {
    const n = 1 << ((packed & 7) + 1);
    gct = [];
    for (let k = 0; k < n; k++) gct.push([buf[i++], buf[i++], buf[i++]]);
  }
  const frames = [];
  let delay = 0;
  let trans = -1;
  let disposal = 0;
  const canvas = Buffer.alloc(w * h * 4);
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[i + 1];
      if (label === 0xf9) {
        const p = buf[i + 3];
        disposal = (p >> 2) & 7;
        delay = buf.readUInt16LE(i + 4);
        trans = p & 1 ? buf[i + 6] : -1;
        i += 8;
        continue;
      }
      i += 2;
      while (buf[i] !== 0) i += buf[i] + 1;
      i++;
      continue;
    }
    if (b === 0x2c) {
      const fx = buf.readUInt16LE(i + 1);
      const fy = buf.readUInt16LE(i + 3);
      const fw = buf.readUInt16LE(i + 5);
      const fh = buf.readUInt16LE(i + 7);
      const lp = buf[i + 9];
      i += 10;
      let table = gct;
      if (lp & 0x80) {
        const n = 1 << ((lp & 7) + 1);
        table = [];
        for (let k = 0; k < n; k++) table.push([buf[i++], buf[i++], buf[i++]]);
      }
      const minCode = buf[i++];
      const chunks = [];
      while (buf[i] !== 0) {
        const len = buf[i++];
        chunks.push(buf.slice(i, i + len));
        i += len;
      }
      i++;
      const indices = lzwDecode(minCode, Buffer.concat(chunks));
      if (disposal === 2) canvas.fill(0);
      for (let y = 0; y < fh; y++) {
        for (let x = 0; x < fw; x++) {
          const idx = indices[y * fw + x];
          if (idx === trans) continue;
          const col = table[idx] || [0, 0, 0];
          const di = ((fy + y) * w + (fx + x)) * 4;
          canvas[di] = col[0];
          canvas[di + 1] = col[1];
          canvas[di + 2] = col[2];
          canvas[di + 3] = 255;
        }
      }
      frames.push({ delay, rgba: Buffer.from(canvas) });
      continue;
    }
    i++;
  }
  return { w, h, frames };
}

function unionBox(gif) {
  let minX = gif.w;
  let minY = gif.h;
  let maxX = 0;
  let maxY = 0;
  for (const frame of gif.frames) {
    for (let y = 0; y < gif.h; y++) {
      for (let x = 0; x < gif.w; x++) {
        if (frame.rgba[(y * gif.w + x) * 4 + 3] < 128) continue;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pad = 8;
  return {
    x: Math.max(0, minX - pad),
    y: Math.max(0, minY - pad),
    r: Math.min(gif.w - 1, maxX + pad),
    b: Math.min(gif.h - 1, maxY + pad),
  };
}

function fitFrame(src, sw, box) {
  const cw = box.r - box.x + 1;
  const ch = box.b - box.y + 1;
  const scale = Math.min((SIZE - 2) / cw, (SIZE - 2) / ch);
  const dw = Math.max(1, Math.round(cw * scale));
  const dh = Math.max(1, Math.round(ch * scale));
  const ox = Math.floor((SIZE - dw) / 2);
  const oy = Math.floor((SIZE - dh) / 2);
  const out = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < dh; y++) {
    const sy0 = box.y + (y * ch) / dh;
    const sy1 = box.y + ((y + 1) * ch) / dh;
    for (let x = 0; x < dw; x++) {
      const sx0 = box.x + (x * cw) / dw;
      const sx1 = box.x + ((x + 1) * cw) / dw;
      let n = 0;
      let cover = 0;
      const x0 = Math.floor(sx0);
      const x1 = Math.min(sw - 1, Math.ceil(sx1) - 1);
      const y0 = Math.floor(sy0);
      const y1 = Math.min(src.length / (sw * 4) - 1, Math.ceil(sy1) - 1);
      for (let sy = y0; sy <= y1; sy++) {
        for (let sx = x0; sx <= x1; sx++) {
          n++;
          if (src[(sy * sw + sx) * 4 + 3] >= 128) cover++;
        }
      }
      if (!n || cover / n < 0.35) continue;
      const cx = Math.min(sw - 1, Math.max(0, Math.round((sx0 + sx1) / 2)));
      const cy = Math.min(src.length / (sw * 4) - 1, Math.max(0, Math.round((sy0 + sy1) / 2)));
      let si = (cy * sw + cx) * 4;
      if (src[si + 3] < 128) {
        let found = false;
        for (let sy = y0; sy <= y1 && !found; sy++) {
          for (let sx = x0; sx <= x1; sx++) {
            const i = (sy * sw + sx) * 4;
            if (src[i + 3] >= 128) {
              si = i;
              found = true;
              break;
            }
          }
        }
      }
      const di = ((oy + y) * SIZE + (ox + x)) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = 255;
    }
  }
  return out;
}

function medianCut(frames) {
  const pixels = [];
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i + 3] < 128) continue;
      pixels.push([frame[i], frame[i + 1], frame[i + 2]]);
    }
  }
  let buckets = [pixels];
  while (buckets.length < 255) {
    let best = -1;
    let bestRange = -1;
    let bestChan = 0;
    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i];
      if (bucket.length < 2) continue;
      for (let c = 0; c < 3; c++) {
        let lo = 255;
        let hi = 0;
        for (const p of bucket) {
          if (p[c] < lo) lo = p[c];
          if (p[c] > hi) hi = p[c];
        }
        const range = hi - lo;
        if (range > bestRange) {
          bestRange = range;
          best = i;
          bestChan = c;
        }
      }
    }
    if (best < 0 || bestRange <= 0) break;
    const bucket = buckets[best].slice().sort((a, b) => a[bestChan] - b[bestChan]);
    const mid = Math.floor(bucket.length / 2);
    buckets.splice(best, 1, bucket.slice(0, mid), bucket.slice(mid));
  }
  return buckets.map((bucket) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const p of bucket) {
      r += p[0];
      g += p[1];
      b += p[2];
    }
    const n = bucket.length || 1;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

function nearest(palette, r, g, b) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const dr = palette[i][0] - r;
    const dg = palette[i][1] - g;
    const db = palette[i][2] - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function exactPalette(frames) {
  const seen = new Map();
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i += 4) {
      if (frame[i + 3] < 128) continue;
      const key = (frame[i] << 16) | (frame[i + 1] << 8) | frame[i + 2];
      if (!seen.has(key)) seen.set(key, [frame[i], frame[i + 1], frame[i + 2]]);
    }
  }
  return seen.size <= 255 ? [...seen.values()] : null;
}

function encodeGif(frames, delays) {
  const paletteRgb = exactPalette(frames) || medianCut(frames);
  const palette = [[0, 0, 0], ...paletteRgb];
  while (palette.length < 256) palette.push([0, 0, 0]);
  const indexed = frames.map((rgba) => {
    const out = Buffer.alloc(SIZE * SIZE);
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
      out[p] = rgba[i + 3] < 128 ? 0 : nearest(paletteRgb, rgba[i], rgba[i + 1], rgba[i + 2]) + 1;
    }
    return out;
  });
  const bits = 8;
  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const push16 = (n) => bytes.push(n & 255, (n >> 8) & 255);
  pushStr("GIF89a");
  push16(SIZE);
  push16(SIZE);
  bytes.push(0x80 | 7, 0, 0);
  for (const [r, g, b] of palette) bytes.push(r, g, b);
  bytes.push(0x21, 0xff, 0x0b);
  pushStr("NETSCAPE2.0");
  bytes.push(3, 1, 0, 0, 0);

  function lzw(indices, minCode) {
    const clear = 1 << minCode;
    const end = clear + 1;
    let codeSize = minCode + 1;
    let next = end + 1;
    let dict = new Map();
    const out = [];
    let buf = 0;
    let bufBits = 0;
    const emit = (code) => {
      buf |= code << bufBits;
      bufBits += codeSize;
      while (bufBits >= 8) {
        out.push(buf & 255);
        buf >>= 8;
        bufBits -= 8;
      }
    };
    const reset = () => {
      dict = new Map();
      codeSize = minCode + 1;
      next = end + 1;
    };
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix + "," + k;
      if (dict.has(key)) prefix = dict.get(key);
      else {
        emit(prefix);
        if (next < 4096) {
          dict.set(key, next);
          next++;
          if (next > 1 << codeSize && codeSize < 12) codeSize++;
        } else {
          emit(clear);
          reset();
        }
        prefix = k;
      }
    }
    emit(prefix);
    emit(end);
    if (bufBits > 0) out.push(buf & 255);
    return out;
  }

  for (let f = 0; f < indexed.length; f++) {
    const delay = delays[f] || 18;
    bytes.push(0x21, 0xf9, 4, 0x09, delay & 255, (delay >> 8) & 255, 0, 0);
    bytes.push(0x2c);
    push16(0);
    push16(0);
    push16(SIZE);
    push16(SIZE);
    bytes.push(0);
    const minCode = 8;
    bytes.push(minCode);
    const compressed = lzw(indexed[f], minCode);
    for (let i = 0; i < compressed.length; i += 255) {
      const chunk = compressed.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Buffer.from(bytes);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    rgba.copy(raw, row + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function scaleNearest(rgba, factor) {
  const w = SIZE * factor;
  const h = SIZE * factor;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (Math.floor(y / factor) * SIZE + Math.floor(x / factor)) * 4;
      const di = (y * w + x) * 4;
      rgba.copy(out, di, si, si + 4);
    }
  }
  return out;
}

function request(url, options, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body ? Buffer.from(body) : null;
    const headers = Object.assign({ Host: u.hostname, Connection: "close" }, options.headers || {});
    if (payload) headers["Content-Length"] = payload.length;
    let head = (options.method || "GET") + " " + u.pathname + u.search + " HTTP/1.1\r\n";
    for (const [key, value] of Object.entries(headers)) head += key + ": " + value + "\r\n";
    head += "\r\n";
    const sock = net.connect(Number(u.port || 80), u.hostname);
    const chunks = [];
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(err);
    };
    sock.setTimeout(options.timeout || 8000, () => fail(new Error("timeout")));
    sock.on("connect", () => {
      sock.write(head);
      if (payload) sock.write(payload);
    });
    const finish = (closed) => {
      if (settled) return;
      const raw = Buffer.concat(chunks);
      const split = raw.indexOf("\r\n\r\n");
      if (split < 0) return;
      const header = raw.slice(0, split).toString("latin1");
      const match = header.match(/Content-Length:\s*(\d+)/i);
      const bodyStart = split + 4;
      if (match && raw.length < bodyStart + Number(match[1])) return;
      if (!match && !closed) return;
      settled = true;
      sock.end();
      const status = Number(header.split(" ")[1]);
      const length = match ? Number(match[1]) : raw.length - bodyStart;
      resolve({ status, body: raw.slice(bodyStart, bodyStart + length) });
    };
    sock.on("data", (chunk) => {
      chunks.push(chunk);
      finish(false);
    });
    sock.on("error", fail);
    sock.on("close", () => {
      if (settled) return;
      finish(true);
      if (!settled) fail(new Error("시계 응답이 없습니다"));
    });
  });
}

function multipart(field, filename, mime, bytes) {
  const boundary = "WeatherGif" + Date.now().toString(16);
  const head = Buffer.from(
    "--" +
      boundary +
      "\r\nContent-Disposition: form-data; name=\"" +
      field +
      "\"; filename=\"" +
      filename +
      "\"\r\nContent-Type: " +
      mime +
      "\r\n\r\n"
  );
  const tail = Buffer.from("\r\n--" + boundary + "--\r\n");
  return { boundary, body: Buffer.concat([head, bytes, tail]) };
}

async function upload(ip, gif) {
  return syncGif(ip, NAME, gif);
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const src = argValue("--src") || path.join(__dirname, "assets", "weather-src.gif");
  if (!fs.existsSync(src)) throw new Error("원본 GIF가 없습니다. --src 로 파일 경로를 지정하세요: " + src);
  const gif = decodeGif(fs.readFileSync(src));
  const box = unionBox(gif);
  const frames = gif.frames.map((frame) => fitFrame(frame.rgba, gif.w, box));
  const preview = scaleNearest(frames[0], 6);
  fs.writeFileSync(path.join(OUT, "weather-char.png"), encodePng(SIZE * 6, SIZE * 6, preview));
  fs.writeFileSync(path.join(OUT, "weather-char-1x.png"), encodePng(SIZE, SIZE, frames[0]));
  const encoded = encodeGif(
    frames,
    gif.frames.map((frame) => frame.delay)
  );
  fs.writeFileSync(path.join(OUT, "weather-char.gif"), encoded);
  console.log("src=" + gif.w + "x" + gif.h + " frames=" + gif.frames.length);
  console.log("box=" + [box.x, box.y, box.r, box.b].join(","));
  console.log("gif=" + encoded.length);
  const ip = argValue("--ip");
  if (!ip) return;
  const result = await upload(ip, encoded);
  console.log(result.unchanged ? "unchanged " + ip : "uploaded " + ip);
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});

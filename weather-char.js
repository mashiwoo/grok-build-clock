"use strict";

const fs = require("fs");
const net = require("net");
const path = require("path");
const zlib = require("zlib");
const { syncGif } = require("./weather-gif-store");

const WIDTH = 80;
const HEIGHT = 80;
const OUT = path.join(__dirname, "out");
const NAME = "bluehair.gif";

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

class Canvas {
  constructor(width, height) {
    this.w = width || WIDTH;
    this.h = height || HEIGHT;
    this.px = Buffer.alloc(this.w * this.h * 4);
  }
  set(x, y, r, g, b, a) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.px[i] = r;
    this.px[i + 1] = g;
    this.px[i + 2] = b;
    this.px[i + 3] = a == null ? 255 : a;
  }
  rect(x, y, w, h, r, g, b) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, r, g, b);
  }
  disc(cx, cy, rx, ry, r, g, b) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, r, g, b);
      }
    }
  }
}

function downsample(src, factor) {
  const out = new Canvas(WIDTH, HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let oy = 0; oy < factor; oy++) {
        for (let ox = 0; ox < factor; ox++) {
          const i = ((y * factor + oy) * src.w + (x * factor + ox)) * 4;
          if (src.px[i + 3] < 128) continue;
          r += src.px[i];
          g += src.px[i + 1];
          b += src.px[i + 2];
          n++;
        }
      }
      if (n >= Math.ceil((factor * factor) / 3)) out.set(x, y, Math.round(r / n), Math.round(g / n), Math.round(b / n));
    }
  }
  return out;
}

function addOutline(c) {
  const src = Buffer.from(c.px);
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      const i = (y * c.w + x) * 4;
      if (src[i + 3] >= 128) continue;
      let near = false;
      for (let oy = -1; oy <= 1 && !near; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= c.w || ny >= c.h) continue;
          if (src[(ny * c.w + nx) * 4 + 3] >= 128) near = true;
        }
      }
      if (near) c.set(x, y, 42, 32, 48);
    }
  }
}

function mixColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function snapColor(col) {
  return col.map((v) => Math.max(0, Math.min(255, Math.round(v / 4) * 4)));
}

function hairColor(y, top) {
  const stops = [
    [48, 188, 230],
    [52, 180, 226],
    [58, 170, 222],
    [70, 158, 214],
    [96, 148, 204],
    [140, 142, 196],
    [188, 146, 190],
    [226, 160, 196],
  ];
  const t = Math.max(0, Math.min(0.999, (y - top) / 112));
  const pos = t * (stops.length - 1);
  const i = Math.floor(pos);
  return snapColor(mixColor(stops[i], stops[i + 1], pos - i));
}

function paintEyes(c, cx, eyeY, blink) {
  const drawEye = (ex) => {
    if (blink) {
      c.rect(ex - 3, eyeY, 7, 1, 52, 78, 112);
      return;
    }
    const rows = [
      "..BBBB..",
      ".BBBBBB.",
      "BBBBBBBB",
      "BBBKKBBB",
      "BBBBBBBB",
      ".BBBBBB.",
      "..BBBB..",
    ];
    const pal = {
      B: [42, 118, 206],
      K: [16, 24, 42],
    };
    rows.forEach((row, dy) => {
      [...row].forEach((ch, dx) => {
        const col = pal[ch];
        if (col) c.set(ex - 4 + dx, eyeY - 3 + dy, col[0], col[1], col[2]);
      });
    });
    c.set(ex - 2, eyeY - 2, 255, 255, 255);
    c.set(ex - 3, eyeY - 5, 78, 96, 124);
    c.set(ex - 2, eyeY - 6, 78, 96, 124);
    c.set(ex - 1, eyeY - 6, 78, 96, 124);
    c.set(ex, eyeY - 6, 78, 96, 124);
    c.set(ex + 1, eyeY - 5, 78, 96, 124);
  };
  drawEye(cx - 6);
  drawEye(cx + 6);
}

function drawCharacter(frame) {
  const hi = new Canvas(240, 240);
  const step = frame % 6;
  const bob = [0, 2, 3, 2, 0, 1][step];
  const sway = [0, 2, 1, -2, -1, 1][step];
  const blink = step === 4;
  const cx = 120;
  const top = 10 + bob;

  const paintHair = (x, y) => {
    const col = hairColor(y, top);
    hi.set(x, y, col[0], col[1], col[2]);
  };
  for (let y = top; y < top + 124; y++) {
    for (let x = cx - 60; x <= cx + 60; x++) {
      const dx = (x - (cx + sway)) / 50;
      const dy = (y - (top + 50)) / 48;
      const left = ((x - (cx - 30 + sway)) / 15) ** 2 + ((y - (top + 78)) / 30) ** 2 <= 1;
      const right = ((x - (cx + 30 + sway)) / 15) ** 2 + ((y - (top + 78)) / 30) ** 2 <= 1;
      if (dx * dx + dy * dy <= 1 || left || right) paintHair(x, y);
    }
  }
  for (let y = top + 8; y < top + 40; y++) {
    for (let x = cx - 34; x <= cx + 34; x++) {
      const dx = (x - (cx + sway)) / 34;
      const dy = (y - (top + 26)) / 18;
      if (dx * dx + dy * dy <= 1) {
        paintHair(x, y);
      }
    }
  }

  hi.rect(cx + 22 + sway, top + 16, 22, 8, 22, 22, 26);
  hi.disc(cx + 28 + sway, top + 16, 8, 6, 22, 22, 26);
  hi.disc(cx + 40 + sway, top + 18, 7, 6, 22, 22, 26);
  hi.rect(cx + 30 + sway, top + 20, 8, 4, 48, 48, 54);

  hi.disc(cx, top + 62, 34, 36, 252, 220, 204);
  hi.disc(cx, top + 70, 30, 30, 252, 220, 204);
  for (let y = top + 36; y < top + 62; y++) {
    for (let x = cx - 30; x <= cx + 30; x++) {
      const along = (y - (top + 36)) / 26;
      const leftEdge = cx - 4 - along * 18;
      const rightEdge = cx + 4 + along * 18;
      const left = x <= cx - 3 && x >= leftEdge && y <= top + 58 - Math.abs(x - (cx - 16)) * 0.15;
      const right = x >= cx + 3 && x <= rightEdge && y <= top + 58 - Math.abs(x - (cx + 16)) * 0.15;
      if (left || right) paintHair(x, y);
    }
  }
  hi.rect(cx - 2, top + 40, 5, 18, 252, 220, 204);

  hi.disc(cx - 16, top + 74, 7, 4, 244, 168, 168);
  hi.disc(cx + 16, top + 74, 7, 4, 244, 168, 168);
  hi.set(cx, top + 76, 214, 150, 142);
  hi.rect(cx - 6, top + 84, 12, 2, 196, 112, 118);
  hi.set(cx - 7, top + 83, 196, 112, 118);
  hi.set(cx + 6, top + 83, 196, 112, 118);

  const body = top + 100;
  hi.rect(cx - 7, body - 6, 14, 10, 252, 220, 204);
  hi.disc(cx, body + 16, 20, 16, 138, 72, 168);
  hi.rect(cx - 18, body + 8, 36, 22, 138, 72, 168);
  hi.rect(cx - 24, body + 11, 7, 12, 138, 72, 168);
  hi.rect(cx + 17, body + 11, 7, 12, 138, 72, 168);
  hi.disc(cx - 22, body + 26, 4, 5, 252, 220, 204);
  hi.disc(cx + 22, body + 26, 4, 5, 252, 220, 204);
  hi.rect(cx - 3, body + 8, 6, 22, 32, 26, 38);
  for (let i = 0; i < 4; i++) {
    hi.rect(cx - 6, body + 10 + i * 5, 5, 2, 32, 26, 38);
    hi.rect(cx + 2, body + 12 + i * 5, 5, 2, 32, 26, 38);
  }
  hi.disc(cx, body + 8, 5, 4, 226, 230, 236);
  hi.disc(cx - 3, body + 12, 4, 4, 236, 240, 246);
  hi.disc(cx + 3, body + 12, 4, 4, 236, 240, 246);
  hi.set(cx, body + 11, 255, 255, 255);

  const skirt = body + 30;
  hi.rect(cx - 18, skirt, 36, 16, 30, 30, 36);
  hi.disc(cx - 12, skirt + 16, 7, 5, 30, 30, 36);
  hi.disc(cx, skirt + 16, 7, 5, 30, 30, 36);
  hi.disc(cx + 12, skirt + 16, 7, 5, 30, 30, 36);

  const leg = skirt + 18;
  hi.rect(cx - 12, leg, 7, 16, 252, 220, 204);
  hi.rect(cx + 5, leg, 7, 16, 252, 220, 204);
  hi.rect(cx - 13, leg + 14, 9, 6, 176, 180, 188);
  hi.rect(cx + 4, leg + 14, 9, 6, 176, 180, 188);
  hi.rect(cx - 14, leg + 19, 11, 6, 24, 24, 28);
  hi.rect(cx + 3, leg + 19, 11, 6, 24, 24, 28);

  const small = downsample(hi, 3);
  paintEyes(small, 40, Math.round((top + 70) / 3), blink);
  addOutline(small);
  return small.px;
}

function encodeGif(frames, delayCs) {
  const palette = [[0, 0, 0]];
  const indexOf = new Map([[0, 0]]);
  function colorIndex(r, g, b, a) {
    if (a < 128) return 0;
    const key = (r << 16) | (g << 8) | b;
    if (indexOf.has(key)) return indexOf.get(key);
    if (palette.length >= 256) return 1;
    const idx = palette.length;
    palette.push([r, g, b]);
    indexOf.set(key, idx);
    return idx;
  }
  const indexed = frames.map((rgba) => {
    const out = Buffer.alloc(WIDTH * HEIGHT);
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) out[p] = colorIndex(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    return out;
  });
  let bits = 1;
  while (1 << bits < palette.length) bits++;
  const tableSize = 1 << bits;
  while (palette.length < tableSize) palette.push([0, 0, 0]);

  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const push16 = (n) => bytes.push(n & 255, (n >> 8) & 255);
  pushStr("GIF89a");
  push16(WIDTH);
  push16(HEIGHT);
  bytes.push(0x80 | ((bits - 1) & 7), 0, 0);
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

  for (const frame of indexed) {
    bytes.push(0x21, 0xf9, 4, 0x05, delayCs & 255, (delayCs >> 8) & 255, 0, 0);
    bytes.push(0x2c);
    push16(0);
    push16(0);
    push16(WIDTH);
    push16(HEIGHT);
    bytes.push(0);
    const minCode = Math.max(2, bits);
    bytes.push(minCode);
    const compressed = lzw(frame, minCode);
    for (let i = 0; i < compressed.length; i += 255) {
      const chunk = compressed.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Buffer.from(bytes);
}

function scaleNearest(rgba, factor) {
  const w = WIDTH * factor;
  const h = HEIGHT * factor;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (Math.floor(y / factor) * WIDTH + Math.floor(x / factor)) * 4;
      const di = (y * w + x) * 4;
      rgba.copy(out, di, si, si + 4);
    }
  }
  return { w, h, px: out };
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
  const frames = [];
  for (let i = 0; i < 6; i++) frames.push(drawCharacter(i));
  const preview = scaleNearest(frames[0], 6);
  fs.writeFileSync(path.join(OUT, "weather-char.png"), encodePng(preview.w, preview.h, preview.px));
  fs.writeFileSync(path.join(OUT, "weather-char-1x.png"), encodePng(WIDTH, HEIGHT, frames[0]));
  const gif = encodeGif(frames, 18);
  fs.writeFileSync(path.join(OUT, "weather-char.gif"), gif);
  console.log("gif=" + gif.length);
  const ip = argValue("--ip");
  if (!ip) return;
  const result = await upload(ip, gif);
  console.log(result.unchanged ? "unchanged " + ip : "uploaded " + ip);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

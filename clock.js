"use strict";

const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { execFileSync } = require("child_process");

const ROOT = __dirname;
const OUT = path.join(ROOT, "out");
function sqliteModule() {
  const roots = [
    process.env.CURSOR_RESOURCES,
    path.join(path.dirname(process.execPath), "resources"),
  ];
  for (const root of roots) {
    if (!root) continue;
    const mod = path.join(root, "app", "node_modules", "@vscode", "sqlite3");
    if (fs.existsSync(mod) || fs.existsSync(mod + ".js") || fs.existsSync(path.join(mod, "package.json"))) return mod;
  }
  throw new Error("Cursor의 sqlite3 모듈을 찾지 못했습니다");
}
const WIDTH = 240;
const HEIGHT = 240;

const FONT = {
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["01110", "10000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  ":": ["00000", "00100", "00100", "00000", "00100", "00100", "00000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "00100", "00100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
};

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
  const crcBuf = Buffer.concat([Buffer.from(type, "ascii"), data]);
  out.writeUInt32BE(crc32(crcBuf), 8 + data.length);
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
  constructor() {
    this.px = Buffer.alloc(WIDTH * HEIGHT * 4);
  }
  set(x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    const i = (y * WIDTH + x) * 4;
    this.px[i] = r;
    this.px[i + 1] = g;
    this.px[i + 2] = b;
    this.px[i + 3] = 255;
  }
  fill(r, g, b) {
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) this.set(x, y, r, g, b);
  }
  rect(x, y, w, h, r, g, b) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, r, g, b);
  }
  text(str, x, y, scale, r, g, b) {
    let cx = x;
    for (const ch of String(str).toUpperCase()) {
      const glyph = FONT[ch] || FONT[" "];
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (glyph[row][col] === "1") {
            this.rect(cx + col * scale, y + row * scale, scale, scale, r, g, b);
          }
        }
      }
      cx += 6 * scale;
    }
    return cx;
  }
  textWidth(str, scale) {
    return String(str).length * 6 * scale - scale;
  }
}

function hash32(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = n + (n << 3);
  n = n ^ (n >>> 4);
  n = Math.imul(n, 0x27d4eb2d);
  n = n ^ (n >>> 15);
  return n >>> 0;
}

const SCENE_TOP = 20;
const SCENE_BOTTOM = 112;

function drawScene(c, frame) {
  c.fill(4, 8, 22);
  for (let i = 0; i < 28; i++) {
    const n = hash32(i * 97 + 13);
    const x = n % WIDTH;
    const y = SCENE_TOP + 2 + ((n >>> 8) % 62);
    const bright = 140 + ((n >>> 16) % 100);
    c.set(x, y, bright, bright, Math.min(255, bright + 20));
    if (i % 7 === 0) c.set(x + 1, y, 180, 210, 255);
  }
  for (let i = 0; i < 48; i++) {
    const n = hash32(i * 131 + 9);
    const x = (n + frame * (1 + (i % 3))) % WIDTH;
    const y = SCENE_TOP + ((Math.floor(n / 7) + frame * (2 + (i % 2))) % (SCENE_BOTTOM - SCENE_TOP - 4));
    c.set(x, y, 230, 240, 255);
    if (i % 5 === 0) c.set(x, y + 1, 190, 210, 235);
  }
  for (let x = 0; x < WIDTH; x++) {
    const hill = 86 + Math.round(7 * Math.sin(x / 18) + 4 * Math.sin(x / 7));
    for (let y = hill; y < SCENE_BOTTOM; y++) {
      const shade = y > hill + 6 ? 18 : 28;
      c.set(x, y, 10, 24 + shade, 48 + shade);
    }
    if (x % 3 === 0) c.set(x, hill, 70, 110, 150);
  }
  c.rect(0, SCENE_BOTTOM - 6, WIDTH, 6, 16, 36, 64);

  drawBlueBuddy(c, frame);
}

function drawBlueBuddy(c, frame) {
  const step = frame % 8;
  const bob = [0, 1, 2, 1, 0, 1, 2, 1][step];
  const sway = [-3, -2, 0, 2, 3, 2, 0, -2][step];
  const stride = [2, 1, -1, -2, -1, 1, 2, 0][step];
  const blink = step === 6;
  const cx = 120;
  const feet = 102 - bob;

  const flowerY = 23 - bob;
  const flowerX = cx + sway;
  c.rect(flowerX - 8, flowerY, 16, 3, 230, 236, 244);
  c.rect(flowerX - 13, flowerY + 3, 26, 5, 248, 250, 252);
  c.rect(flowerX - 15, flowerY + 8, 30, 6, 252, 253, 255);
  c.rect(flowerX - 12, flowerY + 14, 24, 4, 220, 228, 236);
  c.rect(flowerX - 7, flowerY + 7, 6, 4, 255, 255, 255);
  c.rect(flowerX + 4, flowerY + 9, 5, 3, 176, 188, 204);

  const stemTop = flowerY + 18;
  const stemX = cx + Math.round(sway / 3);
  const headTop = feet - 46;
  c.rect(stemX - 2, stemTop, 4, Math.max(4, headTop - stemTop + 2), 36, 142, 62);
  c.rect(stemX - 1, stemTop, 2, Math.max(4, headTop - stemTop + 2), 86, 196, 104);
  c.rect(stemX - 10, stemTop + 5, 8, 3, 48, 158, 72);
  c.rect(stemX - 12, stemTop + 3, 4, 5, 36, 142, 62);

  c.rect(cx - 7, headTop, 14, 5, 28, 78, 196);
  c.rect(cx - 13, headTop + 4, 26, 8, 36, 100, 224);
  c.rect(cx - 16, headTop + 10, 32, 18, 42, 112, 232);
  c.rect(cx - 14, headTop + 26, 28, 12, 34, 96, 216);
  c.rect(cx - 10, headTop + 36, 20, 6, 26, 76, 190);
  c.rect(cx - 9, headTop + 6, 10, 4, 86, 156, 246);

  const eyeY = headTop + 12;
  if (blink) {
    c.rect(cx - 15, eyeY + 5, 12, 3, 16, 16, 22);
    c.rect(cx + 3, eyeY + 5, 12, 3, 16, 16, 22);
  } else {
    c.rect(cx - 16, eyeY, 13, 12, 250, 252, 255);
    c.rect(cx + 3, eyeY, 13, 12, 250, 252, 255);
    c.rect(cx - 12, eyeY + 3, 6, 7, 14, 14, 20);
    c.rect(cx + 6, eyeY + 3, 6, 7, 14, 14, 20);
    c.rect(cx - 11, eyeY + 4, 2, 2, 250, 252, 255);
    c.rect(cx + 7, eyeY + 4, 2, 2, 250, 252, 255);
  }
  c.rect(cx - 5, headTop + 27, 10, 4, 236, 98, 48);

  c.rect(cx - 19, headTop + 24 + stride, 5, 9, 34, 96, 216);
  c.rect(cx + 14, headTop + 24 - stride, 5, 9, 34, 96, 216);
  c.rect(cx - 9, feet - 10 + Math.max(0, stride), 6, 10, 26, 76, 190);
  c.rect(cx + 3, feet - 10 + Math.max(0, -stride), 6, 10, 26, 76, 190);
  c.rect(cx - 11, feet - 2 + Math.max(0, stride), 9, 3, 20, 58, 160);
  c.rect(cx + 2, feet - 2 + Math.max(0, -stride), 9, 3, 20, 58, 160);
}

function bar(c, x, y, w, pct) {
  const h = 12;
  c.rect(x, y, w, h, 18, 28, 40);
  c.rect(x, y, w, 1, 110, 140, 170);
  c.rect(x, y + h - 1, w, 1, 110, 140, 170);
  c.rect(x, y, 1, h, 110, 140, 170);
  c.rect(x + w - 1, y, 1, h, 110, 140, 170);
  const fill = Math.max(0, Math.min(w - 4, Math.round(((w - 4) * pct) / 100)));
  const color = pct >= 90 ? [230, 80, 70] : pct >= 70 ? [230, 180, 60] : [70, 200, 110];
  if (fill > 0) c.rect(x + 2, y + 2, fill, h - 4, color[0], color[1], color[2]);
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function renderFrame(usage, frame) {
  const c = new Canvas();
  drawScene(c, frame);
  c.rect(0, 0, WIDTH, 20, 4, 8, 22);
  c.text("GROK BUILD", 6, 4, 2, 186, 230, 255);

  c.rect(0, SCENE_BOTTOM, WIDTH, HEIGHT - SCENE_BOTTOM, 4, 8, 22);
  c.text("GROK BUILDING", 6, 116, 2, 210, 230, 245);

  const cursorPct = Math.round(usage.cursorPercent);
  const otherPct = Math.round(usage.otherPercent);
  const cursorText = String(cursorPct) + "%";
  const otherText = String(otherPct) + "%";
  c.text("CURSOR", 6, 136, 2, 220, 234, 248);
  c.text(cursorText, WIDTH - 6 - c.textWidth(cursorText, 2), 136, 2, 240, 248, 255);
  bar(c, 6, 152, WIDTH - 12, cursorPct);
  c.text("OTHER", 6, 168, 2, 220, 234, 248);
  c.text(otherText, WIDTH - 6 - c.textWidth(otherText, 2), 168, 2, 240, 248, 255);
  bar(c, 6, 184, WIDTH - 12, otherPct);

  c.text("RESET IN", 6, 202, 2, 190, 210, 230);
  c.text(usage.resetLabel, 6 + c.textWidth("RESET IN", 2) + 8, 198, 3, 236, 246, 255);
  c.text(usage.resetStamp, WIDTH - 6 - c.textWidth(usage.resetStamp, 2), 222, 2, 220, 234, 248);
  return c.px;
}

function dpapiKey() {
  const ps = [
    "Add-Type -AssemblyName System.Security",
    "$ls = Get-Content -Raw (Join-Path $env:APPDATA 'Cursor\\Local State') | ConvertFrom-Json",
    "$raw = [Convert]::FromBase64String($ls.os_crypt.encrypted_key)",
    "$enc = $raw[5..($raw.Length-1)]",
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect([byte[]]$enc, $null, 'CurrentUser')",
    "$stdout = [Console]::OpenStandardOutput()",
    "$stdout.Write($plain, 0, $plain.Length)",
  ].join("; ");
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    windowsHide: true,
  });
}

function decryptToken(sealed, key) {
  const prefix = "cursor-safe-storage:v1:";
  if (!sealed.startsWith(prefix)) return sealed;
  const buf = Buffer.from(sealed.slice(prefix.length), "base64");
  if (buf.slice(0, 3).toString() !== "v10") throw new Error("로그인 저장 형식을 읽지 못했습니다");
  const nonce = buf.slice(3, 15);
  const tag = buf.slice(buf.length - 16);
  const data = buf.slice(15, buf.length - 16);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

function readAccessToken() {
  const sqlite3 = require(sqliteModule());
  return new Promise((resolve, reject) => {
    const dbPath = path.join(process.env.APPDATA, "Cursor", "User", "globalStorage", "state.vscdb");
    const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY);
    db.get("SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken'", (err, row) => {
      db.close();
      if (err) reject(err);
      else if (!row || !row.value) reject(new Error("Grok Build 로그인이 없습니다"));
      else resolve(String(row.value));
    });
  });
}

function accountId(token) {
  const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  const sub = String(payload.sub || "");
  return sub.includes("|") ? sub.split("|").pop() : sub;
}

async function dashboard(pathname, cookie, body) {
  const res = await fetch("https://cursor.com" + pathname, {
    method: body ? "POST" : "GET",
    headers: {
      Cookie: "WorkosCursorSessionToken=" + cookie,
      Origin: "https://cursor.com",
      Referer: "https://cursor.com/dashboard",
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error("사용량 조회 실패 " + res.status);
  return res.json();
}

function resetInfo(endIso) {
  const end = new Date(endIso);
  const ms = end.getTime() - Date.now();
  let resetLabel;
  if (ms <= 0) resetLabel = "0D";
  else if (ms < 86400000) resetLabel = Math.max(1, Math.ceil(ms / 3600000)) + "H";
  else resetLabel = Math.ceil(ms / 86400000) + "D";
  const stamp =
    pad2(end.getMonth() + 1) +
    "/" +
    pad2(end.getDate()) +
    " " +
    pad2(end.getHours()) +
    ":" +
    pad2(end.getMinutes());
  return { resetLabel, resetStamp: stamp, resetAt: end.toISOString() };
}

async function readUsage() {
  const key = dpapiKey();
  const sealed = await readAccessToken();
  const token = decryptToken(sealed, key);
  if (!token.startsWith("eyJ")) throw new Error("로그인 토큰을 열지 못했습니다");
  const cookie = encodeURIComponent(accountId(token) + "::" + token);
  const [summary, plan, period] = await Promise.all([
    dashboard("/api/usage-summary", cookie),
    dashboard("/api/dashboard/get-plan-info", cookie, {}),
    dashboard("/api/dashboard/get-current-period-usage", cookie, {}),
  ]);
  const weekly = plan && plan.planInfo && plan.planInfo.includedUsagePeriod === "INCLUDED_USAGE_PERIOD_WEEKLY";
  const planUsage = (period && period.planUsage) || {};
  const summaryPlan = summary && summary.individualUsage && summary.individualUsage.plan;
  const cursorPercent = weekly
    ? Number(planUsage.totalPercentUsed ?? planUsage.autoPercentUsed ?? 0)
    : Number(planUsage.autoPercentUsed ?? summaryPlan?.autoPercentUsed ?? 0);
  const otherPercent = weekly ? 0 : Number(planUsage.apiPercentUsed ?? summaryPlan?.apiPercentUsed ?? 0);
  const end =
    summary.billingCycleEnd ||
    (period && period.billingCycleEnd && String(period.billingCycleEnd).length > 12
      ? new Date(Number(period.billingCycleEnd)).toISOString()
      : null);
  const reset = resetInfo(end || new Date(Date.now() + 86400000).toISOString());
  return {
    planName: (plan && plan.planInfo && (plan.planInfo.planName || plan.planInfo.name)) || summary.membershipType,
    weekly,
    cursorPercent,
    otherPercent,
    ...reset,
  };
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
    sock.setTimeout(options.timeout || 4000, () => fail(new Error("timeout")));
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

async function probeClock(ip) {
  const base = "http://" + ip;
  try {
    const health = await request(base + "/api/v1/system/health", { timeout: 4000 });
    if (health.status === 200) return { ip, kind: "korean" };
  } catch {}
  try {
    const v = await request(base + "/v.json", { timeout: 4000 });
    if (v.status === 200) {
      const json = JSON.parse(v.body.toString("utf8"));
      if (typeof json.m === "string" && json.m.startsWith("SmallTV")) {
        return { ip, kind: json.m.startsWith("SmallTV-Ultra") ? "ultra" : "sdpro", model: json.m };
      }
    }
  } catch {}
  try {
    const app = await request(base + "/app.json", { timeout: 4000 });
    if (app.status === 200 && app.body.toString("utf8").includes("theme")) return { ip, kind: "ultra" };
  } catch {}
  return null;
}

function localPrefixes() {
  const prefixes = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === "IPv4" && !info.internal && !info.address.startsWith("169.254.")) {
        prefixes.add(info.address.split(".").slice(0, 3).join("."));
      }
    }
  }
  return [...prefixes];
}

async function findClock(explicit) {
  if (explicit) return probeClock(explicit);
  const jobs = [];
  for (const prefix of localPrefixes()) {
    for (let n = 1; n <= 254; n++) jobs.push(prefix + "." + n);
  }
  const found = [];
  const workers = 48;
  let index = 0;
  async function worker() {
    while (index < jobs.length) {
      const ip = jobs[index++];
      const hit = await probeClock(ip);
      if (hit) found.push(hit);
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return found[0] || null;
}

function multipart(field, filename, mime, bytes) {
  const boundary = "GrokClock" + crypto.randomBytes(8).toString("hex");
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

async function currentUltraImage(ip) {
  try {
    const img = await request("http://" + ip + "/img.json", { timeout: 4000 });
    if (img.status === 200) return JSON.parse(img.body.toString("utf8")).img || "";
  } catch {}
  return "";
}

async function readJson(url) {
  try {
    const res = await request(url, { timeout: 4000 });
    if (res.status === 200) return JSON.parse(res.body.toString("utf8"));
  } catch {}
  return null;
}

async function ultraShowing(ip, name) {
  const base = "http://" + ip;
  const app = await readJson(base + "/app.json");
  const img = await readJson(base + "/img.json");
  if (!app && !img) throw new Error("시계 응답이 없습니다");
  return Boolean(app && Number(app.theme) === 3 && img && img.img === "/image/" + name);
}

async function ultraHasFile(ip, name, gif) {
  try {
    const saved = await request("http://" + ip + "/image/" + name, { timeout: 12000 });
    return saved.status === 200 && saved.body.equals(gif);
  } catch {
    return false;
  }
}

async function showUltra(ip, name) {
  const base = "http://" + ip;
  const album = await readJson(base + "/album.json");
  if (album && album.autoplay) await request(base + "/set?i_i=" + Number(album.i_i || 0) + "&autoplay=0", { timeout: 4000 });
  const app = await readJson(base + "/app.json");
  if (!app || Number(app.theme) !== 3) await request(base + "/set?theme=3", { timeout: 4000 });
  const img = await readJson(base + "/img.json");
  if (!img || img.img !== "/image/" + name) {
    const shown = await request(base + "/set?img=" + encodeURIComponent("/image/" + name), { timeout: 4000 });
    if (shown.status !== 200) throw new Error("사진 표시 전환에 실패했습니다");
  }
}

async function uploadUltra(ip, gif) {
  const base = "http://" + ip;
  const showing = await currentUltraImage(ip);
  const name = showing.endsWith("grokbuild-a.gif") ? "grokbuild-b.gif" : "grokbuild-a.gif";
  let uploaded = false;
  for (const field of ["image", "file"]) {
    const part = multipart(field, name, "image/gif", gif);
    const res = await request(
      base + "/doUpload?dir=/image/",
      { method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=" + part.boundary }, timeout: 20000 },
      part.body
    );
    if (res.status >= 200 && res.status < 300) {
      uploaded = true;
      break;
    }
  }
  if (!uploaded) throw new Error("GIF 업로드가 거절되었습니다");
  const saved = await request(base + "/image/" + name, { timeout: 12000 });
  if (saved.status !== 200 || !saved.body.equals(gif)) throw new Error("시계에 저장된 GIF가 보낸 파일과 다릅니다");
  await showUltra(ip, name);
  return name;
}

async function uploadKorean(ip, gif) {
  const base = "http://" + ip;
  const name = "grokbuild.gif";
  const part = multipart("upload", name, "image/gif", gif);
  const res = await request(
    base + "/api/v1/gif",
    { method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=" + part.boundary }, timeout: 15000 },
    part.body
  );
  if (res.status < 200 || res.status >= 300) throw new Error("GIF 업로드가 거절되었습니다");
  const play = await request(
    base + "/api/v1/gif/play",
    { method: "POST", headers: { "Content-Type": "application/json" }, timeout: 4000 },
    Buffer.from(JSON.stringify({ name }))
  );
  if (play.status < 200 || play.status >= 300) throw new Error("GIF 재생에 실패했습니다");
}

function encodeGif(frames, delayCs) {
  const palette = [];
  const indexOf = new Map();
  function colorIndex(r, g, b) {
    const key = (r << 16) | (g << 8) | b;
    if (indexOf.has(key)) return indexOf.get(key);
    if (palette.length >= 256) return 0;
    const idx = palette.length;
    palette.push([r, g, b]);
    indexOf.set(key, idx);
    return idx;
  }
  const indexed = frames.map((rgba) => {
    const out = Buffer.alloc(WIDTH * HEIGHT);
    for (let i = 0, p = 0; i < rgba.length; i += 4, p++) out[p] = colorIndex(rgba[i], rgba[i + 1], rgba[i + 2]);
    return out;
  });
  while (palette.length < 2) palette.push([0, 0, 0]);
  let bits = 1;
  while (1 << bits < palette.length) bits++;
  const tableSize = 1 << bits;
  while (palette.length < tableSize) palette.push([0, 0, 0]);

  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const push16 = (n) => {
    bytes.push(n & 255, (n >> 8) & 255);
  };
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
      if (dict.has(key)) {
        prefix = dict.get(key);
      } else {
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
    bytes.push(0x21, 0xf9, 4, 0x04, delayCs & 255, (delayCs >> 8) & 255, 0, 0);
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

function pngToJpeg(pngPath, jpgPath) {
  const ps =
    "Add-Type -AssemblyName System.Drawing; " +
    "$img = [System.Drawing.Image]::FromFile('" +
    pngPath.replace(/'/g, "''") +
    "'); " +
    "$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }; " +
    "$ep = New-Object System.Drawing.Imaging.EncoderParameters 1; " +
    "$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, 85L); " +
    "$img.Save('" +
    jpgPath.replace(/'/g, "''") +
    "', $codec, $ep); $img.Dispose()";
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true });
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

async function once(options) {
  fs.mkdirSync(OUT, { recursive: true });
  const usage = options.usage || (await readUsage());
  const frames = [];
  const frameCount = 8;
  for (let i = 0; i < frameCount; i++) frames.push(renderFrame(usage, i));
  const png = encodePng(WIDTH, HEIGHT, frames[0]);
  const pngPath = path.join(OUT, "preview.png");
  fs.writeFileSync(pngPath, png);
  const jpgPath = path.join(OUT, "preview.jpg");
  pngToJpeg(pngPath, jpgPath);
  const gif = encodeGif(frames, 16);
  fs.writeFileSync(path.join(OUT, "preview.gif"), gif);
  return { usage, pngPath, jpgPath, jpeg: fs.readFileSync(jpgPath), gif };
}

const STATE = path.join(OUT, "clock-state.json");
const MIN_INTERVAL_SEC = 60;
const DEFAULT_INTERVAL_SEC = 600;
const DEFAULT_RESEND_SEC = 3600;

function secondsArg(name, fallback, min) {
  const raw = Number(argValue(name) || fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.round(raw));
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE, "utf8"));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

async function main() {
  const onceMode = process.argv.includes("--once");
  const ipArg = argValue("--ip");
  const intervalMs = secondsArg("--interval", DEFAULT_INTERVAL_SEC, MIN_INTERVAL_SEC) * 1000;
  const resendMs = secondsArg("--resend", DEFAULT_RESEND_SEC, MIN_INTERVAL_SEC) * 1000;
  let clock = null;

  const sample = process.argv.includes("--sample");
  const tick = async () => {
    const rendered = await once({
      gif: true,
      usage: sample
        ? {
            planName: "Pro+",
            weekly: false,
            cursorPercent: 42,
            otherPercent: 8,
            resetLabel: "9D",
            resetStamp: "01/04 18:46",
          }
        : undefined,
    });
    const u = rendered.usage;
    console.log(
      [
        "plan=" + u.planName,
        "CURSOR=" + Math.round(u.cursorPercent) + "%",
        "OTHER=" + Math.round(u.otherPercent) + "%",
        "reset=" + u.resetLabel,
        u.resetStamp,
      ].join(" ")
    );
    if (sample) {
      console.log("sample preview=" + rendered.pngPath);
      return;
    }
    if (!clock) clock = await findClock(ipArg);
    if (!clock) {
      console.log("clock=not-found preview=" + rendered.pngPath);
      return;
    }
    const payload = rendered.gif;
    const hash = crypto.createHash("sha256").update(payload).digest("hex");
    const state = readState();
    const sameTarget = state.ip === clock.ip && state.kind === clock.kind;

    if (sameTarget && state.hash === hash) {
      if (clock.kind !== "ultra" || (await ultraShowing(clock.ip, state.name))) {
        console.log("clock=" + clock.ip + " unchanged");
        return;
      }
      if (Date.now() - (state.restoredAt || 0) < resendMs) {
        console.log("clock=" + clock.ip + " screen changed, restore later");
        return;
      }
      let name = state.name;
      if (await ultraHasFile(clock.ip, name, payload)) await showUltra(clock.ip, name);
      else name = await uploadUltra(clock.ip, payload);
      writeState({ ...state, name, restoredAt: Date.now() });
      console.log("clock=" + clock.ip + " restored");
      return;
    }

    let name;
    if (clock.kind === "korean") {
      await uploadKorean(clock.ip, payload);
      name = "grokbuild.gif";
    } else if (clock.kind === "ultra") {
      name = await uploadUltra(clock.ip, payload);
    } else {
      throw new Error("지원하지 않는 시계 종류입니다: " + clock.kind);
    }
    const now = Date.now();
    writeState({ ip: clock.ip, kind: clock.kind, hash, name, uploadedAt: now, restoredAt: now });
    console.log("clock=" + clock.ip + " kind=" + clock.kind + " updated");
  };

  await tick();
  if (onceMode) return;
  setInterval(() => {
    tick().catch((err) => console.error(err.message || err));
  }, intervalMs);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

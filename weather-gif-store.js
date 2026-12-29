"use strict";

const net = require("net");

const GIF_PATH_PREFIX = "/gif/";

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

function selectedName(value) {
  const text = String(value || "");
  const slash = text.lastIndexOf("/");
  return slash >= 0 ? text.slice(slash + 1) : text;
}

async function readSelectedGif(ip) {
  try {
    const res = await request("http://" + ip + "/gif.json", { timeout: 4000 });
    if (res.status !== 200) return "";
    const info = JSON.parse(res.body.toString("utf8"));
    return selectedName(info.gif);
  } catch {
    return "";
  }
}

async function readSavedGif(ip, name) {
  try {
    const res = await request("http://" + ip + GIF_PATH_PREFIX + name, { timeout: 12000 });
    if (res.status === 200) return res.body;
  } catch {}
  return null;
}

async function uploadGif(ip, name, gif) {
  const base = "http://" + ip;
  let uploaded = false;
  for (const field of ["file", "image"]) {
    const part = multipart(field, name, "image/gif", gif);
    const res = await request(
      base + "/doUpload?dir=/gif",
      { method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=" + part.boundary }, timeout: 20000 },
      part.body
    );
    if (res.status >= 200 && res.status < 300) {
      uploaded = true;
      break;
    }
  }
  if (!uploaded) throw new Error("GIF 업로드가 거절되었습니다");
  const saved = await readSavedGif(ip, name);
  if (!saved || !saved.equals(gif)) throw new Error("시계에 저장된 GIF가 보낸 파일과 다릅니다");
}

async function selectGif(ip, name) {
  const shown = await request("http://" + ip + "/set?gif=" + encodeURIComponent(GIF_PATH_PREFIX + name), { timeout: 8000 });
  if (shown.status !== 200) throw new Error("날씨 화면 GIF 전환에 실패했습니다");
}

async function syncGif(ip, name, gif) {
  const saved = await readSavedGif(ip, name);
  const sameFile = Boolean(saved && saved.equals(gif));
  let uploaded = false;
  if (!sameFile) {
    await uploadGif(ip, name, gif);
    uploaded = true;
  }
  const selected = (await readSelectedGif(ip)) === name;
  let switched = false;
  if (!selected) {
    await selectGif(ip, name);
    switched = true;
  }
  return { uploaded, switched, unchanged: !uploaded && !switched };
}

module.exports = { syncGif, readSavedGif, readSelectedGif };

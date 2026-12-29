"use strict";

const fs = require("fs");
const path = require("path");
const { syncGif } = require("./weather-gif-store");

const OUT = path.join(__dirname, "out", "weather-char.gif");
const ASSET = path.join(__dirname, "assets", "weather-char.gif");
const NAME = "bluehair.gif";
const MIN_INTERVAL_SEC = 60;
const DEFAULT_INTERVAL_SEC = 600;

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

function intervalSec() {
  const raw = Number(argValue("--interval") || DEFAULT_INTERVAL_SEC);
  if (!Number.isFinite(raw)) return DEFAULT_INTERVAL_SEC;
  return Math.max(MIN_INTERVAL_SEC, Math.round(raw));
}

async function tick(ip) {
  const file = fs.existsSync(OUT) ? OUT : ASSET;
  if (!fs.existsSync(file)) throw new Error("캐릭터 GIF가 없습니다: " + file);
  const gif = fs.readFileSync(file);
  const result = await syncGif(ip, NAME, gif);
  if (result.unchanged) console.log("clock=" + ip + " unchanged");
  else console.log("clock=" + ip + " uploaded=" + result.uploaded + " switched=" + result.switched);
}

async function main() {
  const ip = argValue("--ip");
  if (!ip) throw new Error("시계 IP가 필요합니다. --ip 172.20.1.50 처럼 지정하세요");
  const once = process.argv.includes("--once");
  const wait = intervalSec() * 1000;
  await tick(ip);
  if (once) return;
  setInterval(() => {
    tick(ip).catch((err) => console.error(err.message || err));
  }, wait);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});

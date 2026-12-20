// Orbit Quests demo server (Enzonic entry point).
// Serves the demo page immediately on PORT (default 24448)
// so the public URL answers right away. The live testnet demo runs on demand
// via POST /api/run-demo (one at a time, 5-minute cooldown) in a child
// process; it uses throwaway friendbot accounts, testnet only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const page = await readFile(path.join(dir, 'public', 'index.html'), 'utf8');

let running = false;
let lastRunAt = 0;
const COOLDOWN_MS = 5 * 60 * 1000;

function runDemo(res) {
  const now = Date.now();
  if (running) {
    res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('A demo run is already in progress. Try again in a minute.');
  }
  if (now - lastRunAt < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - (now - lastRunAt)) / 1000);
    res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end(`Cooldown: the live demo can run once every 5 minutes. Try again in ${wait}s. The verified 2026-12-19 run above shows the same flow.`);
  }
  running = true;
  lastRunAt = now;
  const child = spawn(process.execPath, [path.join(dir, 'src', 'demo.js')], { cwd: dir });
  let out = '';
  const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => {
    clearTimeout(timer);
    running = false;
    res.writeHead(code === 0 ? 200 : 500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(out + (code === 0 ? '\nDemo completed on Stellar testnet.\n' : `\nDemo exited with code ${code}.\n`));
  });
}

const port = process.env.PORT || 24448;
http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/api/run-demo') return runDemo(res);
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('ok\n');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(port, process.env.SERVER_IP || '0.0.0.0', () => console.log('Orbit Quests demo page listening on', port));

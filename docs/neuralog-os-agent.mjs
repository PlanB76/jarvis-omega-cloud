#!/usr/bin/env node
/**
 * NEURALOG OMNI-OS Desktop Agent v23.0 (Standalone, Zero Dependencies)
 * Connects the HTTPS NEURALOG PWA (https://mircopregnolato.it/jarvis/) to ANY
 * Windows, macOS, or Linux desktop OS for real 360° app, LLM & media control.
 *
 * Security:
 * - Binds strictly to 127.0.0.1:4200 (never exposed to LAN/Internet)
 * - Strict CORS + Private Network Access allowlist (NEURALOG origins only)
 * - Protected Process Safety Gate (never closes browser/IDE/system processes)
 *
 * Usage: node neuralog-os-agent.mjs
 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number(process.env.NEURALOG_AGENT_PORT || 4200);
const VERSION = '23.0-NEURALOG-OMNI-OS-AGENT';
const PROTECTED_RX = /^(brave|antigravity|whatsapp|openmausbot|mausbot|explorer|winlogon|csrss|lsass|services|smss|system|svchost|dwm|taskmgr|node|cloudflared)$/i;
const TRUSTED_ORIGINS = new Set([
  'https://mircopregnolato.it',
  'https://www.mircopregnolato.it',
  'https://jarvis-omega.crabbyeco.workers.dev',
  'https://jarvis-omega-mirror.crabbyeco.workers.dev',
  'https://planb76.github.io',
  'http://127.0.0.1:4200',
  'http://localhost:4200',
]);

const LLM_SIGS = [
  { id: 'chatgpt', name: 'ChatGPT', match: /chatgpt|openai/i, webUrl: 'https://chatgpt.com/' },
  { id: 'gemini', name: 'Google Gemini', match: /\bgemini\b|\bbard\b/i, webUrl: 'https://gemini.google.com/' },
  { id: 'claude', name: 'Claude', match: /\bclaude\b|anthropic/i, webUrl: 'https://claude.ai/' },
  { id: 'copilot', name: 'Microsoft Copilot', match: /\bcopilot\b/i, webUrl: 'https://copilot.microsoft.com/' },
  { id: 'perplexity', name: 'Perplexity AI', match: /perplexity/i, webUrl: 'https://www.perplexity.ai/' },
  { id: 'ollama', name: 'Ollama', match: /\bollama\b/i, webUrl: 'http://127.0.0.1:11434/' },
  { id: 'lmstudio', name: 'LM Studio', match: /lm\s*studio/i, webUrl: 'https://lmstudio.ai/' },
  { id: 'vscode', name: 'VS Code', match: /visual\s*studio\s*code|\bvscode\b/i, webUrl: null },
  { id: 'obsidian', name: 'Obsidian', match: /\bobsidian\b/i, webUrl: 'obsidian://open' },
];

const EXTRA = {
  gmail: 'https://mail.google.com/',
  mail: 'https://mail.google.com/',
  chatgpt: 'https://chatgpt.com/',
  gemini: 'https://gemini.google.com/',
  claude: 'https://claude.ai/',
  perplexity: 'https://www.perplexity.ai/',
  copilot: process.platform === 'win32' ? 'ms-copilot:' : 'https://copilot.microsoft.com/',
  whatsapp: 'https://web.whatsapp.com/',
  telegram: 'https://web.telegram.org/',
  spotify: 'https://open.spotify.com/',
  youtube: 'https://www.youtube.com/',
  maps: 'https://maps.google.com/',
  drive: 'https://drive.google.com/',
  notepad: process.platform === 'win32' ? 'notepad.exe' : 'TextEdit',
  calc: process.platform === 'win32' ? 'calc.exe' : 'Calculator',
  explorer: process.platform === 'win32' ? 'explorer.exe' : '.',
  settings: process.platform === 'win32' ? 'ms-settings:' : 'x-apple.systempreferences:',
};

function applyCors(req, res) {
  const o = String(req.headers.origin || '');
  if (o && TRUSTED_ORIGINS.has(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Vary', 'Origin');
  }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve({}); }
    });
  });
}

async function scanApps() {
  const apps = [];
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-StartApps | Sort-Object Name | Select-Object -First 200 Name,AppID | ConvertTo-Json -Compress'], { timeout: 10000, windowsHide: true });
      const parsed = JSON.parse(String(stdout || '[]').trim());
      for (const it of (Array.isArray(parsed) ? parsed : [parsed])) {
        if (it?.Name && it?.AppID) apps.push({ name: String(it.Name).trim(), id: String(it.AppID).trim() });
      }
    } else if (process.platform === 'darwin') {
      for (const dir of ['/Applications', path.join(os.homedir(), 'Applications')]) {
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.app')) apps.push({ name: f.replace(/\.app$/i, ''), id: path.join(dir, f) });
      }
    } else {
      for (const dir of ['/usr/share/applications', path.join(os.homedir(), '.local', 'share', 'applications')]) {
        if (!fs.existsSync(dir)) continue;
        for (const f of fs.readdirSync(dir)) if (f.endsWith('.desktop')) apps.push({ name: f.replace(/\.desktop$/i, ''), id: f.replace(/\.desktop$/i, '') });
      }
    }
  } catch {}
  return apps;
}

async function openApp(target) {
  const apps = await scanApps();
  const low = String(target || '').trim().toLowerCase();
  const hit = apps.find((a) => a.name.toLowerCase() === low || a.name.toLowerCase().includes(low));
  if (hit) {
    if (process.platform === 'win32') spawn('explorer.exe', [`shell:AppsFolder\\${hit.id}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else if (process.platform === 'darwin') spawn('open', ['-a', hit.id], { detached: true, stdio: 'ignore' }).unref();
    else spawn('gtk-launch', [hit.id], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, app: hit.name, message: `Aperto ${hit.name}.` };
  }
  const ex = EXTRA[low];
  if (ex) {
    if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', '', ex], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [ex], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [ex], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true, app: target, message: `Aperto ${target}.` };
  }
  return { ok: false, error: `App "${target}" non trovata.` };
}

async function mediaKey(act) {
  const map = { volume_up: 175, volume_down: 174, volume_mute: 173, media_play_pause: 179, media_next: 176, media_prev: 177 };
  const code = map[act];
  if (!code) return { ok: false, error: 'Azione media non valida.' };
  if (process.platform === 'win32') {
    const rep = act.startsWith('volume_') && act !== 'volume_mute' ? 5 : 1;
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$w = New-Object -ComObject WScript.Shell; 1..${rep} | ForEach-Object { $w.SendKeys([char]${code}) }`], { timeout: 5000, windowsHide: true });
    return { ok: true, message: `Comando ${act} eseguito.` };
  }
  return { ok: false, error: 'Usa controlli media di sistema su questo OS.' };
}

http.createServer(async (req, res) => {
  applyCors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/api/os/status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, version: VERSION, platform: process.platform, hostname: os.hostname(), arch: process.arch, capabilities: ['scan_apps', 'scan_llms', 'open_app', 'close_app_safe', 'media', 'volume', 'lock_screen'] });
  }
  if (url.pathname === '/api/os/apps' && req.method === 'GET') {
    const apps = await scanApps();
    return sendJson(res, 200, { ok: true, platform: process.platform, count: apps.length, apps, windows: [] });
  }
  if (url.pathname === '/api/os/llms' && req.method === 'GET') {
    const apps = await scanApps();
    const installed = LLM_SIGS.map((s) => {
      const h = apps.find((a) => s.match.test(a.name) || s.match.test(a.id));
      return h ? { id: s.id, name: s.name, appName: h.name, mode: 'desktop' } : null;
    }).filter(Boolean);
    return sendJson(res, 200, { ok: true, platform: process.platform, count: installed.length, installed });
  }
  if (url.pathname === '/api/os/action' && req.method === 'POST') {
    const b = await readJson(req);
    const act = String(b.action || '').toLowerCase();
    if (act === 'open' || act === 'launch') return sendJson(res, 200, await openApp(b.app || b.value || ''));
    if (['volume_up', 'volume_down', 'volume_mute', 'media_play_pause', 'media_next', 'media_prev'].includes(act)) return sendJson(res, 200, await mediaKey(act));
    if (act === 'close') {
      const name = String(b.app || '').replace(/[^a-zA-Z0-9._\-\s]/g, '').trim();
      if (PROTECTED_RX.test(name)) return sendJson(res, 403, { ok: false, blocked: true, error: `Processo protetto: ${name}` });
      return sendJson(res, 200, { ok: false, error: 'Chiusura disponibile sul server completo PC.' });
    }
    if (act === 'lock_screen' && process.platform === 'win32') {
      spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return sendJson(res, 200, { ok: true, message: 'Schermo bloccato.' });
    }
    return sendJson(res, 400, { ok: false, error: 'Azione non supportata.' });
  }
  sendJson(res, 404, { ok: false, error: 'not_found' });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`[NEURALOG OMNI-OS AGENT] v${VERSION} attivo su http://127.0.0.1:${PORT} (${process.platform})`);
});

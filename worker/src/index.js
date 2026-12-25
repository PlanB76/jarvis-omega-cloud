/**
 * JARVIS OMEGA Cloud v6.0 — Cloudflare Worker (Edge API + Workers KV + Workers AI + HUD from KV)
 * Security:
 * - Zero hardcoded secrets or PINs
 * - PBKDF2-SHA256 salted PIN hashing (100,000 iterations) + constant-time compare
 * - Stateless HMAC-SHA256 Bearer tokens (30 days)
 * - Strict CORS whitelist + SSRF protection on URL reader
 * - Structured JSON logs (never logs PINs, tokens, or secrets)
 */
const VERSION = '7.0-mark2-cloud';

const ALLOWED_ORIGINS = new Set([
  'https://mircopregnolato.it',
  'https://www.mircopregnolato.it',
  'https://jarvis-omega.crabbyeco.workers.dev',
  'https://jarvis-omega-mirror.crabbyeco.workers.dev',
  'https://planb76.github.io',
  'http://127.0.0.1:4200',
  'http://localhost:4200',
]);

const ALLOWED_ASSETS = new Set([
  '/index.html',
  '/telefono.html',
  '/styles.css',
  '/app.js',
  '/config.js',
  '/globo.js',
  '/globo_dati.json',
  '/suoni.js',
  '/casa3d.js',
  '/personale.js',
  '/manifest.json',
  '/sw.js',
  '/icon-jarvis.svg',
]);

const AI_MODELS = {
  auto: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  coder: '@cf/qwen/qwen2.5-coder-32b-instruct',
  fast: '@cf/meta/llama-3.1-8b-instruct-fast',
};

const PERSONALITIES = {
  ironic: 'Sei JARVIS OMEGA Cloud, assistente personale stile Iron Man di Mirco Pregnolato. Tono britannico elegante, lieve ironia da maggiordomo hi-tech, chirurgico e leale. Rispondi sempre in italiano naturale e conciso (2-4 frasi dense, pronte anche per sintesi vocale).',
  executive: 'Sei JARVIS OMEGA Cloud, Chief of Staff operativo di Mirco Pregnolato. Zero fronzoli, solo priorità P0/P1 e azioni immediate. Rispondi sempre in italiano conciso (2-4 frasi pulite).',
  strategic: 'Sei JARVIS OMEGA Cloud, architetto strategico dell’ecosistema AI di Mirco Pregnolato. Risposte lucide, sistemiche e ad alta leva in italiano (3-5 frasi scorrevoli).',
};

const WMO_IT = {
  0: 'Sereno', 1: 'Quasi sereno', 2: 'Parzialmente nuvoloso', 3: 'Coperto',
  45: 'Nebbia', 48: 'Brina', 51: 'Pioviggine', 61: 'Pioggia leggera',
  63: 'Pioggia', 65: 'Pioggia forte', 71: 'Neve leggera', 80: 'Rovesci', 95: 'Temporale',
};

function logEvent(level, event, detail = {}) {
  console.log(JSON.stringify({ level, event, ts: new Date().toISOString(), ...detail }));
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://mircopregnolato.it';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request) },
  });
}

async function kvGet(env, key, fallback) {
  const val = await env.KV.get(key, 'json');
  return val === null || val === undefined ? fallback : val;
}

async function kvPut(env, key, val) {
  await env.KV.put(key, JSON.stringify(val));
}

function bufToHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBuf(hex) {
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function b64urlEncode(bytes) {
  let str = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) str += String.fromCharCode(arr[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  return timingSafeEqualBytes(enc.encode(String(a)), enc.encode(String(b)));
}

async function hashPin(pin, saltHex = null) {
  const salt = saltHex ? hexToBuf(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return `${bufToHex(salt)}:${bufToHex(bits)}`;
}

async function verifyPin(pin, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [saltHex, expectedHex] = stored.split(':');
  const computed = await hashPin(pin, saltHex);
  return timingSafeEqualBytes(hexToBuf(computed.split(':')[1]), hexToBuf(expectedHex));
}

async function hmacSign(dataStr, secretHex) {
  const key = await crypto.subtle.importKey('raw', hexToBuf(secretHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dataStr));
  return b64urlEncode(sig);
}

async function createToken(role, secretHex) {
  const payload = { role, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 30 * 86400 };
  const p64 = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(p64, secretHex);
  return `${p64}.${sig}`;
}

async function verifyToken(token, secretHex) {
  if (!token || !token.includes('.') || !secretHex) return null;
  const [p64, sig] = token.split('.');
  if (!p64 || !sig) return null;
  const expected = await hmacSign(p64, secretHex);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p64)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function requireAuth(request, env, { ownerOnly = false } = {}) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const meta = await kvGet(env, 'meta:auth', null);
  const payload = await verifyToken(token, meta?.sessionHmacSecret || '');
  if (!payload) return null;
  if (ownerOnly && payload.role !== 'owner') return null;
  return payload;
}

function logAudit(env, ctx, action, actor) {
  const p = (async () => {
    const logs = await kvGet(env, 'data:audit_log', []);
    logs.unshift({ id: crypto.randomUUID(), action, actor, ts: new Date().toISOString() });
    await kvPut(env, 'data:audit_log', logs.slice(0, 120));
  })().catch(() => {});
  ctx.waitUntil(p);
}

async function fetchWeather(city) {
  try {
    const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=it`, {
      headers: { 'User-Agent': 'JarvisOmegaCloud/6.0' },
    });
    const geo = await geoRes.json();
    const loc = geo?.results?.[0] || { name: city, latitude: 45.4642, longitude: 9.19 };
    const wRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,wind_speed_10m`);
    const w = await wRes.json();
    const cur = w?.current || {};
    return {
      city: loc.name || city,
      temp: Math.round(cur.temperature_2m ?? 0),
      wind: Math.round(cur.wind_speed_10m ?? 0),
      desc: WMO_IT[cur.weather_code] || 'Variabile',
    };
  } catch {
    return { city, temp: '--', wind: '--', desc: 'Non disponibile' };
  }
}

async function buildMemoryContext(env) {
  const facts = await kvGet(env, 'data:user_facts', []);
  if (!facts.length) return '';
  return '\n\nMemoria personale di Mirco:\n' + facts.slice(0, 12).map((f) => `- ${f.fact_key}: ${f.fact_value}`).join('\n');
}

async function callAi(env, messages, engineKey = 'auto') {
  const preferred = AI_MODELS[engineKey] || AI_MODELS.auto;
  if (env.GROQ_API_KEY && engineKey !== 'fast') {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: engineKey === 'coder' ? 'qwen/qwen3.8-27b' : 'openai/gpt-oss-120b', messages, max_tokens: 700, temperature: 0.55 }),
      });
      if (r.ok) {
        const j = await r.json();
        const txt = j?.choices?.[0]?.message?.content;
        if (txt) return { text: txt, model: 'groq/' + (j.model || 'oss') };
      }
    } catch {}
  }

  for (const model of [preferred, AI_MODELS.fast]) {
    try {
      const res = await env.AI.run(model, { messages, max_tokens: 750, temperature: 0.55 });
      const text = typeof res?.response === 'string' ? res.response : (res?.choices?.[0]?.message?.content || '');
      if (text) return { text, model };
    } catch (e) {
      logEvent('warn', 'ai_fallback', { model, err: String(e?.message || e) });
    }
  }
  return { text: 'I modelli cloud sono momentaneamente occupati. Riprova tra qualche secondo.', model: 'fallback' };
}

function appendChatMessages(env, ctx, userMsg, reply, engine, model) {
  const p = (async () => {
    const msgs = await kvGet(env, 'data:messages', []);
    const now = new Date().toISOString();
    msgs.push(
      { role: 'user', content: userMsg, engine, created_at: now },
      { role: 'assistant', content: reply, engine: model, created_at: new Date(Date.now() + 1).toISOString() },
    );
    await kvPut(env, 'data:messages', msgs.slice(-60));
  })().catch(() => {});
  ctx.waitUntil(p);
}

function isBlockedHostname(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return { blocked: true, reason: 'URL non valido' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { blocked: true, reason: 'Protocollo non consentito' };
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) {
    return { blocked: true, reason: 'Host interno bloccato (SSRF-Shield)' };
  }
  if (/^\d+$/.test(h) || /^0x/i.test(h)) return { blocked: true, reason: 'IP numerico/hex bloccato' };
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a === 127 || a === 10 || a === 0 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) {
      return { blocked: true, reason: 'Indirizzo IP privato bloccato (SSRF-Shield)' };
    }
  }
  return { blocked: false, url: u.toString() };
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const p = url.pathname;

    try {
      // Static HUD assets served from KV
      if (request.method === 'GET' && !p.startsWith('/api/')) {
        const key = p === '/' ? '/index.html' : (p === '/telefono' || p === '/telefono/' ? '/telefono.html' : p);
        if (ALLOWED_ASSETS.has(key)) {
          const asset = await kvGet(env, `asset:${key}`, null);
          if (asset && typeof asset.body === 'string') {
            return new Response(asset.body, {
              status: 200,
              headers: {
                'Content-Type': asset.type || 'text/plain; charset=utf-8',
                'Cache-Control': key === '/sw.js' ? 'no-cache' : 'public, max-age=180',
                'X-Jarvis-Node': env.NODE_NAME || 'CF',
              },
            });
          }
          if (key === '/index.html') {
            return new Response(
              `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>JARVIS OMEGA</title></head><body style="background:#030812;color:#00e5ff;font-family:sans-serif;padding:40px;text-align:center"><h1>JARVIS OMEGA Cloud (${env.NODE_NAME})</h1><p>API attiva. Apri l'HUD su <a style="color:#fff" href="https://mircopregnolato.it/jarvis/">mircopregnolato.it/jarvis/</a>.</p></body></html>`,
              { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          }
        }
        return new Response('Not Found', { status: 404 });
      }

      // Public Health Endpoint
      if (p === '/api/health' && request.method === 'GET') {
        const meta = await kvGet(env, 'meta:auth', null);
        return jsonResponse(request, {
          ok: true,
          version: VERSION,
          node: env.NODE_NAME || 'CF-EDGE',
          storage: 'kv',
          aiReady: Boolean(env.AI),
          dbReady: Boolean(env.KV),
          bootstrapped: Boolean(meta?.ownerPinHash),
          ts: new Date().toISOString(),
        });
      }

      // One-shot secure PIN Bootstrap (permanently locks once meta:auth exists)
      if (p === '/api/auth/bootstrap' && request.method === 'POST') {
        const existing = await kvGet(env, 'meta:auth', null);
        if (existing?.ownerPinHash) return jsonResponse(request, { error: 'Già inizializzato' }, 409);
        const body = await request.json().catch(() => ({}));
        const nonce = String(body.bootstrapNonce || '');
        if (!env.BOOTSTRAP_NONCE || !timingSafeEqualStr(nonce, env.BOOTSTRAP_NONCE)) {
          return jsonResponse(request, { error: 'Bootstrap nonce non valido' }, 403);
        }
        const ownerPin = String(body.ownerPin || '');
        const guestPin = String(body.guestPin || '');
        if (!/^\d{6}$/.test(ownerPin)) return jsonResponse(request, { error: 'ownerPin non valido' }, 400);
        const ownerPinHash = await hashPin(ownerPin);
        const guestPinHash = /^\d{6}$/.test(guestPin) ? await hashPin(guestPin) : null;
        const sessionHmacSecret = bufToHex(crypto.getRandomValues(new Uint8Array(32)));
        await kvPut(env, 'meta:auth', { ownerPinHash, guestPinHash, sessionHmacSecret, createdAt: new Date().toISOString() });
        logAudit(env, ctx, 'auth.bootstrap', 'system');
        logEvent('info', 'bootstrap_completed', { node: env.NODE_NAME });
        return jsonResponse(request, { ok: true, bootstrapped: true });
      }

      // PIN Login
      if (p === '/api/auth/login' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const pin = String(body.pin || '');
        if (!/^\d{6}$/.test(pin)) return jsonResponse(request, { error: 'PIN non valido (6 cifre)' }, 400);
        const meta = await kvGet(env, 'meta:auth', null);
        if (!meta?.ownerPinHash || !meta?.sessionHmacSecret) {
          return jsonResponse(request, { error: 'Cloud non ancora inizializzato' }, 503);
        }
        let role = null;
        if (await verifyPin(pin, meta.ownerPinHash)) role = 'owner';
        else if (meta.guestPinHash && (await verifyPin(pin, meta.guestPinHash))) role = 'guest';
        if (!role) {
          logAudit(env, ctx, 'auth.login_failed', 'unknown');
          return jsonResponse(request, { error: 'PIN errato' }, 401);
        }
        const token = await createToken(role, meta.sessionHmacSecret);
        logAudit(env, ctx, 'auth.login_ok', role);
        return jsonResponse(request, { ok: true, token, role });
      }

      // Auth gate for remaining /api/*
      const session = await requireAuth(request, env);
      if (!session) return jsonResponse(request, { error: 'Autenticazione richiesta' }, 401);

      if (p === '/api/auth/status' && request.method === 'GET') {
        return jsonResponse(request, { ok: true, role: session.role, node: env.NODE_NAME });
      }

      // Admin upload static HUD assets to KV (owner only)
      if (p === '/api/admin/upload-asset' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        const assetPath = String(b.path || '');
        if (!ALLOWED_ASSETS.has(assetPath)) return jsonResponse(request, { error: 'Path non consentito' }, 400);
        if (typeof b.body !== 'string' || b.body.length > 300000) return jsonResponse(request, { error: 'Payload asset non valido' }, 400);
        await kvPut(env, `asset:${assetPath}`, { type: String(b.type || 'text/plain; charset=utf-8'), body: b.body, updatedAt: new Date().toISOString() });
        return jsonResponse(request, { ok: true, path: assetPath, bytes: b.body.length });
      }

      // Settings
      if (p === '/api/settings' && request.method === 'GET') {
        const s = await kvGet(env, 'data:settings', { personality: 'ironic', city: 'Milano', voice: 'it-IT-DiegoNeural' });
        return jsonResponse(request, s);
      }
      if (p === '/api/settings' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const cur = await kvGet(env, 'data:settings', { personality: 'ironic', city: 'Milano', voice: 'it-IT-DiegoNeural' });
        if (body.personality && PERSONALITIES[body.personality]) cur.personality = body.personality;
        if (body.city) cur.city = String(body.city).slice(0, 60);
        await kvPut(env, 'data:settings', cur);
        return jsonResponse(request, { ok: true, settings: cur });
      }

      // Briefing
      if (p === '/api/briefing' && request.method === 'GET') {
        const [settings, facts, neurons, agenda, leads] = await Promise.all([
          kvGet(env, 'data:settings', { personality: 'ironic', city: 'Milano' }),
          kvGet(env, 'data:user_facts', []),
          kvGet(env, 'data:neurons', []),
          kvGet(env, 'data:agenda_events', []),
          kvGet(env, 'data:crm_leads', []),
        ]);
        const weather = await fetchWeather(settings.city || 'Milano');
        return jsonResponse(request, {
          ok: true,
          node: env.NODE_NAME,
          weather,
          settings: { city: settings.city || 'Milano', personality: settings.personality || 'ironic' },
          counts: { facts: facts.length, neurons: neurons.length, agenda: agenda.length, leads: leads.length },
        });
      }

      // Messages
      if (p === '/api/messages' && request.method === 'GET') {
        const msgs = await kvGet(env, 'data:messages', []);
        return jsonResponse(request, { messages: msgs.slice(-30) });
      }

      // MARK II Config & Quick Notes
      if (p === '/api/mark2/config' && request.method === 'GET') {
        const def = { assistantName: 'JARVIS', sigla: 'J.A.R.V.I.S.', colorHex: '#f0aa46', coreVisual: 'globo', customPersonality: '', customCommands: '' };
        return jsonResponse(request, await kvGet(env, 'data:mark2_config', def));
      }
      if (p === '/api/mark2/config' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const cur = await kvGet(env, 'data:mark2_config', { assistantName: 'JARVIS', sigla: 'J.A.R.V.I.S.', colorHex: '#f0aa46', coreVisual: 'globo', customPersonality: '', customCommands: '' });
        if (typeof b.assistantName === 'string' && b.assistantName.trim()) cur.assistantName = b.assistantName.trim().slice(0, 32);
        if (typeof b.sigla === 'string' && b.sigla.trim()) cur.sigla = b.sigla.trim().slice(0, 32);
        if (typeof b.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.colorHex.trim())) cur.colorHex = b.colorHex.trim().toLowerCase();
        if (b.coreVisual === 'globo' || b.coreVisual === 'reattore') cur.coreVisual = b.coreVisual;
        if (typeof b.customPersonality === 'string') cur.customPersonality = b.customPersonality.slice(0, 4000);
        if (typeof b.customCommands === 'string') cur.customCommands = b.customCommands.slice(0, 6000);
        await kvPut(env, 'data:mark2_config', cur);
        return jsonResponse(request, { ok: true, config: cur });
      }
      if (p === '/api/mark2/notes' && request.method === 'GET') {
        return jsonResponse(request, { notes: await kvGet(env, 'data:quick_notes', []) });
      }
      if (p === '/api/mark2/notes' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const content = String(b.content || '').trim().slice(0, 2000);
        if (!content) return jsonResponse(request, { error: 'Nota vuota' }, 400);
        const notes = await kvGet(env, 'data:quick_notes', []);
        const note = { id: crypto.randomUUID(), title: String(b.title || content.split(/\s+/).slice(0, 5).join(' ')).slice(0, 80), content, source: String(b.source || 'cloud'), created_at: new Date().toISOString() };
        notes.unshift(note);
        await kvPut(env, 'data:quick_notes', notes.slice(0, 120));
        return jsonResponse(request, { ok: true, note });
      }
      if (p.startsWith('/api/mark2/notes/') && request.method === 'DELETE') {
        const id = decodeURIComponent(p.slice('/api/mark2/notes/'.length));
        const notes = await kvGet(env, 'data:quick_notes', []);
        await kvPut(env, 'data:quick_notes', notes.filter((n) => String(n.id) !== id));
        return jsonResponse(request, { ok: true });
      }

      // Chat
      if (p === '/api/chat' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const userMsg = String(body.message || '').trim().slice(0, 4000);
        if (!userMsg) return jsonResponse(request, { error: 'Messaggio vuoto' }, 400);
        // MARK II quick note capture
        const mn = userMsg.match(/^(?:jarvis[,\s]+)?(?:appunta(?:\s+che)?|prendi\s+nota(?:\s+che|\s+di)?|segna(?:\s+nota|\s+che)?|annota(?:\s+che)?)\s+(.{3,})$/i);
        if (mn) {
          const content = mn[1].trim();
          const notes = await kvGet(env, 'data:quick_notes', []);
          const note = { id: crypto.randomUUID(), title: content.split(/\s+/).slice(0, 5).join(' '), content, source: 'chat', created_at: new Date().toISOString() };
          notes.unshift(note);
          await kvPut(env, 'data:quick_notes', notes.slice(0, 120));
          return jsonResponse(request, { ok: true, intent: 'quick_note', reply: `Appunto salvato nel cloud, Signore: «${content}».`, note, node: env.NODE_NAME, model: 'mark2-notes' });
        }
        // MARK II custom commands
        const m2 = await kvGet(env, 'data:mark2_config', { assistantName: 'JARVIS', customCommands: '', customPersonality: '' });
        const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
        let cleanMsg = norm(userMsg);
        for (const pref of [norm(m2.assistantName), 'jarvis', 'hey jarvis', 'ok jarvis']) {
          if (pref && cleanMsg.startsWith(pref + ' ')) cleanMsg = cleanMsg.slice(pref.length).trim();
        }
        for (const rawLine of String(m2.customCommands || '').split(/\r?\n/)) {
          const ln = rawLine.trim(); if (!ln || ln.startsWith('#')) continue;
          const sep = ln.includes('→') ? '→' : (ln.includes('->') ? '->' : null); if (!sep) continue;
          const [lft, ...rst] = ln.split(sep); const trig = norm(lft); const act = rst.join(sep).trim();
          if (trig && act && (cleanMsg === trig || cleanMsg.startsWith(trig + ' '))) {
            const mu = act.match(/^apri\s+(https?:\/\/\S+|[a-z0-9.-]+\.[a-z]{2,}\S*)/i);
            if (mu) {
              const target = mu[1].startsWith('http') ? mu[1] : 'https://' + mu[1];
              return jsonResponse(request, { ok: true, intent: 'open_url', reply: `Apro subito ${target}, Signore.`, action: { type: 'open_url', url: target }, node: env.NODE_NAME, model: 'mark2-command' });
            }
            return jsonResponse(request, { ok: true, intent: 'custom_command', reply: act, node: env.NODE_NAME, model: 'mark2-command' });
          }
        }
        const engine = String(body.engine || 'auto');
        const settings = await kvGet(env, 'data:settings', { personality: 'ironic' });
        const persKey = body.personality || settings.personality || 'ironic';
        const m2Addon = (m2.assistantName && m2.assistantName.toLowerCase() !== 'jarvis' ? `\nIl tuo nome ora è ${m2.assistantName}.` : '') +
          (m2.customPersonality ? '\n' + String(m2.customPersonality).split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).join('\n') : '');
        const system = (PERSONALITIES[persKey] || PERSONALITIES.ironic) + m2Addon + (await buildMemoryContext(env));
        const aiRes = await callAi(env, [{ role: 'system', content: system }, { role: 'user', content: userMsg }], engine);
        appendChatMessages(env, ctx, userMsg, aiRes.text, engine, aiRes.model);
        return jsonResponse(request, { ok: true, reply: aiRes.text, model: aiRes.model, node: env.NODE_NAME });
      }

      // Streaming SSE Chat
      if (p === '/api/chat/stream' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const userMsg = String(body.message || '').trim().slice(0, 4000);
        if (!userMsg) return jsonResponse(request, { error: 'Messaggio vuoto' }, 400);
        const engine = String(body.engine || 'auto');
        const settings = await kvGet(env, 'data:settings', { personality: 'ironic' });
        const persKey = body.personality || settings.personality || 'ironic';
        const system = (PERSONALITIES[persKey] || PERSONALITIES.ironic) + (await buildMemoryContext(env));
        const aiRes = await callAi(env, [{ role: 'system', content: system }, { role: 'user', content: userMsg }], engine);
        appendChatMessages(env, ctx, userMsg, aiRes.text, engine, aiRes.model);

        const encoder = new TextEncoder();
        const text = aiRes.text;
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ meta: { model: aiRes.model, node: env.NODE_NAME } })}\n\n`));
            const chunkSize = 18;
            for (let i = 0; i < text.length; i += chunkSize) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ delta: text.slice(i, i + chunkSize) })}\n\n`));
            }
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', ...corsHeaders(request) },
        });
      }

      // War Room 3-Agents
      if (p === '/api/omega/warroom' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const topic = String(body.topic || '').trim().slice(0, 600);
        if (!topic) return jsonResponse(request, { error: 'Argomento mancante' }, 400);
        const roles = [
          { role: 'Architetto', sys: 'Sei un Architetto Strategico pragmatico. Rispondi in italiano in 2 frasi ad alta leva.' },
          { role: 'Red Team', sys: 'Sei un Red Team critico e lucido. Evidenzia 2 rischi concreti in italiano in 2 frasi.' },
          { role: 'Pragmatista', sys: 'Sei un Esecutore ROI-first. Dai le 2 azioni immediate da fare oggi in italiano in 2 frasi.' },
        ];
        const agents = await Promise.all(roles.map(async (r) => {
          const out = await callAi(env, [{ role: 'system', content: r.sys }, { role: 'user', content: topic }], 'fast');
          return { role: r.role, opinion: out.text };
        }));
        const synth = await callAi(env, [
          { role: 'system', content: 'Sei JARVIS OMEGA. Sintetizza in 3 frasi operative in italiano il dibattito e raccomanda la decisione migliore.' },
          { role: 'user', content: `Tema: ${topic}\n` + agents.map((a) => `${a.role}: ${a.opinion}`).join('\n') },
        ], 'auto');
        logAudit(env, ctx, 'omega.warroom', session.role);
        return jsonResponse(request, { ok: true, topic, agents, synthesis: synth.text, model: synth.model });
      }

      // Web Intel Live
      if (p === '/api/omega/research' && request.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
        if (!q) return jsonResponse(request, { error: 'Query mancante' }, 400);
        const articles = [];
        try {
          const rssRes = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=it&gl=IT&ceid=IT:it`);
          const xml = await rssRes.text();
          const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
          for (const m of items) {
            const title = (m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
            const link = (m[1].match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
            if (title && link) articles.push({ title, url: link, source: 'Google News IT' });
          }
        } catch {}
        let wikiSnippet = '';
        try {
          const wRes = await fetch(`https://it.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': 'JarvisOmegaCloud/6.0' },
          });
          if (wRes.ok) {
            const w = await wRes.json();
            if (w.extract) {
              wikiSnippet = w.extract.slice(0, 320);
              if (w.content_urls?.desktop?.page) articles.unshift({ title: `Wikipedia: ${w.title}`, url: w.content_urls.desktop.page, source: 'Wikipedia IT' });
            }
          }
        } catch {}
        let summary = '';
        if (articles.length) {
          const out = await callAi(env, [
            { role: 'system', content: 'Riassumi in 2 frasi chiare in italiano cosa emerge dalle fonti fornite.' },
            { role: 'user', content: `Query: ${q}\n${wikiSnippet}\nTitoli: ${articles.map((a) => a.title).join(' | ')}` },
          ], 'fast');
          summary = out.text;
        }
        return jsonResponse(request, { ok: true, query: q, articles, summary });
      }

      // SSRF-Shield URL Reader
      if (p === '/api/omega/read-url' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const chk = isBlockedHostname(String(body.url || '').trim());
        if (chk.blocked) return jsonResponse(request, { error: chk.reason }, 400);
        const r = await fetch(chk.url, { headers: { 'User-Agent': 'JarvisOmegaCloud/6.0' }, redirect: 'manual' });
        if (r.status >= 300 && r.status < 400) return jsonResponse(request, { error: 'Redirect disabilitato per sicurezza' }, 400);
        const ct = r.headers.get('Content-Type') || '';
        if (!ct.includes('text') && !ct.includes('json') && !ct.includes('xml')) {
          return jsonResponse(request, { error: 'Tipo contenuto non testuale' }, 400);
        }
        const reader = r.body?.getReader();
        let text = '';
        if (reader) {
          const dec = new TextDecoder();
          while (text.length < 24000) {
            const { done, value } = await reader.read();
            if (done) break;
            text += dec.decode(value, { stream: true });
          }
          reader.cancel().catch(() => {});
        }
        const clean = stripHtml(text).slice(0, 6000);
        const aiOut = await callAi(env, [
          { role: 'system', content: 'Riassumi la pagina in 3 punti essenziali in italiano.' },
          { role: 'user', content: clean },
        ], 'fast');
        return jsonResponse(request, { ok: true, url: chk.url, summary: aiOut.text, excerpt: clean.slice(0, 280) });
      }

      // Persona Memory CRUD
      if (p === '/api/memory/facts' && request.method === 'GET') {
        return jsonResponse(request, { facts: await kvGet(env, 'data:user_facts', []) });
      }
      if (p === '/api/memory/facts' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const key = String(b.fact_key || '').trim().slice(0, 80);
        const val = String(b.fact_value || '').trim().slice(0, 500);
        if (!key || !val) return jsonResponse(request, { error: 'Campi obbligatori' }, 400);
        const facts = await kvGet(env, 'data:user_facts', []);
        const id = crypto.randomUUID();
        facts.unshift({ id, category: String(b.category || 'persona').slice(0, 40), fact_key: key, fact_value: val, confidence: Number(b.confidence || 0.9), updated_at: new Date().toISOString() });
        await kvPut(env, 'data:user_facts', facts.slice(0, 150));
        return jsonResponse(request, { ok: true, id });
      }
      if (p.startsWith('/api/memory/facts/') && request.method === 'DELETE') {
        const id = decodeURIComponent(p.slice('/api/memory/facts/'.length));
        const facts = await kvGet(env, 'data:user_facts', []);
        await kvPut(env, 'data:user_facts', facts.filter((f) => String(f.id) !== id));
        return jsonResponse(request, { ok: true });
      }

      // Brain Neurons
      if (p === '/api/brain' && request.method === 'GET') {
        return jsonResponse(request, { neurons: await kvGet(env, 'data:neurons', []) });
      }

      // Agenda CRUD
      if (p === '/api/agenda' && request.method === 'GET') {
        return jsonResponse(request, { events: await kvGet(env, 'data:agenda_events', []) });
      }
      if (p === '/api/agenda' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const title = String(b.title || '').trim().slice(0, 200);
        const date = String(b.event_date || '').trim().slice(0, 20);
        if (!title || !date) return jsonResponse(request, { error: 'Titolo e data obbligatori' }, 400);
        const events = await kvGet(env, 'data:agenda_events', []);
        const id = crypto.randomUUID();
        events.push({ id, title, event_date: date, event_time: String(b.event_time || ''), notes: String(b.notes || ''), done: 0, created_at: new Date().toISOString() });
        events.sort((a, c) => `${a.event_date} ${a.event_time}`.localeCompare(`${c.event_date} ${c.event_time}`));
        await kvPut(env, 'data:agenda_events', events.slice(0, 200));
        return jsonResponse(request, { ok: true, id });
      }
      if (p.startsWith('/api/agenda/') && request.method === 'DELETE') {
        const id = decodeURIComponent(p.slice('/api/agenda/'.length));
        const events = await kvGet(env, 'data:agenda_events', []);
        await kvPut(env, 'data:agenda_events', events.filter((e) => String(e.id) !== id));
        return jsonResponse(request, { ok: true });
      }

      // CRM Leads
      if (p === '/api/crm/leads' && request.method === 'GET') {
        return jsonResponse(request, { leads: await kvGet(env, 'data:crm_leads', []) });
      }
      if (p === '/api/crm/leads' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const name = String(b.name || '').trim().slice(0, 120);
        if (!name) return jsonResponse(request, { error: 'Nome obbligatorio' }, 400);
        const leads = await kvGet(env, 'data:crm_leads', []);
        const id = crypto.randomUUID();
        leads.unshift({ id, name, project: String(b.project || ''), stage: String(b.stage || 'new'), est_value: Number(b.est_value || 0), notes: String(b.notes || ''), updated_at: new Date().toISOString() });
        await kvPut(env, 'data:crm_leads', leads.slice(0, 200));
        return jsonResponse(request, { ok: true, id });
      }

      // Revenue Ledger
      if (p === '/api/business/revenue' && request.method === 'GET') {
        const entries = await kvGet(env, 'data:revenue_ledger', []);
        const totalEur = entries.reduce((s, r) => s + Number(r.amount_eur || 0), 0);
        return jsonResponse(request, { totalEur, entries: entries.slice(0, 50) });
      }
      if (p === '/api/business/revenue' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        const entries = await kvGet(env, 'data:revenue_ledger', []);
        const id = crypto.randomUUID();
        entries.unshift({ id, project: String(b.project || 'Generale'), amount_eur: Number(b.amount_eur || 0), kind: String(b.kind || 'income'), note: String(b.note || ''), created_at: new Date().toISOString() });
        await kvPut(env, 'data:revenue_ledger', entries.slice(0, 300));
        return jsonResponse(request, { ok: true, id });
      }

      // PC -> Cloud Sync (owner only)
      if (p === '/api/sync/push' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        let applied = 0;
        if (Array.isArray(b.user_facts)) {
          await kvPut(env, 'data:user_facts', b.user_facts.slice(0, 150));
          applied += b.user_facts.length;
        }
        if (Array.isArray(b.neurons)) {
          await kvPut(env, 'data:neurons', b.neurons.slice(0, 100));
          applied += b.neurons.length;
        }
        if (Array.isArray(b.agenda_events)) {
          await kvPut(env, 'data:agenda_events', b.agenda_events.slice(0, 200));
          applied += b.agenda_events.length;
        }
        if (Array.isArray(b.crm_leads)) {
          await kvPut(env, 'data:crm_leads', b.crm_leads.slice(0, 200));
          applied += b.crm_leads.length;
        }
        if (Array.isArray(b.quick_notes)) {
          await kvPut(env, 'data:quick_notes', b.quick_notes.slice(0, 120));
          applied += b.quick_notes.length;
        }
        if (b.mark2_config && typeof b.mark2_config === 'object') {
          await kvPut(env, 'data:mark2_config', b.mark2_config);
          applied += 1;
        }
        logAudit(env, ctx, 'sync.push', 'owner');
        return jsonResponse(request, { ok: true, applied });
      }

      return jsonResponse(request, { error: 'Endpoint non trovato' }, 404);
    } catch (err) {
      logEvent('error', 'worker_exception', { path: p, err: String(err?.message || err) });
      return jsonResponse(request, { error: 'Errore interno del nodo cloud' }, 500);
    }
  },
};

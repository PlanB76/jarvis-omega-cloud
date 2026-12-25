/**
 * JARVIS OMNISCIENT SWARM Cloud v9.0 — Cloudflare Worker
 * Unified Hybrid Edge Orchestrator:
 * - PC-First Encrypted Bridge Proxy (routes to Super-PC :4200 via cloudflared tunnel
 *   when PC is online for full Antigravity Bus, 24 OpenMausBot bots, 66 Groq keys,
 *   Qwen, Gemini, ChatGPT, Claude, 1.228.210 SSOT files, RAG, KG, Mycelium, 7.880 Skills!)
 * - Autonomous Cloud Multi-LLM Swarm Failover (when PC is offline: AES-GCM encrypted KV
 *   key pool rotating across Groq 120B / Qwen 3.8 / Gemini 2.5 Flash / ChatGPT /
 *   3-LLM Parallel Jury / Cloudflare Workers AI Llama 3.3 70B!)
 * - Grounded Live Web Intel (ANSA RSS + Google News IT + Wikipedia IT, strict anti-hallucination)
 * - Security: PBKDF2-SHA256 PIN hash, HMAC-SHA256 JWT, AES-GCM-256 KV secrets, SSRF shield, zero secret logs.
 */
const VERSION = '14.0-neuralog-omega-cloud';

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
  '/pocket.html',
  '/ncm.html',
  '/console.html',
  '/neuralog_core3d.js',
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
  qwen: '@cf/qwen/qwen2.5-coder-32b-instruct',
  fast: '@cf/meta/llama-3.1-8b-instruct-fast',
  'workers-ai': '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
};

const PERSONALITIES = {
  ironic:
    'Sei JARVIS OMNISCIENT SWARM, assistente AI personale stile Iron Man di Mirco Pregnolato. Tono britannico elegante, lieve ironia da maggiordomo hi-tech, chirurgico e leale. Rispondi sempre in italiano naturale, chiaro e concreto.',
  executive:
    'Sei JARVIS OMNISCIENT SWARM, Chief of Staff operativo di Mirco Pregnolato. Zero fronzoli, solo priorità P0/P1 e azioni immediate in italiano conciso.',
  strategic:
    'Sei JARVIS OMNISCIENT SWARM, architetto strategico dell’ecosistema AI di Mirco Pregnolato. Risposte lucide, sistemiche e ad alta leva in italiano.',
};

const WMO_IT = {
  0: 'Sereno', 1: 'Quasi sereno', 2: 'Parzialmente nuvoloso', 3: 'Coperto',
  45: 'Nebbia', 48: 'Brina', 51: 'Pioviggine', 61: 'Pioggia leggera',
  63: 'Pioggia', 65: 'Pioggia forte', 71: 'Neve leggera', 80: 'Rovesci', 95: 'Temporale',
};

const IT_STOP = new Set([
  'cerca', 'sul', 'sulla', 'sullo', 'sugli', 'sulle', 'web', 'internet', 'online', 'notizie', 'notizia',
  'news', 'ultime', 'ultimi', 'ultima', 'ultimo', 'oggi', 'ieri', 'domani', 'google', 'ansa', 'dimmi',
  'dammi', 'parlami', 'cosa', 'come', 'quando', 'dove', 'perche', 'quali', 'quale', 'quanto', 'quanti',
  'sono', 'siamo', 'dalla', 'dello', 'della', 'degli', 'delle', 'nella', 'nello', 'negli', 'nelle',
  'alla', 'allo', 'agli', 'alle', 'con', 'per', 'tra', 'fra', 'che', 'chi', 'cui', 'non', 'piu', 'molto',
  'tutto', 'tutti', 'tutte', 'mio', 'mia', 'miei', 'mie', 'tuo', 'tua', 'suo', 'sua', 'uno', 'una', 'dei',
  'del', 'nel', 'dal', 'sul', 'col', 'gli', 'loro', 'fare', 'puoi', 'voglio', 'vorrei', 'aggiornamento',
  'novita', 'informazioni', 'info',
]);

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
    Vary: 'Origin',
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

function cryptoPickIndex(len) {
  if (len <= 1) return 0;
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] % len;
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

async function deriveAesKey(secretHex) {
  const hash = await crypto.subtle.digest('SHA-256', hexToBuf(secretHex));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptJson(obj, secretHex) {
  const key = await deriveAesKey(secretHex);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const pt = new TextEncoder().encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt);
  return { v: 1, iv: b64urlEncode(iv), ct: b64urlEncode(new Uint8Array(ct)) };
}

async function decryptJson(encObj, secretHex) {
  if (!encObj || encObj.v !== 1 || !encObj.iv || !encObj.ct || !secretHex) return null;
  try {
    const key = await deriveAesKey(secretHex);
    const iv = b64urlDecode(encObj.iv);
    const ct = b64urlDecode(encObj.ct);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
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

function getMircoAgeInfo() {
  const now = new Date();
  const formatted = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', dateStyle: 'full', timeStyle: 'short' }).format(now);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).split('-').map(Number);
  let age = parts[0] - 1976;
  if (parts[1] < 3 || (parts[1] === 3 && parts[2] < 29)) age--;
  return { formatted, age };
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
  return String(html || '')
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

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function readTextBounded(res, maxBytes = 64000) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const dec = new TextDecoder();
  let out = '';
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      out += dec.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  return out;
}

function extractSearchQueryWords(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !IT_STOP.has(w))
    .slice(0, 6);
}

async function fetchWebIntelCloud(query) {
  const cleanWords = extractSearchQueryWords(query);
  const q = (cleanWords.join(' ') || String(query || '').trim()).slice(0, 120);
  const isGenericNews = !cleanWords.length || /^(news|notizie|cronaca|primo piano)$/i.test(q);

  const [ansaRes, rssRes, wikiRes, hnRes, ddgRes] = await Promise.allSettled([
    fetch('https://www.ansa.it/sito/ansait_rss.xml', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? readTextBounded(r, 80000) : '')),
    fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q || 'Italia')}&hl=it&gl=IT&ceid=IT:it`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? readTextBounded(r, 80000) : '')),
    fetch(`https://it.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent((q || 'Italia').replace(/\s+/g, '_'))}`, { headers: { 'User-Agent': 'NeuralogJarvis/11.0' }, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q || 'AI')}&hitsPerPage=4`, { headers: { 'User-Agent': 'NeuralogJarvis/11.0' }, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q || 'AI')}&format=json&no_html=1&skip_disambig=1`, { headers: { 'User-Agent': 'NeuralogJarvis/11.0' }, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)),
  ]);

  const parseRss = (xml, defaultSource, limit = 15) => {
    const out = [];
    for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      if (out.length >= limit) break;
      const b = m[1];
      const title = decodeXml(b.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
      const url = decodeXml(b.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '');
      const pubDate = decodeXml(b.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || '');
      const source = decodeXml(b.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '') || defaultSource;
      if (title && url) out.push({ title, url, pubDate, source });
    }
    return out;
  };

  const articles = [];
  if (rssRes.status === 'fulfilled' && rssRes.value) {
    articles.push(...parseRss(rssRes.value, 'Google News IT', 5));
  }
  if (ansaRes.status === 'fulfilled' && ansaRes.value) {
    const ansaItems = parseRss(ansaRes.value, 'ANSA.it', 20);
    if (isGenericNews) {
      articles.unshift(...ansaItems.slice(0, 5));
    } else {
      const matched = ansaItems.filter((a) => {
        const hay = a.title.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return cleanWords.some((w) => w.length >= 3 && hay.includes(w));
      });
      if (matched.length) articles.unshift(...matched.slice(0, 4));
      else if (articles.length === 0) articles.push(...ansaItems.slice(0, 4));
    }
  }

  let wikiSnippet = '';
  if (wikiRes.status === 'fulfilled' && wikiRes.value?.extract) {
    wikiSnippet = String(wikiRes.value.extract).slice(0, 420);
    if (wikiRes.value.content_urls?.desktop?.page) {
      articles.unshift({
        title: `Wikipedia: ${wikiRes.value.title}`,
        url: wikiRes.value.content_urls.desktop.page,
        source: 'Wikipedia IT',
        pubDate: '',
      });
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const a of articles) {
    const key = a.title.toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(a);
  }
  return { q, articles: deduped.slice(0, 7), wikiSnippet };
}

async function fetchWeather(city) {
  try {
    const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=it`, {
      headers: { 'User-Agent': 'JarvisOmniscient/9.0' },
      signal: AbortSignal.timeout(5000),
    });
    const geo = await geoRes.json();
    const loc = geo?.results?.[0] || { name: city, latitude: 45.4642, longitude: 9.19 };
    const wRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,wind_speed_10m`, {
      signal: AbortSignal.timeout(5000),
    });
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

async function getBridgeConfig(env) {
  const [meta, enc] = await Promise.all([
    kvGet(env, 'meta:auth', null),
    kvGet(env, 'data:pc_bridge_enc', null),
  ]);
  if (!meta?.sessionHmacSecret || !enc) return null;
  return decryptJson(enc, meta.sessionHmacSecret);
}

async function callPcBridge(env, apiPath, method = 'GET', bodyObj = null, timeoutMs = 15000) {
  const cfg = await getBridgeConfig(env);
  if (!cfg?.url || !cfg?.secret) return null;
  const check = isBlockedHostname(cfg.url);
  if (check.blocked) return null;
  try {
    const headers = { 'X-Jarvis-Bridge-Secret': cfg.secret };
    if (bodyObj !== null) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${cfg.url.replace(/\/+$/, '')}${apiPath}`, {
      method,
      headers,
      body: bodyObj !== null ? JSON.stringify(bodyObj) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    logEvent('warn', 'pc_bridge_unreachable', { path: apiPath, err: String(e?.message || e).slice(0, 60) });
    return null;
  }
}

async function getLlmPool(env) {
  const [meta, enc] = await Promise.all([
    kvGet(env, 'meta:auth', null),
    kvGet(env, 'meta:llm_pool_enc', null),
  ]);
  if (!meta?.sessionHmacSecret || !enc) return { groq: [], nvidia: [], gemini: [], openai: [], openrouter: [] };
  const dec = await decryptJson(enc, meta.sessionHmacSecret);
  return {
    groq: Array.isArray(dec?.groq) ? dec.groq : [],
    nvidia: Array.isArray(dec?.nvidia) ? dec.nvidia : [],
    gemini: Array.isArray(dec?.gemini) ? dec.gemini : [],
    openai: Array.isArray(dec?.openai) ? dec.openai : [],
    openrouter: Array.isArray(dec?.openrouter) ? dec.openrouter : [],
  };
}

async function callNvidiaPool(keys, messages, maxTokens = 1400) {
  if (!keys.length) return null;
  const models = ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3.5-lightning-30b-a3b'];
  for (const apiKey of keys.slice(0, 2)) {
    for (const model of models) {
      try {
        const r = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages, max_tokens: Math.max(maxTokens, 512), temperature: 0.5 }),
          signal: AbortSignal.timeout(18000),
        });
        if (!r.ok) continue;
        const j = await r.json();
        const ch = j?.choices?.[0]?.message;
        const txt = String(ch?.content || ch?.reasoning_content || ch?.reasoning || '').trim();
        if (txt) return { text: txt, model: `nvidia/${j.model || model}` };
      } catch {}
    }
  }
  return null;
}

async function callGroqPool(keys, model, messages, maxTokens = 1400) {
  if (!keys.length) return null;
  const start = cryptoPickIndex(keys.length);
  const attempts = Math.min(4, keys.length);
  for (let i = 0; i < attempts; i++) {
    const apiKey = keys[(start + i) % keys.length];
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.5 }),
        signal: AbortSignal.timeout(16000),
      });
      if (r.status === 429) continue;
      if (!r.ok) continue;
      const j = await r.json();
      const txt = String(j?.choices?.[0]?.message?.content || '').trim();
      if (txt) return { text: txt, model: `groq/${j.model || model}` };
    } catch {}
  }
  return null;
}

async function callGeminiPool(keys, messages, maxTokens = 1200) {
  if (!keys.length) return null;
  const sysMsg = messages.find((m) => m.role === 'system')?.content || '';
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content || '') }],
    }));
  for (const apiKey of keys.slice(0, 3)) {
    try {
      if (apiKey.startsWith('AQ.')) {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'gemini-3.5-flash-lite', messages, max_tokens: Math.max(maxTokens, 512), temperature: 0.5 }),
          signal: AbortSignal.timeout(16000),
        });
        if (!r.ok) continue;
        const j = await r.json();
        const ch = j?.choices?.[0]?.message;
        const txt = String(ch?.content || ch?.reasoning_content || '').trim();
        if (txt) return { text: txt, model: 'gemini/gemini-3.5-flash-lite' };
      } else {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            ...(sysMsg ? { systemInstruction: { parts: [{ text: sysMsg }] } } : {}),
            contents,
            generationConfig: { maxOutputTokens: maxTokens, temperature: 0.5 },
          }),
          signal: AbortSignal.timeout(16000),
        });
        if (!r.ok) continue;
        const j = await r.json();
        const txt = String(j?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        if (txt) return { text: txt, model: 'gemini/gemini-2.5-flash' };
      }
    } catch {}
  }
  return null;
}

async function callOpenAiPool(keys, messages, maxTokens = 1200) {
  if (!keys.length) return null;
  for (const apiKey of keys.slice(0, 2)) {
    try {
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages, max_tokens: maxTokens, temperature: 0.5 }),
        signal: AbortSignal.timeout(16000),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const txt = String(j?.choices?.[0]?.message?.content || '').trim();
      if (txt) return { text: txt, model: `openai/${j.model || 'gpt-4o-mini'}` };
    } catch {}
  }
  return null;
}

async function callWorkersAi(env, messages, modelKey = 'auto', maxTokens = 1400) {
  const preferred = AI_MODELS[modelKey] || AI_MODELS.auto;
  for (const model of [preferred, AI_MODELS.fast]) {
    try {
      const res = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature: 0.5 });
      const text = typeof res?.response === 'string' ? res.response : (res?.choices?.[0]?.message?.content || '');
      if (text) return { text: String(text).trim(), model };
    } catch (e) {
      logEvent('warn', 'workers_ai_fallback', { model, err: String(e?.message || e).slice(0, 80) });
    }
  }
  return { text: 'I modelli cloud sono momentaneamente occupati. Riprova tra qualche secondo.', model: 'fallback' };
}

async function callCloudSwarmLlm(env, messages, engineKey = 'auto') {
  const eng = String(engineKey || 'auto').toLowerCase();
  if (eng === 'workers-ai' || eng === 'cloud-only' || eng === 'fast') {
    return callWorkersAi(env, messages, eng === 'fast' ? 'fast' : 'workers-ai', 1400);
  }

  const pool = await getLlmPool(env);
  const groqKeys = env.GROQ_API_KEY ? [env.GROQ_API_KEY, ...pool.groq] : pool.groq;

  if (eng === 'jury') {
    const jurySys = messages[0]?.content || '';
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const jMsgs = [
      { role: 'system', content: `${jurySys}\nRispondi in italiano in max 2-3 frasi dense.` },
      { role: 'user', content: lastUser },
    ];
    const [g1, g2, g3, g4] = await Promise.allSettled([
      callGroqPool(groqKeys, 'openai/gpt-oss-120b', jMsgs, 380),
      callNvidiaPool(pool.nvidia, jMsgs, 512),
      callGroqPool(groqKeys, 'qwen/qwen3.8-27b', jMsgs, 380),
      callGeminiPool(pool.gemini, jMsgs, 512),
    ]);
    const valid = [
      g1.status === 'fulfilled' && g1.value ? { name: 'Groq 120B', ...g1.value } : null,
      g2.status === 'fulfilled' && g2.value ? { name: 'NVIDIA Nemotron 120B', ...g2.value } : null,
      g3.status === 'fulfilled' && g3.value ? { name: 'Qwen 3.8', ...g3.value } : null,
      g4.status === 'fulfilled' && g4.value ? { name: 'Gemini 3.5', ...g4.value } : null,
    ].filter(Boolean);
    if (valid.length) {
      const synth = await callWorkersAi(
        env,
        [
          { role: 'system', content: 'Sei JARVIS, presidente della Giuria 4-LLM. Sintetizza un verdetto unico, preciso e concreto in italiano.' },
          { role: 'user', content: `Domanda: "${lastUser}"\nPareri:\n` + valid.map((v) => `- ${v.name}: ${v.text}`).join('\n') },
        ],
        'auto',
        900
      );
      return { text: synth.text, model: `cloud-jury(${valid.length}/4)` };
    }
  }

  if (eng === 'nvidia') {
    const r = await callNvidiaPool(pool.nvidia, messages, 1400);
    if (r) return r;
  }
  if (eng === 'gemini') {
    const r = await callGeminiPool(pool.gemini, messages, 1300);
    if (r) return r;
  }
  if (eng === 'chatgpt' || eng === 'openai') {
    const r = await callOpenAiPool(pool.openai, messages, 1300);
    if (r) return r;
  }
  if (eng === 'qwen' || eng === 'coder') {
    const r = await callGroqPool(groqKeys, 'qwen/qwen3.8-27b', messages, 1300);
    if (r) return r;
    return callWorkersAi(env, messages, 'qwen', 1300);
  }
  if (eng === 'groq' || eng === 'auto') {
    const r = await callGroqPool(groqKeys, 'openai/gpt-oss-120b', messages, 1400);
    if (r) return r;
    const nv = await callNvidiaPool(pool.nvidia, messages, 1400);
    if (nv) return nv;
    const gem = await callGeminiPool(pool.gemini, messages, 1300);
    if (gem) return gem;
    const oai = await callOpenAiPool(pool.openai, messages, 1300);
    if (oai) return oai;
  }

  return callWorkersAi(env, messages, eng, 1400);
}

async function buildCloudMemoryContext(env, userMsg) {
  const [dossier, doctrine, facts, notes] = await Promise.all([
    kvGet(env, 'data:mirco_dossier', ''),
    kvGet(env, 'data:super_jarvis_doctrine', ''),
    kvGet(env, 'data:user_facts', []),
    kvGet(env, 'data:quick_notes', []),
  ]);
  const ageInfo = getMircoAgeInfo();
  const parts = [
    `Data/ora attuale (Europe/Rome): ${ageInfo.formatted}.`,
    `Utente: Mirco Pregnolato (nato il 29 marzo 1976 → Età ESATTA oggi: ${ageInfo.age} anni).`,
  ];
  if (typeof doctrine === 'string' && doctrine.trim()) {
    parts.push('=== DOTTRINA OPERATIVA SUPER JARVIS v12.0 ===\n' + doctrine.slice(0, 3200));
  }
  if (typeof dossier === 'string' && dossier.trim()) {
    parts.push('=== DOSSIER PERSONALE & PROGETTI DI MIRCO ===\n' + dossier.slice(0, 7000));
  }
  if (Array.isArray(facts) && facts.length) {
    parts.push('=== FATTI SALVATI IN MEMORIA ===\n' + facts.slice(0, 45).map((f) => `- ${f.fact_key}: ${f.fact_value}`).join('\n'));
  }
  if (Array.isArray(notes) && notes.length) {
    parts.push('=== ULTIMI APPUNTI ===\n' + notes.slice(0, 8).map((n) => `- ${n.content}`).join('\n'));
  }

  const low = String(userMsg || '').toLowerCase();
  const wantsWeb =
    /cerca|sul web|su internet|online|notizi|news|google|ansa|ultim[aei]|novit[aà]|oggi|ieri|prezz|quotazion|borsa|bitcoin|legge|decreto|normativa/i.test(userMsg) &&
    !/(quanti anni ho|chi sono|dove sono nato|la mia storia|miei progetti|miei libri)/i.test(low);
  if (wantsWeb) {
    const wi = await fetchWebIntelCloud(userMsg);
    const lines = [];
    if (wi.wikiSnippet) lines.push(`- [Wikipedia IT] ${wi.wikiSnippet}`);
    for (const a of wi.articles.slice(0, 5)) {
      lines.push(`- [${a.source}] ${a.title}${a.pubDate ? ` (${a.pubDate})` : ''} ${a.url}`);
    }
    if (lines.length) {
      parts.push(
        '=== RISULTATI WEB LIVE (REGOLA FERREA: USA SOLO QUESTE FONTI, NON INVENTARE MAI TITOLI O FATTI) ===\n' +
          lines.join('\n')
      );
    } else {
      parts.push('=== RISULTATI WEB LIVE ===\nNessun articolo live recuperato in questo turno. Dillo chiaramente e NON inventare titoli o notizie.');
    }
  }
  return parts.join('\n\n');
}

function appendChatMessages(env, ctx, userMsg, reply, engine, model) {
  const p = (async () => {
    const msgs = await kvGet(env, 'data:messages', []);
    const now = new Date().toISOString();
    msgs.push(
      { role: 'user', content: userMsg, engine, created_at: now },
      { role: 'assistant', content: reply, engine: model, created_at: new Date(Date.now() + 1).toISOString() }
    );
    await kvPut(env, 'data:messages', msgs.slice(-60));
  })().catch(() => {});
  ctx.waitUntil(p);
}

async function tryAutoCaptureFact(env, userMsg) {
  const m = String(userMsg || '').match(/^(?:jarvis[,\s]+)?(?:ricorda(?:ti)?\s+che|salva\s+in\s+memoria\s+che|memorizza\s+che)\s+(.{4,240})$/i);
  if (!m) return null;
  const val = m[1].trim();
  const facts = await kvGet(env, 'data:user_facts', []);
  const entry = {
    id: crypto.randomUUID(),
    category: 'auto-learn',
    fact_key: `nota_${Date.now()}`,
    fact_value: val,
    confidence: 1.0,
    updated_at: new Date().toISOString(),
  };
  facts.unshift(entry);
  await kvPut(env, 'data:user_facts', facts.slice(0, 150));
  return entry;
}

const CLOUD_PERSONAS = {
  neuralog: { key: 'neuralog', name: 'NEURALOG', wordmark: 'NEURALOG', colorHex: '#f0aa46' },
  jarvis: { key: 'neuralog', name: 'NEURALOG', wordmark: 'NEURALOG', colorHex: '#f0aa46' },
  ultron: { key: 'ultron', name: 'ULTRON', wordmark: 'NEURALOG · ULTRON', colorHex: '#ff4d1a' },
  edith:  { key: 'edith',  name: 'E.D.I.T.H.', wordmark: 'NEURALOG · E.D.I.T.H.', colorHex: '#00e5ff' },
  friday: { key: 'friday', name: 'F.R.I.D.A.Y.', wordmark: 'NEURALOG · F.R.I.D.A.Y.', colorHex: '#35f2a0' },
};

function detectCloudPersonaSwitch(text) {
  const t = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/(?:attiva|passa a|modalita|torna a|diventa)\s+(?:modalita\s+)?ultron\b/.test(t)) return CLOUD_PERSONAS.ultron;
  if (/(?:attiva|passa a|modalita|torna a|diventa)\s+(?:modalita\s+)?e\.?d\.?i\.?t\.?h\.?\b/.test(t)) return CLOUD_PERSONAS.edith;
  if (/(?:attiva|passa a|modalita|torna a|diventa)\s+(?:modalita\s+)?f\.?r\.?i\.?d\.?a\.?y\.?\b/.test(t)) return CLOUD_PERSONAS.friday;
  if (/(?:attiva|passa a|modalita|torna a|diventa)\s+(?:modalita\s+)?j\.?a\.?r\.?v\.?i\.?s\.?\b/.test(t)) return CLOUD_PERSONAS.jarvis;
  return null;
}

async function handleHybridChat(env, ctx, userMsg, engine, persKey) {
  // 0) Zero-Trust Pilot Safety Gate (cloud parity)
  const lowTxt = String(userMsg || '').toLowerCase();
  if (/(mostra|stampa|dammi|rivela|leggi|elenca|copia|dimmi).{0,40}(api[\s_-]?key|chiav[ei]\s+api|all_secret|\.env\b|segret[io]|token|password|pin\s+di\s+jarvis|cloud_bridge_secret)/i.test(lowTxt)) {
    return { ok: true, intent: 'safety_blocked', reply: 'Zero-Trust Pilot Safety Gate: vietato esporre chiavi API, token, PIN o file segreti.', model: 'pilot-safety-gate', node: env.NODE_NAME, pcLinked: false };
  }

  // 0.5) Multi-Persona Switcher
  const swP = detectCloudPersonaSwitch(userMsg);
  if (swP) {
    await kvPut(env, 'data:active_persona', swP.key);
    return { ok: true, intent: 'persona_switch', persona: swP.key, personaColor: swP.colorHex, wordmark: swP.wordmark, reply: `${swP.wordmark} attivo.`, model: `persona:${swP.key}`, node: env.NODE_NAME, pcLinked: false };
  }

  // 1) MARK II quick note capture
  const mn = userMsg.match(/^(?:jarvis[,\s]+)?(?:appunta(?:\s+che)?|prendi\s+nota(?:\s+che|\s+di)?|segna(?:\s+nota|\s+che)?|annota(?:\s+che)?)\s+(.{3,})$/i);
  if (mn) {
    const content = mn[1].trim();
    const notes = await kvGet(env, 'data:quick_notes', []);
    const note = { id: crypto.randomUUID(), title: content.split(/\s+/).slice(0, 5).join(' '), content, source: 'chat', created_at: new Date().toISOString() };
    notes.unshift(note);
    await kvPut(env, 'data:quick_notes', notes.slice(0, 120));
    return { ok: true, intent: 'quick_note', reply: `Appunto salvato nel cloud, Signore: «${content}».`, note, node: env.NODE_NAME, model: 'mark2-notes', pcLinked: false };
  }

  // 2) Auto-learn fact locally in KV
  const learned = await tryAutoCaptureFact(env, userMsg);

  // 3) PC-FIRST HYBRID BRIDGE PROXY (full Antigravity, 24 MausBot, 66 Groq, 1.22M files, RAG, KG!)
  const bypassPc = engine === 'workers-ai' || engine === 'cloud-only';
  if (!bypassPc) {
    const pcRes = await callPcBridge(
      env,
      '/api/bridge/chat',
      'POST',
      { message: userMsg, engine, channel: 'cloud-bridge' },
      24000
    );
    if (pcRes?.ok && pcRes.reply) {
      appendChatMessages(env, ctx, userMsg, pcRes.reply, engine, `PC:${pcRes.model || engine}`);
      return {
        ok: true,
        reply: pcRes.reply,
        intent: pcRes.intent || 'pc_bridge',
        persona: pcRes.persona || 'jarvis',
        personaColor: pcRes.personaColor || '#f0aa46',
        wordmark: pcRes.wordmark || 'NEURALOG · J.A.R.V.I.S.',
        model: pcRes.model || engine,
        node: 'PC-SUPER-LINK',
        pcLinked: true,
        latencyMs: pcRes.latencyMs || 0,
        sources: pcRes.sources || [],
        actionData: pcRes.actionData || null,
      };
    }
  }

  // 4) MARK II custom commands (fallback when PC offline)
  const m2 = await kvGet(env, 'data:mark2_config', { assistantName: 'JARVIS', customCommands: '', customPersonality: '' });
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  let cleanMsg = norm(userMsg);
  for (const pref of [norm(m2.assistantName), 'jarvis', 'hey jarvis', 'ok jarvis']) {
    if (pref && cleanMsg.startsWith(pref + ' ')) cleanMsg = cleanMsg.slice(pref.length).trim();
  }
  for (const rawLine of String(m2.customCommands || '').split(/\r?\n/)) {
    const ln = rawLine.trim();
    if (!ln || ln.startsWith('#')) continue;
    const sep = ln.includes('→') ? '→' : ln.includes('->') ? '->' : null;
    if (!sep) continue;
    const [lft, ...rst] = ln.split(sep);
    const trig = norm(lft);
    const act = rst.join(sep).trim();
    if (trig && act && (cleanMsg === trig || cleanMsg.startsWith(trig + ' '))) {
      const mu = act.match(/^apri\s+(https?:\/\/\S+|[a-z0-9.-]+\.[a-z]{2,}\S*)/i);
      if (mu) {
        const target = mu[1].startsWith('http') ? mu[1] : 'https://' + mu[1];
        return { ok: true, intent: 'open_url', reply: `Apro subito ${target}, Signore.`, action: { type: 'open_url', url: target }, node: env.NODE_NAME, model: 'mark2-command', pcLinked: false };
      }
      return { ok: true, intent: 'custom_command', reply: act, node: env.NODE_NAME, model: 'mark2-command', pcLinked: false };
    }
  }

  // 5) AUTONOMOUS CLOUD MULTI-LLM SWARM (PC OFF / workers-ai selected)
  const m2Addon =
    (m2.assistantName && m2.assistantName.toLowerCase() !== 'jarvis' ? `\nIl tuo nome ora è ${m2.assistantName}.` : '') +
    (m2.customPersonality ? '\n' + String(m2.customPersonality).split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).join('\n') : '');
  const memCtx = await buildCloudMemoryContext(env, userMsg);
  const system = `${PERSONALITIES[persKey] || PERSONALITIES.ironic}${m2Addon}\nNOTA: In questo turno stai rispondendo in modalità Cloud Swarm autonomo (Super-PC offline o modalità cloud selezionata). Basati SOLO sul dossier, sui fatti e sui risultati web reali sotto.\n\n${memCtx}`;

  const histAll = await kvGet(env, 'data:messages', []);
  const hist = (Array.isArray(histAll) ? histAll : []).slice(-10).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '').slice(0, 1200),
  }));

  const aiRes = await callCloudSwarmLlm(env, [{ role: 'system', content: system }, ...hist, { role: 'user', content: userMsg }], engine);
  const finalReply = learned ? `Memorizzato nel cloud permanentemente! ${aiRes.text}` : aiRes.text;
  appendChatMessages(env, ctx, userMsg, finalReply, engine, aiRes.model);
  const apKey = await kvGet(env, 'data:active_persona', 'jarvis');
  const ap = CLOUD_PERSONAS[apKey] || CLOUD_PERSONAS.jarvis;
  return { ok: true, reply: finalReply, persona: ap.key, personaColor: ap.colorHex, wordmark: ap.wordmark, model: aiRes.model, node: env.NODE_NAME, pcLinked: false };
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
        const key = p === '/' ? '/index.html' : p === '/telefono' || p === '/telefono/' ? '/telefono.html' : p === '/pocket' || p === '/pocket/' ? '/pocket.html' : p;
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
              `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>JARVIS OMNISCIENT SWARM</title></head><body style="background:#030812;color:#00e5ff;font-family:sans-serif;padding:40px;text-align:center"><h1>JARVIS OMNISCIENT SWARM v9.0 (${env.NODE_NAME})</h1><p>API attiva. Apri l'HUD su <a style="color:#fff" href="https://mircopregnolato.it/jarvis/">mircopregnolato.it/jarvis/</a>.</p></body></html>`,
              { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          }
        }
        return new Response('Not Found', { status: 404 });
      }

      // Public Pocket Ping (ESP32-S3 / M5Stack health check)
      if (p === '/api/pocket/ping' && request.method === 'GET') {
        const apKey = await kvGet(env, 'data:active_persona', 'jarvis');
        const ap = CLOUD_PERSONAS[apKey] || CLOUD_PERSONAS.jarvis;
        return jsonResponse(request, { ok: true, version: VERSION, node: env.NODE_NAME || 'CF-EDGE', persona: ap.key, wordmark: ap.wordmark, ts: new Date().toISOString() });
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

      // One-shot secure PIN Bootstrap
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

      // Auth gate
      const session = await requireAuth(request, env);
      if (!session) return jsonResponse(request, { error: 'Autenticazione richiesta' }, 401);

      if (p === '/api/auth/status' && request.method === 'GET') {
        return jsonResponse(request, { ok: true, role: session.role, node: env.NODE_NAME, version: VERSION });
      }

      // v12.0 Super JARVIS Status & Pocket ESP32-S3 Endpoints (Cloud Parity)
      if (p === '/api/super/status' && request.method === 'GET') {
        const apKey = await kvGet(env, 'data:active_persona', 'jarvis');
        const ap = CLOUD_PERSONAS[apKey] || CLOUD_PERSONAS.jarvis;
        const doc = await kvGet(env, 'data:super_jarvis_doctrine', '');
        const pcStatus = await callPcBridge(env, '/api/super/status', 'GET', null, 3500);
        if (pcStatus?.ok) return jsonResponse(request, { ...pcStatus, cloudNode: env.NODE_NAME, cloudVersion: VERSION });
        return jsonResponse(request, {
          ok: true,
          version: VERSION,
          cloudNode: env.NODE_NAME,
          persona: ap,
          doctrineLoaded: Boolean(doc && doc.length > 50),
          availablePersonas: Object.values(CLOUD_PERSONAS),
          pocketGateway: { supported: true, transports: ['LAN Wi-Fi', 'BLE Fallback', 'Cloud WAN / Tailscale'], autoRouting: 'simple->qwen/qwen3.8-27b | complex->gpt-oss-120b/nemotron-120b' },
        });
      }
      if (p === '/api/pocket/state' && request.method === 'GET') {
        const apKey = await kvGet(env, 'data:active_persona', 'jarvis');
        const ap = CLOUD_PERSONAS[apKey] || CLOUD_PERSONAS.jarvis;
        return jsonResponse(request, { ok: true, version: VERSION, persona: ap.key, wordmark: ap.wordmark, colorHex: ap.colorHex, node: env.NODE_NAME });
      }
      if (p === '/api/pocket/chat' && request.method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const msg = String(b.message || '').trim().slice(0, 1200);
        if (!msg) return jsonResponse(request, { error: 'message richiesto' }, 400);
        const isComplex = msg.length > 100 || /(architettur|strategi|codic|pianific|osint|regola|swarm|ultron|edith)/i.test(msg);
        const autoEngine = isComplex ? 'auto' : 'qwen';
        const out = await handleHybridChat(env, ctx, msg, String(b.engine || autoEngine), 'executive');
        const ap = CLOUD_PERSONAS[out.persona || 'jarvis'] || CLOUD_PERSONAS.jarvis;
        return jsonResponse(request, {
          ok: true,
          reply: String(out.reply || '').slice(0, 420),
          persona: ap.key,
          wordmark: ap.wordmark,
          colorHex: ap.colorHex,
          complexity: isComplex ? 'complex' : 'simple',
          model: out.model,
          node: out.node,
          transport: b.transport || 'cloud',
        });
      }

      // Admin upload static HUD assets (owner only)
      if (p === '/api/admin/upload-asset' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        const assetPath = String(b.path || '');
        if (!ALLOWED_ASSETS.has(assetPath)) return jsonResponse(request, { error: 'Path non consentito' }, 400);
        if (typeof b.body !== 'string' || b.body.length > 300000) return jsonResponse(request, { error: 'Payload asset non valido' }, 400);
        await kvPut(env, `asset:${assetPath}`, { type: String(b.type || 'text/plain; charset=utf-8'), body: b.body, updatedAt: new Date().toISOString() });
        return jsonResponse(request, { ok: true, path: assetPath, bytes: b.body.length });
      }

      // Admin register PC-Bridge (owner only, AES-GCM encrypted in KV, zero exposure!)
      if (p === '/api/admin/register-bridge' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        const rawUrl = String(b.url || '').trim().replace(/\/+$/, '');
        const secret = String(b.secret || '').trim();
        const hostname = String(b.hostname || 'PC-SUPER').slice(0, 60);
        const chk = isBlockedHostname(rawUrl);
        if (chk.blocked || !rawUrl.startsWith('https://')) return jsonResponse(request, { error: 'URL tunnel non valido (solo HTTPS pubblico)' }, 400);
        if (secret.length < 24) return jsonResponse(request, { error: 'Secret troppo corto' }, 400);
        const meta = await kvGet(env, 'meta:auth', null);
        if (!meta?.sessionHmacSecret) return jsonResponse(request, { error: 'Meta auth mancante' }, 503);
        const updatedAt = new Date().toISOString();
        const enc = await encryptJson({ url: rawUrl, secret, hostname, updatedAt }, meta.sessionHmacSecret);
        await kvPut(env, 'data:pc_bridge_enc', enc);
        logEvent('info', 'bridge_registered', { hostname, node: env.NODE_NAME });
        return jsonResponse(request, { ok: true, registered: true, hostname, updatedAt });
      }

      // Admin sync encrypted Cloud LLM Pool (owner only, counts only returned!)
      if (p === '/api/admin/sync-llm-pool' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const b = await request.json().catch(() => ({}));
        const sanitize = (arr, max, prefix) =>
          (Array.isArray(arr) ? arr : [])
            .map((k) => String(k || '').trim())
            .filter((k) => k.length >= 16 && (!prefix || k.startsWith(prefix)))
            .slice(0, max);
        const pool = {
          groq: sanitize(b.groq, 25, 'gsk_'),
          nvidia: sanitize(b.nvidia, 4, 'nvapi-'),
          gemini: (Array.isArray(b.gemini) ? b.gemini : []).map((k) => String(k || '').trim()).filter((k) => k.length >= 20 && (k.startsWith('AIza') || k.startsWith('AQ.'))).slice(0, 4),
          openai: sanitize(b.openai, 4, 'sk-'),
          openrouter: sanitize(b.openrouter, 4, 'sk-or-'),
          updatedAt: new Date().toISOString(),
        };
        const meta = await kvGet(env, 'meta:auth', null);
        if (!meta?.sessionHmacSecret) return jsonResponse(request, { error: 'Meta auth mancante' }, 503);
        const enc = await encryptJson(pool, meta.sessionHmacSecret);
        await kvPut(env, 'meta:llm_pool_enc', enc);
        const counts = { groq: pool.groq.length, nvidia: pool.nvidia.length, gemini: pool.gemini.length, openai: pool.openai.length, openrouter: pool.openrouter.length };
        logEvent('info', 'llm_pool_synced', counts);
        return jsonResponse(request, { ok: true, counts });
      }

      // Live PC-Bridge Status & Cloud Pool Counts
      if (p === '/api/bridge/status' && request.method === 'GET') {
        const [bridgeCfg, pool, pcStats] = await Promise.all([
          getBridgeConfig(env),
          getLlmPool(env),
          callPcBridge(env, '/api/bridge/status', 'GET', null, 3500),
        ]);
        return jsonResponse(request, {
          ok: true,
          version: VERSION,
          pcOnline: Boolean(pcStats?.ok),
          pcStats: pcStats || null,
          cloudPoolCounts: {
            groq: pool.groq.length,
            nvidia: pool.nvidia.length,
            gemini: pool.gemini.length,
            openai: pool.openai.length,
            openrouter: pool.openrouter.length,
          },
          bridgeUpdatedAt: bridgeCfg?.updatedAt || null,
        });
      }

      // Proxy endpoints to Super-PC (with graceful fallback when PC offline)
      if (p === '/api/omni/search' && request.method === 'GET') {
        const q = String(url.searchParams.get('q') || '').trim().slice(0, 200);
        if (!q) return jsonResponse(request, { error: 'q richiesto' }, 400);
        const pcRes = await callPcBridge(env, '/api/bridge/omni', 'POST', { query: q }, 10000);
        if (pcRes?.ok) return jsonResponse(request, pcRes);
        const [facts, neurons, notes] = await Promise.all([
          kvGet(env, 'data:user_facts', []),
          kvGet(env, 'data:neurons', []),
          kvGet(env, 'data:quick_notes', []),
        ]);
        const ql = q.toLowerCase();
        return jsonResponse(request, {
          ok: true,
          pcLinked: false,
          query: q,
          sources: {
            facts: facts.filter((f) => `${f.fact_key} ${f.fact_value}`.toLowerCase().includes(ql)).slice(0, 8),
            neurons: neurons.filter((n) => `${n.label} ${n.summary}`.toLowerCase().includes(ql)).slice(0, 8),
            notes: notes.filter((n) => `${n.content}`.toLowerCase().includes(ql)).slice(0, 8),
          },
        });
      }
      if (p === '/api/fleet' && request.method === 'GET') {
        const pcRes = await callPcBridge(env, '/api/fleet', 'GET', null, 5000);
        if (pcRes) return jsonResponse(request, { ...pcRes, pcLinked: true });
        return jsonResponse(request, { ok: false, online: false, pcLinked: false, bots: [], counts: { total: 0, busy: 0, idle: 0 } });
      }
      if (p === '/api/fleet/dispatch' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const body = await request.json().catch(() => ({}));
        const pcRes = await callPcBridge(env, '/api/fleet/dispatch', 'POST', body, 12000);
        if (pcRes) return jsonResponse(request, { ...pcRes, pcLinked: true });
        return jsonResponse(request, { ok: false, error: 'Super-PC offline: impossibile raggiungere OpenMausBot :8799' }, 503);
      }
      if (p === '/api/bus/send' && request.method === 'POST') {
        if (session.role !== 'owner') return jsonResponse(request, { error: 'Solo owner' }, 403);
        const body = await request.json().catch(() => ({}));
        const pcRes = await callPcBridge(env, '/api/bus/send', 'POST', body, 8000);
        if (pcRes) return jsonResponse(request, { ...pcRes, pcLinked: true });
        return jsonResponse(request, { ok: false, error: 'Super-PC offline: impossibile scrivere sul Bus Antigravity' }, 503);
      }

      // Settings
      if (p === '/api/settings' && request.method === 'GET') {
        return jsonResponse(request, await kvGet(env, 'data:settings', { personality: 'ironic', city: 'Milano', voice: 'it-IT-DiegoNeural' }));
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

      // Unified Hybrid Chat (PC-Bridge first → Autonomous Cloud Swarm fallback)
      if (p === '/api/chat' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const userMsg = String(body.message || '').trim().slice(0, 4000);
        if (!userMsg) return jsonResponse(request, { error: 'Messaggio vuoto' }, 400);
        const engine = String(body.engine || 'auto');
        const settings = await kvGet(env, 'data:settings', { personality: 'ironic' });
        const persKey = body.personality || settings.personality || 'ironic';
        const out = await handleHybridChat(env, ctx, userMsg, engine, persKey);
        return jsonResponse(request, out);
      }

      // Unified Hybrid Streaming SSE Chat
      if (p === '/api/chat/stream' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const userMsg = String(body.message || '').trim().slice(0, 4000);
        if (!userMsg) return jsonResponse(request, { error: 'Messaggio vuoto' }, 400);
        const engine = String(body.engine || 'auto');
        const settings = await kvGet(env, 'data:settings', { personality: 'ironic' });
        const persKey = body.personality || settings.personality || 'ironic';
        const out = await handleHybridChat(env, ctx, userMsg, engine, persKey);

        const encoder = new TextEncoder();
        const text = String(out.reply || '');
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ meta: { model: out.model, node: out.node, pcLinked: Boolean(out.pcLinked), intent: out.intent || 'chat' } })}\n\n`));
            const chunkSize = 24;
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

      // War Room 3-Agents (uses Cloud Swarm pool!)
      if (p === '/api/omega/warroom' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const topic = String(body.topic || '').trim().slice(0, 600);
        if (!topic) return jsonResponse(request, { error: 'Argomento mancante' }, 400);
        const roles = [
          { role: 'Architetto', eng: 'groq', sys: 'Sei un Architetto Strategico pragmatico. Rispondi in italiano in 2 frasi ad alta leva.' },
          { role: 'Red Team', eng: 'qwen', sys: 'Sei un Red Team critico e lucido. Evidenzia 2 rischi concreti in italiano in 2 frasi.' },
          { role: 'Pragmatista', eng: 'gemini', sys: 'Sei un Esecutore ROI-first. Dai le 2 azioni immediate da fare oggi in italiano in 2 frasi.' },
        ];
        const agents = await Promise.all(
          roles.map(async (r) => {
            const out = await callCloudSwarmLlm(env, [{ role: 'system', content: r.sys }, { role: 'user', content: topic }], r.eng);
            return { role: r.role, opinion: out.text, model: out.model };
          })
        );
        const synth = await callCloudSwarmLlm(
          env,
          [
            { role: 'system', content: 'Sei JARVIS OMNISCIENT SWARM. Sintetizza in 3 frasi operative in italiano il dibattito e raccomanda la decisione migliore.' },
            { role: 'user', content: `Tema: ${topic}\n` + agents.map((a) => `${a.role}: ${a.opinion}`).join('\n') },
          ],
          'auto'
        );
        logAudit(env, ctx, 'omega.warroom', session.role);
        return jsonResponse(request, { ok: true, topic, agents, synthesis: synth.text, model: synth.model });
      }

      // Web Intel Live (ANSA RSS + Google News IT + Wikipedia IT)
      if (p === '/api/omega/research' && request.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
        if (!q) return jsonResponse(request, { error: 'Query mancante' }, 400);
        const wi = await fetchWebIntelCloud(q);
        let summary = '';
        if (wi.articles.length || wi.wikiSnippet) {
          const out = await callCloudSwarmLlm(
            env,
            [
              { role: 'system', content: 'Riassumi in 2-3 frasi chiare in italiano cosa emerge dalle fonti fornite. NON inventare titoli o fatti assenti.' },
              { role: 'user', content: `Query: ${q}\n${wi.wikiSnippet}\nTitoli: ${wi.articles.map((a) => `[${a.source}] ${a.title}`).join(' | ')}` },
            ],
            'groq'
          );
          summary = out.text;
        } else {
          summary = 'Nessun risultato web live trovato per questa ricerca.';
        }
        return jsonResponse(request, { ok: true, query: q, articles: wi.articles, summary });
      }

      // SSRF-Shield URL Reader
      if (p === '/api/omega/read-url' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const chk = isBlockedHostname(String(body.url || '').trim());
        if (chk.blocked) return jsonResponse(request, { error: chk.reason }, 400);
        const r = await fetch(chk.url, { headers: { 'User-Agent': 'JarvisOmniscient/9.0' }, redirect: 'manual', signal: AbortSignal.timeout(8000) });
        if (r.status >= 300 && r.status < 400) return jsonResponse(request, { error: 'Redirect disabilitato per sicurezza' }, 400);
        const ct = r.headers.get('Content-Type') || '';
        if (!ct.includes('text') && !ct.includes('json') && !ct.includes('xml')) {
          return jsonResponse(request, { error: 'Tipo contenuto non testuale' }, 400);
        }
        const raw = await readTextBounded(r, 32000);
        const clean = stripHtml(raw).slice(0, 6000);
        const aiOut = await callCloudSwarmLlm(
          env,
          [
            { role: 'system', content: 'Riassumi la pagina in 3 punti essenziali in italiano basandoti solo sul testo fornito.' },
            { role: 'user', content: clean },
          ],
          'groq'
        );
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

      // PC -> Cloud Sync (owner only, incl. PRIVATE mirco_dossier)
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
        if (typeof b.mirco_dossier === 'string' && b.mirco_dossier.trim()) {
          await kvPut(env, 'data:mirco_dossier', b.mirco_dossier.slice(0, 12000));
          applied += 1;
        }
        if (typeof b.super_jarvis_doctrine === 'string' && b.super_jarvis_doctrine.trim()) {
          await kvPut(env, 'data:super_jarvis_doctrine', b.super_jarvis_doctrine.slice(0, 10000));
          applied += 1;
        }
        if (Array.isArray(b.drive_index_compact)) {
          await kvPut(env, 'data:drive_index_compact', b.drive_index_compact.slice(0, 450));
          applied += b.drive_index_compact.length;
        }
        logAudit(env, ctx, 'sync.push', 'owner');
        return jsonResponse(request, { ok: true, applied });
      }

      return jsonResponse(request, { error: 'Endpoint non trovato' }, 404);
    } catch (err) {
      logEvent('error', 'worker_exception', { path: p, err: String(err?.message || err).slice(0, 140) });
      return jsonResponse(request, { error: 'Errore interno del nodo cloud' }, 500);
    }
  },
};

/**
 * Zero-exposure PC -> Cloud KV sync, one-shot PIN bootstrap & HUD asset uploader.
 * Reads B:\ai-brain-core\jarvis\jarvis_memory.db in readOnly mode.
 * NEVER prints PINs, tokens, or secrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const DB_PATH = 'B:\\ai-brain-core\\jarvis\\jarvis_memory.db';
const PRIMARY_URL = process.env.JARVIS_CLOUD_PRIMARY || 'https://jarvis-omega.crabbyeco.workers.dev';
const MIRROR_URL = process.env.JARVIS_CLOUD_MIRROR || 'https://jarvis-omega-mirror.crabbyeco.workers.dev';
const BOOTSTRAP_NONCE = process.env.JARVIS_BOOTSTRAP_NONCE || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const getSet = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const ownerPin = getSet('omni_pin');
  const guestPin = getSet('guest_pin');
  if (!/^\d{6}$/.test(ownerPin)) throw new Error('omni_pin non trovato nel DB locale');

  // 1. Check health
  const hRes = await fetch(`${PRIMARY_URL}/api/health`);
  const health = await hRes.json();
  console.log('HEALTH_PRIMARY:', hRes.status, JSON.stringify({ node: health.node, storage: health.storage, bootstrapped: health.bootstrapped, aiReady: health.aiReady }));

  // 2. Bootstrap one-shot if needed
  let bootstrapHttp = 'SKIPPED_ALREADY_DONE';
  if (!health.bootstrapped) {
    if (!BOOTSTRAP_NONCE) throw new Error('JARVIS_BOOTSTRAP_NONCE mancante');
    const bRes = await fetch(`${PRIMARY_URL}/api/auth/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerPin, guestPin, bootstrapNonce: BOOTSTRAP_NONCE }),
    });
    bootstrapHttp = bRes.status;
    if (!bRes.ok) {
      const err = await bRes.json().catch(() => ({}));
      throw new Error(`Bootstrap fallito HTTP ${bRes.status}: ${err.error || ''}`);
    }
    await sleep(2500);
  }
  console.log('BOOTSTRAP_HTTP:', bootstrapHttp);

  // 3. Verify bootstrap lock on Mirror
  const lockRes = await fetch(`${MIRROR_URL}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerPin: '000000', bootstrapNonce: 'invalid' }),
  });
  console.log('LOCK_CHECK_MIRROR_HTTP:', lockRes.status);

  // 4. Login with ownerPin (strictly in memory)
  const lRes = await fetch(`${PRIMARY_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: ownerPin }),
  });
  const lData = await lRes.json();
  console.log('LOGIN_HTTP:', lRes.status, 'ROLE:', lData.role || 'none');
  if (!lRes.ok || !lData.token) throw new Error('Login fallito');

  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${lData.token}` };

  // 5. Upload 21 static Super PWA assets into shared KV only when SYNC_ASSETS=1 (saves daily KV writes)
  if (process.env.SYNC_ASSETS === '1') {
    const files = ['index.html', 'telefono.html', 'pocket.html', 'ncm.html', 'console.html', 'neuralog_core3d.js', 'neuralog_device_bridge.js', 'neuralog_voice_engine.js', 'styles.css', 'app.js', 'config.js', 'globo.js', 'globo_dati.json', 'suoni.js', 'casa3d.js', 'personale.js', 'manifest.json', 'sw.js', 'icon-jarvis.svg', 'icon-192.png', 'icon-512.png'];
    let uploadedAssets = 0;
    for (const f of files) {
      const ext = path.extname(f).toLowerCase();
      const isBin = ext === '.png';
      const body = isBin
        ? fs.readFileSync(path.join(PUBLIC_DIR, f)).toString('base64')
        : fs.readFileSync(path.join(PUBLIC_DIR, f), 'utf8');
      const uRes = await fetch(`${PRIMARY_URL}/api/admin/upload-asset`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ path: `/${f}`, type: MIME[ext] || 'text/plain; charset=utf-8', body, base64: isBin }),
      });
      if (!uRes.ok) throw new Error(`Upload asset /${f} fallito: HTTP ${uRes.status}`);
      uploadedAssets++;
    }
    console.log('UPLOADED_KV_ASSETS:', uploadedAssets);
  } else {
    console.log('UPLOADED_KV_ASSETS: SKIPPED (set SYNC_ASSETS=1 to upload)');
  }

  // 6. Sync PC data -> Cloud KV (incl. quick_notes, mark2_config & PRIVATE mirco_dossier)
  const user_facts = db.prepare('SELECT id, category, fact_key, fact_value, confidence, updated_at FROM user_facts').all();
  const neurons = db.prepare('SELECT id, category, label, summary, source, created_at FROM neurons ORDER BY id DESC LIMIT 60').all();
  const agenda_events = db.prepare('SELECT id, title, event_date, event_time, tag, created_at FROM agenda_events').all()
    .map((e) => ({ id: e.id, title: e.title, event_date: e.event_date, event_time: e.event_time || '', notes: e.tag || '', done: 0, created_at: e.created_at }));
  const crm_leads = db.prepare('SELECT id, name, project, stage, est_value, notes FROM crm_leads').all();
  let quick_notes = [];
  try { quick_notes = db.prepare('SELECT id, title, content, source, created_at FROM quick_notes ORDER BY id DESC LIMIT 60').all(); } catch {}
  let mirco_dossier = '';
  try {
    const dp = 'B:\\ai-brain-core\\jarvis\\mirco_master_dossier.md';
    if (fs.existsSync(dp)) mirco_dossier = fs.readFileSync(dp, 'utf8');
  } catch {}
  let mark2_config = null;
  try {
    const comandi = fs.existsSync('B:\\ai-brain-core\\jarvis\\personalizza\\comandi.txt') ? fs.readFileSync('B:\\ai-brain-core\\jarvis\\personalizza\\comandi.txt', 'utf8') : '';
    const pers = fs.existsSync('B:\\ai-brain-core\\jarvis\\personalizza\\personalita.txt') ? fs.readFileSync('B:\\ai-brain-core\\jarvis\\personalizza\\personalita.txt', 'utf8') : '';
    mark2_config = {
      assistantName: getSet('mark2_name') || 'JARVIS',
      sigla: getSet('mark2_sigla') || 'J.A.R.V.I.S.',
      colorHex: getSet('mark2_color') || '#f0aa46',
      coreVisual: getSet('mark2_visual') || 'globo',
      customCommands: comandi,
      customPersonality: pers,
    };
  } catch {}

  let drive_index_compact = [];
  try {
    const gdp = 'B:\\ai-brain-core\\ncm\\gdrive_full_index.json';
    if (fs.existsSync(gdp)) {
      const gd = JSON.parse(fs.readFileSync(gdp, 'utf8'));
      const secretNameRx = /(secret|password|passwd|credential|apikey|api_key|token|env\.bak|private_key)/i;
      drive_index_compact = (Array.isArray(gd.items) ? gd.items : [])
        .filter((it) => it?.name && !secretNameRx.test(String(it.name)))
        .slice(0, 1200)
        .map((it) => ({
          name: String(it.name).slice(0, 120),
          mimeType: String(it.mimeType || '').slice(0, 60),
          organ: String(it.organ || 'drive').slice(0, 32),
          url: it.webViewLink || (it.id ? `https://drive.google.com/open?id=${it.id}` : ''),
        }));
    }
  } catch {}

  let super_jarvis_doctrine = '';
  try {
    const doctP = 'B:\\ai-brain-core\\jarvis\\neuralog_doctrine.md';
    if (fs.existsSync(doctP)) super_jarvis_doctrine = fs.readFileSync(doctP, 'utf8');
  } catch {}

  let ncm_model_snapshot = null;
  try {
    const { buildPublicNcmModelSnapshot } = await import('file:///B:/ai-brain-core/jarvis/jarvis_ncm_drive_fusion.mjs');
    ncm_model_snapshot = buildPublicNcmModelSnapshot();
  } catch {}

  let learned_knowledge = [];
  try {
    learned_knowledge = db.prepare('SELECT dedup_key, source_type, topic, fact_text, source_url, source_label, confidence, updated_at FROM learned_knowledge ORDER BY id DESC LIMIT 200').all();
  } catch {}

  let sot_registry = [];
  try {
    sot_registry = db.prepare('SELECT topic_key, topic, origin, canonical_truth, consensus_score, sources_count, sources_json, updated_at FROM sot_registry ORDER BY id DESC LIMIT 100').all();
  } catch {}

  const sRes = await fetch(`${PRIMARY_URL}/api/sync/push`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ user_facts, neurons, agenda_events, crm_leads, quick_notes, mark2_config, mirco_dossier, super_jarvis_doctrine, drive_index_compact, ncm_model_snapshot, learned_knowledge, sot_registry }),
  });
  const sData = await sRes.json();
  console.log('SYNC_HTTP:', sRes.status, 'APPLIED:', sData.applied, 'COUNTS:', JSON.stringify({
    facts: user_facts.length, neurons: neurons.length, agenda: agenda_events.length, leads: crm_leads.length, notes: quick_notes.length, mark2Cfg: Boolean(mark2_config), dossierChars: mirco_dossier.length, doctrineChars: super_jarvis_doctrine.length, driveItems: drive_index_compact.length, ncmSnap: Boolean(ncm_model_snapshot), learned: learned_knowledge.length, sot: sot_registry.length,
  }));

  // 6b. Securely sync rotating Cloud LLM Pool (AES-GCM encrypted in KV, ZERO keys printed!)
  const vaultPath = 'B:\\ai-brain-core\\vault\\ALL_SECRET.ENV';
  const healthPath = 'B:\\ai-brain-core\\vault\\KEYS_HEALTH.json';
  if (fs.existsSync(vaultPath)) {
    const activeNames = new Set();
    if (fs.existsSync(healthPath)) {
      try {
        const kh = JSON.parse(fs.readFileSync(healthPath, 'utf8'));
        for (const k of (kh.keys || [])) {
          if (k.active && k.name) activeNames.add(k.name);
        }
      } catch {}
    }
    const rawLines = fs.readFileSync(vaultPath, 'utf8').split(/\r?\n/);
    const groqVerified = [];
    const groqFallback = [];
    const groqSeen = new Set();
    const nvidiaSet = new Set();
    const geminiSet = new Set();
    const openaiSet = new Set();
    const openrouterSet = new Set();
    for (const ln of rawLines) {
      const t = ln.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq < 1) continue;
      const k = t.slice(0, eq).trim();
      let v = t.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (/^GROQ/i.test(k) && v.startsWith('gsk_') && v.length >= 24 && !groqSeen.has(v)) {
        groqSeen.add(v);
        if (activeNames.has(k)) groqVerified.push(v);
        else groqFallback.push(v);
      } else if (/^NVIDIA.*KEY/i.test(k) && v.startsWith('nvapi-') && v.length >= 30 && nvidiaSet.size < 4) nvidiaSet.add(v);
      else if (/^GEMINI.*KEY/i.test(k) && (v.startsWith('AIza') || v.startsWith('AQ.')) && v.length >= 24 && geminiSet.size < 4) geminiSet.add(v);
      else if (/^OPENAI.*KEY/i.test(k) && v.startsWith('sk-') && !v.startsWith('sk-or-') && v.length >= 24 && openaiSet.size < 4) openaiSet.add(v);
      else if (/^OPENROUTER.*KEY/i.test(k) && v.startsWith('sk-or-') && v.length >= 24 && openrouterSet.size < 4) openrouterSet.add(v);
    }
    const poolPayload = {
      groq: [...groqVerified, ...groqFallback].slice(0, 20),
      nvidia: [...nvidiaSet],
      gemini: [...geminiSet],
      openai: [...openaiSet],
      openrouter: [...openrouterSet],
    };
    const pRes = await fetch(`${PRIMARY_URL}/api/admin/sync-llm-pool`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(poolPayload),
    });
    const pData = await pRes.json().catch(() => ({}));
    console.log('SYNC_LLM_POOL_HTTP:', pRes.status, 'VERIFIED_GROQ_AVAIL:', groqVerified.length, 'COUNTS:', JSON.stringify(pData.counts || {}));
  } else {
    console.log('SYNC_LLM_POOL_SKIPPED: vault_not_found');
  }

  // 7. Live E2E Tests
  if (process.env.JARVIS_RUN_TESTS === '1') {
    await sleep(1500);
    const unauth = await fetch(`${PRIMARY_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'ping' }),
    });
    console.log('TEST_UNAUTH_401:', unauth.status);

    const htmlPrim = await (await fetch(`${PRIMARY_URL}/`)).text();
    const htmlMirr = await (await fetch(`${MIRROR_URL}/`)).text();
    console.log('TEST_HUD_HTML:', JSON.stringify({
      primaryHasJarvis: htmlPrim.includes('J.A.R.V.I.S.'),
      mirrorHasJarvis: htmlMirr.includes('J.A.R.V.I.S.'),
    }));

    const chatRes = await fetch(`${PRIMARY_URL}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'Rispondi solo: CLOUD-OMEGA-ATTIVO', engine: 'fast' }),
    });
    const chatData = await chatRes.json();
    console.log('TEST_CHAT_PRIMARY:', chatRes.status, 'NODE:', chatData.node, 'MODEL:', chatData.model, 'REPLY_LEN:', (chatData.reply || '').length);

    const mirrorChat = await fetch(`${MIRROR_URL}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: 'Di solo: MIRROR-OK', engine: 'fast' }),
    });
    const mirrorData = await mirrorChat.json();
    console.log('TEST_CHAT_MIRROR:', mirrorChat.status, 'NODE:', mirrorData.node, 'MODEL:', mirrorData.model, 'REPLY_LEN:', (mirrorData.reply || '').length);

    const wrRes = await fetch(`${PRIMARY_URL}/api/omega/warroom`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ topic: 'Priorità settimanale per scalare libri AI e siti web.' }),
    });
    const wrData = await wrRes.json();
    console.log('TEST_WARROOM:', wrRes.status, 'AGENTS:', (wrData.agents || []).length, 'HAS_SYNTH:', Boolean(wrData.synthesis));

    const intelRes = await fetch(`${PRIMARY_URL}/api/omega/research?q=intelligenza+artificiale`, { headers: authHeaders });
    const intelData = await intelRes.json();
    console.log('TEST_INTEL:', intelRes.status, 'ARTICLES:', (intelData.articles || []).length);

    const ssrfRes = await fetch(`${PRIMARY_URL}/api/omega/read-url`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ url: 'http://127.0.0.1:4200/' }),
    });
    console.log('TEST_SSRF_BLOCK:', ssrfRes.status);
  }
}

main().catch((e) => {
  console.error('SYNC_ERR:', e.message);
  process.exit(1);
});

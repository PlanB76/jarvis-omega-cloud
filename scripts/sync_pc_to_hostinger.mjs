/**
 * PC -> Hostinger Sovereign H24 SQLite Sync (zero Cloudflare!)
 * Reads B:\ai-brain-core\jarvis\jarvis_memory.db in readOnly mode.
 * NEVER prints PINs, tokens, or secrets.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const DB_PATH = 'B:\\ai-brain-core\\jarvis\\jarvis_memory.db';
const BASE_URL = process.env.HOSTINGER_JARVIS_URL || 'https://mircopregnolato.it/jarvis';

async function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const getSet = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || '';
  const ownerPin = getSet('omni_pin');
  if (!/^\d{6}$/.test(ownerPin)) throw new Error('omni_pin non trovato nel DB locale');

  const hRes = await fetch(`${BASE_URL}/api/health`);
  const health = await hRes.json();
  console.log('HOSTINGER_HEALTH:', hRes.status, JSON.stringify({
    version: health.version, storage: health.storage, groqKeys: health.groqKeys, geminiKeys: health.geminiKeys,
  }));

  const lRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: ownerPin }),
  });
  const lData = await lRes.json().catch(() => ({}));
  console.log('LOGIN_HTTP:', lRes.status, 'ROLE:', lData.role || 'none');
  if (!lRes.ok || !lData.token) throw new Error('Login Hostinger fallito');

  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${lData.token}` };

  const user_facts = db.prepare('SELECT id, category, fact_key, fact_value, confidence, updated_at FROM user_facts').all();
  const neurons = db.prepare('SELECT id, category, label, summary, source, created_at FROM neurons ORDER BY id DESC LIMIT 120').all();
  const agenda_events = db.prepare('SELECT id, title, event_date, event_time, tag, created_at FROM agenda_events').all()
    .map((e) => ({ id: e.id, title: e.title, event_date: e.event_date, event_time: e.event_time || '', notes: e.tag || '', done: 0, created_at: e.created_at }));
  const crm_leads = db.prepare('SELECT id, name, project, stage, est_value, notes FROM crm_leads').all();
  let quick_notes = [];
  try { quick_notes = db.prepare('SELECT id, title, content, source, created_at FROM quick_notes ORDER BY id DESC LIMIT 120').all(); } catch {}
  let mirco_dossier = '';
  try {
    const dp = 'B:\\ai-brain-core\\jarvis\\mirco_master_dossier.md';
    if (fs.existsSync(dp)) mirco_dossier = fs.readFileSync(dp, 'utf8');
  } catch {}
  let super_jarvis_doctrine = '';
  try {
    const doctP = 'B:\\ai-brain-core\\jarvis\\neuralog_doctrine.md';
    if (fs.existsSync(doctP)) super_jarvis_doctrine = fs.readFileSync(doctP, 'utf8');
  } catch {}
  let drive_index_compact = [];
  try {
    const gdp = 'B:\\ai-brain-core\\ncm\\gdrive_full_index.json';
    if (fs.existsSync(gdp)) {
      const gd = JSON.parse(fs.readFileSync(gdp, 'utf8'));
      const secretNameRx = /(secret|password|passwd|credential|apikey|api_key|token|env\.bak|private_key)/i;
      drive_index_compact = (Array.isArray(gd.items) ? gd.items : [])
        .filter((it) => it?.name && !secretNameRx.test(String(it.name)))
        .slice(0, 2000)
        .map((it) => ({
          name: String(it.name).slice(0, 120),
          mimeType: String(it.mimeType || '').slice(0, 60),
          organ: String(it.organ || 'drive').slice(0, 32),
          url: it.webViewLink || (it.id ? `https://drive.google.com/open?id=${it.id}` : ''),
        }));
    }
  } catch {}
  let learned_knowledge = [];
  try {
    learned_knowledge = db.prepare('SELECT dedup_key, source_type, topic, fact_text, source_url, source_label, confidence, updated_at FROM learned_knowledge ORDER BY id DESC LIMIT 250').all();
  } catch {}
  let sot_registry = [];
  try {
    sot_registry = db.prepare('SELECT topic_key, topic, origin, canonical_truth, consensus_score, sources_count, sources_json, updated_at FROM sot_registry ORDER BY id DESC LIMIT 120').all();
  } catch {}
  let episodic_memories = [];
  try {
    episodic_memories = db.prepare('SELECT id, entity, relation, fact, tags, importance, updated_at FROM episodic_memories ORDER BY updated_at DESC LIMIT 200').all();
  } catch {}

  const sRes = await fetch(`${BASE_URL}/api/sync/push`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      user_facts, neurons, agenda_events, crm_leads, quick_notes,
      mirco_dossier, super_jarvis_doctrine, drive_index_compact,
      learned_knowledge, sot_registry, episodic_memories,
    }),
  });
  const sData = await sRes.json().catch(() => ({}));
  console.log('HOSTINGER_SYNC_HTTP:', sRes.status, 'APPLIED:', sData.applied, 'STORAGE:', sData.storage, 'COUNTS:', JSON.stringify({
    facts: user_facts.length, neurons: neurons.length, agenda: agenda_events.length, leads: crm_leads.length, notes: quick_notes.length,
    dossierChars: mirco_dossier.length, doctrineChars: super_jarvis_doctrine.length, driveItems: drive_index_compact.length,
    learned: learned_knowledge.length, sot: sot_registry.length, episodic: episodic_memories.length,
  }));
}

main().catch((e) => {
  console.error('SYNC_HOSTINGER_ERR:', e.message);
  process.exit(1);
});

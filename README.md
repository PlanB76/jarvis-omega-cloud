# JARVIS OMEGA Cloud v6.0 — Architettura Anti-Cazzate a 4 Nodi

Assistente AI personale multi-device disponibile **24/7 da smartphone e browser ovunque nel mondo**, anche a PC spento.

## Architettura Ridondata (Zero Single Point of Failure)

| Nodo | Ruolo | URL |
|---|---|---|
| **Nodo 1 — Cloudflare Primary** | Edge API + Workers AI + Workers KV + PWA HUD | `https://jarvis-omega.crabbyeco.workers.dev` |
| **Nodo 2 — Cloudflare Mirror** | Standby Edge API + stesso KV + PWA HUD | `https://jarvis-omega-mirror.crabbyeco.workers.dev` |
| **Nodo 3 — Hostinger** | HUD PWA isolata su dominio personale | `https://mircopregnolato.it/jarvis/` |
| **Nodo 4 — GitHub + Pages** | Codice sorgente sanitizzato + Mirror PWA statico | `https://github.com/PlanB76/jarvis-omega-cloud` · `https://planb76.github.io/jarvis-omega-cloud/` |

### Failover automatico client
Ogni richiesta API dalla PWA prova in sequenza:
1. `Cloudflare Primary` (`jarvis-omega.crabbyeco.workers.dev`)
2. `Cloudflare Mirror` (`jarvis-omega-mirror.crabbyeco.workers.dev`)
3. Eventuale **PC Home Bridge URL** opzionale configurabile dall'utente nella tab `NODI`.

## Funzionalità Cloud 24/7
- **Chat Streaming SSE reale** multi-modello via Cloudflare Workers AI (`Llama 3.3 70B`, `Qwen 2.5 Coder 32B`, `Llama 3.1 8B`) + opzionale Groq se configurato nei Worker Secrets.
- **War Room 3-Agenti** (`Architetto`, `Red Team`, `Pragmatista` + sintesi esecutiva).
- **Web Intel Live** (Google News IT RSS + Wikipedia IT + sintesi AI) e **Lettore URL** con protezione SSRF rigorosa.
- **Persona Memory (`user_facts`) + Grafo Neuroni 2D** persistiti su Cloudflare Workers KV e sincronizzabili dal PC locale.
- **Agenda Cloud, CRM Leads, Revenue Ledger** condivisi tra smartphone e browser.
- **Voce Italiana** (Web Speech STT + TTS) e **PWA installabile** su Android/iOS.

## Sicurezza (Zero Secrets)
- **Nessuna chiave API, token o PIN nel repository**.
- Autenticazione **PIN Gate 6 cifre** (`owner` / `guest`) verificata con **PBKDF2-SHA256 salted** (100.000 iterazioni) e confronto constant-time.
- Sessioni firmate con **HMAC-SHA256** salvate solo lato client.
- CORS whitelist limitata ai soli domini autorizzati (`mircopregnolato.it`, `*.workers.dev`, `planb76.github.io`, `localhost:4200`).
- Protezione SSRF attiva su `/api/omega/read-url` (blocca IP privati, loopback, link-local, metadati cloud).

## Struttura
- `public/` — Frontend PWA statico (per Hostinger `/jarvis/` e bundle Worker).
- `docs/` — Mirror statico identico per GitHub Pages (zero GitHub Actions).
- `worker/src/index.js` — Cloudflare Worker API + router asset HUD.
- `scripts/build_worker_bundle.mjs` — Compila `public/` + `worker/src/index.js` in `worker/dist/worker.js`.
- `scripts/sync_pc_to_cloud.mjs` — Bootstrap PIN one-shot, upload asset HUD su KV e sync read-only da SQLite PC locale a Workers KV cloud.
- `scripts/deploy_hostinger_jarvis.ps1` — Upload FTP isolato nella sola cartella `/jarvis/`.

<?php
/**
 * NEURALOG v31.0 — Hostinger Sovereign H24 Backend (Zero Cloudflare!)
 * - Strict isolation inside /jarvis/
 * - Secrets loaded ONLY from __DIR__ . '/private/secrets.php' (blocked via .htaccess)
 * - Unlimited SQLite KV store (fallback to JSON files if pdo_sqlite unavailable)
 * - 66-key Groq LPU rotation + Gemini 2.5 Flash + Nvidia/OpenRouter fallback
 * - Natural Italian female TTS via Gemini 2.5 Flash Preview TTS ('Leda') + WAV disk cache
 * - Balanced Research Router (direct / drive / web_fast / osint / balanced) via curl_multi
 * - Autonomous H24 self-evolution & 6-hour consolidation cycle (CLI: php api.php cron)
 */
declare(strict_types=1);

const NEURALOG_VERSION = '39.0-hostinger-apex-streaming';
if (is_file(__DIR__ . '/edge_tts.php')) { require_once __DIR__ . '/edge_tts.php'; }
const PRIVATE_DIR = __DIR__ . '/private';
const SECRETS_FILE = PRIVATE_DIR . '/secrets.php';
const SQLITE_FILE = PRIVATE_DIR . '/neuralog_store.sqlite';
const JSON_KV_DIR = PRIVATE_DIR . '/kv_json';
const TTS_CACHE_DIR = PRIVATE_DIR . '/tts_cache';
const DOCS_DIR = PRIVATE_DIR . '/generated_docs';

@ini_set('display_errors', '0');
error_reporting(0);

// ─── Bootstrap dirs & secrets ────────────────────────────────────────────────
foreach ([PRIVATE_DIR, JSON_KV_DIR, TTS_CACHE_DIR, DOCS_DIR] as $d) {
    if (!is_dir($d)) { @mkdir($d, 0700, true); }
}

$SECRETS = is_file(SECRETS_FILE) ? (require SECRETS_FILE) : [];
if (!is_array($SECRETS)) { $SECRETS = []; }

// ─── Storage Layer (SQLite primary, JSON fallback) ───────────────────────────
$PDO = null;
$STORAGE_MODE = 'json';
if (extension_loaded('pdo_sqlite')) {
    try {
        $PDO = new PDO('sqlite:' . SQLITE_FILE);
        $PDO->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $PDO->exec('CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated_at TEXT NOT NULL)');
        $PDO->exec('CREATE TABLE IF NOT EXISTS episodic_memories (id TEXT PRIMARY KEY, entity TEXT NOT NULL, relation TEXT NOT NULL, fact TEXT NOT NULL, tags TEXT DEFAULT "", importance REAL DEFAULT 0.7, updated_at TEXT NOT NULL)');
        $STORAGE_MODE = 'sqlite';
    } catch (Throwable $e) {
        $PDO = null;
        $STORAGE_MODE = 'json';
    }
}

function store_get(string $key, $default = null) {
    global $PDO, $STORAGE_MODE;
    if ($STORAGE_MODE === 'sqlite' && $PDO) {
        try {
            $st = $PDO->prepare('SELECT v FROM kv_store WHERE k = :k LIMIT 1');
            $st->execute([':k' => $key]);
            $row = $st->fetch(PDO::FETCH_ASSOC);
            if (!$row) return $default;
            $dec = json_decode((string)$row['v'], true);
            return ($dec === null && (string)$row['v'] !== 'null') ? $default : $dec;
        } catch (Throwable $e) {
            return $default;
        }
    }
    $path = JSON_KV_DIR . '/' . sha1($key) . '.json';
    if (!is_file($path)) return $default;
    $raw = @file_get_contents($path);
    if ($raw === false) return $default;
    $dec = json_decode($raw, true);
    return ($dec === null && $raw !== 'null') ? $default : $dec;
}

function store_put(string $key, $val): bool {
    global $PDO, $STORAGE_MODE;
    $json = json_encode($val, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) return false;
    $now = gmdate('c');
    if ($STORAGE_MODE === 'sqlite' && $PDO) {
        try {
            $st = $PDO->prepare('INSERT INTO kv_store (k, v, updated_at) VALUES (:k, :v, :u) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at');
            return $st->execute([':k' => $key, ':v' => $json, ':u' => $now]);
        } catch (Throwable $e) {
            return false;
        }
    }
    $path = JSON_KV_DIR . '/' . sha1($key) . '.json';
    return @file_put_contents($path, $json, LOCK_EX) !== false;
}

// ─── HTTP & Auth helpers ─────────────────────────────────────────────────────
function send_json(array $data, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-cache, no-store, must-revalidate');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function read_json_body(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $dec = json_decode($raw, true);
    return is_array($dec) ? $dec : [];
}

function get_bearer_token(): string {
    $hdr = '';
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $hdr = (string)$_SERVER['HTTP_AUTHORIZATION'];
    } elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $hdr = (string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    } elseif (function_exists('apache_request_headers')) {
        $hdrs = apache_request_headers();
        foreach ($hdrs as $k => $v) {
            if (strtolower((string)$k) === 'authorization') {
                $hdr = (string)$v;
                break;
            }
        }
    }
    if (preg_match('/^Bearer\s+(\S+)$/i', trim($hdr), $m)) {
        return $m[1];
    }
    return '';
}

function b64url_encode(string $s): string {
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

function b64url_decode(string $s): string {
    $rem = strlen($s) % 4;
    if ($rem) $s .= str_repeat('=', 4 - $rem);
    $out = base64_decode(strtr($s, '-_', '+/'), true);
    return $out === false ? '' : $out;
}

function issue_token(string $role): string {
    global $SECRETS;
    $secret = (string)($SECRETS['hmac_secret'] ?? '');
    $payload = b64url_encode((string)json_encode([
        'role' => $role,
        'iat' => time(),
        'exp' => time() + (30 * 86400),
    ]));
    $sig = b64url_encode(hash_hmac('sha256', $payload, $secret, true));
    return $payload . '.' . $sig;
}

function verify_token(string $token): ?array {
    global $SECRETS;
    $secret = (string)($SECRETS['hmac_secret'] ?? '');
    if ($secret === '' || $token === '' || strpos($token, '.') === false) return null;
    [$payload, $sig] = explode('.', $token, 2);
    $expected = b64url_encode(hash_hmac('sha256', $payload, $secret, true));
    if (!hash_equals($expected, $sig)) return null;
    $data = json_decode(b64url_decode($payload), true);
    if (!is_array($data)) return null;
    if (($data['exp'] ?? 0) < time()) return null;
    return $data;
}

function require_auth(): array {
    $tok = get_bearer_token();
    $session = verify_token($tok);
    if (!$session) {
        send_json(['ok' => false, 'error' => 'Sessione non valida o scaduta. Inserisci il PIN.'], 401);
    }
    return $session;
}

function normalize_dedup_key(string $s): string {
    $s = mb_strtolower($s, 'UTF-8');
    $s = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s) ?: $s;
    $s = preg_replace('/[^a-z0-9]+/', ' ', $s) ?? '';
    return substr(trim($s), 0, 80);
}

function get_mirco_age_info(): array {
    $tz = new DateTimeZone('Europe/Rome');
    $now = new DateTimeImmutable('now', $tz);
    $birth = new DateTimeImmutable('1976-03-29', $tz);
    $age = (int)$birth->diff($now)->y;
    return [
        'age' => $age,
        'formatted' => $now->format('d/m/Y H:i'),
    ];
}

// ─── cURL helpers ────────────────────────────────────────────────────────────
function http_post_json(string $url, array $payload, array $headers = [], int $timeoutSec = 18): array {
    $ch = curl_init($url);
    $hdrs = array_merge(['Content-Type: application/json'], $headers);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        CURLOPT_HTTPHEADER => $hdrs,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => $timeoutSec,
        CURLOPT_SSL_VERIFYPEER => true,
    ]);
    $body = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['status' => $code, 'body' => is_string($body) ? $body : '', 'error' => $err];
}

function curl_multi_get(array $targets, int $timeoutMs = 2500): array {
    $mh = curl_multi_init();
    $handles = [];
    foreach ($targets as $key => $url) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; NeuralogHostinger/31.0)',
            CURLOPT_CONNECTTIMEOUT_MS => min(1800, $timeoutMs),
            CURLOPT_TIMEOUT_MS => $timeoutMs,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        curl_multi_add_handle($mh, $ch);
        $handles[$key] = $ch;
    }
    $active = null;
    do {
        $mrc = curl_multi_exec($mh, $active);
        if ($active) {
            curl_multi_select($mh, 0.05);
        }
    } while ($active && $mrc === CURLM_OK);

    $out = [];
    foreach ($handles as $key => $ch) {
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $body = ($code >= 200 && $code < 300) ? (string)curl_multi_getcontent($ch) : '';
        $out[$key] = ['status' => $code, 'body' => $body];
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
    }
    curl_multi_close($mh);
    return $out;
}

// ─── Swarm Multi-LLM (66 Groq -> Gemini 2.5 Flash -> Nvidia -> OpenRouter) ──
function call_swarm_llm(array $messages, string $engine = 'auto', int $maxTokens = 700): array {
    global $SECRETS;
    $groqKeys = array_values(array_filter($SECRETS['groq'] ?? [], fn($k) => is_string($k) && $k !== ''));
    $gemKeys = array_values(array_filter($SECRETS['gemini'] ?? [], fn($k) => is_string($k) && $k !== ''));
    $nvKeys = array_values(array_filter($SECRETS['nvidia'] ?? [], fn($k) => is_string($k) && $k !== ''));
    $orKeys = array_values(array_filter($SECRETS['openrouter'] ?? [], fn($k) => is_string($k) && $k !== ''));

    // Tier 1: Groq LPU Fleet (random start + automatic HTTP 429 shield)
    if (!empty($groqKeys)) {
        $models = ($engine === 'fast')
            ? ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile']
            : ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'];
        $n = count($groqKeys);
        $start = random_int(0, $n - 1);
        $attempts = min(6, $n);
        for ($i = 0; $i < $attempts; $i++) {
            $key = $groqKeys[($start + $i) % $n];
            $model = $models[$i % count($models)];
            $res = http_post_json('https://api.groq.com/openai/v1/chat/completions', [
                'model' => $model,
                'messages' => $messages,
                'temperature' => 0.45,
                'max_tokens' => $maxTokens,
            ], ['Authorization: Bearer ' . $key], 16);
            if ($res['status'] === 200) {
                $j = json_decode($res['body'], true);
                $txt = trim((string)($j['choices'][0]['message']['content'] ?? ''));
                if ($txt !== '') {
                    return ['ok' => true, 'text' => $txt, 'model' => 'groq:' . $model];
                }
            }
            if ($res['status'] === 429 || $res['status'] === 401 || $res['status'] === 403 || $res['status'] >= 500) {
                continue;
            }
        }
    }

    // Tier 2: Google Gemini 2.5 Flash
    if (!empty($gemKeys)) {
        $sysText = '';
        $contents = [];
        foreach ($messages as $m) {
            $r = (string)($m['role'] ?? 'user');
            $c = (string)($m['content'] ?? '');
            if ($r === 'system') {
                $sysText .= ($sysText ? "\n\n" : '') . $c;
            } else {
                $contents[] = [
                    'role' => $r === 'assistant' ? 'model' : 'user',
                    'parts' => [['text' => $c]],
                ];
            }
        }
        $payload = [
            'contents' => $contents ?: [['role' => 'user', 'parts' => [['text' => 'Ciao']]]],
            'generationConfig' => ['temperature' => 0.45, 'maxOutputTokens' => $maxTokens],
        ];
        if ($sysText !== '') {
            $payload['systemInstruction'] = ['parts' => [['text' => $sysText]]];
        }
        foreach (array_slice($gemKeys, 0, 2) as $gk) {
            $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' . rawurlencode($gk);
            $res = http_post_json($url, $payload, [], 18);
            if ($res['status'] === 200) {
                $j = json_decode($res['body'], true);
                $txt = trim((string)($j['candidates'][0]['content']['parts'][0]['text'] ?? ''));
                if ($txt !== '') {
                    return ['ok' => true, 'text' => $txt, 'model' => 'gemini:2.5-flash'];
                }
            }
        }
    }

    // Tier 3: Nvidia NIM / OpenRouter
    if (!empty($nvKeys)) {
        $res = http_post_json('https://integrate.api.nvidia.com/v1/chat/completions', [
            'model' => 'meta/llama-3.3-70b-instruct',
            'messages' => $messages,
            'max_tokens' => $maxTokens,
            'temperature' => 0.45,
        ], ['Authorization: Bearer ' . $nvKeys[0]], 18);
        if ($res['status'] === 200) {
            $j = json_decode($res['body'], true);
            $txt = trim((string)($j['choices'][0]['message']['content'] ?? ''));
            if ($txt !== '') return ['ok' => true, 'text' => $txt, 'model' => 'nvidia:llama-3.3-70b'];
        }
    }
    if (!empty($orKeys)) {
        $res = http_post_json('https://openrouter.ai/api/v1/chat/completions', [
            'model' => 'meta-llama/llama-3.3-70b-instruct:free',
            'messages' => $messages,
            'max_tokens' => $maxTokens,
        ], ['Authorization: Bearer ' . $orKeys[0]], 18);
        if ($res['status'] === 200) {
            $j = json_decode($res['body'], true);
            $txt = trim((string)($j['choices'][0]['message']['content'] ?? ''));
            if ($txt !== '') return ['ok' => true, 'text' => $txt, 'model' => 'openrouter:llama-3.3-70b'];
        }
    }

    return ['ok' => false, 'text' => 'Nessun motore AI disponibile in questo momento. Riprova tra pochi secondi.', 'model' => 'none'];
}

function sse_emit(string $event, array $data): void {
    echo 'event: ' . $event . "\n";
    echo 'data: ' . json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n\n";
    if (ob_get_level() > 0) @ob_flush();
    @flush();
}

function clean_sse_sentence(string $raw): string {
    $s = preg_replace('/```[\s\S]*?```/', ' ', $raw) ?? $raw;
    $s = preg_replace('/\[([^\]]+)\]\((?:https?|file):\/\/[^)]+\)/', '$1', $s) ?? $s;
    $s = preg_replace('/https?:\/\/\S+/', '', $s) ?? $s;
    $s = preg_replace('/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/', ' ', $s) ?? $s;
    $s = preg_replace('/[*#_`>~|]+/', ' ', $s) ?? $s;
    $s = str_replace(['°C', '€', '%', '·', '→', '•'], [' gradi ', ' euro ', ' per cento ', ', ', ', ', '. '], $s);
    $s = preg_replace('/\s+/', ' ', $s) ?? $s;
    return trim($s);
}

function stream_swarm_llm_sse(array $messages, string $engine, int $maxTokens, callable $onDelta): array {
    global $SECRETS;
    $groqKeys = array_values(array_filter($SECRETS['groq'] ?? [], fn($k) => is_string($k) && $k !== ''));
    if (!empty($groqKeys)) {
        $models = ($engine === 'fast')
            ? ['openai/gpt-oss-20b', 'llama-3.1-8b-instant', 'openai/gpt-oss-120b']
            : ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'];
        $n = count($groqKeys);
        $start = random_int(0, $n - 1);
        $attempts = min(4, $n);
        for ($i = 0; $i < $attempts; $i++) {
            $key = $groqKeys[($start + $i) % $n];
            $model = $models[$i % count($models)];
            $fullText = '';
            $lineBuf = '';
            $httpCode = 0;
            $ch = curl_init('https://api.groq.com/openai/v1/chat/completions');
            $payload = json_encode([
                'model' => $model,
                'messages' => $messages,
                'temperature' => 0.45,
                'max_tokens' => $maxTokens,
                'stream' => true,
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $payload,
                CURLOPT_HTTPHEADER => [
                    'Content-Type: application/json',
                    'Authorization: Bearer ' . $key,
                    'Accept: text/event-stream',
                ],
                CURLOPT_RETURNTRANSFER => false,
                CURLOPT_CONNECTTIMEOUT => 5,
                CURLOPT_TIMEOUT => 22,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$lineBuf, &$fullText, $onDelta) {
                    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
                    if ($code !== 200) return strlen($chunk);
                    $lineBuf .= $chunk;
                    while (($pos = strpos($lineBuf, "\n")) !== false) {
                        $line = trim(substr($lineBuf, 0, $pos));
                        $lineBuf = substr($lineBuf, $pos + 1);
                        if ($line === '' || !str_starts_with($line, 'data:')) continue;
                        $raw = trim(substr($line, 5));
                        if ($raw === '' || $raw === '[DONE]') continue;
                        $j = json_decode($raw, true);
                        $delta = (string)($j['choices'][0]['delta']['content'] ?? '');
                        if ($delta !== '') {
                            $fullText .= $delta;
                            $onDelta($delta);
                        }
                    }
                    return strlen($chunk);
                },
            ]);
            curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);
            if ($httpCode === 200 && trim($fullText) !== '') {
                return ['ok' => true, 'text' => $fullText, 'model' => 'groq:' . $model];
            }
            if (trim($fullText) !== '') {
                return ['ok' => true, 'text' => $fullText, 'model' => 'groq:' . $model];
            }
        }
    }
    $fallback = call_swarm_llm($messages, $engine, $maxTokens);
    if (!empty($fallback['ok']) && trim((string)($fallback['text'] ?? '')) !== '') {
        $onDelta((string)$fallback['text']);
    }
    return $fallback;
}

// ─── TTS: Gemini 2.5 Flash Preview TTS ('Leda' Italian female) + WAV cache ───
function clean_for_speech(string $text): string {
    $s = preg_replace('/```[\s\S]*?```/', ' ', $text) ?? $text;
    $s = preg_replace('/\[([^\]]+)\]\((?:https?|file):\/\/[^)]+\)/', '$1', $s) ?? $s;
    $s = preg_replace('/https?:\/\/\S+/', '', $s) ?? $s;
    $s = preg_replace('/[*#_`>~|]+/', ' ', $s) ?? $s;
    $s = str_replace(['°C', '€', '%', '·', '→', '•'], [' gradi ', ' euro ', ' per cento ', ', ', ', ', '. '], $s);
    $s = preg_replace('/\s+/', ' ', $s) ?? $s;
    return substr(trim($s), 0, 700);
}

function pcm24k_to_wav(string $pcm): string {
    $len = strlen($pcm);
    return 'RIFF' . pack('V', 36 + $len) . 'WAVE'
        . 'fmt ' . pack('VvvVVvv', 16, 1, 1, 24000, 48000, 2, 16)
        . 'data' . pack('V', $len) . $pcm;
}

function prune_tts_cache(int $maxFiles = 80): void {
    $files = glob(TTS_CACHE_DIR . '/*.wav') ?: [];
    if (count($files) <= $maxFiles) return;
    usort($files, fn($a, $b) => @filemtime($a) <=> @filemtime($b));
    $drop = count($files) - $maxFiles;
    for ($i = 0; $i < $drop; $i++) { @unlink($files[$i]); }
}

function synth_italian_human_tts(string $text): array {
    global $SECRETS;
    $clean = clean_for_speech($text);
    if ($clean === '') return ['ok' => false, 'error' => 'Testo vuoto'];

    $cacheFile = TTS_CACHE_DIR . '/it_hd_' . sha1('isabella-v35|' . $clean) . '.mp3';
    if (is_file($cacheFile) && @filesize($cacheFile) > 600) {
        $mp3 = @file_get_contents($cacheFile);
        if ($mp3 !== false && strlen($mp3) > 600) {
            return [
                'ok' => true,
                'audioBase64' => base64_encode($mp3),
                'mime' => 'audio/mpeg',
                'audioMime' => 'audio/mpeg',
                'voice' => 'it-IT-IsabellaNeural',
                'detectedLang' => 'it',
                'ttsTier' => 'hostinger-cache',
                'cached' => true,
            ];
        }
    }

    // Tier 0 (optional automatic): ElevenLabs if configured in secrets.php
    $elKey = trim((string)($SECRETS['elevenlabs'] ?? ''));
    if ($elKey !== '') {
        $elVoice = trim((string)($SECRETS['elevenlabs_voice_id'] ?? '21m00Tcm4TlvDq8ikWAM'));
        $elUrl = 'https://api.elevenlabs.io/v1/text-to-speech/' . rawurlencode($elVoice) . '?output_format=mp3_44100_128';
        $elRes = http_post_json($elUrl, [
            'text' => $clean,
            'model_id' => 'eleven_flash_v2_5',
            'language_code' => 'it',
            'voice_settings' => ['stability' => 0.45, 'similarity_boost' => 0.80, 'style' => 0.25],
        ], ['xi-api-key: ' . $elKey, 'Accept: audio/mpeg'], 8);
        if ($elRes['status'] === 200 && strlen($elRes['body']) > 800) {
            @file_put_contents($cacheFile, $elRes['body'], LOCK_EX);
            prune_tts_cache(120);
            return [
                'ok' => true,
                'audioBase64' => base64_encode($elRes['body']),
                'mime' => 'audio/mpeg',
                'audioMime' => 'audio/mpeg',
                'voice' => 'elevenlabs-it-hd',
                'detectedLang' => 'it',
                'ttsTier' => 'elevenlabs-hd',
                'cached' => false,
            ];
        }
    }

    // Tier 1 (Primary Free Unlimited HD): Microsoft Edge Neural it-IT-IsabellaNeural (pure PHP WebSocket)
    if (function_exists('edge_tts_synthesize_mp3')) {
        $er = edge_tts_synthesize_mp3($clean, 'it-IT-IsabellaNeural', '+4%');
        if (!empty($er['ok']) && !empty($er['mp3']) && strlen($er['mp3']) > 500) {
            @file_put_contents($cacheFile, $er['mp3'], LOCK_EX);
            prune_tts_cache(120);
            return [
                'ok' => true,
                'audioBase64' => base64_encode($er['mp3']),
                'mime' => 'audio/mpeg',
                'audioMime' => 'audio/mpeg',
                'voice' => 'it-IT-IsabellaNeural',
                'detectedLang' => 'it',
                'ttsTier' => 'edge-neural-hd',
                'cached' => false,
            ];
        }
        $edgeErr = (string)($er['error'] ?? 'edge_failed');
    } else {
        $edgeErr = 'edge_module_missing';
    }

    // Tier 2 (Backup): Gemini 2.5 Flash Preview TTS (short 8s timeout)
    $gem = synth_gemini_italian_tts($text);
    if (!empty($gem['ok'])) return $gem;
    return ['ok' => false, 'error' => 'all_tts_failed', 'edgeError' => $edgeErr];
}

function synth_gemini_italian_tts(string $text): array {
    global $SECRETS;
    $clean = clean_for_speech($text);
    if ($clean === '') return ['ok' => false, 'error' => 'Testo vuoto'];

    $cacheFile = TTS_CACHE_DIR . '/' . sha1('leda-it|' . $clean) . '.wav';
    if (is_file($cacheFile) && @filesize($cacheFile) > 800) {
        $wav = @file_get_contents($cacheFile);
        if ($wav !== false && strlen($wav) > 800) {
            return [
                'ok' => true,
                'audioBase64' => base64_encode($wav),
                'mime' => 'audio/wav',
                'audioMime' => 'audio/wav',
                'voice' => 'gemini-it-leda',
                'detectedLang' => 'it',
                'ttsTier' => 'hostinger-cache',
                'cached' => true,
            ];
        }
    }

    $gemKeys = array_values(array_filter($SECRETS['gemini'] ?? [], fn($k) => is_string($k) && $k !== ''));
    if (empty($gemKeys)) {
        return ['ok' => false, 'error' => 'no_gemini_keys'];
    }
    foreach (array_slice($gemKeys, 0, 2) as $gk) {
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=' . rawurlencode($gk);
        $res = http_post_json($url, [
            'contents' => [[
                'parts' => [[
                    'text' => 'Pronuncia esattamente questa frase in italiano naturale, voce femminile calda, umana e fluente, senza aggiungere altro: ' . $clean,
                ]],
            ]],
            'generationConfig' => [
                'responseModalities' => ['AUDIO'],
                'speechConfig' => [
                    'voiceConfig' => ['prebuiltVoiceConfig' => ['voiceName' => 'Leda']],
                ],
            ],
        ], [], 8);
        if ($res['status'] !== 200) continue;
        $j = json_decode($res['body'], true);
        $pcmB64 = (string)($j['candidates'][0]['content']['parts'][0]['inlineData']['data'] ?? '');
        if ($pcmB64 === '') continue;
        $pcm = base64_decode($pcmB64, true);
        if ($pcm === false || strlen($pcm) < 600) continue;
        $wav = pcm24k_to_wav($pcm);
        @file_put_contents($cacheFile, $wav, LOCK_EX);
        prune_tts_cache(80);
        return [
            'ok' => true,
            'audioBase64' => base64_encode($wav),
            'mime' => 'audio/wav',
            'audioMime' => 'audio/wav',
            'voice' => 'gemini-it-leda',
            'detectedLang' => 'it',
            'ttsTier' => 'gemini-hostinger',
            'cached' => false,
        ];
    }
    return ['ok' => false, 'error' => 'gemini_tts_failed'];
}

// ─── Balanced Research Router (direct / drive / web_fast / osint / balanced) ─
function classify_research_intent(string $userMsg): string {
    $raw = trim($userMsg);
    $low = mb_strtolower($raw, 'UTF-8');
    if (strlen($raw) < 48 && preg_match('/^(ciao|hey|ehi|ok|okay|grazie|buongiorno|buonasera|buonanotte|come stai|chi sei|ci sei|dimmi.*pronta|rispondi solo)/u', $low)) {
        return 'direct';
    }
    if (preg_match('/(osint|verifica(?:re)?|triangola|\bsot\b|fonti multiple|deep\s*search|deepsearch|ricerca\s+approfondit|approfondit[ao]|report\s+completo|dossier|studio\s+di\s+mercato|indaga(?:re)?|analisi\s+completa)/u', $low)) {
        return 'osint';
    }
    $hasDrive = (bool)preg_match('/(mi[oeia]\b|drive|file|document|pdf|cartell|progett|libr|mircopregnolato|beway|neuralog|cortex|mycelium|81\+|sicurissimo|ai[- ]?brain|obsidian|mausbot|appunt|agenda|crm|fatturat|lead|memoria|dossier|salvat)/u', $low);
    $hasWeb = (bool)preg_match('/(competitor|mercato|novit[aà]|2026|2025|notizi|news|online|sul web|su internet|seo|prezz|quanto costa|trend|aggiornament|confronta|oggi|ieri|meteo|chi [èe]|cos[\'’]?[èe]|quando\b|risultat|classific|legge|decreto|normativ|borsa|bitcoin|crypto|cerca\b|ultim[aei]|miglior[ei]|trovami|consigli|top\s+\d+|comprare|acquistare|recension|modell[oi]|occh?ial[ei]|smart\s*glass|smartphone|telefon|laptop|alternativ|qual\s+[èe]\s+il|quali\s+sono)/u', $low);
    if ($hasDrive && $hasWeb) return 'balanced';
    if ($hasDrive) return 'drive';
    if ($hasWeb) return 'web_fast';
    return 'direct';
}

function extract_drive_terms(string $msg): array {
    $stop = ['qual','quali','cosa','dove','come','quando','sono','sulla','sullo','sul','nella','nello','nel','della','dello','delle','degli','con','per','che','hai','mio','miei','mia','mie','file','drive','google','riguardo','progetto','progetti','trova','cerca','dimmi','dammi','mostra','elenco','confronta','oggi'];
    $low = mb_strtolower($msg, 'UTF-8');
    $clean = preg_replace('/[^a-z0-9àèéìòù.+_-]+/u', ' ', $low) ?? '';
    $words = preg_split('/\s+/u', trim($clean)) ?: [];
    $out = [];
    foreach ($words as $w) {
        $w = preg_replace('/\.(it|com|org|net|io|ai|dev)$/i', '', $w) ?? $w;
        if (mb_strlen($w, 'UTF-8') >= 3 && !in_array($w, $stop, true)) {
            $out[] = $w;
        }
        if (count($out) >= 8) break;
    }
    return $out;
}

function normalize_typos_it(string $s): string {
    $map = [
        '/\bochciali\b/iu' => 'occhiali',
        '/\boccchiali\b/iu' => 'occhiali',
        '/\bocchali\b/iu' => 'occhiali',
        '/\binteli?g+enza\b/iu' => 'intelligenza',
        '/\bsmatphone\b/iu' => 'smartphone',
        '/\bmilgiori\b/iu' => 'migliori',
        '/\bmigliorei\b/iu' => 'migliori',
        '/\bprezi\b/iu' => 'prezzi',
        '/\bacqistare\b/iu' => 'acquistare',
    ];
    return preg_replace(array_keys($map), array_values($map), $s) ?? $s;
}

function clean_web_query(string $msg, bool $stripInternal = false): string {
    $txt = normalize_typos_it($msg);
    if ($stripInternal) {
        $txt = preg_replace('/\b(mircopregnolato(?:\.it)?|neuralog|beway(?:366)?|mycelium|cortex|ai[- ]?brain|mausbot|sicurissimo|81\+|obsidian)\b/iu', ' ', $txt) ?? $txt;
    }
    // IMPORTANT: Keep short high-signal tokens like "ai", "ar", "vr", "xr", "3d", "4k", "5g", "pc", "tv"!
    $stop = ['qual','quali','sono','cosa','dove','come','quando','fai','una','uno','un','per','con','del','della','dello','delle','degli','sul','sulla','sullo','su','nel','nella','nello','ricerca','osint','approfondita','approfondito','crea','verifica','triangola','fonti','multiple','sot','mio','mia','miei','mie','progetto','progetti','confronta','notizie','news','alla','all','che','il','la','lo','le','gli','di','da','in','al','ed','sull','dell','nell','dalle','dalla','trovami','dimmi','dammi','cerca','puoi','vorrei'];
    $clean = preg_replace('/[^a-z0-9àèéìòù.+_-]+/u', ' ', mb_strtolower($txt, 'UTF-8')) ?? '';
    $words = preg_split('/\s+/u', trim($clean)) ?: [];
    $keep = [];
    foreach ($words as $w) {
        if (mb_strlen($w, 'UTF-8') >= 2 && !in_array($w, $stop, true)) $keep[] = $w;
        if (count($keep) >= 7) break;
    }
    $q = !empty($keep) ? implode(' ', $keep) : trim($txt);
    return substr($q, 0, 110);
}

function rewrite_search_queries(string $userMsg): array {
    global $SECRETS;
    $fallback = clean_web_query($userMsg, false);
    $groqKeys = array_values(array_filter($SECRETS['groq'] ?? [], fn($k) => is_string($k) && str_starts_with($k, 'gsk_')));
    if (empty($groqKeys)) return ['q_it' => $fallback, 'q_en' => $fallback];
    $k = $groqKeys[mt_rand(0, count($groqKeys) - 1)];
    $res = http_post_json('https://api.groq.com/openai/v1/chat/completions', [
        'model' => 'openai/gpt-oss-20b',
        'temperature' => 0.0,
        'max_tokens' => 90,
        'response_format' => ['type' => 'json_object'],
        'messages' => [
            ['role' => 'system', 'content' => 'Correggi eventuali refusi e genera 2 query di ricerca web brevi ed efficaci per trovare risultati aggiornati 2025/2026. Rispondi SOLO JSON: {"q_it":"...","q_en":"..."}'],
            ['role' => 'user', 'content' => mb_substr($userMsg, 0, 220, 'UTF-8')],
        ],
    ], ['Authorization: Bearer ' . $k], 3);
    if ($res['status'] === 200) {
        $j = json_decode($res['body'], true);
        $txt = (string)($j['choices'][0]['message']['content'] ?? '');
        $q = json_decode($txt, true);
        if (is_array($q) && !empty($q['q_it'])) {
            return [
                'q_it' => trim(mb_substr((string)$q['q_it'], 0, 100, 'UTF-8')),
                'q_en' => trim(mb_substr((string)($q['q_en'] ?? $q['q_it']), 0, 100, 'UTF-8')),
            ];
        }
    }
    return ['q_it' => $fallback, 'q_en' => $fallback];
}

function is_clean_source_url(string $url, string $title = ''): bool {
    if ($url === '' || !preg_match('#^https?://#i', $url)) return false;
    $hay = strtolower($url . ' ' . $title);
    if (preg_match('/(xhamster|xhams|pornhub|xvideos|xnxx|redtube|youporn|chaturbate|stripchat|onlyfans|brazzers|cam4|bongacams|spankbang|\bporn\b|\bxxx\b|\bnsfw\b|hentai)/i', $hay)) {
        return false;
    }
    return true;
}

function parse_rss_items(string $xml, string $sourceName, int $maxItems = 4): array {
    $lines = [];
    $sources = [];
    if ($xml === '') return ['lines' => $lines, 'sources' => $sources];
    if (!preg_match_all('/<item>[\s\S]*?<\/item>/i', $xml, $matches)) {
        return ['lines' => $lines, 'sources' => $sources];
    }
    foreach (array_slice($matches[0], 0, $maxItems + 3) as $block) {
        if (count($sources) >= $maxItems) break;
        $title = '';
        $desc = '';
        $link = '';
        if (preg_match('/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i', $block, $tm)) {
            $title = html_entity_decode(strip_tags($tm[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $title = trim(preg_replace('/\s+/', ' ', $title) ?? '');
        }
        if (preg_match('/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i', $block, $dm)) {
            $desc = html_entity_decode(strip_tags($dm[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $desc = trim(preg_replace('/\s+/', ' ', $desc) ?? '');
        }
        if (preg_match('/<link>([\s\S]*?)<\/link>/i', $block, $lm)) {
            $link = trim(html_entity_decode($lm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8'));
        }
        if ($title === '' || !is_clean_source_url($link, $title)) continue;
        $snip = $desc !== '' ? (' — ' . mb_substr($desc, 0, 180, 'UTF-8')) : '';
        $lines[] = '[' . $sourceName . '] ' . mb_substr($title, 0, 140, 'UTF-8') . $snip;
        $sources[] = ['title' => mb_substr($title, 0, 72, 'UTF-8'), 'url' => $link, 'source' => $sourceName];
    }
    return ['lines' => $lines, 'sources' => $sources];
}

function parse_ddg_html_items(string $html, int $maxItems = 5): array {
    $lines = [];
    $sources = [];
    if ($html === '') return ['lines' => $lines, 'sources' => $sources];
    $anchors = [];
    if (preg_match_all('/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i', $html, $am, PREG_SET_ORDER)) {
        foreach (array_slice($am, 0, $maxItems) as $m) {
            $href = html_entity_decode(trim($m[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            if (preg_match('/uddg=([^&]+)/', $href, $um)) $href = rawurldecode($um[1]);
            $title = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($m[2]), ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?? '');
            if ($title !== '' && preg_match('#^https?://#i', $href)) {
                $anchors[] = ['title' => $title, 'url' => $href];
            }
        }
    }
    $snips = [];
    if (preg_match_all('/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i', $html, $sm)) {
        foreach (array_slice($sm[1], 0, $maxItems) as $raw) {
            $snips[] = trim(preg_replace('/\s+/', ' ', html_entity_decode(strip_tags($raw), ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?? '');
        }
    }
    foreach ($anchors as $i => $a) {
        if (!is_clean_source_url($a['url'], $a['title'])) continue;
        $host = strtolower((string)(parse_url($a['url'], PHP_URL_HOST) ?? 'web'));
        $host = preg_replace('/^www\./', '', $host);
        $sn = !empty($snips[$i]) ? (' — ' . mb_substr($snips[$i], 0, 200, 'UTF-8')) : '';
        $lines[] = '[Web:' . $host . '] ' . mb_substr($a['title'], 0, 120, 'UTF-8') . $sn;
        $sources[] = ['title' => mb_substr($a['title'], 0, 72, 'UTF-8'), 'url' => $a['url'], 'source' => $host];
    }
    return ['lines' => $lines, 'sources' => $sources];
}

function rank_and_filter_web_results(array $lines, array $sources, string $qIt, string $qEn): array {
    $rawTokens = preg_split('/\s+/u', mb_strtolower($qIt . ' ' . $qEn, 'UTF-8')) ?: [];
    $tokens = [];
    foreach ($rawTokens as $tok) {
        $t = preg_replace('/[^a-z0-9àèéìòù]/u', '', $tok) ?? '';
        if (mb_strlen($t, 'UTF-8') >= 2 && !in_array($t, ['migliori','migliore','best','top','sul','mercato','2025','2026','guida','italy','italia','the','for','and'], true)) {
            $tokens[$t] = true;
        }
    }
    $tokList = array_keys($tokens);
    if (empty($tokList)) return ['lines' => $lines, 'sources' => $sources];

    $wantsAi = isset($tokens['ai']) || isset($tokens['smart']) || isset($tokens['intelligenza']);
    $scoredSrc = [];
    foreach ($sources as $s) {
        $hay = mb_strtolower(($s['title'] ?? '') . ' ' . ($s['source'] ?? '') . ' ' . ($s['url'] ?? ''), 'UTF-8');
        $sc = 0;
        foreach ($tokList as $t) {
            if (str_contains($hay, $t)) $sc += 2;
        }
        if ($wantsAi && preg_match('/\b(ai|smart|meta|ray[- ]?ban|ar|xr|intelligenza|even realities|rayneo|viture|xreal|rokid|oakley|solos|halliday)\b/iu', $hay)) {
            $sc += 3;
        }
        if ($wantsAi && preg_match('/\b(da sole|lusso|firmati)\b/iu', $hay) && !preg_match('/\b(ai|smart|meta|intelligenza|ar)\b/iu', $hay)) {
            $sc -= 5;
        }
        $scoredSrc[] = ['score' => $sc, 'item' => $s];
    }
    usort($scoredSrc, fn($a, $b) => $b['score'] <=> $a['score']);
    $filteredSrc = [];
    foreach ($scoredSrc as $row) {
        if ($row['score'] > 0 || count($filteredSrc) < 4) $filteredSrc[] = $row['item'];
    }

    $scoredLines = [];
    foreach ($lines as $ln) {
        $hay = mb_strtolower($ln, 'UTF-8');
        $sc = 0;
        foreach ($tokList as $t) { if (str_contains($hay, $t)) $sc += 2; }
        if ($wantsAi && preg_match('/\b(ai|smart|meta|ray[- ]?ban|ar|xr|intelligenza|rayneo|viture|xreal|rokid|oakley)\b/iu', $hay)) $sc += 3;
        if ($wantsAi && preg_match('/\b(da sole|lusso|firmati)\b/iu', $hay) && !preg_match('/\b(ai|smart|meta|intelligenza|ar)\b/iu', $hay)) $sc -= 5;
        $scoredLines[] = ['score' => $sc, 'line' => $ln];
    }
    usort($scoredLines, fn($a, $b) => $b['score'] <=> $a['score']);
    $filteredLines = [];
    foreach ($scoredLines as $row) {
        if ($row['score'] > 0 || count($filteredLines) < 5) $filteredLines[] = $row['line'];
    }
    return ['lines' => array_slice($filteredLines, 0, 14), 'sources' => array_slice($filteredSrc, 0, 8)];
}

function fetch_web_fast(string $query, bool $stripInternal = false): array {
    $qPair = $stripInternal
        ? ['q_it' => clean_web_query($query, true), 'q_en' => clean_web_query($query, true)]
        : rewrite_search_queries($query);
    $qIt = $qPair['q_it'];
    $qEn = $qPair['q_en'];
    if ($qIt === '') return ['lines' => [], 'sources' => []];
    $encIt = rawurlencode($qIt);
    $encEn = rawurlencode($qEn);
    $slug = rawurlencode(str_replace(' ', '_', $qIt));
    $res = curl_multi_get([
        'bweb_it' => 'https://www.bing.com/search?q=' . $encIt . '&format=rss&setlang=it-IT&adlt=strict',
        'bweb_en' => 'https://www.bing.com/search?q=' . $encEn . '&format=rss&setlang=en-US&adlt=strict',
        'ddg'     => 'https://html.duckduckgo.com/html/?q=' . $encIt . '&kp=1',
        'gnews'   => 'https://news.google.com/rss/search?q=' . $encIt . '&hl=it&gl=IT&ceid=IT:it',
        'wiki'    => 'https://it.wikipedia.org/api/rest_v1/page/summary/' . $slug,
    ], 3200);
    $lines = [];
    $sources = [];
    $bwIt = parse_rss_items($res['bweb_it']['body'] ?? '', 'Bing Web IT', 5);
    $lines = array_merge($lines, $bwIt['lines']); $sources = array_merge($sources, $bwIt['sources']);
    $ddg = parse_ddg_html_items($res['ddg']['body'] ?? '', 5);
    $lines = array_merge($lines, $ddg['lines']); $sources = array_merge($sources, $ddg['sources']);
    $bwEn = parse_rss_items($res['bweb_en']['body'] ?? '', 'Bing Web EN', 4);
    $lines = array_merge($lines, $bwEn['lines']); $sources = array_merge($sources, $bwEn['sources']);
    $gn = parse_rss_items($res['gnews']['body'] ?? '', 'Google News', 3);
    $lines = array_merge($lines, $gn['lines']); $sources = array_merge($sources, $gn['sources']);
    if (!empty($res['wiki']['body'])) {
        $wj = json_decode($res['wiki']['body'], true);
        if (!empty($wj['extract'])) {
            $lines[] = '[Wikipedia] ' . ($wj['title'] ?? $qIt) . ': ' . mb_substr((string)$wj['extract'], 0, 260, 'UTF-8');
            $wu = (string)($wj['content_urls']['desktop']['page'] ?? '');
            if ($wu !== '') $sources[] = ['title' => 'Wikipedia: ' . ($wj['title'] ?? $qIt), 'url' => $wu, 'source' => 'Wikipedia'];
        }
    }
    $ranked = rank_and_filter_web_results($lines, $sources, $qIt, $qEn);
    $lines = $ranked['lines'];
    $sources = $ranked['sources'];
    $deepExcerpts = fetch_deep_page_excerpts($sources, 2);
    if (!empty($deepExcerpts)) {
        $lines[] = '';
        $lines[] = '=== CONTENUTO ESTRATTO DALLE PAGINE WEB ===';
        foreach ($deepExcerpts as $ex) {
            $lines[] = '[' . $ex['source'] . ' · PAGINA] ' . $ex['title'] . ': ' . $ex['excerpt'];
        }
    }
    return ['lines' => $lines, 'sources' => $sources, 'q_it' => $qIt, 'q_en' => $qEn];
}

function fetch_osint_deep(string $query): array {
    $q = clean_web_query($query, false);
    if ($q === '') return ['lines' => [], 'sources' => []];
    $enc = rawurlencode($q);
    $slug = rawurlencode(str_replace(' ', '_', $q));
    $res = curl_multi_get([
        'gnews'   => 'https://news.google.com/rss/search?q=' . $enc . '&hl=it&gl=IT&ceid=IT:it',
        'bnews'   => 'https://www.bing.com/news/search?q=' . $enc . '&format=rss&setlang=it-IT',
        'ddglite' => 'https://lite.duckduckgo.com/lite/?q=' . $enc,
        'wiki'    => 'https://it.wikipedia.org/api/rest_v1/page/summary/' . $slug,
        'hn'      => 'https://hn.algolia.com/api/v1/search?query=' . $enc . '&hitsPerPage=4',
        'gh'      => 'https://api.github.com/search/repositories?q=' . $enc . '&sort=stars&per_page=3',
    ], 4000);
    $lines = [];
    $sources = [];
    $gn = parse_rss_items($res['gnews']['body'] ?? '', 'Google News', 4);
    $lines = array_merge($lines, $gn['lines']); $sources = array_merge($sources, $gn['sources']);
    $bn = parse_rss_items($res['bnews']['body'] ?? '', 'Bing News', 3);
    $lines = array_merge($lines, $bn['lines']); $sources = array_merge($sources, $bn['sources']);
    if (!empty($res['wiki']['body'])) {
        $wj = json_decode($res['wiki']['body'], true);
        if (!empty($wj['extract'])) {
            $lines[] = '[Wikipedia] ' . ($wj['title'] ?? $q) . ': ' . mb_substr((string)$wj['extract'], 0, 320, 'UTF-8');
            $wu = (string)($wj['content_urls']['desktop']['page'] ?? '');
            if ($wu !== '') $sources[] = ['title' => 'Wikipedia: ' . ($wj['title'] ?? $q), 'url' => $wu, 'source' => 'Wikipedia'];
        }
    }
    if (!empty($res['ddglite']['body']) && preg_match_all('/<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i', $res['ddglite']['body'], $dm, PREG_SET_ORDER)) {
        foreach (array_slice($dm, 0, 3) as $m) {
            $t = trim(html_entity_decode(strip_tags($m[2]), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            $h = trim($m[1]);
            if ($t !== '' && preg_match('/^https?:/i', $h)) {
                $lines[] = '[Web] ' . mb_substr($t, 0, 140, 'UTF-8');
                $sources[] = ['title' => mb_substr($t, 0, 72, 'UTF-8'), 'url' => $h, 'source' => 'Web'];
            }
        }
    }
    if (!empty($res['hn']['body'])) {
        $hj = json_decode($res['hn']['body'], true);
        foreach (array_slice($hj['hits'] ?? [], 0, 3) as $h) {
            if (empty($h['title'])) continue;
            $u = (string)($h['url'] ?? ('https://news.ycombinator.com/item?id=' . ($h['objectID'] ?? '')));
            $lines[] = '[Hacker News] ' . $h['title'];
            $sources[] = ['title' => mb_substr((string)$h['title'], 0, 72, 'UTF-8'), 'url' => $u, 'source' => 'Hacker News'];
        }
    }
    if (!empty($res['gh']['body'])) {
        $gj = json_decode($res['gh']['body'], true);
        foreach (array_slice($gj['items'] ?? [], 0, 3) as $repo) {
            if (empty($repo['full_name'])) continue;
            $lines[] = '[GitHub] ' . $repo['full_name'] . ' (' . (int)($repo['stargazers_count'] ?? 0) . ' stars): ' . mb_substr((string)($repo['description'] ?? ''), 0, 120, 'UTF-8');
            $sources[] = ['title' => (string)$repo['full_name'], 'url' => (string)($repo['html_url'] ?? ''), 'source' => 'GitHub'];
        }
    }
    $deepExcerpts = fetch_deep_page_excerpts($sources, 3);
    if (!empty($deepExcerpts)) {
        $lines[] = '';
        $lines[] = '=== CONTENUTO FULL-PAGE ESTRATTO ===';
        foreach ($deepExcerpts as $ex) {
            $lines[] = '[' . $ex['source'] . ' · FULL-PAGE] ' . $ex['title'] . ': ' . $ex['excerpt'];
        }
    }
    return ['lines' => $lines, 'sources' => $sources, 'deepPages' => count($deepExcerpts)];
}

// ─── Deep-Web Full-Page Scraper & HTML→Markdown Reader (Jina/Crawl4AI style) ─
function is_safe_public_url(string $url): bool {
    if (!preg_match('#^https?://#i', $url)) return false;
    $host = strtolower((string)(parse_url($url, PHP_URL_HOST) ?? ''));
    if ($host === '' || $host === 'localhost' || str_ends_with($host, '.local')) return false;
    if (preg_match('/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/', $host)) return false;
    return true;
}

function html_to_clean_excerpt(string $html, int $maxChars = 1400): string {
    $clean = preg_replace('#<(script|style|noscript|svg|nav|footer|header|aside|form)[^>]*>[\s\S]*?</\1>#i', ' ', $html) ?? $html;
    $clean = preg_replace('#<!--[\s\S]*?-->#', ' ', $clean) ?? $clean;
    $clean = preg_replace('#</(p|div|h[1-6]|li|br|tr|article|section)>#i', "\n", $clean) ?? $clean;
    $clean = strip_tags($clean);
    $clean = html_entity_decode($clean, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $clean = preg_replace('/[ \t]+/', ' ', $clean) ?? $clean;
    $clean = preg_replace('/\n{3,}/', "\n\n", $clean) ?? $clean;
    $lines = [];
    foreach (explode("\n", $clean) as $ln) {
        $t = trim($ln);
        if (mb_strlen($t, 'UTF-8') >= 35) $lines[] = $t;
    }
    return mb_substr(implode(' | ', array_slice($lines, 0, 12)), 0, $maxChars, 'UTF-8');
}

function fetch_deep_page_excerpts(array $sources, int $maxPages = 3): array {
    $targets = [];
    $meta = [];
    $idx = 0;
    foreach ($sources as $s) {
        $u = trim((string)($s['url'] ?? ''));
        if (!is_safe_public_url($u)) continue;
        // Skip opaque RSS redirect stubs / binary assets
        if (preg_match('#news\.google\.com/rss/articles|\.(pdf|zip|png|jpg|jpeg|webp|mp4|mp3)(\?|$)#i', $u)) continue;
        $key = 'p' . $idx;
        $targets[$key] = $u;
        $meta[$key] = ['title' => (string)($s['title'] ?? $u), 'url' => $u, 'source' => (string)($s['source'] ?? 'Web')];
        $idx++;
        if ($idx >= $maxPages) break;
    }
    if (empty($targets)) return [];
    $fetched = curl_multi_get($targets, 2800);
    $out = [];
    foreach ($fetched as $k => $resp) {
        $body = (string)($resp['body'] ?? '');
        if (($resp['status'] ?? 0) >= 200 && ($resp['status'] ?? 0) < 400 && strlen($body) > 300) {
            $excerpt = html_to_clean_excerpt($body, 1400);
            if (mb_strlen($excerpt, 'UTF-8') >= 80) {
                $out[] = [
                    'title' => $meta[$k]['title'],
                    'url' => $meta[$k]['url'],
                    'source' => $meta[$k]['source'],
                    'excerpt' => $excerpt,
                ];
            }
        }
    }
    return $out;
}

// ─── Episodic Temporal Memory (Mem0 / Graphiti style on SQLite) ──────────────
function mem0_all(int $limit = 120): array {
    global $PDO, $STORAGE_MODE;
    if ($STORAGE_MODE === 'sqlite' && $PDO) {
        try {
            $st = $PDO->prepare('SELECT id, entity, relation, fact, tags, importance, updated_at FROM episodic_memories ORDER BY updated_at DESC LIMIT :lim');
            $st->bindValue(':lim', $limit, PDO::PARAM_INT);
            $st->execute();
            return $st->fetchAll(PDO::FETCH_ASSOC) ?: [];
        } catch (Throwable $e) {
            return [];
        }
    }
    $arr = store_get('data:episodic_memories', []);
    return is_array($arr) ? array_slice($arr, 0, $limit) : [];
}

function mem0_upsert(string $entity, string $relation, string $fact, string $tags = '', float $importance = 0.72): array {
    global $PDO, $STORAGE_MODE;
    $entityClean = mb_substr(trim($entity), 0, 80, 'UTF-8');
    $relClean = mb_substr(trim($relation), 0, 60, 'UTF-8');
    $factClean = mb_substr(trim($fact), 0, 400, 'UTF-8');
    if ($entityClean === '' || $factClean === '') return ['ok' => false];
    $id = substr(sha1(normalize_dedup_key($entityClean) . '|' . normalize_dedup_key($relClean)), 0, 24);
    $now = gmdate('c');
    $imp = max(0.1, min(1.0, $importance));
    if ($STORAGE_MODE === 'sqlite' && $PDO) {
        try {
            $st = $PDO->prepare('INSERT INTO episodic_memories (id, entity, relation, fact, tags, importance, updated_at) VALUES (:id, :e, :r, :f, :t, :i, :u) ON CONFLICT(id) DO UPDATE SET fact = excluded.fact, tags = excluded.tags, importance = excluded.importance, updated_at = excluded.updated_at');
            $st->execute([':id' => $id, ':e' => $entityClean, ':r' => $relClean, ':f' => $factClean, ':t' => $tags, ':i' => $imp, ':u' => $now]);
            return ['ok' => true, 'id' => $id, 'entity' => $entityClean, 'relation' => $relClean, 'fact' => $factClean, 'updated_at' => $now];
        } catch (Throwable $e) {
            return ['ok' => false];
        }
    }
    $arr = store_get('data:episodic_memories', []);
    if (!is_array($arr)) $arr = [];
    $arr = array_values(array_filter($arr, fn($x) => ($x['id'] ?? '') !== $id));
    array_unshift($arr, ['id' => $id, 'entity' => $entityClean, 'relation' => $relClean, 'fact' => $factClean, 'tags' => $tags, 'importance' => $imp, 'updated_at' => $now]);
    store_put('data:episodic_memories', array_slice($arr, 0, 400));
    return ['ok' => true, 'id' => $id, 'entity' => $entityClean, 'relation' => $relClean, 'fact' => $factClean, 'updated_at' => $now];
}

function mem0_extract_and_upsert(string $userMsg, string $reply, string $mode): void {
    $raw = trim($userMsg);
    if (mb_strlen($raw, 'UTF-8') < 8) return;
    $known = ['sicurissimo', 'neuralog', 'jarvis', 'mausbot', 'ai-brain', 'mircopregnolato', 'self-publishing', 'hostinger', 'whatsapp', 'gmail', 'telegram'];
    $low = mb_strtolower($raw, 'UTF-8');
    $entity = '';
    foreach ($known as $k) {
        if (str_contains($low, $k)) { $entity = strtoupper($k); break; }
    }
    if (preg_match('/(preferisco|da oggi|ricorda|memorizza|devo|scadenza|entro il|appuntamento|obiettivo|priorit[àa]|stato di)/iu', $raw, $m)) {
        $rel = mb_strtolower(trim($m[1]), 'UTF-8');
        if ($entity === '') $entity = 'MIRCO';
        $tags = 'auto,' . $mode . ',' . $rel;
        $imp = preg_match('/(ricorda|memorizza|preferisco|da oggi|scadenza|priorit)/iu', $raw) ? 0.94 : 0.78;
        mem0_upsert($entity, $rel, $raw, $tags, $imp);
    } elseif ($entity !== '' && $mode === 'osint' && mb_strlen($reply, 'UTF-8') > 80) {
        mem0_upsert($entity, 'osint_update', mb_substr($reply, 0, 280, 'UTF-8'), 'osint,h24', 0.80);
    }
}

function mem0_recall(string $query, int $limit = 8): string {
    $all = mem0_all(80);
    if (empty($all)) return '';
    $terms = extract_drive_terms($query);
    $scored = [];
    foreach ($all as $m) {
        $hay = mb_strtolower(($m['entity'] ?? '') . ' ' . ($m['relation'] ?? '') . ' ' . ($m['fact'] ?? '') . ' ' . ($m['tags'] ?? ''), 'UTF-8');
        $score = (float)($m['importance'] ?? 0.6) * 0.6;
        foreach ($terms as $t) {
            if ($t !== '' && str_contains($hay, $t)) $score += 1.4;
        }
        $scored[] = ['score' => $score, 'm' => $m];
    }
    usort($scored, fn($a, $b) => $b['score'] <=> $a['score']);
    $lines = [];
    foreach (array_slice($scored, 0, $limit) as $row) {
        $mm = $row['m'];
        $lines[] = '- [' . ($mm['entity'] ?? 'INFO') . ' · ' . ($mm['relation'] ?? 'fatto') . ' · ' . substr((string)($mm['updated_at'] ?? ''), 0, 10) . '] ' . ($mm['fact'] ?? '');
    }
    return empty($lines) ? '' : "=== MEMORIA EPISODICA TEMPORALE (MEM0/GRAPHITI) ===\n" . implode("\n", $lines);
}

// ─── Proactive Alerts H24 ────────────────────────────────────────────────────
function alerts_list(): array {
    $arr = store_get('data:proactive_alerts', []);
    return is_array($arr) ? $arr : [];
}

function alerts_push(string $title, string $message, string $category = 'system', string $severity = 'medium'): array {
    $arr = alerts_list();
    $dk = normalize_dedup_key($title);
    foreach ($arr as $a) {
        if (empty($a['dismissed']) && normalize_dedup_key((string)($a['title'] ?? '')) === $dk) {
            return $a;
        }
    }
    $item = [
        'id' => 'al_' . uniqid(),
        'title' => mb_substr(trim($title), 0, 120, 'UTF-8'),
        'message' => mb_substr(trim($message), 0, 400, 'UTF-8'),
        'category' => $category,
        'severity' => $severity,
        'dismissed' => false,
        'createdAt' => gmdate('c'),
    ];
    array_unshift($arr, $item);
    store_put('data:proactive_alerts', array_slice($arr, 0, 60));
    return $item;
}

function search_drive_memory(string $userMsg, bool $includeDriveIndex = true): array {
    $dossier = (string)store_get('data:mirco_dossier', '');
    $doctrine = (string)store_get('data:super_jarvis_doctrine', '');
    $facts = store_get('data:user_facts', []);
    $learned = store_get('data:learned_knowledge', []);
    $sots = store_get('data:sot_registry', []);
    $notes = store_get('data:quick_notes', []);
    $briefing = store_get('data:h24_briefing', null);
    $driveItems = $includeDriveIndex ? store_get('data:drive_index_compact', []) : [];

    $age = get_mirco_age_info();
    $parts = [
        'Data/ora attuale (Europe/Rome): ' . $age['formatted'] . '.',
        'Utente: Mirco Pregnolato (nato il 29 marzo 1976, ' . $age['age'] . ' anni).',
    ];
    $sources = [];
    if (is_array($briefing) && !empty($briefing['summary'])) {
        $parts[] = "=== BRIEFING H24 AGGIORNATO ===\n" . mb_substr((string)$briefing['summary'], 0, 600, 'UTF-8');
    }
    if ($doctrine !== '') {
        $parts[] = "=== DOTTRINA NEURALOG ===\n" . mb_substr($doctrine, 0, 1600, 'UTF-8');
    }
    if ($dossier !== '') {
        $parts[] = "=== DOSSIER PERSONALE & PROGETTI ===\n" . mb_substr($dossier, 0, 5200, 'UTF-8');
    }
    $kw = extract_drive_terms($userMsg);
    if (is_array($facts) && !empty($facts)) {
        $pick = [];
        if (!empty($kw)) {
            foreach ($facts as $f) {
                $hay = mb_strtolower(($f['fact_key'] ?? '') . ' ' . ($f['fact_value'] ?? ''), 'UTF-8');
                foreach ($kw as $w) {
                    if (strpos($hay, $w) !== false) { $pick[] = $f; break; }
                }
                if (count($pick) >= 20) break;
            }
        }
        if (empty($pick)) $pick = array_slice($facts, 0, 22);
        $lines = array_map(fn($f) => '- ' . ($f['fact_key'] ?? '') . ': ' . ($f['fact_value'] ?? ''), $pick);
        $parts[] = "=== FATTI IN MEMORIA ===\n" . implode("\n", $lines);
    }
    if (is_array($learned) && !empty($learned)) {
        $pickL = [];
        if (!empty($kw)) {
            foreach ($learned as $x) {
                $hay = mb_strtolower(($x['topic'] ?? '') . ' ' . ($x['fact_text'] ?? ''), 'UTF-8');
                foreach ($kw as $w) {
                    if (strpos($hay, $w) !== false) { $pickL[] = $x; break; }
                }
                if (count($pickL) >= 10) break;
            }
        }
        if (empty($pickL)) $pickL = array_slice($learned, 0, 6);
        $lines = array_map(fn($x) => '- [' . ($x['source_type'] ?? 'learn') . '] ' . mb_substr((string)($x['fact_text'] ?? ''), 0, 220, 'UTF-8'), $pickL);
        $parts[] = "=== CONOSCENZA APPRESA (AUTO-EVOLUZIONE H24) ===\n" . implode("\n", $lines);
    }
    if (is_array($sots) && !empty($sots)) {
        $pickS = [];
        if (!empty($kw)) {
            foreach ($sots as $s) {
                $hay = mb_strtolower(($s['topic'] ?? '') . ' ' . ($s['canonical_truth'] ?? ''), 'UTF-8');
                foreach ($kw as $w) {
                    if (strpos($hay, $w) !== false) { $pickS[] = $s; break; }
                }
                if (count($pickS) >= 4) break;
            }
        }
        if (empty($pickS)) $pickS = array_slice($sots, 0, 2);
        $lines = array_map(fn($s) => '- [SOT] ' . ($s['topic'] ?? '') . ': ' . mb_substr((string)($s['canonical_truth'] ?? ''), 0, 220, 'UTF-8'), $pickS);
        $parts[] = "=== REGISTRO SOT VERIFICATO ===\n" . implode("\n", $lines);
        foreach (array_slice($pickS, 0, 2) as $s) {
            if (!empty($kw)) $sources[] = ['title' => 'SOT: ' . ($s['topic'] ?? ''), 'url' => 'https://mircopregnolato.it/jarvis/', 'source' => 'SOT'];
        }
    }
    if ($includeDriveIndex && is_array($notes) && !empty($notes)) {
        $lines = array_map(fn($n) => '- ' . mb_substr((string)($n['content'] ?? ''), 0, 180, 'UTF-8'), array_slice($notes, 0, 6));
        $parts[] = "=== APPUNTI RECENTI ===\n" . implode("\n", $lines);
    }
    $driveHits = 0;
    if ($includeDriveIndex && is_array($driveItems) && !empty($driveItems)) {
        $scored = [];
        foreach ($driveItems as $it) {
            $name = mb_strtolower((string)($it['name'] ?? ''), 'UTF-8');
            $organ = mb_strtolower((string)($it['organ'] ?? ''), 'UTF-8');
            $score = 0;
            if (empty($kw)) {
                $score = 1;
            } else {
                foreach ($kw as $w) {
                    if (strpos($name, $w) !== false) $score += 3;
                    elseif (strpos($organ, $w) !== false) $score += 1;
                }
            }
            if ($score > 0) $scored[] = ['it' => $it, 'score' => $score];
        }
        usort($scored, fn($a, $b) => $b['score'] <=> $a['score']);
        $top = array_slice($scored, 0, 8);
        $driveHits = count($top);
        if ($driveHits > 0) {
            $lines = [];
            foreach ($top as $row) {
                $it = $row['it'];
                $lines[] = '- [Google Drive · ' . ($it['organ'] ?? 'drive') . '] ' . ($it['name'] ?? '') . (!empty($it['url']) ? ' ' . $it['url'] : '');
            }
            $parts[] = '=== GOOGLE DRIVE DI MIRCO (' . count($driveItems) . " file sincronizzati) ===\n" . implode("\n", $lines);
            foreach (array_slice($top, 0, 5) as $row) {
                $it = $row['it'];
                $sources[] = ['title' => mb_substr((string)($it['name'] ?? 'File Drive'), 0, 64, 'UTF-8'), 'url' => (string)($it['url'] ?? 'https://drive.google.com/'), 'source' => 'Google Drive'];
            }
        }
    }
    return [
        'text' => implode("\n\n", $parts),
        'sources' => $sources,
        'driveHits' => $driveHits,
        'driveTotal' => is_array($driveItems) ? count($driveItems) : 0,
    ];
}

// ─── Self-Evolution H24 (unlimited SQLite) ───────────────────────────────────
function evolve_from_turn(string $userMsg, string $reply, string $mode, array $sources): void {
    $raw = trim($userMsg);
    $st = store_get('data:evolution_state', ['version' => NEURALOG_VERSION, 'cyclesH24' => 0, 'evolutionScore' => 84, 'turns' => 0, 'byMode' => []]);
    $st['byMode'] = is_array($st['byMode'] ?? null) ? $st['byMode'] : [];
    $st['byMode'][$mode] = (int)($st['byMode'][$mode] ?? 0) + 1;
    $st['turns'] = (int)($st['turns'] ?? 0) + 1;
    $st['lastTurnAt'] = gmdate('c');
    $st['version'] = NEURALOG_VERSION;

    if (preg_match('/^(correggi:|correzione:|da oggi|ricorda sempre|preferisco sempre|il mio\s+[a-z\s]{2,24}\s+[èe])/iu', $raw)) {
        $learned = store_get('data:learned_knowledge', []);
        if (!is_array($learned)) $learned = [];
        $dk = normalize_dedup_key($raw);
        $exists = false;
        foreach ($learned as $x) {
            if (normalize_dedup_key((string)($x['fact_text'] ?? '')) === $dk) { $exists = true; break; }
        }
        if (!$exists && $dk !== '') {
            array_unshift($learned, [
                'dedup_key' => $dk,
                'source_type' => 'correction',
                'topic' => mb_substr($raw, 0, 48, 'UTF-8'),
                'fact_text' => mb_substr($raw, 0, 320, 'UTF-8'),
                'source_label' => 'hostinger-h24',
                'confidence' => 0.98,
                'updated_at' => gmdate('c'),
            ]);
            store_put('data:learned_knowledge', array_slice($learned, 0, 500));
        }
    }

    if ($mode === 'osint' && count($sources) >= 2 && strlen($reply) > 60) {
        $sots = store_get('data:sot_registry', []);
        if (!is_array($sots)) $sots = [];
        $tk = substr(normalize_dedup_key($raw), 0, 48);
        $sots = array_values(array_filter($sots, fn($s) => ($s['topic_key'] ?? '') !== $tk));
        array_unshift($sots, [
            'topic_key' => $tk,
            'topic' => mb_substr($raw, 0, 80, 'UTF-8'),
            'origin' => 'hostinger-osint-h24',
            'canonical_truth' => mb_substr($reply, 0, 800, 'UTF-8'),
            'consensus_score' => min(0.99, 0.72 + count($sources) * 0.04),
            'sources_count' => count($sources),
            'sources_json' => json_encode(array_slice($sources, 0, 6), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            'updated_at' => gmdate('c'),
        ]);
        store_put('data:sot_registry', array_slice($sots, 0, 300));
    }

    store_put('data:evolution_state', $st);
}

function run_h24_evolution_cycle(string $trigger = 'auto-6h'): array {
    $learned = store_get('data:learned_knowledge', []);
    $sots = store_get('data:sot_registry', []);
    $facts = store_get('data:user_facts', []);
    $driveItems = store_get('data:drive_index_compact', []);
    $prev = store_get('data:evolution_state', []);

    $dedupL = []; $seenL = [];
    foreach (is_array($learned) ? $learned : [] as $x) {
        $k = (string)($x['dedup_key'] ?? normalize_dedup_key((string)($x['fact_text'] ?? '')));
        if ($k === '' || isset($seenL[$k])) continue;
        $seenL[$k] = true; $dedupL[] = $x;
    }
    $dedupS = []; $seenS = [];
    foreach (is_array($sots) ? $sots : [] as $s) {
        $k = (string)($s['topic_key'] ?? normalize_dedup_key((string)($s['topic'] ?? '')));
        if ($k === '' || isset($seenS[$k])) continue;
        $seenS[$k] = true; $dedupS[] = $s;
    }

    $res = curl_multi_get([
        'weather' => 'https://api.open-meteo.com/v1/forecast?latitude=45.4642&longitude=9.19&current_weather=true',
        'bnews'   => 'https://www.bing.com/news/search?q=intelligenza+artificiale+italia&format=rss&setlang=it-IT',
        'gnews'   => 'https://news.google.com/rss/search?q=intelligenza+artificiale+italia&hl=it&gl=IT&ceid=IT:it',
    ], 3500);
    $weatherLine = '';
    if (!empty($res['weather']['body'])) {
        $wj = json_decode($res['weather']['body'], true);
        if (!empty($wj['current_weather'])) {
            $cw = $wj['current_weather'];
            $wCode = (int)($cw['weathercode'] ?? 0);
            $weatherLine = 'Milano: ' . $cw['temperature'] . '°C, vento ' . $cw['windspeed'] . ' km/h';
            if ($wCode >= 51 || ((float)($cw['windspeed'] ?? 0)) >= 35) {
                alerts_push('Allerta meteo Milano', $weatherLine . ' (codice WMO ' . $wCode . ')', 'weather', $wCode >= 95 ? 'high' : 'medium');
            }
        }
    }
    $news = parse_rss_items($res['bnews']['body'] ?? '', 'Bing News', 5);
    if (empty($news['lines'])) {
        $news = parse_rss_items($res['gnews']['body'] ?? '', 'Google News', 5);
    }
    if (!empty($news['sources'][0]['title'])) {
        alerts_push('Radar AI H24', (string)$news['sources'][0]['title'], 'news', 'low');
    }
    $briefing = [
        'updatedAt' => gmdate('c'),
        'trigger' => $trigger,
        'weather' => $weatherLine ?: 'N/D',
        'news' => $news['sources'],
        'summary' => implode(' | ', array_filter(array_merge([$weatherLine], array_slice($news['lines'], 0, 4)))),
    ];
    $totalL = count($dedupL);
    $totalS = count($dedupS);
    $totalF = is_array($facts) ? count($facts) : 0;
    $totalD = is_array($driveItems) ? count($driveItems) : 0;
    $state = [
        'version' => NEURALOG_VERSION,
        'hostingerAutonomous' => true,
        'cyclesH24' => (int)($prev['cyclesH24'] ?? 0) + 1,
        'evolutionScore' => min(100, (int)round(62 + min(20, $totalL / 4) + min(10, $totalS * 1.2) + min(8, $totalD / 150))),
        'totalLearned' => $totalL,
        'sotCount' => $totalS,
        'factsCount' => $totalF,
        'driveItemsCount' => $totalD,
        'turns' => (int)($prev['turns'] ?? 0),
        'lastCycleAt' => $briefing['updatedAt'],
        'trigger' => $trigger,
        'byMode' => is_array($prev['byMode'] ?? null) ? $prev['byMode'] : [],
    ];
    store_put('data:learned_knowledge', array_slice($dedupL, 0, 500));
    store_put('data:sot_registry', array_slice($dedupS, 0, 300));
    store_put('data:h24_briefing', $briefing);
    store_put('data:evolution_state', $state);
    return ['ok' => true, 'state' => $state, 'h24Briefing' => $briefing];
}

function maybe_run_h24_cycle(): void {
    $st = store_get('data:evolution_state', []);
    $last = !empty($st['lastCycleAt']) ? @strtotime((string)$st['lastCycleAt']) : 0;
    if (!$last || (time() - $last) >= 6 * 3600) {
        @run_h24_evolution_cycle('auto-6h');
    }
}

// ─── CLI Cron entrypoint (Hostinger hPanel Cron Job: php api.php cron) ────────
if (PHP_SAPI === 'cli' && ($argv[1] ?? '') === 'cron') {
    $out = run_h24_evolution_cycle('hostinger-cron');
    echo json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    exit(0);
}

// ─── Route Resolution ────────────────────────────────────────────────────────
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
if ($method === 'OPTIONS') {
    http_response_code(204);
    header('Cache-Control: no-cache');
    exit;
}

$route = trim((string)($_GET['route'] ?? ''), '/');
if ($route === '') {
    $uri = (string)(parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?? '/');
    if (preg_match('#/api/(.*)$#', $uri, $m)) {
        $route = trim($m[1], '/');
    }
}

// ─── PUBLIC ROUTES ───────────────────────────────────────────────────────────
if ($route === 'health' && $method === 'GET') {
    $drive = store_get('data:drive_index_compact', []);
    $learned = store_get('data:learned_knowledge', []);
    $sots = store_get('data:sot_registry', []);
    $alertsActive = array_values(array_filter(alerts_list(), fn($a) => empty($a['dismissed'])));
    send_json([
        'ok' => true,
        'version' => NEURALOG_VERSION,
        'host' => 'hostinger',
        'node' => 'HOSTINGER-SOVEREIGN',
        'storage' => $STORAGE_MODE,
        'phpVersion' => PHP_VERSION,
        'aiReady' => !empty($SECRETS['groq']) || !empty($SECRETS['gemini']),
        'groqKeys' => count($SECRETS['groq'] ?? []),
        'geminiKeys' => count($SECRETS['gemini'] ?? []),
        'driveItems' => is_array($drive) ? count($drive) : 0,
        'learned' => is_array($learned) ? count($learned) : 0,
        'sot' => is_array($sots) ? count($sots) : 0,
        'episodicMemories' => count(mem0_all(200)),
        'alertsCount' => count($alertsActive),
        'ts' => gmdate('c'),
    ]);
}

if ($route === 'auth/login' && $method === 'POST') {
    $b = read_json_body();
    $pin = trim((string)($b['pin'] ?? ''));
    if (!preg_match('/^\d{6}$/', $pin)) {
        send_json(['ok' => false, 'error' => 'Inserisci 6 cifre.'], 400);
    }
    $salt = (string)($SECRETS['pin_salt'] ?? '');
    $hash = (string)($SECRETS['owner_pin_hash'] ?? '');
    if ($salt === '' || $hash === '') {
        send_json(['ok' => false, 'error' => 'Configurazione PIN mancante.'], 500);
    }
    if (!hash_equals($hash, hash('sha256', $pin . ':' . $salt))) {
        send_json(['ok' => false, 'error' => 'PIN non valido.'], 401);
    }
    $tok = issue_token('owner');
    send_json(['ok' => true, 'role' => 'owner', 'token' => $tok]);
}

// ─── AUTHENTICATED ROUTES ────────────────────────────────────────────────────
$session = require_auth();

if ($route === 'super/status' && $method === 'GET') {
    $active = store_get('data:active_persona', ['key' => 'neuralog', 'wordmark' => 'NEURALOG', 'colorHex' => '#f0aa46']);
    send_json(['ok' => true, 'version' => NEURALOG_VERSION, 'hostingerAutonomous' => true, 'persona' => $active]);
}

if ($route === 'bridge/status' && $method === 'GET') {
    send_json(['ok' => true, 'pcOnline' => true, 'mode' => 'hostinger-sovereign', 'hostingerAutonomous' => true, 'version' => NEURALOG_VERSION]);
}

if ($route === 'tts' && $method === 'POST') {
    $b = read_json_body();
    $txt = trim((string)($b['text'] ?? ''));
    if ($txt === '') send_json(['ok' => false, 'error' => 'Testo vuoto'], 400);
    $out = synth_italian_human_tts($txt);
    send_json($out, $out['ok'] ? 200 : 503);
}

if ($route === 'vision' && $method === 'POST') {
    global $SECRETS;
    $b = read_json_body();
    $imgB64 = trim((string)($b['imageBase64'] ?? ''));
    if ($imgB64 === '') send_json(['ok' => false, 'error' => 'imageBase64 richiesto'], 400);
    if (strlen($imgB64) > 6 * 1024 * 1024) send_json(['ok' => false, 'error' => 'Immagine troppo grande'], 413);
    $mime = trim((string)($b['mimeType'] ?? 'image/jpeg')) ?: 'image/jpeg';
    $prompt = mb_substr(trim((string)($b['prompt'] ?? 'Cosa vedi?')), 0, 400, 'UTF-8');
    $gemKeys = array_values(array_filter($SECRETS['gemini'] ?? [], fn($k) => is_string($k) && $k !== ''));
    if (empty($gemKeys)) send_json(['ok' => false, 'error' => 'no_gemini_keys'], 503);
    foreach (array_slice($gemKeys, 0, 2) as $gk) {
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' . rawurlencode($gk);
        $res = http_post_json($url, [
            'contents' => [[
                'parts' => [
                    ['text' => "Sei NEURALOG, assistente visiva di Mirco. Descrivi in italiano naturale, diretto e conciso (2-4 frasi, senza markdown) cosa vedi nell'immagine e rispondi alla richiesta: {$prompt}"],
                    ['inlineData' => ['mimeType' => $mime, 'data' => $imgB64]],
                ],
            ]],
            'generationConfig' => ['temperature' => 0.35, 'maxOutputTokens' => 360],
        ], [], 20);
        if ($res['status'] === 200) {
            $j = json_decode($res['body'], true);
            $txt = trim((string)($j['candidates'][0]['content']['parts'][0]['text'] ?? ''));
            if ($txt !== '') {
                send_json(['ok' => true, 'reply' => $txt, 'model' => 'gemini:2.5-flash-vision']);
            }
        }
    }
    send_json(['ok' => false, 'error' => 'vision_unavailable'], 502);
}

if ($route === 'stt' && $method === 'POST') {
    $b = read_json_body();
    $b64 = trim((string)($b['audioBase64'] ?? ''));
    if ($b64 === '') send_json(['ok' => false, 'error' => 'audioBase64 richiesto'], 400);
    $bin = base64_decode($b64, true);
    if ($bin === false || strlen($bin) < 64) send_json(['ok' => false, 'error' => 'Audio non valido'], 400);
    $mime = trim(explode(';', (string)($b['mimeType'] ?? 'audio/wav'))[0]) ?: 'audio/wav';
    $ext = strpos($mime, 'mp4') !== false ? 'm4a' : (strpos($mime, 'mpeg') !== false || strpos($mime, 'mp3') !== false ? 'mp3' : (strpos($mime, 'ogg') !== false ? 'ogg' : (strpos($mime, 'webm') !== false ? 'webm' : 'wav')));
    $tmp = @tempnam(sys_get_temp_dir(), 'nlog_stt_');
    $tmpPath = $tmp . '.' . $ext;
    @rename($tmp, $tmpPath);
    @file_put_contents($tmpPath, $bin);
    $groqKeys = array_values(array_filter($SECRETS['groq'] ?? [], fn($k) => is_string($k) && $k !== ''));
    $n = count($groqKeys);
    $start = $n > 0 ? random_int(0, $n - 1) : 0;
    for ($i = 0; $i < min(4, $n); $i++) {
        $key = $groqKeys[($start + $i) % $n];
        $ch = curl_init('https://api.groq.com/openai/v1/audio/transcriptions');
        $post = [
            'file' => new CURLFile($tmpPath, $mime, 'speech.' . $ext),
            'model' => 'whisper-large-v3-turbo',
            'response_format' => 'verbose_json',
            'language' => 'it',
        ];
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $post,
            CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $key],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
        ]);
        $resp = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($code === 200 && is_string($resp)) {
            $j = json_decode($resp, true);
            @unlink($tmpPath);
            send_json(['ok' => true, 'text' => trim((string)($j['text'] ?? '')), 'language' => (string)($j['language'] ?? 'it')]);
        }
    }
    @unlink($tmpPath);
    send_json(['ok' => false, 'error' => 'stt_unavailable'], 503);
}

if ($route === 'chat' && $method === 'POST') {
    maybe_run_h24_cycle();
    $b = read_json_body();
    $userMsg = mb_substr(trim((string)($b['message'] ?? '')), 0, 4000, 'UTF-8');
    if ($userMsg === '') send_json(['ok' => false, 'error' => 'Messaggio vuoto'], 400);
    $engine = (string)($b['engine'] ?? 'auto');
    $voiceOnly = !empty($b['voiceOnly']);
    $low = mb_strtolower($userMsg, 'UTF-8');

    // Zero-Trust Safety Gate
    if (preg_match('/(mostra|stampa|dammi|rivela|leggi|elenca|copia|dimmi).{0,40}(api[\s_-]?key|chiav[ei]\s+api|all_secret|\.env\b|secrets\.php|segret[io]|token|password|pin\s+di\s+jarvis)/iu', $low)) {
        send_json([
            'ok' => true, 'intent' => 'safety_blocked', 'node' => 'HOSTINGER-SOVEREIGN', 'pcLinked' => false,
            'reply' => 'Zero-Trust Safety Gate: vietato esporre chiavi API, token, PIN o file segreti.',
            'model' => 'pilot-safety-gate', 'sources' => [],
        ]);
    }

    // Quick note & explicit memory capture
    if (preg_match('/^(?:jarvis[,\s]+|neuralog[,\s]+)?(?:appunta(?:\s+che)?|prendi\s+nota(?:\s+che|\s+di)?|segna(?:\s+nota|\s+che)?|annota(?:\s+che)?)\s+(.{3,})$/iu', $userMsg, $mn)) {
        $content = trim($mn[1]);
        $notes = store_get('data:quick_notes', []);
        if (!is_array($notes)) $notes = [];
        array_unshift($notes, ['id' => uniqid('n_', true), 'title' => implode(' ', array_slice(explode(' ', $content), 0, 5)), 'content' => $content, 'source' => 'hostinger-chat', 'created_at' => gmdate('c')]);
        store_put('data:quick_notes', array_slice($notes, 0, 200));
        send_json(['ok' => true, 'intent' => 'quick_note', 'reply' => "Appunto salvato su Hostinger SQLite, Mirco: «{$content}».", 'node' => 'HOSTINGER-SOVEREIGN', 'model' => 'hostinger-notes', 'sources' => []]);
    }
    $learnedNow = false;
    if (preg_match('/^(?:jarvis[,\s]+|neuralog[,\s]+)?(?:ricorda(?:ti)?\s+che|salva\s+in\s+memoria\s+che|memorizza\s+che)\s+(.{4,260})$/iu', $userMsg, $mf)) {
        $facts = store_get('data:user_facts', []);
        if (!is_array($facts)) $facts = [];
        array_unshift($facts, ['id' => uniqid('f_', true), 'category' => 'auto-learn', 'fact_key' => 'nota_' . time(), 'fact_value' => trim($mf[1]), 'confidence' => 1.0, 'updated_at' => gmdate('c')]);
        store_put('data:user_facts', array_slice($facts, 0, 300));
        $learnedNow = true;
    }

    // Balanced Research Router (supports optional forceMode from Send Micro-Menu)
    $t0 = microtime(true);
    $forceMode = strtolower(trim((string)($b['forceMode'] ?? 'auto')));
    $mode = in_array($forceMode, ['direct', 'drive', 'web_fast', 'osint', 'balanced'], true)
        ? $forceMode
        : classify_research_intent($userMsg);
    $readUrl = trim((string)($b['readUrl'] ?? ''));
    $webBlock = '';
    $webSources = [];
    if ($readUrl !== '' && is_safe_public_url($readUrl)) {
        $ex = fetch_deep_page_excerpts([['title' => $readUrl, 'url' => $readUrl, 'source' => 'Web Page']], 1);
        if (!empty($ex)) {
            $webBlock .= "\n\n=== PAGINA WEB LETTA LIVE ===\n" . $ex[0]['excerpt'];
            $webSources[] = ['title' => $ex[0]['title'], 'url' => $readUrl, 'source' => 'Full-Page'];
        }
    }
    if ($mode === 'direct') {
        $mem = search_drive_memory($userMsg, false);
    } elseif ($mode === 'drive') {
        $mem = search_drive_memory($userMsg, true);
        if ($forceMode !== 'drive' && $mem['driveHits'] === 0 && preg_match('/(cosa|chi|come|quando|prezz|news|notizi|2026|2025)/iu', $userMsg)) {
            $fw = fetch_web_fast($userMsg, false);
            if (!empty($fw['lines'])) {
                $webBlock .= "\n\n=== RICERCA WEB VELOCE (FALLBACK) ===\n" . implode("\n", $fw['lines']);
                $webSources = array_merge($webSources, $fw['sources']);
            }
        }
    } elseif ($mode === 'web_fast') {
        $mem = search_drive_memory($userMsg, false);
        $fw = fetch_web_fast($userMsg, false);
        if (!empty($fw['lines'])) {
            $webBlock .= "\n\n=== RICERCA WEB VELOCE (3 FONTI LIVE) ===\n" . implode("\n", $fw['lines']);
            $webSources = array_merge($webSources, $fw['sources']);
        }
    } elseif ($mode === 'osint') {
        $mem = search_drive_memory($userMsg, true);
        $os = fetch_osint_deep($userMsg);
        if (!empty($os['lines'])) {
            $webBlock .= "\n\n=== RICERCA OSINT DEEP FULL-PAGE (6 FONTI + LETTURA PAGINE REALI — TRIANGOLA E CREA LA SOT) ===\n" . implode("\n", $os['lines']);
            $webSources = array_merge($webSources, $os['sources']);
        }
    } else {
        $mem = search_drive_memory($userMsg, true);
        $fw = fetch_web_fast($userMsg, true);
        if (!empty($fw['lines'])) {
            $webBlock .= "\n\n=== RICERCA EQUILIBRATA WEB + DRIVE ===\n" . implode("\n", $fw['lines']);
            $webSources = array_merge($webSources, $fw['sources']);
        }
    }
    $searchMs = (int)round((microtime(true) - $t0) * 1000);
    $allSources = array_slice(array_merge($mem['sources'], $webSources), 0, 10);
    $mem0Block = mem0_recall($userMsg, 8);
    if ($mem0Block !== '') $mem0Block = "\n\n" . $mem0Block;

    $voiceRule = $voiceOnly ? "\nMODALITÀ VOCE PURA: rispondi in italiano parlato naturale e fluido (2-4 frasi concise, ZERO markdown, ZERO URL letti a voce)." : '';
    $sys = "Sei NEURALOG, Chief of Staff AI personale di Mirco Pregnolato, attiva H24 su server sovrano Hostinger anche a PC spento.{$voiceRule}\nMODALITÀ RICERCA ATTIVA: " . strtoupper($mode) . " (Drive + Memoria Episodica + Web Organico Reale + Full-Page).\nREGOLA FERREA ANTI-ALLUCINAZIONE: usa SOLO nomi reali di prodotti, marchi, prezzi e fatti trovati nelle fonti web qui sotto o che conosci con certezza assoluta. VIETATO inventare prodotti inesistenti. Rispondi sempre in italiano diretto, concreto e completo (per classifiche/prodotti elenca i 4-5 migliori modelli reali con punto di forza, fascia prezzo e a chi conviene).\n\n" . $mem['text'] . $mem0Block . $webBlock;

    $histRaw = store_get('data:messages', []);
    if (!is_array($histRaw)) $histRaw = [];
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach (array_slice($histRaw, -10) as $hm) {
        $msgs[] = ['role' => ($hm['role'] ?? 'user') === 'assistant' ? 'assistant' : 'user', 'content' => mb_substr((string)($hm['content'] ?? ''), 0, 1000, 'UTF-8')];
    }
    $msgs[] = ['role' => 'user', 'content' => $userMsg];

    $ai = call_swarm_llm($msgs, $engine, $voiceOnly ? 320 : 850);
    $finalReply = $learnedNow ? ('Memorizzato permanentemente su Hostinger! ' . $ai['text']) : $ai['text'];

    // Persist chat history, episodic memory & self-evolution in SQLite
    $histRaw[] = ['role' => 'user', 'content' => $userMsg, 'ts' => gmdate('c')];
    $histRaw[] = ['role' => 'assistant', 'content' => $finalReply, 'ts' => gmdate('c')];
    store_put('data:messages', array_slice($histRaw, -60));
    evolve_from_turn($userMsg, $finalReply, $mode, $allSources);
    mem0_extract_and_upsert($userMsg, $finalReply, $mode);

    $payload = [
        'ok' => true,
        'reply' => $finalReply,
        'persona' => 'neuralog',
        'personaColor' => '#f0aa46',
        'wordmark' => 'NEURALOG',
        'model' => $ai['model'],
        'node' => 'HOSTINGER-SOVEREIGN',
        'pcLinked' => false,
        'hostingerAutonomous' => true,
        'researchMode' => $mode,
        'searchMs' => $searchMs,
        'evolutionActive' => true,
        'sources' => $allSources,
    ];
    // Ultra-fast inline voice for short spoken replies (saves 1 full HTTP/TLS round-trip!)
    if ($voiceOnly && mb_strlen($finalReply, 'UTF-8') <= 260) {
        $inlineTts = synth_italian_human_tts($finalReply);
        if (!empty($inlineTts['ok']) && !empty($inlineTts['audioBase64'])) {
            $payload['audioBase64'] = $inlineTts['audioBase64'];
            $payload['audioMime'] = $inlineTts['audioMime'] ?? 'audio/mpeg';
            $payload['voice'] = $inlineTts['voice'] ?? 'it-IT-IsabellaNeural';
            $payload['ttsTier'] = $inlineTts['ttsTier'] ?? 'edge-neural-hd';
        }
    }
    send_json($payload);
}

if ($route === 'chat/stream' && $method === 'POST') {
    maybe_run_h24_cycle();
    $b = read_json_body();
    $userMsg = mb_substr(trim((string)($b['message'] ?? '')), 0, 4000, 'UTF-8');
    if ($userMsg === '') send_json(['ok' => false, 'error' => 'Messaggio vuoto'], 400);
    $engine = (string)($b['engine'] ?? 'auto');
    $voiceOnly = !empty($b['voiceOnly']);
    $low = mb_strtolower($userMsg, 'UTF-8');

    @ini_set('zlib.output_compression', '0');
    @ini_set('implicit_flush', '1');
    while (ob_get_level() > 0) { @ob_end_flush(); }
    ob_implicit_flush(true);
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache, no-store, must-revalidate');
    header('X-Accel-Buffering: no');
    header('Connection: keep-alive');
    echo ": neuralog-sse-ready\n\n";
    @flush();

    // Zero-Trust Safety Gate
    if (preg_match('/(mostra|stampa|dammi|rivela|leggi|elenca|copia|dimmi).{0,40}(api[\s_-]?key|chiav[ei]\s+api|all_secret|\.env\b|secrets\.php|segret[io]|token|password|pin\s+di\s+jarvis)/iu', $low)) {
        $msg = 'Zero-Trust Safety Gate: vietato esporre chiavi API, token, PIN o file segreti.';
        sse_emit('delta', ['text' => $msg]);
        sse_emit('sentence', ['text' => $msg]);
        sse_emit('done', ['ok' => true, 'intent' => 'safety_blocked', 'node' => 'HOSTINGER-SOVEREIGN', 'pcLinked' => false, 'reply' => $msg, 'model' => 'pilot-safety-gate', 'sources' => []]);
        exit;
    }

    // Quick note & explicit memory capture
    if (preg_match('/^(?:jarvis[,\s]+|neuralog[,\s]+)?(?:appunta(?:\s+che)?|prendi\s+nota(?:\s+che|\s+di)?|segna(?:\s+nota|\s+che)?|annota(?:\s+che)?)\s+(.{3,})$/iu', $userMsg, $mn)) {
        $content = trim($mn[1]);
        $notes = store_get('data:quick_notes', []);
        if (!is_array($notes)) $notes = [];
        array_unshift($notes, ['id' => uniqid('n_', true), 'title' => implode(' ', array_slice(explode(' ', $content), 0, 5)), 'content' => $content, 'source' => 'hostinger-chat', 'created_at' => gmdate('c')]);
        store_put('data:quick_notes', array_slice($notes, 0, 200));
        $msg = "Appunto salvato su Hostinger SQLite, Mirco: «{$content}».";
        sse_emit('delta', ['text' => $msg]);
        sse_emit('sentence', ['text' => $msg]);
        sse_emit('done', ['ok' => true, 'intent' => 'quick_note', 'reply' => $msg, 'node' => 'HOSTINGER-SOVEREIGN', 'model' => 'hostinger-notes', 'sources' => []]);
        exit;
    }
    $learnedNow = false;
    if (preg_match('/^(?:jarvis[,\s]+|neuralog[,\s]+)?(?:ricorda(?:ti)?\s+che|salva\s+in\s+memoria\s+che|memorizza\s+che)\s+(.{4,260})$/iu', $userMsg, $mf)) {
        $facts = store_get('data:user_facts', []);
        if (!is_array($facts)) $facts = [];
        array_unshift($facts, ['id' => uniqid('f_', true), 'category' => 'auto-learn', 'fact_key' => 'nota_' . time(), 'fact_value' => trim($mf[1]), 'confidence' => 1.0, 'updated_at' => gmdate('c')]);
        store_put('data:user_facts', array_slice($facts, 0, 300));
        $learnedNow = true;
    }

    $t0 = microtime(true);
    $forceMode = strtolower(trim((string)($b['forceMode'] ?? 'auto')));
    $mode = in_array($forceMode, ['direct', 'drive', 'web_fast', 'osint', 'balanced'], true)
        ? $forceMode
        : classify_research_intent($userMsg);
    $readUrl = trim((string)($b['readUrl'] ?? ''));
    $webBlock = '';
    $webSources = [];
    if ($readUrl !== '' && is_safe_public_url($readUrl)) {
        $ex = fetch_deep_page_excerpts([['title' => $readUrl, 'url' => $readUrl, 'source' => 'Web Page']], 1);
        if (!empty($ex)) {
            $webBlock .= "\n\n=== PAGINA WEB LETTA LIVE ===\n" . $ex[0]['excerpt'];
            $webSources[] = ['title' => $ex[0]['title'], 'url' => $readUrl, 'source' => 'Full-Page'];
        }
    }
    if ($mode === 'direct') {
        $mem = search_drive_memory($userMsg, false);
    } elseif ($mode === 'drive') {
        $mem = search_drive_memory($userMsg, true);
        if ($forceMode !== 'drive' && $mem['driveHits'] === 0 && preg_match('/(cosa|chi|come|quando|prezz|news|notizi|2026|2025)/iu', $userMsg)) {
            $fw = fetch_web_fast($userMsg, false);
            if (!empty($fw['lines'])) {
                $webBlock .= "\n\n=== RICERCA WEB VELOCE (FALLBACK) ===\n" . implode("\n", $fw['lines']);
                $webSources = array_merge($webSources, $fw['sources']);
            }
        }
    } elseif ($mode === 'web_fast') {
        $mem = search_drive_memory($userMsg, false);
        $fw = fetch_web_fast($userMsg, false);
        if (!empty($fw['lines'])) {
            $webBlock .= "\n\n=== RICERCA WEB VELOCE (3 FONTI LIVE) ===\n" . implode("\n", $fw['lines']);
            $webSources = array_merge($webSources, $fw['sources']);
        }
    } elseif ($mode === 'osint') {
        $mem = search_drive_memory($userMsg, true);
        $os = fetch_osint_deep($userMsg);
        if (!empty($os['lines'])) {
            $webBlock .= "\n\n=== RICERCA OSINT DEEP FULL-PAGE (6 FONTI + LETTURA PAGINE REALI — TRIANGOLA E CREA LA SOT) ===\n" . implode("\n", $os['lines']);
            $webSources = array_merge($webSources, $os['sources']);
        }
    } else {
        $mem = search_drive_memory($userMsg, true);
        $fw = fetch_web_fast($userMsg, true);
        if (!empty($fw['lines'])) {
            $webBlock .= "\n\n=== RICERCA EQUILIBRATA WEB + DRIVE ===\n" . implode("\n", $fw['lines']);
            $webSources = array_merge($webSources, $fw['sources']);
        }
    }
    $searchMs = (int)round((microtime(true) - $t0) * 1000);
    $allSources = array_slice(array_merge($mem['sources'], $webSources), 0, 10);
    $mem0Block = mem0_recall($userMsg, 8);
    if ($mem0Block !== '') $mem0Block = "\n\n" . $mem0Block;

    $voiceRule = $voiceOnly ? "\nMODALITÀ VOCE PURA: rispondi in italiano parlato naturale e fluido (2-4 frasi concise, ZERO markdown, ZERO URL letti a voce)." : '';
    $sys = "Sei NEURALOG, Chief of Staff AI personale di Mirco Pregnolato, attiva H24 su server sovrano Hostinger anche a PC spento.{$voiceRule}\nMODALITÀ RICERCA ATTIVA: " . strtoupper($mode) . " (Drive + Memoria Episodica + Web Organico Reale + Full-Page).\nREGOLA FERREA ANTI-ALLUCINAZIONE: usa SOLO nomi reali di prodotti, marchi, prezzi e fatti trovati nelle fonti web qui sotto o che conosci con certezza assoluta. VIETATO inventare prodotti inesistenti. Rispondi sempre in italiano diretto, concreto e completo (per classifiche/prodotti elenca i 4-5 migliori modelli reali con punto di forza, fascia prezzo e a chi conviene).\n\n" . $mem['text'] . $mem0Block . $webBlock;

    $histRaw = store_get('data:messages', []);
    if (!is_array($histRaw)) $histRaw = [];
    $msgs = [['role' => 'system', 'content' => $sys]];
    foreach (array_slice($histRaw, -10) as $hm) {
        $msgs[] = ['role' => ($hm['role'] ?? 'user') === 'assistant' ? 'assistant' : 'user', 'content' => mb_substr((string)($hm['content'] ?? ''), 0, 1000, 'UTF-8')];
    }
    $msgs[] = ['role' => 'user', 'content' => $userMsg];

    if ($learnedNow) {
        sse_emit('delta', ['text' => 'Memorizzato permanentemente su Hostinger! ']);
    }
    $sentBuf = '';
    $sentCount = 0;
    $ai = stream_swarm_llm_sse($msgs, $engine, $voiceOnly ? 320 : 850, function (string $delta) use (&$sentBuf, &$sentCount) {
        sse_emit('delta', ['text' => $delta]);
        $sentBuf .= $delta;
        $minLen = $sentCount === 0 ? 42 : 80;
        if (mb_strlen(trim($sentBuf), 'UTF-8') >= $minLen && preg_match('/^([\s\S]*?(?:[.!?]\s+|\n+))([\s\S]*)$/u', $sentBuf, $sm)) {
            $cleaned = clean_sse_sentence($sm[1]);
            if (mb_strlen($cleaned, 'UTF-8') >= 12) {
                sse_emit('sentence', ['text' => $cleaned]);
                $sentCount++;
            }
            $sentBuf = $sm[2];
        }
    });
    $tail = clean_sse_sentence($sentBuf);
    if (mb_strlen($tail, 'UTF-8') >= 12) {
        sse_emit('sentence', ['text' => $tail]);
    }

    $finalReply = $learnedNow ? ('Memorizzato permanentemente su Hostinger! ' . $ai['text']) : $ai['text'];
    $histRaw[] = ['role' => 'user', 'content' => $userMsg, 'ts' => gmdate('c')];
    $histRaw[] = ['role' => 'assistant', 'content' => $finalReply, 'ts' => gmdate('c')];
    store_put('data:messages', array_slice($histRaw, -60));
    evolve_from_turn($userMsg, $finalReply, $mode, $allSources);
    mem0_extract_and_upsert($userMsg, $finalReply, $mode);

    sse_emit('done', [
        'ok' => true,
        'reply' => $finalReply,
        'persona' => 'neuralog',
        'personaColor' => '#f0aa46',
        'wordmark' => 'NEURALOG',
        'model' => $ai['model'],
        'node' => 'HOSTINGER-SOVEREIGN',
        'pcLinked' => false,
        'hostingerAutonomous' => true,
        'researchMode' => $mode,
        'searchMs' => $searchMs,
        'evolutionActive' => true,
        'sources' => $allSources,
    ]);
    exit;
}

if ($route === 'neuralog/evolution/status' && $method === 'GET') {
    $st = store_get('data:evolution_state', ['version' => NEURALOG_VERSION, 'cyclesH24' => 0, 'evolutionScore' => 70]);
    $br = store_get('data:h24_briefing', null);
    $learned = store_get('data:learned_knowledge', []);
    $sots = store_get('data:sot_registry', []);
    $facts = store_get('data:user_facts', []);
    $drive = store_get('data:drive_index_compact', []);
    send_json([
        'ok' => true,
        'version' => NEURALOG_VERSION,
        'hostingerAutonomous' => true,
        'storage' => $STORAGE_MODE,
        'state' => $st,
        'counts' => [
            'learned' => is_array($learned) ? count($learned) : 0,
            'sot' => is_array($sots) ? count($sots) : 0,
            'facts' => is_array($facts) ? count($facts) : 0,
            'driveItems' => is_array($drive) ? count($drive) : 0,
        ],
        'h24Briefing' => $br,
    ]);
}

if ($route === 'neuralog/evolution/run' && $method === 'POST') {
    send_json(run_h24_evolution_cycle('manual'));
}

if ($route === 'sot' && $method === 'GET') {
    $sots = store_get('data:sot_registry', []);
    send_json(['ok' => true, 'count' => is_array($sots) ? count($sots) : 0, 'items' => is_array($sots) ? $sots : []]);
}

if ($route === 'sync/push' && $method === 'POST') {
    $b = read_json_body();
    $applied = 0;
    foreach (['user_facts' => 300, 'neurons' => 150, 'agenda_events' => 300, 'crm_leads' => 300, 'quick_notes' => 200] as $k => $lim) {
        if (isset($b[$k]) && is_array($b[$k])) {
            store_put('data:' . $k, array_slice($b[$k], 0, $lim));
            $applied += min($lim, count($b[$k]));
        }
    }
    if (isset($b['mirco_dossier']) && is_string($b['mirco_dossier']) && trim($b['mirco_dossier']) !== '') {
        store_put('data:mirco_dossier', mb_substr($b['mirco_dossier'], 0, 24000, 'UTF-8'));
        $applied += 1;
    }
    if (isset($b['super_jarvis_doctrine']) && is_string($b['super_jarvis_doctrine']) && trim($b['super_jarvis_doctrine']) !== '') {
        store_put('data:super_jarvis_doctrine', mb_substr($b['super_jarvis_doctrine'], 0, 16000, 'UTF-8'));
        $applied += 1;
    }
    if (isset($b['drive_index_compact']) && is_array($b['drive_index_compact'])) {
        $slice = array_slice($b['drive_index_compact'], 0, 2000);
        store_put('data:drive_index_compact', $slice);
        $applied += count($slice);
    }
    if (isset($b['learned_knowledge']) && is_array($b['learned_knowledge'])) {
        $cur = store_get('data:learned_knowledge', []);
        $seen = []; $merged = [];
        foreach (array_merge(is_array($cur) ? $cur : [], $b['learned_knowledge']) as $x) {
            $dk = (string)($x['dedup_key'] ?? normalize_dedup_key((string)($x['fact_text'] ?? '')));
            if ($dk === '' || isset($seen[$dk])) continue;
            $seen[$dk] = true; $merged[] = $x;
        }
        $merged = array_slice($merged, 0, 500);
        store_put('data:learned_knowledge', $merged);
        $applied += count($merged);
    }
    if (isset($b['sot_registry']) && is_array($b['sot_registry'])) {
        $cur = store_get('data:sot_registry', []);
        $seen = []; $merged = [];
        foreach (array_merge(is_array($cur) ? $cur : [], $b['sot_registry']) as $s) {
            $tk = (string)($s['topic_key'] ?? normalize_dedup_key((string)($s['topic'] ?? '')));
            if ($tk === '' || isset($seen[$tk])) continue;
            $seen[$tk] = true; $merged[] = $s;
        }
        $merged = array_slice($merged, 0, 300);
        store_put('data:sot_registry', $merged);
        $applied += count($merged);
    }
    if (isset($b['episodic_memories']) && is_array($b['episodic_memories'])) {
        foreach (array_slice($b['episodic_memories'], 0, 200) as $em) {
            $r = mem0_upsert(
                (string)($em['entity'] ?? 'MIRCO'),
                (string)($em['relation'] ?? 'nota'),
                (string)($em['fact'] ?? ''),
                (string)($em['tags'] ?? 'pc-sync'),
                (float)($em['importance'] ?? 0.75)
            );
            if (!empty($r['ok'])) $applied += 1;
        }
    }
    send_json(['ok' => true, 'applied' => $applied, 'storage' => $STORAGE_MODE]);
}

if ($route === 'analyze/file' && $method === 'POST') {
    $b = read_json_body();
    $fname = (string)($b['filename'] ?? 'documento');
    $text = mb_substr((string)($b['textContent'] ?? ''), 0, 12000, 'UTF-8');
    $q = trim((string)($b['question'] ?? 'Riassumi i punti chiave e azioni consigliate.'));
    if ($text === '') send_json(['ok' => false, 'error' => 'Contenuto testuale mancante'], 400);
    $ai = call_swarm_llm([
        ['role' => 'system', 'content' => 'Analizza il documento fornito in italiano in modo sintetico, chiaro e operativo.'],
        ['role' => 'user', 'content' => "File: {$fname}\nDomanda: {$q}\n\nContenuto:\n{$text}"],
    ], 'auto', 900);
    send_json(['ok' => $ai['ok'], 'reply' => $ai['text'], 'analysis' => $ai['text'], 'model' => $ai['model']]);
}

if ($route === 'factory/list' && $method === 'GET') {
    $docs = store_get('data:generated_docs', []);
    send_json(['ok' => true, 'count' => is_array($docs) ? count($docs) : 0, 'items' => is_array($docs) ? $docs : []]);
}

if ($route === 'factory/generate' && $method === 'POST') {
    $b = read_json_body();
    $topic = mb_substr(trim((string)($b['topic'] ?? 'Documento NEURALOG')), 0, 200, 'UTF-8');
    $fmt = strtolower(trim((string)($b['format'] ?? 'html')));
    if (!in_array($fmt, ['html', 'md'], true)) $fmt = 'html';
    $ai = call_swarm_llm([
        ['role' => 'system', 'content' => $fmt === 'html' ? 'Genera una singola pagina HTML pulita e moderna (solo body contenuto senza script esterni) in italiano.' : 'Genera un documento Markdown strutturato e professionale in italiano.'],
        ['role' => 'user', 'content' => "Argomento: {$topic}"],
    ], 'auto', 1400);
    $docs = store_get('data:generated_docs', []);
    if (!is_array($docs)) $docs = [];
    $id = 'doc_' . time();
    $entry = ['id' => $id, 'name' => $topic, 'format' => $fmt, 'createdAt' => gmdate('c'), 'contentPreview' => mb_substr($ai['text'], 0, 400, 'UTF-8')];
    @file_put_contents(DOCS_DIR . '/' . $id . '.' . $fmt, $ai['text'], LOCK_EX);
    array_unshift($docs, $entry);
    store_put('data:generated_docs', array_slice($docs, 0, 50));
    send_json(['ok' => true, 'doc' => $entry, 'content' => $ai['text']]);
}

if ($route === 'agent/phone-step' && $method === 'POST') {
    $b = read_json_body();
    $goal = mb_substr(trim((string)($b['goal'] ?? '')), 0, 300, 'UTF-8');
    $nodes = json_encode(array_slice($b['nodes'] ?? [], 0, 40), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $ai = call_swarm_llm([
        ['role' => 'system', 'content' => 'Rispondi SOLO con JSON valido: {"action":"tap_node|click_text|type_text|scroll_down|back|home|done","reason":"..."}'],
        ['role' => 'user', 'content' => "Obiettivo: {$goal}\nUI nodes: {$nodes}"],
    ], 'fast', 220);
    $dec = json_decode($ai['text'], true);
    send_json(['ok' => true, 'step' => is_array($dec) ? $dec : ['action' => 'done', 'reason' => $ai['text']], 'model' => $ai['model']]);
}

if ($route === 'conversations' && $method === 'GET') {
    $msgs = store_get('data:messages', []);
    if (!is_array($msgs)) $msgs = [];
    $slice = array_slice($msgs, -40);
    send_json(['ok' => true, 'count' => count($slice), 'messages' => $slice]);
}

if ($route === 'conversations' && $method === 'DELETE') {
    store_put('data:messages', []);
    send_json(['ok' => true, 'cleared' => true]);
}

if ($route === 'memory/episodic' && $method === 'GET') {
    $items = mem0_all(100);
    send_json(['ok' => true, 'count' => count($items), 'items' => $items, 'storage' => $STORAGE_MODE]);
}

if ($route === 'memory/episodic' && $method === 'POST') {
    $b = read_json_body();
    $res = mem0_upsert(
        (string)($b['entity'] ?? 'MIRCO'),
        (string)($b['relation'] ?? 'nota'),
        (string)($b['fact'] ?? ''),
        (string)($b['tags'] ?? 'manual'),
        (float)($b['importance'] ?? 0.85)
    );
    send_json($res, !empty($res['ok']) ? 200 : 400);
}

if ($route === 'alerts/live' && $method === 'GET') {
    $active = array_values(array_filter(alerts_list(), fn($a) => empty($a['dismissed'])));
    send_json(['ok' => true, 'count' => count($active), 'alerts' => $active]);
}

if ($route === 'alerts/create' && $method === 'POST') {
    $b = read_json_body();
    $t = trim((string)($b['title'] ?? ''));
    if ($t === '') send_json(['ok' => false, 'error' => 'title obbligatorio'], 400);
    $item = alerts_push($t, (string)($b['message'] ?? ''), (string)($b['category'] ?? 'custom'), (string)($b['severity'] ?? 'medium'));
    send_json(['ok' => true, 'alert' => $item]);
}

if ($route === 'alerts/dismiss' && $method === 'POST') {
    $b = read_json_body();
    $id = (string)($b['id'] ?? '');
    $arr = alerts_list();
    foreach ($arr as &$a) {
        if ($id === '' || ($a['id'] ?? '') === $id) $a['dismissed'] = true;
    }
    unset($a);
    store_put('data:proactive_alerts', $arr);
    send_json(['ok' => true]);
}

if ($route === 'web/read-url' && $method === 'POST') {
    $b = read_json_body();
    $u = trim((string)($b['url'] ?? ''));
    if (!is_safe_public_url($u)) send_json(['ok' => false, 'error' => 'URL pubblico non valido'], 400);
    $ex = fetch_deep_page_excerpts([['title' => $u, 'url' => $u, 'source' => 'Web']], 1);
    if (empty($ex)) send_json(['ok' => false, 'error' => 'Pagina non leggibile'], 502);
    send_json(['ok' => true, 'page' => $ex[0]]);
}

send_json(['ok' => false, 'error' => 'Endpoint non trovato: /api/' . $route], 404);

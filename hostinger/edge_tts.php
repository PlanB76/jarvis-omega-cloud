<?php
/**
 * NEURALOG v35.0 — Pure PHP 8.3 Microsoft Edge Neural HD TTS Client (zero deps)
 * Porting bit-for-bit dell'algoritmo Sec-MS-GEC v2 (edge-tts 7.4.2, 2-143.0.3650.75)
 * + Client WebSocket TLS nativo verso speech.platform.bing.com.
 * Voce predefinita: it-IT-IsabellaNeural (24kHz 48kbps mono MP3, umana naturale italiana).
 */
declare(strict_types=1);

const EDGE_TTS_TRUSTED_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_TTS_GEC_VERSION = '2-143.0.3650.75';
const EDGE_TTS_HOST = 'speech.platform.bing.com';
const EDGE_TTS_WIN_EPOCH = 11644473600;
const EDGE_TTS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';

function edge_u32(int $v): int {
    return $v & 0xFFFFFFFF;
}

function edge_shr32(int $v, int $n): int {
    return ($v & 0xFFFFFFFF) >> $n;
}

function edge_rol16(int $v): int {
    $v &= 0xFFFFFFFF;
    return (($v << 16) | ($v >> 16)) & 0xFFFFFFFF;
}

/** 32-bit unsigned multiplication modulo 2^32 (safe on 64-bit signed PHP) */
function edge_mul32(int $a, int $b): int {
    $a &= 0xFFFFFFFF;
    $b &= 0xFFFFFFFF;
    $aLo = $a & 0xFFFF;
    $aHi = ($a >> 16) & 0xFFFF;
    $bLo = $b & 0xFFFF;
    $bHi = ($b >> 16) & 0xFFFF;
    return (($aLo * $bLo) + ((($aLo * $bHi + $aHi * $bLo) & 0xFFFF) << 16)) & 0xFFFFFFFF;
}

function edge_sigma0(int $v): int {
    $v &= 0xFFFFFFFF;
    return (
        (($v >> 7) ^ ($v << 25)) ^
        (($v >> 18) ^ ($v << 14)) ^
        ($v >> 3)
    ) & 0xFFFFFFFF;
}

function edge_sigma1(int $v): int {
    $v &= 0xFFFFFFFF;
    return (
        (($v >> 17) ^ ($v << 15)) ^
        (($v >> 19) ^ ($v << 13)) ^
        ($v >> 10)
    ) & 0xFFFFFFFF;
}

function edge_sha256_expand(array &$w, int $first = 16): void {
    for ($i = $first; $i < 64; $i++) {
        $w[$i] = (edge_sigma1($w[$i - 2]) + $w[$i - 7] + edge_sigma0($w[$i - 15]) + $w[$i - 16]) & 0xFFFFFFFF;
    }
}

function edge_sha256_rounds(array $state, array $w, int $first = 0): array {
    static $K = [
        0x428A2F98,0x71374491,0xB5C0FBCF,0xE9B5DBA5,0x3956C25B,0x59F111F1,0x923F82A4,0xAB1C5ED5,
        0xD807AA98,0x12835B01,0x243185BE,0x550C7DC3,0x72BE5D74,0x80DEB1FE,0x9BDC06A7,0xC19BF174,
        0xE49B69C1,0xEFBE4786,0x0FC19DC6,0x240CA1CC,0x2DE92C6F,0x4A7484AA,0x5CB0A9DC,0x76F988DA,
        0x983E5152,0xA831C66D,0xB00327C8,0xBF597FC7,0xC6E00BF3,0xD5A79147,0x06CA6351,0x14292967,
        0x27B70A85,0x2E1B2138,0x4D2C6DFC,0x53380D13,0x650A7354,0x766A0ABB,0x81C2C92E,0x92722C85,
        0xA2BFE8A1,0xA81A664B,0xC24B8B70,0xC76C51A3,0xD192E819,0xD6990624,0xF40E3585,0x106AA070,
        0x19A4C116,0x1E376C08,0x2748774C,0x34B0BCB5,0x391C0CB3,0x4ED8AA4A,0x5B9CCA4F,0x682E6FF3,
        0x748F82EE,0x78A5636F,0x84C87814,0x8CC70208,0x90BEFFFA,0xA4506CEB,0xBEF9A3F7,0xC67178F2,
    ];
    static $KB = null;
    if ($KB === null) {
        $KB = $K;
        $KB[14] = 0xC9DC06A7;
    }
    $const = ($first === 14) ? $KB : $K;
    [$a, $b, $c, $d, $e, $f, $g, $h] = $state;
    for ($i = $first; $i < 64; $i++) {
        $eu = $e & 0xFFFFFFFF;
        $au = $a & 0xFFFFFFFF;
        $S1 = ((($eu >> 6) | ($eu << 26)) ^ (($eu >> 11) | ($eu << 21)) ^ (($eu >> 25) | ($eu << 7))) & 0xFFFFFFFF;
        $ch = ($eu & ($f ^ $g)) ^ $g;
        $t1 = ($h + $S1 + ($ch & 0xFFFFFFFF) + $const[$i] + $w[$i]) & 0xFFFFFFFF;
        $S0 = ((($au >> 2) | ($au << 30)) ^ (($au >> 13) | ($au << 19)) ^ (($au >> 22) | ($au << 10))) & 0xFFFFFFFF;
        $maj = (($au & $b) | ($c & ($au | $b))) & 0xFFFFFFFF;
        $t2 = ($S0 + $maj) & 0xFFFFFFFF;
        $h = $g; $g = $f; $f = $e;
        $e = ($d + $t1) & 0xFFFFFFFF;
        $d = $c; $c = $b; $b = $a;
        $a = ($t1 + $t2) & 0xFFFFFFFF;
    }
    return [$a, $b, $c, $d, $e, $f, $g, $h];
}

function edge_sha256_digest(string $data): string {
    static $INIT = [0x6A09E667,0xBB67AE85,0x3C6EF372,0xA54FF53A,0x510E527F,0x9B05688C,0x1F83D9AB,0x5BE0CD19];
    static $ST   = [0xFD9FBEA2,0x91243CE7,0xBE499094,0xCD2E1E0A,0x6C006F49,0x04BD35AB,0xFEB0A7E4,0x03EFFBD2];
    static $SCH  = [0xEB24BF9E,0x1558691F,0xA0C09EE2,0x0CFA32BA,0xA622EE8C,0xD1DD9491,0xC0DD25A0,0xF9E70AB6,0xF0C31573,0x7058CE4E,0x7188E606,0x00E5AB33,0xD258B060,0x72766564];

    $w = array_fill(0, 14, 0);
    $b0 = ord($data[0]); $b1 = ord($data[1]); $b2 = ord($data[2]);
    $w[14] = ($b0 << 16) | ($b1 << 8) | $b2;
    $w[15] = (ord($data[3]) << 24) | (ord($data[4]) << 16) | (ord($data[5]) << 8) | ord($data[6]);
    for ($idx = 16; $idx < 30; $idx++) {
        $val = $SCH[$idx - 16];
        if ($idx - 2 >= 14) {
            $s1 = edge_sigma1($w[$idx - 2]);
            $val += ($idx === 16) ? (($s1 ^ 0x000B92C0) & 0xFFFFFFFF) : $s1;
        }
        if ($idx - 7 >= 14) {
            $val += $w[$idx - 7];
        }
        if ($idx - 15 >= 14) {
            $s0 = edge_sigma0($w[$idx - 15]);
            $val += ($idx === 29) ? (($s0 ^ 0x059C0B80) & 0xFFFFFFFF) : $s0;
        }
        $w[$idx] = $val & 0xFFFFFFFF;
    }
    $w[30] = (edge_sigma1($w[28]) + $w[23] + edge_sigma0($w[15]) + $w[14] + 0xC9DC06A7 - 0x9BDC06A7) & 0xFFFFFFFF;
    edge_sha256_expand($w, 31);
    $wk = edge_sha256_rounds($ST, $w, 14);
    $state = [];
    for ($i = 0; $i < 8; $i++) {
        $state[$i] = ($INIT[$i] + $wk[$i]) & 0xFFFFFFFF;
    }

    $len = 57 + strlen($data);
    $padZeros = (55 - $len) % 64;
    if ($padZeros < 0) $padZeros += 64;
    $bitLen = $len * 8;
    $padded = substr($data, 7) . "\x80" . str_repeat("\x00", $padZeros) . pack('NN', ($bitLen >> 32) & 0xFFFFFFFF, $bitLen & 0xFFFFFFFF);
    $plen = strlen($padded);
    for ($off = 0; $off < $plen; $off += 64) {
        $words = array_values(unpack('N16', substr($padded, $off, 64)));
        edge_sha256_expand($words, 16);
        $wk2 = edge_sha256_rounds($state, $words, 0);
        for ($i = 0; $i < 8; $i++) {
            $state[$i] = ($state[$i] + $wk2[$i]) & 0xFFFFFFFF;
        }
    }
    return pack('N8', ...$state);
}

function edge_cs64_digest(string $data, string $digest): array {
    static $COEFFS = [
        [0xE82E91B1, 0xB32700D0],[0x44DE24C6, 0x88DFF51D],[0x3BEB65BC, 0x29514038],[0xC89C5933, 0xB328CBDF],
        [0x8D1EC211, 0xD405B4D5],[0x314EF5D5, 0x26E55F3C],[0xE92491B1, 0x607801C6],[0xF0A5B9D5, 0x82B2C1FB],
        [0x06064CF3, 0xFA51A3DA],[0xDA79FA60, 0x207CC464],[0xBED20560, 0x3C3C74F3],[0x89F9C9F8, 0xD2D14B61],
        [0x35FA38C6, 0xBB04A2C1],[0xCB49E3C6, 0xC5626167],
    ];
    $keys = unpack('V2', $digest);
    $keyA = ($keys[1] | 1) & 0xFFFFFFFF;
    $keyB = ($keys[2] | 1) & 0xFFFFFFFF;
    $factors = [edge_mul32($keyA, 0x82893933), edge_mul32($keyB, 0x82893933)];

    $terms = [];
    $offsets = [];
    foreach ($COEFFS as $i => [$c, $o]) {
        $terms[] = edge_mul32($c, $factors[$i % 2]);
        $offsets[] = $o;
    }

    $raw = "\x00" . $data;
    $rem = strlen($raw) % 4;
    if ($rem) $raw .= str_repeat("\x00", 4 - $rem);
    $words = array_values(unpack('V*', $raw));
    if (count($words) % 2 === 1) $words[] = 0;

    foreach ($words as $i => $word) {
        $term = edge_mul32($word, ($i % 2 === 0) ? $keyA : $keyB);
        $offset = edge_mul32(edge_rol16($word), ($i % 2 === 0) ? 0xEF0569FB : 0xC31713DB);
        if ($i === 0) {
            $term = ($term + edge_mul32(0xF2F90B1A, $factors[0])) & 0xFFFFFFFF;
            $offset = ($offset + 0x0B1A0000) & 0xFFFFFFFF;
        }
        $terms[] = $term;
        $offsets[] = $offset;
    }

    $swapAcc = 0; $swapLast = 0; $state = 0; $acc = 0;
    $n = count($terms);
    for ($i = 0; $i < $n; $i += 2) {
        $x = $terms[$i]; $y = $terms[$i + 1];
        $t = edge_rol16(($offsets[$i] + $x) & 0xFFFFFFFF);
        $q = edge_mul32($t, 0x76F50F34);
        $swapAcc = ($swapAcc + edge_mul32(edge_rol16($q), 0xC3EFEA97) + $q) & 0xFFFFFFFF;

        $t = edge_rol16(($offsets[$i + 1] + $y) & 0xFFFFFFFF);
        $q = edge_mul32($t, 0x1881CE3C);
        $swapLast = (edge_mul32(edge_rol16($q), 0x35BD1EC9) + $q) & 0xFFFFFFFF;
        $swapAcc = ($swapAcc + $swapLast) & 0xFFFFFFFF;

        $state = (edge_mul32($state, $keyA) + $x) & 0xFFFFFFFF;
        $state = edge_mul32(edge_rol16($state), 0xCF98B111);
        $state = edge_mul32(edge_rol16($state), 0x87085B9F);
        $state = edge_mul32(edge_rol16($state), 0x12CEB96D);
        $state = edge_mul32(edge_rol16($state), 0x257E1D83);
        $acc = ($acc + $state) & 0xFFFFFFFF;

        $t = (edge_mul32($state, $keyB) + $y) & 0xFFFFFFFF;
        $t = edge_mul32(edge_rol16($t), 0xA27416F5);
        $t = edge_mul32(edge_rol16($t), 0xD38396FF);
        $state = edge_mul32(edge_rol16(edge_mul32(edge_rol16($t), 0x7C932B89)), 0xBFA49F69);
        $acc = ($acc + $state) & 0xFFFFFFFF;
    }
    return [($swapLast ^ $state) & 0xFFFFFFFF, ($swapAcc ^ $acc) & 0xFFFFFFFF];
}

function edge_generate_sec_ms_gec_v2(?float $unixTs = null, float $skewSec = 0.0): string {
    $ticks = ($unixTs ?? microtime(true)) + $skewSec;
    $ticks += EDGE_TTS_WIN_EPOCH;
    $ticks -= fmod($ticks, 300.0);
    $ticks *= 1e7; // S_TO_NS / 100
    $strToHash = sprintf('%.0f%s', $ticks, EDGE_TTS_TRUSTED_TOKEN);
    $digest = edge_sha256_digest($strToHash);
    [$c0, $c1] = edge_cs64_digest($strToHash, $digest);
    $cs64Hex = strtoupper(bin2hex(pack('VV', $c0, $c1)));
    $shaHex = strtoupper(bin2hex($digest));
    return $cs64Hex . '-' . $shaHex;
}

function edge_ws_read_exact($fp, int $len): string {
    $buf = '';
    while (strlen($buf) < $len) {
        $chunk = @fread($fp, $len - strlen($buf));
        if ($chunk === false || $chunk === '') {
            $meta = @stream_get_meta_data($fp);
            if (!empty($meta['timed_out']) || @feof($fp)) break;
            usleep(5000);
            continue;
        }
        $buf .= $chunk;
    }
    return $buf;
}

function edge_ws_send($fp, string $payload, int $opcode = 1): bool {
    $len = strlen($payload);
    $head = chr(0x80 | ($opcode & 0x0F));
    $mask = random_bytes(4);
    if ($len < 126) {
        $head .= chr(0x80 | $len);
    } elseif ($len < 65536) {
        $head .= chr(0x80 | 126) . pack('n', $len);
    } else {
        $head .= chr(0x80 | 127) . pack('NN', ($len >> 32) & 0xFFFFFFFF, $len & 0xFFFFFFFF);
    }
    $masked = $payload;
    for ($i = 0; $i < $len; $i++) {
        $masked[$i] = $payload[$i] ^ $mask[$i & 3];
    }
    $pkt = $head . $mask . $masked;
    $written = @fwrite($fp, $pkt);
    return $written !== false && $written > 0;
}

function edge_ws_recv($fp): ?array {
    $h = edge_ws_read_exact($fp, 2);
    if (strlen($h) < 2) return null;
    $b1 = ord($h[0]);
    $b2 = ord($h[1]);
    $opcode = $b1 & 0x0F;
    $masked = ($b2 & 0x80) !== 0;
    $len = $b2 & 0x7F;
    if ($len === 126) {
        $ext = edge_ws_read_exact($fp, 2);
        if (strlen($ext) < 2) return null;
        $len = unpack('n', $ext)[1];
    } elseif ($len === 127) {
        $ext = edge_ws_read_exact($fp, 8);
        if (strlen($ext) < 8) return null;
        $parts = unpack('N2', $ext);
        $len = ($parts[1] << 32) | $parts[2];
    }
    if ($len < 0 || $len > 2097152) return null;
    $mask = $masked ? edge_ws_read_exact($fp, 4) : '';
    $data = $len > 0 ? edge_ws_read_exact($fp, $len) : '';
    if (strlen($data) < $len) return null;
    if ($masked && strlen($mask) === 4) {
        for ($i = 0; $i < $len; $i++) { $data[$i] = $data[$i] ^ $mask[$i & 3]; }
    }
    return ['opcode' => $opcode, 'fin' => ($b1 & 0x80) !== 0, 'data' => $data];
}

function edge_tts_synthesize_mp3(string $text, string $voice = 'it-IT-IsabellaNeural', string $rate = '+4%', float $skewSec = 0.0, bool $allowRetry = true): array {
    $clean = trim($text);
    if ($clean === '') return ['ok' => false, 'error' => 'empty_text'];
    $connId = bin2hex(random_bytes(16));
    $gec = edge_generate_sec_ms_gec_v2(null, $skewSec);
    $muid = strtoupper(bin2hex(random_bytes(16)));
    $path = '/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=' . EDGE_TTS_TRUSTED_TOKEN
          . '&ConnectionId=' . $connId
          . '&Sec-MS-GEC=' . $gec
          . '&Sec-MS-GEC-Version=' . EDGE_TTS_GEC_VERSION;

    $ctx = stream_context_create([
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'SNI_enabled' => true],
    ]);
    $errno = 0; $errstr = '';
    $fp = @stream_socket_client('tls://' . EDGE_TTS_HOST . ':443', $errno, $errstr, 6.0, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) {
        return ['ok' => false, 'error' => "ws_connect_failed:{$errno}:{$errstr}"];
    }
    @stream_set_timeout($fp, 3, 500000);

    $wsKey = base64_encode(random_bytes(16));
    $req = "GET {$path} HTTP/1.1\r\n"
         . "Host: " . EDGE_TTS_HOST . "\r\n"
         . "Upgrade: websocket\r\n"
         . "Connection: Upgrade\r\n"
         . "Sec-WebSocket-Key: {$wsKey}\r\n"
         . "Sec-WebSocket-Version: 13\r\n"
         . "Pragma: no-cache\r\n"
         . "Cache-Control: no-cache\r\n"
         . "Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n"
         . "User-Agent: " . EDGE_TTS_UA . "\r\n"
         . "Accept-Language: it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7\r\n"
         . "Cookie: muid={$muid};\r\n\r\n";
    @fwrite($fp, $req);

    // Read HTTP 101 headers line-by-line via fgets() to eliminate 5s TCP buffer stall!
    $respHdr = '';
    while (strlen($respHdr) < 8192) {
        $line = @fgets($fp, 2048);
        if ($line === false || $line === '') break;
        $respHdr .= $line;
        if ($line === "\r\n" || $line === "\n") break;
    }

    if (strpos($respHdr, ' 101 ') === false) {
        @fclose($fp);
        if ($allowRetry && preg_match('/^Date:\s*(.+)$/im', $respHdr, $dm)) {
            $srvTs = @strtotime(trim($dm[1]));
            if ($srvTs !== false) {
                return edge_tts_synthesize_mp3($text, $voice, $rate, (float)($srvTs - time()), false);
            }
        }
        $firstLine = strtok($respHdr, "\r\n") ?: 'no_handshake';
        return ['ok' => false, 'error' => 'ws_handshake:' . trim($firstLine)];
    }

    $ts = gmdate('D M d Y H:i:s \G\M\T+0000 (Coordinated Universal Time)');
    $cfg = "X-Timestamp:{$ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n"
         . '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}';
    edge_ws_send($fp, $cfg, 1);

    $reqId = bin2hex(random_bytes(16));
    $safeText = htmlspecialchars($clean, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    $ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='it-IT'>"
          . "<voice name='{$voice}'><prosody pitch='+0Hz' rate='{$rate}' volume='+0%'>{$safeText}</prosody></voice></speak>";
    $msg = "X-RequestId:{$reqId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:{$ts}Z\r\nPath:ssml\r\n\r\n{$ssml}";
    edge_ws_send($fp, $msg, 1);

    $tStart = microtime(true);
    $audio = '';
    $deadline = microtime(true) + 6.5;
    $fragOp = 0;
    $fragBuf = '';
    $tightTimeoutSet = false;

    while (microtime(true) < $deadline) {
        $frame = edge_ws_recv($fp);
        if ($frame === null) break;
        $op = $frame['opcode'];
        if ($op === 8) break; // Close immediately
        if ($op === 9) { edge_ws_send($fp, $frame['data'], 10); continue; } // Ping -> Pong
        if ($op === 10) continue; // Pong

        if ($op === 0) {
            $fragBuf .= $frame['data'];
            if (!$frame['fin']) continue;
            $op = $fragOp;
            $data = $fragBuf;
            $fragBuf = '';
        } elseif (!$frame['fin']) {
            $fragOp = $op;
            $fragBuf = $frame['data'];
            continue;
        } else {
            $data = $frame['data'];
        }

        if ($op === 2 && strlen($data) > 2) {
            $hLen = unpack('n', substr($data, 0, 2))[1];
            $hdr = substr($data, 2, $hLen);
            if (stripos($hdr, 'Path:audio') !== false) {
                $audio .= substr($data, 2 + $hLen);
                // Once audio is flowing, switch to tight 450ms read timeout so end-of-stream returns immediately!
                if (!$tightTimeoutSet && strlen($audio) > 0) {
                    @stream_set_timeout($fp, 0, 450000);
                    $tightTimeoutSet = true;
                }
            }
        } elseif ($op === 1) {
            if (stripos($data, 'Path:turn.end') !== false) {
                break;
            }
        }
    }
    @fclose($fp);

    if (strlen($audio) < 400) {
        return ['ok' => false, 'error' => 'audio_empty:' . strlen($audio)];
    }
    return ['ok' => true, 'mp3' => $audio, 'voice' => $voice, 'bytes' => strlen($audio), 'wsMs' => (int)round((microtime(true) - $tStart) * 1000)];
}

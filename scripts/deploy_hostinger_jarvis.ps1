<#
  Deploy isolato NEURALOG v31.0 HOSTINGER-SOVEREIGN su:
  https://mircopregnolato.it/jarvis/
  SICUREZZA:
  - Tocca ESCLUSIVAMENTE la sottocartella remota /jarvis/
  - Genera /jarvis/private/secrets.php SOLO IN MEMORIA (mai su repo/Git, ZERO stampa!)
  - Credenziali FTP caricate in memoria da ftp-credentials.local.ps1
#>
$ErrorActionPreference = 'Stop'

$credFile = 'D:\MIRCO PROJECT 2026\10_MIRCO_PERSONAL_BRAND\02_DOMINI\mircopregnolato.it\scripts\deploy\ftp-credentials.local.ps1'
if (-not (Test-Path $credFile)) { throw "File credenziali FTP non trovato." }

$ftpUser = $null
$ftpPass = $null
. $credFile
if ([string]::IsNullOrWhiteSpace($ftpUser) -or [string]::IsNullOrWhiteSpace($ftpPass)) {
  throw "Credenziali FTP vuote."
}

$ftpHost = 'ftp.mircopregnolato.it'
$remoteDir = '/jarvis'
$localDir = 'B:\ai-brain-core\jarvis-cloud\public'
$apiPhpPath = 'B:\ai-brain-core\jarvis-cloud\hostinger\api.php'
$vaultPath = 'B:\ai-brain-core\vault\ALL_SECRET.ENV'
$hmacPath = 'B:\ai-brain-core\jarvis\.hostinger_hmac_secret'
$saltPath = 'B:\ai-brain-core\jarvis\.hostinger_pin_salt'
$agyNode = Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd'

$cred = New-Object System.Net.NetworkCredential($ftpUser, $ftpPass)

function Ensure-FtpDir([string]$path) {
  try {
    $mkReq = [System.Net.FtpWebRequest]::Create("ftp://$ftpHost$path")
    $mkReq.Method = [System.Net.WebRequestMethods+Ftp]::MakeDirectory
    $mkReq.Credentials = $cred
    $mkReq.UsePassive = $true
    $mkReq.UseBinary = $true
    $mkReq.KeepAlive = $false
    $mkReq.Timeout = 20000
    $mkResp = $mkReq.GetResponse()
    $mkResp.Close()
    Write-Output "DIR_CREATED: $path"
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) { $_.Exception.Response.Close() }
    Write-Output "DIR_CHECK: $path (exists)"
  }
}

function Upload-FtpBytes([string]$remotePath, [byte[]]$bytes, [string]$label) {
  $req = [System.Net.FtpWebRequest]::Create("ftp://$ftpHost$remotePath")
  $req.Method = [System.Net.WebRequestMethods+Ftp]::UploadFile
  $req.Credentials = $cred
  $req.UsePassive = $true
  $req.UseBinary = $true
  $req.KeepAlive = $false
  $req.Timeout = 35000
  $req.ContentLength = $bytes.Length
  $stream = $req.GetRequestStream()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Close()
  $resp = $req.GetResponse()
  $st = $resp.StatusDescription.Trim()
  $resp.Close()
  Write-Output ("UPLOADED: {0} ({1} B) -> {2}" -f $label, $bytes.Length, $st)
}

function Get-OrCreateRandomHex([string]$filePath, [int]$numBytes) {
  if (Test-Path $filePath) {
    $val = ([System.IO.File]::ReadAllText($filePath)).Trim()
    if ($val.Length -ge ($numBytes * 2)) { return $val }
  }
  $buf = New-Object byte[] $numBytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  $hex = ($buf | ForEach-Object { $_.ToString('x2') }) -join ''
  [System.IO.File]::WriteAllText($filePath, $hex, (New-Object System.Text.UTF8Encoding($false)))
  return $hex
}

function Php-Quote([string]$s) {
  return "'" + $s.Replace('\', '\\').Replace("'", "\'") + "'"
}

# 1. Ensure /jarvis, /jarvis/private and /jarvis/private/tts_cache
Ensure-FtpDir "$remoteDir"
Ensure-FtpDir "$remoteDir/private"
Ensure-FtpDir "$remoteDir/private/tts_cache"
Ensure-FtpDir "$remoteDir/private/generated_docs"

# 2. Upload deny-all .htaccess inside /jarvis/private/ FIRST (before secrets.php!)
$privHt = "Order Deny,Allow`nDeny from all`n<IfModule mod_authz_core.c>`n  Require all denied`n</IfModule>`n"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
Upload-FtpBytes "$remoteDir/private/.htaccess" ($utf8NoBom.GetBytes($privHt)) "$remoteDir/private/.htaccess"

# 3. Upload /jarvis/api.php and /jarvis/edge_tts.php (pure PHP Neural HD TTS)
if (-not (Test-Path $apiPhpPath)) { throw "api.php mancante: $apiPhpPath" }
Upload-FtpBytes "$remoteDir/api.php" ([System.IO.File]::ReadAllBytes($apiPhpPath)) "$remoteDir/api.php"
$edgePhpPath = 'B:\ai-brain-core\jarvis-cloud\hostinger\edge_tts.php'
if (Test-Path $edgePhpPath) {
  Upload-FtpBytes "$remoteDir/edge_tts.php" ([System.IO.File]::ReadAllBytes($edgePhpPath)) "$remoteDir/edge_tts.php"
}

# 4. Generate /jarvis/private/secrets.php strictly in memory (zero echo, zero repo write!)
if (-not (Test-Path $vaultPath)) { throw "Vault segreti non trovato." }
$hmacSecret = Get-OrCreateRandomHex $hmacPath 32
$pinSalt = Get-OrCreateRandomHex $saltPath 16

$pinRaw = (& $agyNode -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('B:\\ai-brain-core\\jarvis\\jarvis_memory.db',{readOnly:true}); process.stdout.write(String(db.prepare('SELECT value FROM settings WHERE key=?').get('omni_pin')?.value||''));").Trim()
if ($pinRaw -notmatch '^\d{6}$') { throw "PIN locale non valido o mancante." }
$sha256 = [System.Security.Cryptography.SHA256]::Create()
$pinHashBytes = $sha256.ComputeHash($utf8NoBom.GetBytes("${pinRaw}:${pinSalt}"))
$ownerPinHash = ($pinHashBytes | ForEach-Object { $_.ToString('x2') }) -join ''
$pinRaw = $null

$groq = New-Object System.Collections.Generic.List[string]
$gemini = New-Object System.Collections.Generic.List[string]
$nvidia = New-Object System.Collections.Generic.List[string]
$openrouter = New-Object System.Collections.Generic.List[string]
$elevenlabs = ''
$elevenVoice = ''
$seen = New-Object System.Collections.Generic.HashSet[string]

foreach ($ln in [System.IO.File]::ReadAllLines($vaultPath)) {
  $t = $ln.Trim()
  if (-not $t -or $t.StartsWith('#')) { continue }
  $eq = $t.IndexOf('=')
  if ($eq -lt 1) { continue }
  $k = $t.Substring(0, $eq).Trim()
  $v = $t.Substring($eq + 1).Trim()
  if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
    $v = $v.Substring(1, $v.Length - 2)
  }
  if ($k -match '^GROQ' -and $v.StartsWith('gsk_') -and $v.Length -ge 24 -and $seen.Add($v)) {
    $groq.Add($v)
  } elseif ($k -match '^GEMINI.*KEY' -and ($v.StartsWith('AIza') -or $v.StartsWith('AQ.')) -and $v.Length -ge 24 -and $seen.Add($v) -and $gemini.Count -lt 4) {
    $gemini.Add($v)
  } elseif ($k -match '^NVIDIA.*KEY' -and $v.StartsWith('nvapi-') -and $v.Length -ge 30 -and $seen.Add($v) -and $nvidia.Count -lt 4) {
    $nvidia.Add($v)
  } elseif ($k -match '^OPENROUTER.*KEY' -and $v.StartsWith('sk-or-') -and $v.Length -ge 24 -and $seen.Add($v) -and $openrouter.Count -lt 4) {
    $openrouter.Add($v)
  } elseif ($k -match '^ELEVENLABS.*KEY$' -and $v.Length -ge 20) {
    $elevenlabs = $v
  } elseif ($k -eq 'ELEVENLABS_VOICE_ID' -and $v.Length -ge 10) {
    $elevenVoice = $v
  }
}

$fmtArr = {
  param($list)
  if ($list.Count -eq 0) { return '[]' }
  return '[' + (($list | ForEach-Object { Php-Quote $_ }) -join ',') + ']'
}

$secretsPhp = "<?php`nreturn [`n"
$secretsPhp += "  'hmac_secret' => " + (Php-Quote $hmacSecret) + ",`n"
$secretsPhp += "  'pin_salt' => " + (Php-Quote $pinSalt) + ",`n"
$secretsPhp += "  'owner_pin_hash' => " + (Php-Quote $ownerPinHash) + ",`n"
$secretsPhp += "  'groq' => " + (& $fmtArr $groq) + ",`n"
$secretsPhp += "  'gemini' => " + (& $fmtArr $gemini) + ",`n"
$secretsPhp += "  'nvidia' => " + (& $fmtArr $nvidia) + ",`n"
$secretsPhp += "  'openrouter' => " + (& $fmtArr $openrouter) + ",`n"
if ($elevenlabs -ne '') {
  $secretsPhp += "  'elevenlabs' => " + (Php-Quote $elevenlabs) + ",`n"
  if ($elevenVoice -ne '') { $secretsPhp += "  'elevenlabs_voice_id' => " + (Php-Quote $elevenVoice) + ",`n" }
}
$secretsPhp += "];`n"

Upload-FtpBytes "$remoteDir/private/secrets.php" ($utf8NoBom.GetBytes($secretsPhp)) "$remoteDir/private/secrets.php [IN-MEMORY]"
Write-Output ("SECRETS_COUNTS: groq={0} gemini={1} nvidia={2} openrouter={3}" -f $groq.Count, $gemini.Count, $nvidia.Count, $openrouter.Count)
$secretsPhp = $null; $groq.Clear(); $gemini.Clear(); $nvidia.Clear(); $openrouter.Clear()

# 5. Upload all static PWA assets + .htaccess + APKs inside /jarvis/
$files = @('.htaccess', 'index.html', 'telefono.html', 'pocket.html', 'ncm.html', 'console.html', 'neuralog_avatar.jpg', 'neuralog_core3d.js', 'neuralog_device_bridge.js', 'neuralog_voice_engine.js', 'neuralog-os-agent.mjs', 'styles.css', 'app.js', 'config.js', 'globo.js', 'globo_dati.json', 'suoni.js', 'casa3d.js', 'personale.js', 'manifest.json', 'sw.js', 'icon-jarvis.svg', 'icon-192.png', 'icon-512.png')
foreach ($apk in @('NEURALOG-Assistant.apk', 'NEURALOG-v28.apk', 'NEURALOG-v29-SAFE.apk')) {
  if (Test-Path (Join-Path $localDir $apk)) { $files += $apk }
}

$uploaded = 0
foreach ($f in $files) {
  $localPath = Join-Path $localDir $f
  if (-not (Test-Path $localPath)) { throw "File mancante: $localPath" }
  Upload-FtpBytes "$remoteDir/$f" ([System.IO.File]::ReadAllBytes($localPath)) "$remoteDir/$f"
  $uploaded++
}

Write-Output ("DONE_HOSTINGER_SOVEREIGN_UPLOAD: {0}/{1} static + api.php + private/secrets.php" -f $uploaded, $files.Count)

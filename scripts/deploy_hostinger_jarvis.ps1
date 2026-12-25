<#
  Deploy isolato JARVIS OMEGA Cloud PWA su Hostinger:
  https://mircopregnolato.it/jarvis/
  SICUREZZA:
  - Tocca ESCLUSIVAMENTE la sottocartella remota /jarvis/
  - NON legge, NON modifica, NON cancella alcun file fuori da /jarvis/
  - Credenziali caricate in memoria da ftp-credentials.local.ps1 (ZERO stampa!)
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
$files = @('.htaccess', 'index.html', 'telefono.html', 'pocket.html', 'ncm.html', 'console.html', 'neuralog_core3d.js', 'neuralog_device_bridge.js', 'neuralog_voice_engine.js', 'neuralog-os-agent.mjs', 'styles.css', 'app.js', 'config.js', 'globo.js', 'globo_dati.json', 'suoni.js', 'casa3d.js', 'personale.js', 'manifest.json', 'sw.js', 'icon-jarvis.svg', 'icon-192.png', 'icon-512.png')
if (Test-Path (Join-Path $localDir 'NEURALOG-Assistant.apk')) {
  $files += 'NEURALOG-Assistant.apk'
}
if (Test-Path (Join-Path $localDir 'NEURALOG-v28.apk')) {
  $files += 'NEURALOG-v28.apk'
}
if (Test-Path (Join-Path $localDir 'NEURALOG-v29-SAFE.apk')) {
  $files += 'NEURALOG-v29-SAFE.apk'
}

$cred = New-Object System.Net.NetworkCredential($ftpUser, $ftpPass)

# 1. Create /jarvis directory if missing
try {
  $mkReq = [System.Net.FtpWebRequest]::Create("ftp://$ftpHost$remoteDir")
  $mkReq.Method = [System.Net.WebRequestMethods+Ftp]::MakeDirectory
  $mkReq.Credentials = $cred
  $mkReq.UsePassive = $true
  $mkReq.UseBinary = $true
  $mkReq.KeepAlive = $false
  $mkReq.Timeout = 20000
  $mkResp = $mkReq.GetResponse()
  $mkResp.Close()
  Write-Output "DIR_CREATED: $remoteDir"
} catch [System.Net.WebException] {
  $code = $null
  if ($_.Exception.Response) {
    $code = $_.Exception.Response.StatusCode
    $_.Exception.Response.Close()
  }
  Write-Output "DIR_CHECK: already exists or skipped ($code)"
}

# 2. Upload ONLY the 7 static PWA files inside /jarvis/
$uploaded = 0
foreach ($f in $files) {
  $localPath = Join-Path $localDir $f
  if (-not (Test-Path $localPath)) { throw "File mancante: $localPath" }
  $bytes = [System.IO.File]::ReadAllBytes($localPath)
  $req = [System.Net.FtpWebRequest]::Create("ftp://$ftpHost$remoteDir/$f")
  $req.Method = [System.Net.WebRequestMethods+Ftp]::UploadFile
  $req.Credentials = $cred
  $req.UsePassive = $true
  $req.UseBinary = $true
  $req.KeepAlive = $false
  $req.Timeout = 30000
  $req.ContentLength = $bytes.Length
  $stream = $req.GetRequestStream()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Close()
  $resp = $req.GetResponse()
  $st = $resp.StatusDescription.Trim()
  $resp.Close()
  $uploaded++
  Write-Output ("UPLOADED: {0}/{1} ({2} B) -> {3}" -f $remoteDir, $f, $bytes.Length, $st)
}

Write-Output ("DONE_HOSTINGER_UPLOAD: {0}/{1} files" -f $uploaded, $files.Count)

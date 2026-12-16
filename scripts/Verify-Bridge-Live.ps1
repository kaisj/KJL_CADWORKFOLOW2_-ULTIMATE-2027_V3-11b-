<#
.SYNOPSIS
  Verification REELLE (zero mock) du plugin KJLAutomationStudioBridge (id: kjl-automation-studio-bridge) :
   1. Tests d'integration C# TCP/HTTP (KJLAutomationStudioBridge.Tests via dotnet run)
   2. Sondes HTTP/1.1 reelles contre http://127.0.0.1:<Port> (anti-confusion appId/service, nonce, PID, simulated=false, selftest, pipeline, 400/401/404)
   3. Verification optionnelle accoreconsole.exe (NETLOAD + KJLASTUDIO_SELFTEST) sur une vraie DLL compilee.
  Retourne 0 si tous les tests requis passent, 3 sinon.
#>
[CmdletBinding()]
param(
  [int]$Port = 5280,
  [string]$ExpectedAppId = 'kjl-automation-studio-bridge',
  [string]$ExpectedService = 'KJLAutomationStudioBridge',
  [string]$AuthHeader = 'X-KJL-Studio-Token',
  [string]$AuthToken = '',
  [switch]$RequireToken,
  [switch]$RunCSharpTests,
  [string]$DllPath = '',
  [string]$AcCoreConsole = '',
  [string]$JsonReport = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$checks = @()

function Add-Check([string]$Id, [string]$Name, [string]$Status, [string]$Detail, [double]$Ms = 0) {
  $script:checks += @{ id=$Id; name=$Name; status=$Status; detail=$Detail; elapsedMs=[math]::Round($Ms, 1) }
  $col = if ($Status -eq 'pass') { 'Green' } elseif ($Status -eq 'warn') { 'Yellow' } else { 'Red' }
  Write-Host ("[{0}] {1} — {2} ({3} ms)" -f $Id, $Status.ToUpper(), "$Name : $Detail", [math]::Round($Ms, 1)) -ForegroundColor $col
}

function Invoke-RawHttp([string]$Method, [string]$Path, [string]$Body = $null, [hashtable]$Headers = @{}) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $url = "http://127.0.0.1:$Port$Path"
  try {
    $req = [System.Net.HttpWebRequest]::Create($url)
    $req.Method = $Method
    $req.Timeout = 6000
    $req.ReadWriteTimeout = 6000
    foreach ($k in $Headers.Keys) { $req.Headers[$k] = [string]$Headers[$k] }
    if ($null -ne $Body) {
      $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
      $req.ContentType = 'application/json'
      $req.ContentLength = $bytes.Length
      $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
    }
    $resp = [System.Net.HttpWebResponse]$req.GetResponse()
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $txt = $sr.ReadToEnd(); $sr.Close(); $code = [int]$resp.StatusCode; $resp.Close()
    return @{ Status=$code; Body=$txt; Ms=$sw.Elapsed.TotalMilliseconds; Err=$null }
  } catch [System.Net.WebException] {
    if ($_.Exception.Response) {
      $resp = [System.Net.HttpWebResponse]$_.Exception.Response
      $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      $txt = $sr.ReadToEnd(); $sr.Close(); $code = [int]$resp.StatusCode; $resp.Close()
      return @{ Status=$code; Body=$txt; Ms=$sw.Elapsed.TotalMilliseconds; Err=$null }
    }
    return @{ Status=0; Body=''; Ms=$sw.Elapsed.TotalMilliseconds; Err=$_.Exception.Message }
  }
}

# 1. Tests C# d'integration TCP/HTTP (optionnel)
if ($RunCSharpTests) {
  $testProj = Join-Path $RepoRoot 'autocad_plugin\KJLAutomationStudioBridge.Tests\KJLAutomationStudioBridge.Tests.csproj'
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
  if (-not $dotnet) {
    Add-Check 'CS01' 'KJLAutomationStudioBridge.Tests (dotnet run)' 'fail' 'dotnet CLI introuvable' $sw.Elapsed.TotalMilliseconds
  } else {
    $out = & dotnet run --project $testProj -c Release --nologo 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) {
      $last = ($out.Trim() -split "`n")[-1].Trim()
      Add-Check 'CS01' 'KJLAutomationStudioBridge.Tests (TCP/HTTP reel)' 'pass' $last $sw.Elapsed.TotalMilliseconds
    } else {
      Add-Check 'CS01' 'KJLAutomationStudioBridge.Tests (TCP/HTTP reel)' 'fail' ($out.Trim()) $sw.Elapsed.TotalMilliseconds
    }
  }
}

# 2. Sondes HTTP reelles sur 127.0.0.1:$Port
$hdr = @{}
if ($AuthToken) { $hdr[$AuthHeader] = $AuthToken }

$h = Invoke-RawHttp 'GET' '/health'
if ($h.Status -eq 200) {
  $hj = $h.Body | ConvertFrom-Json
  $isSim = ($hj.PSObject.Properties.Name -contains 'simulated') -and ($hj.simulated -eq $true)
  $badService = ($ExpectedService -and $hj.service -ne $ExpectedService)
  $badAppId = ($ExpectedAppId -and ($hj.PSObject.Properties.Name -contains 'appId') -and $hj.appId -ne $ExpectedAppId)
  if ($isSim -or $hj.host -ne '127.0.0.1' -or [int]$hj.pid -le 0) {
    Add-Check 'L01' 'GET /health (anti-mock)' 'fail' 'Reponse simulee ou non-loopback rejetee' $h.Ms
  } elseif ($badService -or $badAppId) {
    Add-Check 'L01' 'GET /health (identite unique)' 'fail' "Autre plugin detecte sur :$Port : service=$($hj.service) appId=$($hj.appId) (attendu $ExpectedService / $ExpectedAppId)" $h.Ms
  } else {
    Add-Check 'L01' 'GET /health (anti-mock & identite)' 'pass' "$($hj.service) v$($hj.version) id=$($hj.appId) PID=$($hj.pid) $($hj.target)" $h.Ms
  }
} else {
  Add-Check 'L01' 'GET /health (anti-mock & identite)' 'fail' "Injoignable sur 127.0.0.1:$Port ($($h.Err))" $h.Ms
}

if ($h.Status -eq 200 -and $checks[-1].status -eq 'pass') {
  $nonce = [Guid]::NewGuid().ToString('N')
  $p = Invoke-RawHttp 'GET' "/api/v1/ping?nonce=$nonce"
  $pj = if ($p.Status -eq 200) { $p.Body | ConvertFrom-Json } else { $null }
  Add-Check 'L02' 'GET /api/v1/ping (nonce)' $(if($pj -and $pj.nonce -eq $nonce){'pass'}else{'fail'}) $(if($pj -and $pj.nonce -eq $nonce){"Echo nonce OK ($($nonce.Substring(0,8)))"}else{"HTTP $($p.Status)"}) $p.Ms

  $c = Invoke-RawHttp 'GET' '/api/v1/capabilities' $null $hdr
  $cj = if ($c.Status -eq 200) { $c.Body | ConvertFrom-Json } else { $null }
  Add-Check 'L03' 'GET /api/v1/capabilities' $(if($cj -and $cj.supportsAtomicPipeline){'pass'}else{'fail'}) $(if($cj){"Contrat v$($cj.contractVersion) · $($cj.endpoints.Count) endpoints"}else{"HTTP $($c.Status)"}) $c.Ms

  $st = Invoke-RawHttp 'POST' '/api/v1/selftest' '{}' $hdr
  $stj = if ($st.Status -eq 200) { $st.Body | ConvertFrom-Json } else { $null }
  Add-Check 'L04' 'POST /api/v1/selftest (Lock+Tx+Rollback)' $(if($stj -and $stj.passed){'pass'}else{'fail'}) $(if($stj){"$($stj.checks.Count) checks, passed=$($stj.passed)"}else{"HTTP $($st.Status) $($st.Body)"}) $st.Ms

  $pipeBody = '{"name":"verify-dryrun","simulation":true,"atomic":true,"steps":[{"id":"s1","op":"select","params":{"limit":5}},{"id":"s2","op":"guard","params":{"min":0}},{"id":"s3","op":"snapshot","params":{"tag":"ok"}}]}'
  $pp = Invoke-RawHttp 'POST' '/api/v1/pipeline/execute' $pipeBody $hdr
  $ppj = if ($pp.Status -eq 200) { $pp.Body | ConvertFrom-Json } else { $null }
  Add-Check 'L05' 'POST /api/v1/pipeline/execute (dry-run)' $(if($ppj -and $ppj.ok -and -not $ppj.committed){'pass'}else{'fail'}) $(if($ppj){"ok=$($ppj.ok) committed=$($ppj.committed) steps=$($ppj.steps.Count)"}else{"HTTP $($pp.Status) $($pp.Body)"}) $pp.Ms

  $b400 = Invoke-RawHttp 'POST' '/api/v1/selection/query' '{bad' $hdr
  Add-Check 'L06' 'Erreur HTTP 400 (JSON invalide)' $(if($b400.Status -eq 400){'pass'}else{'fail'}) "HTTP $($b400.Status)" $b400.Ms

  $b404 = Invoke-RawHttp 'GET' '/api/v1/unknown-probe' $null $hdr
  Add-Check 'L07' 'Erreur HTTP 404 (route inconnue)' $(if($b404.Status -eq 404){'pass'}else{'fail'}) "HTTP $($b404.Status)" $b404.Ms

  if ($RequireToken) {
    $badHdr = @{}
    $badHdr[$AuthHeader] = 'invalid_probe_token'
    $b401 = Invoke-RawHttp 'GET' '/api/v1/layers' $null $badHdr
    Add-Check 'L08' "Securite HTTP 401 ($AuthHeader invalide)" $(if($b401.Status -eq 401){'pass'}else{'fail'}) "HTTP $($b401.Status)" $b401.Ms
  }
}

# 3. Smoke test reel accoreconsole.exe si fourni
if ($DllPath -and (Test-Path $DllPath) -and $AcCoreConsole -and (Test-Path $AcCoreConsole)) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $tpl = Get-Content (Join-Path $RepoRoot 'autocad_plugin\KJLAutomationStudioBridge\Tests\selftest.scr') -Raw
  $tmpScr = Join-Path $env:TEMP "kjl_autostudio_selftest_$([Guid]::NewGuid().ToString('N')).scr"
  ($tpl -replace '\{\{DLL_PATH\}\}', ($DllPath -replace '\\','/')) | Set-Content -Path $tmpScr -Encoding ASCII
  try {
    $acOut = & $AcCoreConsole /s $tmpScr 2>&1 | Out-String
    $ok = $acOut -match '\[KJL-AUTOSTUDIO\]\[SELFTEST\]\s+PASS'
    Add-Check 'AC01' 'accoreconsole.exe NETLOAD + KJLASTUDIO_SELFTEST' $(if($ok){'pass'}else{'fail'}) $(if($ok){'PASS confirme dans le vrai noyau AutoCAD'}else{'SELFTEST PASS absent de la sortie'}) $sw.Elapsed.TotalMilliseconds
  } finally {
    Remove-Item $tmpScr -Force -ErrorAction SilentlyContinue
  }
}

$fails = @($checks | Where-Object { $_.status -eq 'fail' })
$report = @{ ok = ($fails.Count -eq 0); failed = $fails.Count; total = $checks.Count; checks = $checks; timestampUtc = (Get-Date).ToUniversalTime().ToString('o') }
if ($JsonReport) { ($report | ConvertTo-Json -Depth 6) | Set-Content -Path $JsonReport -Encoding UTF8 }
if ($fails.Count -gt 0) { exit 3 }
exit 0

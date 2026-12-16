<#
.SYNOPSIS
  KJL AutoCAD Automation Studio — Pipeline Build -> Verify (10 Gates + anti-conflit) -> Atomic Deploy
  Compile, verifie strictement et deploie KJLAutomationStudioBridge.bundle (AutoCAD 2015 a 2027)
  dans %APPDATA%\Autodesk\ApplicationPlugins (ou %PROGRAMDATA% / chemin personnalise).

.DESCRIPTION
  Aucun fichier dans ApplicationPlugins n'est modifie tant que 100% des gates bloquantes
  (G01..G10) ne sont pas validees. Le deploiement utilise un dossier de staging sur le
  meme volume NTFS, une sauvegarde horodatee, un swap atomique, une verification SHA-256
  post-deploiement et un rollback automatique en cas d'echec.

.EXAMPLE
  .\Build-Verify-Deploy-Bridge.ps1 -Targets 2015,2017,2018,2019,2021,2025,2027 -Strategy Family
.EXAMPLE
  .\Build-Verify-Deploy-Bridge.ps1 -Targets 2024,2025,2026,2027 -VerifyOnly
.EXAMPLE
  .\Build-Verify-Deploy-Bridge.ps1 -Rollback
#>
[CmdletBinding()]
param(
  [string[]]$Targets = @('2015,2016,2017,2018,2019,2020,2021,2022,2023,2024,2025,2026,2027'),
  [ValidateSet('Family','PerYear')]
  [string]$Strategy = 'Family',
  [ValidateSet('Hybrid','NuGet','Local')]
  [string]$SdkMode = 'Hybrid',
  [ValidateSet('Release','Debug')]
  [string]$Configuration = 'Release',
  [ValidateSet('User','AllUsers','ProgramFiles','Custom')]
  [string]$Scope = 'User',
  [string]$CustomPluginsDir = '',
  [string]$BundleName = 'KJLAutomationStudioBridge',
  [string]$AppId = 'kjl-automation-studio-bridge',
  [string]$CommandGroup = 'KJLAUTOSTUDIO',
  [string]$CommandPrefix = 'KJLASTUDIO_',
  [string]$AuthHeader = 'X-KJL-Studio-Token',
  [string]$ProductCode = '{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}',
  [string]$UpgradeCode = '{EDA3241E-EF22-4A2B-996F-1B42084C0171}',
  [string]$AppVersion = '3.0.0',
  [int]$Port = 5280,
  [string]$AllowedOrigins = 'http://localhost:5173,http://127.0.0.1:5173',
  [string]$AuthToken = '',
  [switch]$RequireToken,
  [switch]$VerifyOnly,
  [switch]$SkipLivePing,
  [switch]$Rollback,
  [string]$BackupName = '',
  [switch]$Uninstall,
  [switch]$InspectEnv,
  [string]$CertThumbprint = '',
  [string]$JsonReport = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$IsBuildPipeline = -not ($Rollback -or $Uninstall -or $InspectEnv)
if ($IsBuildPipeline) {
  if (-not $RequireToken) { throw 'Authentification obligatoire : utilisez -RequireToken avec -AuthToken (16 caracteres minimum).' }
  if ([string]::IsNullOrWhiteSpace($AuthToken) -or $AuthToken.Length -lt 16 -or $AuthToken.Length -gt 512) {
    throw 'AuthToken invalide : 16 a 512 caracteres requis. Utilisez npm run deploy:plugin pour generer un jeton local fort.'
  }
}
$AllowedOriginList = @($AllowedOrigins -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($IsBuildPipeline -and $AllowedOriginList.Count -eq 0) { throw 'AllowedOrigins ne peut pas etre vide.' }

$RepoRoot   = Split-Path -Parent $PSScriptRoot
$ProjDir    = Join-Path $RepoRoot 'autocad_plugin\KJLAutomationStudioBridge'
$Csproj     = Join-Path $ProjDir 'KJLAutomationStudioBridge.csproj'
$BackupRoot = Join-Path $env:LOCALAPPDATA "KJLAutomationStudio\Backups\$BundleName"

$Matrix = @(
  @{ Year=2015; Series='R20.0'; Family='R20'; Folder='R20_net45'; Tfm='net45';           Clr='.NETFramework,Version=v4.5';  Rep=2015 }
  @{ Year=2016; Series='R20.1'; Family='R20'; Folder='R20_net45'; Tfm='net45';           Clr='.NETFramework,Version=v4.5';  Rep=2015 }
  @{ Year=2017; Series='R21.0'; Family='R21'; Folder='R21_net46'; Tfm='net46';           Clr='.NETFramework,Version=v4.6';  Rep=2017 }
  @{ Year=2018; Series='R22.0'; Family='R22'; Folder='R22_net46'; Tfm='net46';           Clr='.NETFramework,Version=v4.6';  Rep=2018 }
  @{ Year=2019; Series='R23.0'; Family='R23'; Folder='R23_net47'; Tfm='net47';           Clr='.NETFramework,Version=v4.7';  Rep=2019 }
  @{ Year=2020; Series='R23.1'; Family='R23'; Folder='R23_net47'; Tfm='net47';           Clr='.NETFramework,Version=v4.7';  Rep=2019 }
  @{ Year=2021; Series='R24.0'; Family='R24'; Folder='R24_net48'; Tfm='net48';           Clr='.NETFramework,Version=v4.8';  Rep=2021 }
  @{ Year=2022; Series='R24.1'; Family='R24'; Folder='R24_net48'; Tfm='net48';           Clr='.NETFramework,Version=v4.8';  Rep=2021 }
  @{ Year=2023; Series='R24.2'; Family='R24'; Folder='R24_net48'; Tfm='net48';           Clr='.NETFramework,Version=v4.8';  Rep=2021 }
  @{ Year=2024; Series='R24.3'; Family='R24'; Folder='R24_net48'; Tfm='net48';           Clr='.NETFramework,Version=v4.8';  Rep=2021 }
  @{ Year=2025; Series='R25.0'; Family='R25'; Folder='R25_net8';  Tfm='net8.0-windows';  Clr='.NETCoreApp,Version=v8.0';    Rep=2025 }
  @{ Year=2026; Series='R25.1'; Family='R25'; Folder='R25_net8';  Tfm='net8.0-windows';  Clr='.NETCoreApp,Version=v8.0';    Rep=2025 }
  @{ Year=2027; Series='R26.0'; Family='R26'; Folder='R26_net10'; Tfm='net10.0-windows'; Clr='.NETCoreApp,Version=v10.0';   Rep=2027 }
)

function Get-PluginsRoot {
  switch ($Scope) {
    'User'         { return Join-Path $env:APPDATA 'Autodesk\ApplicationPlugins' }
    'AllUsers'     { return Join-Path $env:ProgramData 'Autodesk\ApplicationPlugins' }
    'ProgramFiles' { return Join-Path $env:ProgramFiles 'Autodesk\ApplicationPlugins' }
    'Custom'       {
      if ([string]::IsNullOrWhiteSpace($CustomPluginsDir)) { throw 'CustomPluginsDir requis quand Scope=Custom.' }
      return $CustomPluginsDir
    }
  }
}

function Test-FileLocked([string]$Path) {
  if (-not (Test-Path $Path)) { return $false }
  try {
    $fs = [System.IO.File]::Open($Path, 'Open', 'ReadWrite', 'None')
    $fs.Close()
    return $false
  } catch { return $true }
}

function Get-PeMachineAndClr([string]$DllPath) {
  $bytes = [System.IO.File]::ReadAllBytes($DllPath)
  if ($bytes.Length -lt 64 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) {
    return @{ Valid=$false; Machine='N/A'; Ascii=''; Reason='Signature MZ absente' }
  }
  $peOffset = [BitConverter]::ToInt32($bytes, 0x3C)
  if ($peOffset + 24 -ge $bytes.Length) { return @{ Valid=$false; Machine='N/A'; Ascii=''; Reason='Offset PE invalide' } }
  $sig = [System.Text.Encoding]::ASCII.GetString($bytes, $peOffset, 4)
  if ($sig -ne "PE`0`0") { return @{ Valid=$false; Machine='N/A'; Ascii=''; Reason='Signature PE absente' } }
  $machine = [BitConverter]::ToUInt16($bytes, $peOffset + 4)
  $magic   = [BitConverter]::ToUInt16($bytes, $peOffset + 24)
  # 0x8664 = AMD64 (x64), 0x020B = PE32+
  $clrRvaOffset = if ($magic -eq 0x020B) { $peOffset + 24 + 224 } else { $peOffset + 24 + 208 }
  $clrRva = [BitConverter]::ToUInt32($bytes, $clrRvaOffset)
  $ascii  = [System.Text.Encoding]::ASCII.GetString($bytes)
  return @{
    Valid   = ($machine -eq 0x8664 -and $magic -eq 0x020B -and $clrRva -gt 0)
    Machine = ('0x{0:X4}' -f $machine)
    IsPe32Plus = ($magic -eq 0x020B)
    HasClr  = ($clrRva -gt 0)
    Ascii   = $ascii
  }
}

function Get-InstalledAutoCad {
  $found = @()
  foreach ($m in $Matrix) {
    $regPath = "HKLM:\SOFTWARE\Autodesk\AutoCAD\$($m.Series)"
    $dir = "C:\Program Files\Autodesk\AutoCAD $($m.Year)"
    $installed = (Test-Path $regPath) -or (Test-Path (Join-Path $dir 'acad.exe'))
    $found += @{
      year = $m.Year; series = $m.Series; tfm = $m.Tfm
      installed = $installed; path = $dir
      hasSdkDlls = (Test-Path (Join-Path $dir 'acdbmgd.dll'))
    }
  }
  return $found
}

function Write-Step([string]$Tag, [string]$Msg, [string]$Color = 'Cyan') {
  Write-Host ("[{0}] {1}" -f $Tag, $Msg) -ForegroundColor $Color
}

$PluginsRoot = Get-PluginsRoot
$TargetBundle = Join-Path $PluginsRoot "$BundleName.bundle"

if ($InspectEnv) {
  $dotnetCmd = Get-Command dotnet -ErrorAction SilentlyContinue
  $sdks = if ($dotnetCmd) { @(& dotnet --list-sdks 2>$null) } else { @() }
  $acadProcs = @(Get-Process -Name 'acad' -ErrorAction SilentlyContinue | ForEach-Object { @{ pid=$_.Id; title=$_.MainWindowTitle } })
  $backups = if (Test-Path $BackupRoot) { @(Get-ChildItem $BackupRoot -Directory | Sort-Object Name -Descending | ForEach-Object { $_.Name }) } else { @() }
  @{
    ok = $true
    pluginsRoot = $PluginsRoot
    targetBundle = $TargetBundle
    bundleExists = (Test-Path $TargetBundle)
    dotnetAvailable = [bool]$dotnetCmd
    dotnetSdks = $sdks
    acadRunning = $acadProcs
    installedAutoCad = (Get-InstalledAutoCad)
    backups = $backups
  } | ConvertTo-Json -Depth 6
  exit 0
}

if ($Rollback) {
  if (-not (Test-Path $BackupRoot)) { throw "Aucune sauvegarde trouvee dans $BackupRoot" }
  $chosen = if ($BackupName) { Join-Path $BackupRoot $BackupName } else {
    (Get-ChildItem $BackupRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
  }
  if (-not $chosen -or -not (Test-Path $chosen)) { throw "Sauvegarde introuvable : $chosen" }
  $locked = @(Get-ChildItem $TargetBundle -Recurse -Filter '*.dll' -ErrorAction SilentlyContinue | Where-Object { Test-FileLocked $_.FullName })
  if ($locked.Count -gt 0) { throw "Rollback bloque : DLL verrouillee par acad.exe ($($locked[0].FullName)). Fermez AutoCAD." }
  $tmpOld = "$TargetBundle.rollback_tmp_$([DateTime]::UtcNow.ToString('yyyyMMddHHmmss'))"
  if (Test-Path $TargetBundle) { Move-Item $TargetBundle $tmpOld }
  Copy-Item $chosen $TargetBundle -Recurse -Force
  if (Test-Path $tmpOld) { Remove-Item $tmpOld -Recurse -Force }
  Write-Step 'ROLLBACK' "Restaure depuis $chosen -> $TargetBundle" 'Green'
  exit 0
}

if ($Uninstall) {
  if (-not (Test-Path $TargetBundle)) { Write-Step 'UNINSTALL' 'Aucun bundle installe.' 'Yellow'; exit 0 }
  $locked = @(Get-ChildItem $TargetBundle -Recurse -Filter '*.dll' | Where-Object { Test-FileLocked $_.FullName })
  if ($locked.Count -gt 0) { throw "Desinstallation bloquee : fermez AutoCAD ($($locked[0].Name) verrouille)." }
  New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
  $bk = Join-Path $BackupRoot "$BundleName.bundle_uninstall_$([DateTime]::UtcNow.ToString('yyyyMMdd_HHmmss'))"
  Move-Item $TargetBundle $bk
  Write-Step 'UNINSTALL' "Bundle retire et sauvegarde dans $bk" 'Green'
  exit 0
}

# 1. Resolution des unites de compilation (compatible PowerShell 5.1 et 7+, -File et appel direct)
$TargetYears = @(($Targets -join ',') -split '[,\s;]+' | Where-Object { $_ -match '^\d{4}$' } | ForEach-Object { [int]$_ } | Select-Object -Unique)
$selected = @($Matrix | Where-Object { $TargetYears -contains $_.Year } | Sort-Object { $_.Year })
if ($selected.Count -eq 0) { throw 'Aucune version AutoCAD valide selectionnee (2015..2027).' }

$units = @()
if ($Strategy -eq 'Family') {
  foreach ($grp in ($selected | Group-Object { $_.Family })) {
    $items = @($grp.Group | Sort-Object { $_.Year })
    $first = $items[0]; $last = $items[-1]
    $units += @{
      Id = $first.Folder; BuildYear = $first.Year; Folder = $first.Folder
      SeriesMin = $first.Series; SeriesMax = $last.Series
      Tfm = $first.Tfm; Clr = $first.Clr
      Years = @($items | ForEach-Object { $_.Year })
    }
  }
} else {
  foreach ($m in $selected) {
    $units += @{
      Id = "ACAD$($m.Year)"; BuildYear = $m.Year; Folder = "$($m.Year)_$($m.Tfm -replace '-windows','')"
      SeriesMin = $m.Series; SeriesMax = $m.Series
      Tfm = $m.Tfm; Clr = $m.Clr; Years = @($m.Year)
    }
  }
}

$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd_HHmmss')
$StageParent = Join-Path $RepoRoot ".staging"
$StageBundle = Join-Path $StageParent "$BundleName.bundle"
if (Test-Path $StageBundle) { Remove-Item $StageBundle -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $StageBundle 'Contents\Win64') | Out-Null

# 2. Compilation multi-cibles
$gates = @()
function Add-Gate([string]$Id, [string]$Name, [bool]$Blocking, [string]$Status, [string]$Detail) {
  $script:gates += @{ id=$Id; name=$Name; blocking=$Blocking; status=$Status; detail=$Detail }
  $col = if ($Status -eq 'pass') { 'Green' } elseif ($Status -eq 'warn') { 'Yellow' } else { 'Red' }
  Write-Step "GATE $Id" "$($Status.ToUpper()) — $Name : $Detail" $col
}

$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $dotnet) { throw "dotnet CLI introuvable. Installez le SDK .NET (8.0 / 10.0) avant de compiler." }

function ConvertTo-NativeQuotedArg([string]$Value) {
  # Windows PowerShell 5.1 ne protege pas toujours les espaces lors d'un appel natif.
  return '"' + $Value + '"'
}

$buildErrors = @()
# Nettoie les artefacts generes par d'autres annees/configurations (attributs CS0579 en double).
$objRoot = Join-Path $ProjDir 'obj'
if (Test-Path $objRoot) { Remove-Item $objRoot -Recurse -Force }
foreach ($u in $units) {
  $outDir = Join-Path $StageBundle "Contents\Win64\$($u.Folder)"
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  Write-Step 'BUILD' "AutoCAD $($u.BuildYear) [$($u.SeriesMin)..$($u.SeriesMax)] ($($u.Tfm)) -> $($u.Folder)"
  # Barre oblique finale requise par MSBuild ; '/' evite aussi d'echapper le guillemet final sous PS5.1.
  $objDir = (Join-Path $ProjDir "obj\$($u.BuildYear)") + '/'
  $quotedCsproj = ConvertTo-NativeQuotedArg $Csproj
  $quotedObjDir = ConvertTo-NativeQuotedArg $objDir
  $quotedOutDir = ConvertTo-NativeQuotedArg $outDir
  $dotnetArgs = @(
    'build', $quotedCsproj, '-c', $Configuration,
    "-p:AcadYear=$($u.BuildYear)",
    "-p:SdkMode=$SdkMode",
    "-p:Version=$AppVersion",
    "-p:AssemblyName=$BundleName",
    "-p:BaseIntermediateOutputPath=$quotedObjDir",
    "-p:CustomOutDir=$quotedOutDir",
    '--nologo'
  )
  & dotnet @dotnetArgs
  if ($LASTEXITCODE -ne 0) {
    $buildErrors += "Echec compilation $($u.Id) (code $LASTEXITCODE)"
  }
}

# 3. Generation bridge.config.json + PackageContents.xml (identite unique propre a l'appli)
$cfgObj = @{
  host = '127.0.0.1'; port = $Port; autoStart = $true
  appId = $AppId; bundleName = $BundleName; productCode = $ProductCode
  commandPrefix = $CommandPrefix; authHeader = $AuthHeader
  requireToken = $true; authToken = $AuthToken
  allowedOrigins = $AllowedOriginList
  requestTimeoutMs = 15000; maxPayloadBytes = 10485760
}
$cfgPath = Join-Path $StageBundle 'Contents\bridge.config.json'
($cfgObj | ConvertTo-Json -Depth 4) | Set-Content -Path $cfgPath -Encoding UTF8

$cmdList = @("${CommandPrefix}START","${CommandPrefix}STOP","${CommandPrefix}RESTART","${CommandPrefix}STATUS","${CommandPrefix}SELFTEST")
$compXml = New-Object System.Text.StringBuilder
foreach ($u in $units) {
  $commandXml = New-Object System.Text.StringBuilder
  foreach ($cmd in $cmdList) {
    $commandLine = '        <Command Global="__COMMAND__" Local="__COMMAND__" />'.Replace('__COMMAND__', $cmd)
    [void]$commandXml.AppendLine($commandLine)
  }
  $unitXml = @'
  <Components Description="__BUNDLE_NAME__ __UNIT_ID__ (__UNIT_TFM__)">
    <RuntimeRequirements OS="Win64" Platform="AutoCAD*" SeriesMin="__SERIES_MIN__" SeriesMax="__SERIES_MAX__" />
    <ComponentEntry AppName="__BUNDLE_NAME__" Version="__APP_VERSION__" ModuleName="./Contents/Win64/__UNIT_FOLDER__/__BUNDLE_NAME__.dll" AppDescription="KJL Automation Studio Bridge __UNIT_ID__" LoadOnAutoCADStartup="True" LoadOnCommandInvocation="True">
      <Commands GroupName="__COMMAND_GROUP__">
__COMMANDS__
      </Commands>
    </ComponentEntry>
  </Components>
'@
  $unitXml = $unitXml.Replace('__BUNDLE_NAME__', $BundleName)
  $unitXml = $unitXml.Replace('__UNIT_ID__', $u.Id)
  $unitXml = $unitXml.Replace('__UNIT_TFM__', $u.Tfm)
  $unitXml = $unitXml.Replace('__SERIES_MIN__', $u.SeriesMin)
  $unitXml = $unitXml.Replace('__SERIES_MAX__', $u.SeriesMax)
  $unitXml = $unitXml.Replace('__APP_VERSION__', $AppVersion)
  $unitXml = $unitXml.Replace('__UNIT_FOLDER__', $u.Folder)
  $unitXml = $unitXml.Replace('__COMMAND_GROUP__', $CommandGroup)
  $unitXml = $unitXml.Replace('__COMMANDS__', $commandXml.ToString().TrimEnd())
  [void]$compXml.AppendLine($unitXml)
}
$pkgXml = @'
<?xml version="1.0" encoding="utf-8"?>
<ApplicationPackage SchemaVersion="1.0" AutodeskProduct="AutoCAD" ProductType="Application" Name="__BUNDLE_NAME__" AppVersion="__APP_VERSION__" Description="KJL AutoCAD Automation Studio Bridge dedie (id: __APP_ID__, port __PORT__, 2015-2027)" Author="KJL Engineering" AppNameSpace="kjl.automation.studio.bridge" ProductCode="__PRODUCT_CODE__" UpgradeCode="__UPGRADE_CODE__" SupportedLocales="Enu|Fra">
  <CompanyDetails Name="KJL Engineering" Url="https://github.com/kaisj" Email="support@kjl-autostudio.local" />
__COMPONENTS__
</ApplicationPackage>
'@
$pkgXml = $pkgXml.Replace('__BUNDLE_NAME__', $BundleName)
$pkgXml = $pkgXml.Replace('__APP_VERSION__', $AppVersion)
$pkgXml = $pkgXml.Replace('__APP_ID__', $AppId)
$pkgXml = $pkgXml.Replace('__PORT__', [string]$Port)
$pkgXml = $pkgXml.Replace('__PRODUCT_CODE__', $ProductCode)
$pkgXml = $pkgXml.Replace('__UPGRADE_CODE__', $UpgradeCode)
$pkgXml = $pkgXml.Replace('__COMPONENTS__', $compXml.ToString().Trim())
$pkgPath = Join-Path $StageBundle 'PackageContents.xml'
[System.IO.File]::WriteAllText($pkgPath, $pkgXml, (New-Object System.Text.UTF8Encoding($false)))

# 4. Execution des 10 Gates de verification pre-deploiement
$csText = (Get-ChildItem $ProjDir -Recurse -Filter '*.cs' | ForEach-Object { Get-Content $_.FullName -Raw }) -join "`n"
$csprojText = Get-Content $Csproj -Raw

# G01 : Compilation & analyse statique
$hasBinFmt = ($csText -match '\bBinaryFormatter\b') -and ($TargetYears -contains 2027)
$implicitOk = $csprojText -match '<ImplicitUsings>\s*disable\s*</ImplicitUsings>'
if ($buildErrors.Count -eq 0 -and -not $hasBinFmt -and $implicitOk) {
  Add-Gate 'G01' 'Compilation & Analyse statique' $true 'pass' "$($units.Count) unite(s) compilee(s), 0 erreur, ImplicitUsings=disable"
} else {
  Add-Gate 'G01' 'Compilation & Analyse statique' $true 'fail' (($buildErrors + $(if($hasBinFmt){'BinaryFormatter interdit sur .NET 10'}) + $(if(-not $implicitOk){'ImplicitUsings doit etre disable'})) -join '; ')
}

# G02 : Points d'entree AutoCAD
$hasEntry = ($csText -match 'IExtensionApplication') -and ($csText -match 'ExtensionApplication\(') -and ($csText -match 'CommandClass\(') -and ($csText -match 'KJLASTUDIO_SELFTEST')
Add-Gate 'G02' 'Points d entree AutoCAD .NET' $true $(if($hasEntry){'pass'}else{'fail'}) $(if($hasEntry){'IExtensionApplication + ExtensionApplication + CommandClass + KJLASTUDIO_SELFTEST'}else{'Attribut d entree manquant'})

# G03 : Thread principal & transactions
$hasTx = ($csText -match 'LockDocument\(\)') -and ($csText -match 'StartTransaction\(\)') -and ($csText -match 'MainThreadDispatcher') -and ($csText -match '\.Handle\.Value')
Add-Gate 'G03' 'Thread-safety & Transactions DWG' $true $(if($hasTx){'pass'}else{'fail'}) $(if($hasTx){'MainThreadDispatcher + LockDocument + Transaction + Handle hex'}else{'Protection thread/transaction incomplete'})

# G04 : Zero fuite DLL Autodesk
$forbidden = @('acmgd.dll','acdbmgd.dll','accoremgd.dll','AdWindows.dll','acdbmgdbrep.dll')
$leaks = @(Get-ChildItem $StageBundle -Recurse -Filter '*.dll' | Where-Object { $forbidden -contains $_.Name })
Add-Gate 'G04' 'Isolation CopyLocal=false' $true $(if($leaks.Count -eq 0){'pass'}else{'fail'}) $(if($leaks.Count -eq 0){'Aucune DLL Autodesk copiee dans le bundle'}else{"Fuite: $(($leaks.Name) -join ', ')"})

# G05 : PE32+ x64 & TargetFrameworkAttribute
$peErrors = @()
foreach ($u in $units) {
  $dll = Join-Path $StageBundle "Contents\Win64\$($u.Folder)\$BundleName.dll"
  if (-not (Test-Path $dll)) { $peErrors += "$($u.Id): DLL absente"; continue }
  $pe = Get-PeMachineAndClr $dll
  if (-not $pe.Valid) { $peErrors += "$($u.Id): PE invalide (machine=$($pe.Machine))"; continue }
  if ($pe.Ascii -notmatch [regex]::Escape($u.Clr)) { $peErrors += "$($u.Id): TFM attendu $($u.Clr) introuvable" }
}
Add-Gate 'G05' 'PE32+ x64 & TargetFramework' $true $(if($peErrors.Count -eq 0){'pass'}else{'fail'}) $(if($peErrors.Count -eq 0){"Toutes les DLL sont PE32+ AMD64 CLR conformes"}else{$peErrors -join '; '})

# G06 : PackageContents.xml, non-chevauchement SeriesMin/Max & anti-conflit avec autres plugins installes
$xmlOk = $true; $xmlMsg = 'XML valide, identite unique, aucun conflit'
try {
  [xml]$doc = Get-Content $pkgPath -Raw
  $ranges = @()
  foreach ($c in @($doc.ApplicationPackage.Components)) {
    $rr = $c.RuntimeRequirements
    $sMin = [double]($rr.SeriesMin.TrimStart('R'))
    $sMax = [double]($rr.SeriesMax.TrimStart('R'))
    foreach ($prev in $ranges) {
      if ($sMin -le $prev.Max -and $sMax -ge $prev.Min) { throw "Chevauchement $($rr.SeriesMin)..$($rr.SeriesMax)" }
    }
    $ranges += @{ Min=$sMin; Max=$sMax }
    $mod = Join-Path $StageBundle ($c.ComponentEntry.ModuleName.TrimStart('.','/') -replace '/','\')
    if (-not (Test-Path $mod)) { throw "ModuleName introuvable : $($c.ComponentEntry.ModuleName)" }
  }
  # Scanner les autres *.bundle dans ApplicationPlugins (ne jamais les modifier, bloquer toute collision GUID/commande)
  if (Test-Path $PluginsRoot) {
    foreach ($other in @(Get-ChildItem $PluginsRoot -Directory -Filter '*.bundle' -ErrorAction SilentlyContinue)) {
      if ($other.Name -ieq "$BundleName.bundle") { continue }
      $oXmlPath = Join-Path $other.FullName 'PackageContents.xml'
      if (-not (Test-Path $oXmlPath)) { continue }
      try {
        [xml]$oDoc = Get-Content $oXmlPath -Raw
        $oApp = $oDoc.ApplicationPackage
        if ($oApp.ProductCode -and $oApp.ProductCode -ieq $ProductCode) {
          throw "Conflit ProductCode avec $($other.Name) ($ProductCode)"
        }
        if ($oApp.UpgradeCode -and $oApp.UpgradeCode -ieq $UpgradeCode) {
          throw "Conflit UpgradeCode avec $($other.Name) ($UpgradeCode)"
        }
        foreach ($oc in @($oApp.Components)) {
          foreach ($cmdNode in @($oc.ComponentEntry.Commands.Command)) {
            if ($cmdNode.Global -and ($cmdList -icontains $cmdNode.Global)) {
              throw "Conflit commande globale '$($cmdNode.Global)' deja declaree par $($other.Name)"
            }
          }
        }
      } catch {
        if ($_.Exception.Message -match '^Conflit ') { throw }
      }
    }
  }
} catch { $xmlOk = $false; $xmlMsg = $_.Exception.Message }
Add-Gate 'G06' 'PackageContents.xml & Anti-conflit' $true $(if($xmlOk){'pass'}else{'fail'}) $xmlMsg

# G07 : Securite loopback
$loopOk = ($csText -match 'IPAddress\.Loopback') -and ($csText -notmatch 'IPAddress\.Any') -and ($Port -ge 1024 -and $Port -le 65535)
Add-Gate 'G07' 'Securite reseau Loopback' $true $(if($loopOk){'pass'}else{'fail'}) $(if($loopOk){"127.0.0.1:$Port uniquement (sans urlacl admin)"}else{'Liaison non-loopback ou port invalide'})

# G08 : Unblock-File, SHA-256 & Authenticode optionnel
$hashes = @{}
Get-ChildItem $StageBundle -Recurse -File | ForEach-Object {
  Unblock-File -Path $_.FullName -ErrorAction SilentlyContinue
  if ($CertThumbprint -and $_.Extension -eq '.dll') {
    $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Thumbprint -eq $CertThumbprint } | Select-Object -First 1
    if ($cert) { Set-AuthenticodeSignature -FilePath $_.FullName -Certificate $cert | Out-Null }
  }
  $rel = $_.FullName.Substring($StageBundle.Length + 1) -replace '\\','/'
  $hashes[$rel] = (Get-FileHash -Path $_.FullName -Algorithm SHA256).Hash
}
$manifest = @{ bundle=$BundleName; appId=$AppId; productCode=$ProductCode; upgradeCode=$UpgradeCode; commandPrefix=$CommandPrefix; version=$AppVersion; builtAtUtc=(Get-Date).ToUniversalTime().ToString('o'); strategy=$Strategy; files=$hashes }
($manifest | ConvertTo-Json -Depth 5) | Set-Content -Path (Join-Path $StageBundle 'bundle.manifest.json') -Encoding UTF8
Add-Gate 'G08' 'Integrite SHA-256 & Unblock-File' $true 'pass' "$($hashes.Count) fichier(s) hashes et debloques (Zone.Identifier retire)"

# G09 : Tests d'integration TCP/HTTP REELS (KJLAutomationStudioBridge.Tests) + sonde loopback port $Port
$testProj = Join-Path $RepoRoot 'autocad_plugin\KJLAutomationStudioBridge.Tests\KJLAutomationStudioBridge.Tests.csproj'
$csTestOk = $true; $csTestMsg = ''
if (Test-Path $testProj) {
  $testTfm = if ((@(& dotnet --list-sdks 2>$null) -join ' ') -match '\b8\.') { 'net8.0' } else { 'net10.0' }
  $quotedTestProj = ConvertTo-NativeQuotedArg $testProj
  $previousErrorActionPreference = $ErrorActionPreference
  $testExitCode = 1
  try {
    $ErrorActionPreference = 'Continue'
    $tOut = & dotnet run --project $quotedTestProj -c Release "-p:TestTfm=$testTfm" --nologo 2>&1 | Out-String
    $testExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($testExitCode -ne 0) {
    $csTestOk = $false
    $failLines = @($tOut.Trim() -split "`n" | Where-Object { $_ -match '\[FAIL\]' })
    $tail = if ($failLines.Count -gt 0) { $failLines -join ' | ' } else { (($tOut.Trim() -split "`n") | Select-Object -Last 6) -join ' | ' }
    $csTestMsg = "KJLAutomationStudioBridge.Tests ECHEC : $tail"
  } else {
    $csTestMsg = "KJLAutomationStudioBridge.Tests " + (($tOut.Trim() -split "`n") | Select-Object -Last 1).Trim()
  }
}
if (-not $csTestOk) {
  Add-Gate 'G09' 'Tests reels TCP/HTTP & Smoke-test' $true 'fail' $csTestMsg
} elseif ($SkipLivePing) {
  Add-Gate 'G09' 'Tests reels TCP/HTTP & Smoke-test' $true 'warn' "$csTestMsg · ping port $Port ignore (-SkipLivePing)"
} else {
  $portFree = $true
  try { $tl = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port); $tl.Start(); $tl.Stop() } catch { $portFree = $false }
  if ($portFree) {
    Add-Gate 'G09' 'Tests reels TCP/HTTP & Smoke-test' $true 'pass' "$csTestMsg · port 127.0.0.1:$Port libre (lancez ${CommandPrefix}SELFTEST apres redemarrage AutoCAD)"
  } else {
    try {
      $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 3
      if ($resp.simulated -eq $true) { throw 'Reponse simulee detectee (mock rejete)' }
      if ($resp.appId -and $resp.appId -ne $AppId) { throw "Conflit de port : autre plugin detecte ($($resp.service) / $($resp.appId))" }
      Add-Gate 'G09' 'Tests reels TCP/HTTP & Smoke-test' $true 'pass' "$csTestMsg · bridge reel actif $($resp.service) v$($resp.version) PID=$($resp.pid)"
    } catch {
      Add-Gate 'G09' 'Tests reels TCP/HTTP & Smoke-test' $true 'fail' "Port $Port occupe ou conflit de plugin : $($_.Exception.Message)"
    }
  }
}

# G10 : Verrou acad.exe & droits d'ecriture ApplicationPlugins
$lockedFiles = @()
if (Test-Path $TargetBundle) {
  $lockedFiles = @(Get-ChildItem $TargetBundle -Recurse -Filter '*.dll' | Where-Object { Test-FileLocked $_.FullName })
}
$canWrite = $true
try {
  New-Item -ItemType Directory -Force -Path $PluginsRoot | Out-Null
  $probe = Join-Path $PluginsRoot ".kjl_write_probe_$stamp"
  Set-Content -Path $probe -Value 'ok'
  Remove-Item $probe -Force
} catch { $canWrite = $false }

if (-not $canWrite) {
  Add-Gate 'G10' 'Verrou acad.exe & droits dossier' $true 'fail' "Acces en ecriture refuse sur $PluginsRoot"
} elseif ($lockedFiles.Count -gt 0) {
  Add-Gate 'G10' 'Verrou acad.exe & droits dossier' $true 'fail' "DLL verrouillee par AutoCAD : $($lockedFiles[0].Name). Fermez acad.exe avant deploiement."
} else {
  Add-Gate 'G10' 'Verrou acad.exe & droits dossier' $true 'pass' "Aucun verrou actif, ecriture autorisee dans $PluginsRoot"
}

$failedBlocking = @($gates | Where-Object { $_.blocking -and $_.status -eq 'fail' })
$deployed = $false
$backupCreated = $null

if ($failedBlocking.Count -gt 0) {
  Write-Step 'BLOQUE' "Deploiement REFUSE : $($failedBlocking.Count) gate(s) bloquante(s) en echec. ApplicationPlugins intact." 'Red'
} elseif ($VerifyOnly) {
  Write-Step 'VERIFIE' "10/10 gates validees (mode -VerifyOnly). Bundle pret dans $StageBundle" 'Green'
} else {
  # 5. Deploiement atomique sur le meme volume NTFS + verification SHA-256 + rollback auto
  $sameVolStage = Join-Path $PluginsRoot ".$BundleName.staging_$stamp"
  $backupCreated = Join-Path $BackupRoot "$BundleName.bundle_$stamp"
  try {
    Copy-Item $StageBundle $sameVolStage -Recurse -Force
    if (Test-Path $TargetBundle) {
      New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
      Copy-Item $TargetBundle $backupCreated -Recurse -Force
      Remove-Item $TargetBundle -Recurse -Force
    } else {
      $backupCreated = $null
    }
    Move-Item $sameVolStage $TargetBundle

    # Verification post-deploiement SHA-256
    foreach ($rel in $hashes.Keys) {
      $destFile = Join-Path $TargetBundle ($rel -replace '/','\')
      $actual = (Get-FileHash -Path $destFile -Algorithm SHA256).Hash
      if ($actual -ne $hashes[$rel]) { throw "Mismatch SHA-256 post-deploiement sur $rel" }
    }
    $deployed = $true
    Write-Step 'DEPLOYE' "$BundleName v$AppVersion (id=$AppId) deploye et verifie dans $TargetBundle" 'Green'
  } catch {
    Write-Step 'ROLLBACK' "Erreur deploiement : $($_.Exception.Message) — restauration automatique..." 'Red'
    if (Test-Path $sameVolStage) { Remove-Item $sameVolStage -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path $TargetBundle) { Remove-Item $TargetBundle -Recurse -Force -ErrorAction SilentlyContinue }
    if ($backupCreated -and (Test-Path $backupCreated)) {
      Copy-Item $backupCreated $TargetBundle -Recurse -Force
    }
    throw
  }
}

$report = @{
  ok = ($failedBlocking.Count -eq 0)
  deployed = $deployed
  targetBundle = $TargetBundle
  backup = $backupCreated
  version = $AppVersion
  strategy = $Strategy
  units = $units
  gates = $gates
  timestampUtc = (Get-Date).ToUniversalTime().ToString('o')
}
if ($JsonReport) {
  ($report | ConvertTo-Json -Depth 6) | Set-Content -Path $JsonReport -Encoding UTF8
}
if ($failedBlocking.Count -gt 0) { exit 2 }
exit 0

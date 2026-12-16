#!/usr/bin/env node
/**
 * KJL AutoCAD Automation Studio — Build / Verify / Deploy du plugin depuis le terminal.
 *
 *   npm run deploy:plugin                          → compile, vérifie (10 gates) et déploie (Windows)
 *   npm run deploy:plugin -- --targets 2026        → uniquement AutoCAD 2026
 *   npm run deploy:plugin -- --verify-only         → compile + vérifie SANS toucher à ApplicationPlugins
 *   npm run deploy:plugin -- --scope AllUsers      → déploiement machine (admin requis)
 *   npm run deploy:plugin:tests                    → les 13 tests TCP/HTTP C# (dotnet run)
 *   npm run plugin:verify-live -- --port 5280      → les 12 sondes HTTP réelles contre AutoCAD
 *   npm run deploy:plugin -- --rollback            → restaure la dernière sauvegarde
 *
 * Windows : exécute réellement scripts/Build-Verify-Deploy-Bridge.ps1 (PowerShell Bypass).
 * Linux/macOS : exécute ce qui est possible (tests C# si dotnet présent, sondes live, inventaire)
 *               et refuse honnêtement le déploiement (exit 2) — il requiert Windows + AutoCAD.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOrCreateLocalApiToken } from './local-auth.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const IS_WIN = process.platform === 'win32';
const argv = process.argv.slice(2);

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = s => c('2', s); const bold = s => c('1', s); const cyan = s => c('36', s);
const green = s => c('32', s); const yellow = s => c('33', s); const red = s => c('31', s);
const stamp = () => dim(new Date().toLocaleTimeString('fr-FR', { hour12: false }));
const line = (tag, color, msg) => console.log(`${stamp()} ${color(`[${tag}]`)} ${msg}`);

function flag(f) { return argv.includes(f); }
function val(f, d = '') {
  const i = argv.indexOf(f);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  const eq = argv.find(a => a.startsWith(`${f}=`));
  if (eq) return eq.slice(f.length + 1);
  return d;
}

const HELP = `
${bold('KJL AutoCAD Automation Studio — déploiement du plugin (KJLAutomationStudioBridge)')}

${bold('Usage :')} npm run deploy:plugin -- [options]

${bold('Options principales')}
  --targets 2015,2026,...   Versions AutoCAD ciblées (défaut : toutes 2015–2027)
  --verify-only             Compile + 10 gates, SANS copie dans ApplicationPlugins
  --scope User|AllUsers|ProgramFiles|Custom   (défaut User = %APPDATA%)
  --custom-dir <chemin>     Requis avec --scope Custom
  --strategy Family|PerYear (défaut Family = 7 DLL partagées)
  --sdk-mode Hybrid|NuGet|Local
  --configuration Release|Debug
  --bundle-name <nom>       (défaut KJLAutomationStudioBridge)
  --app-version <x.y.z>     (défaut 3.0.0)
  --port <n>                Port HTTP dédié (défaut 5280)
  --auth-token <t>          Jeton bridge (sinon jeton local fort généré et réutilisé)
  --require-token           Conservé pour compatibilité : l'authentification est toujours active
  --rollback                Restaure la dernière sauvegarde
  --uninstall               Retire le bundle (sauvegarde conservée)
  --skip-live-ping          Ne sonde pas le port avant déploiement
  --json-report <fichier>   Exporte le rapport des gates

${bold('Modes hors-Windows (tests réels disponibles partout)')}
  --tests-only              Exécute les 13 tests TCP/HTTP C# (dotnet requis)
  --verify-live             Exécute les 12 sondes HTTP réelles (python3 requis)
  --inventory               Inventaire AutoCAD + conflits plugins (python3 requis)

${bold('Exemples')}
  npm run deploy:plugin
  npm run deploy:plugin -- --targets 2025,2026,2027 --verify-only
  npm run deploy:plugin -- --targets 2026 --scope AllUsers
  npm run deploy:plugin:tests
  npm run plugin:verify-live -- --port 5280
`;

if (flag('--help') || flag('-h')) { console.log(HELP); process.exit(0); }

/* --------------------------------------------------------------- helpers */
function which(cmd) {
  const r = IS_WIN
    ? spawnSync('where', [cmd], { encoding: 'utf8' })
    : spawnSync('which', [cmd], { encoding: 'utf8' });
  return r.status === 0 ? (r.stdout || '').trim().split('\n')[0] : null;
}

function pythonBin() {
  for (const cand of IS_WIN ? ['python', 'py'] : ['python3', 'python']) {
    const r = spawnSync(cand, ['--version'], { encoding: 'utf8', timeout: 8000 });
    if (r.status === 0) return cand === 'py' ? { bin: 'py', pre: ['-3'] } : { bin: cand, pre: [] };
  }
  return null;
}

function streamChild(cmd, args, opts = {}) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
    child.on('error', err => { line('deploy', red, `Impossible de lancer ${cmd} : ${err.message}`); resolve(127); });
    child.on('exit', code => resolve(code ?? 1));
  });
}

/* ------------------------------------------------------- Windows pipeline */
async function runWindowsPipeline() {
  const ps = which('powershell.exe') || which('powershell') || which('pwsh');
  if (!ps) {
    line('deploy', red, 'PowerShell introuvable — impossible de compiler/déployer le plugin sur cette machine.');
    return 1;
  }
  if (!which('dotnet')) {
    line('deploy', yellow, 'dotnet CLI absent : le pipeline échouera à la compilation. Installez .NET SDK 8.0 (+10.0 pour AutoCAD 2027).');
  }

  const psArgs = [];
  const t = val('--targets'); if (t) psArgs.push('-Targets', t);
  const scope = val('--scope'); if (scope) psArgs.push('-Scope', scope);
  const custom = val('--custom-dir'); if (custom) psArgs.push('-CustomPluginsDir', custom);
  const strategy = val('--strategy'); if (strategy) psArgs.push('-Strategy', strategy);
  const sdk = val('--sdk-mode'); if (sdk) psArgs.push('-SdkMode', sdk);
  const cfg = val('--configuration'); if (cfg) psArgs.push('-Configuration', cfg);
  const bn = val('--bundle-name'); if (bn) psArgs.push('-BundleName', bn);
  const av = val('--app-version'); if (av) psArgs.push('-AppVersion', av);
  const port = val('--port'); if (port) psArgs.push('-Port', port);
  const jr = val('--json-report'); if (jr) psArgs.push('-JsonReport', jr);
  const tok = val('--auth-token') || loadOrCreateLocalApiToken(ROOT);
  psArgs.push('-RequireToken', '-AuthToken', tok);
  if (flag('--verify-only')) psArgs.push('-VerifyOnly');
  if (flag('--skip-live-ping')) psArgs.push('-SkipLivePing');
  if (flag('--rollback')) psArgs.push('-Rollback');
  if (flag('--uninstall')) psArgs.push('-Uninstall');

  const printableArgs = psArgs.map((arg, i) => (i > 0 && psArgs[i - 1] === '-AuthToken' ? '<jeton-masqué>' : arg));
  line('deploy', cyan, bold(`powershell … Build-Verify-Deploy-Bridge.ps1 ${printableArgs.join(' ')}`));
  line('deploy', dim, 'Rappel : fermez toutes les instances AutoCAD avant le déploiement (DLL verrouillée).');
  return streamChild(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join('scripts', 'Build-Verify-Deploy-Bridge.ps1'), ...psArgs]);
}

/* ------------------------------------------------------- portable actions */
async function runCSharpTests() {
  const dotnet = which('dotnet');
  if (!dotnet) {
    line('tests', red, 'dotnet CLI introuvable — installez .NET SDK 8.0 ou 10.0 pour exécuter les 13 tests TCP/HTTP C#.');
    return 2;
  }
  const proj = path.join('autocad_plugin', 'KJLAutomationStudioBridge.Tests', 'KJLAutomationStudioBridge.Tests.csproj');
  if (!fs.existsSync(path.join(ROOT, proj))) {
    line('tests', red, `Projet de test introuvable : ${proj}`);
    return 2;
  }
  line('tests', cyan, bold(`dotnet run --project ${proj} -c Release (13 tests TCP/HTTP réels)`));
  return streamChild(dotnet, ['run', '--project', proj, '-c', 'Release', '--nologo']);
}

async function runVerifyLive() {
  const py = pythonBin();
  if (!py) { line('verify', red, 'python3 introuvable — requis pour les 12 sondes HTTP réelles.'); return 2; }
  const port = val('--port', '5280');
  const token = val('--auth-token') || loadOrCreateLocalApiToken(ROOT);
  line('verify', cyan, bold(`python ${path.join('backend', 'bridge_verifier.py')} --port ${port} (12 sondes réelles authentifiées, anti-mock)`));
  return streamChild(py.bin, [...py.pre, path.join('backend', 'bridge_verifier.py'), '--port', port, '--require-token', '--token', token]);
}

async function runInventory() {
  const py = pythonBin();
  if (!py) { line('scan', red, 'python3 introuvable — requis pour l\'inventaire AutoCAD.'); return 2; }
  line('scan', cyan, bold(`python ${path.join('backend', 'autocad_inventory.py')} (registre, dossiers, SDK, conflits)`));
  return streamChild(py.bin, [...py.pre, path.join('backend', 'autocad_inventory.py')]);
}

/* ---------------------------------------------------------------- main */
async function main() {
  console.log(`${stamp()} ${cyan('┌─────────────────────────────────────────────────────────────┐')}`);
  console.log(`${stamp()} ${cyan('│')} ${bold('KJL Automation Studio — Pipeline Build · Verify · Deploy')}     ${cyan('│')}`);
  console.log(`${stamp()} ${cyan('│')} ${dim('Plugin dédié : KJLAutomationStudioBridge · port 5280 · v3.0.0')} ${cyan('│')}`);
  console.log(`${stamp()} ${cyan('└─────────────────────────────────────────────────────────────┘')}`);

  if (IS_WIN) {
    // Sur Windows : le vrai pipeline complet (compilation + 10 gates + déploiement atomique).
    if (flag('--tests-only')) { process.exit(await runCSharpTests()); }
    if (flag('--verify-live')) { process.exit(await runVerifyLive()); }
    if (flag('--inventory')) { process.exit(await runInventory()); }
    const code = await runWindowsPipeline();
    if (code === 0) line('deploy', green, bold('✓ Pipeline terminé avec succès.'));
    else if (code === 2) line('deploy', yellow, 'Déploiement refusé : au moins une gate bloquante en échec (ApplicationPlugins intact).');
    else line('deploy', red, `Pipeline terminé avec le code ${code}.`);
    process.exit(code);
  }

  // Hors Windows : exécuter honnêtement ce qui peut l'être, refuser le déploiement NTFS.
  const wantsInventory = flag('--inventory');
  const wantsTests = flag('--tests-only') || (wantsInventory === false && flag('--verify-live') === false);
  const wantsLive = flag('--verify-live');
  const onlyPortable = wantsInventory || flag('--tests-only') || wantsLive;
  let worst = 0;
  if (wantsInventory) worst = Math.max(worst, await runInventory());
  if (wantsTests && !wantsInventory && !wantsLive) worst = Math.max(worst, await runCSharpTests());
  else if (flag('--tests-only')) worst = Math.max(worst, await runCSharpTests());
  if (wantsLive) worst = Math.max(worst, await runVerifyLive());

  if (!onlyPortable) {
    line('deploy', yellow, bold('Hôte non-Windows : la compilation .NET AutoCAD et la copie dans %APPDATA%\\Autodesk\\ApplicationPlugins ne peuvent pas s\'exécuter ici.'));
    line('deploy', dim, '→ Sur le PC Windows équipé d\'AutoCAD : npm run deploy:plugin (ou double-cliquez scripts/deploy-bridge.bat).');
    line('deploy', dim, '→ Alternative hors-ligne : exportez le Kit .ZIP depuis le studio Bridge C# puis dézippez-le sur le PC cible.');
    process.exit(worst > 0 ? worst : 2);
  }
  process.exit(worst);
}

main().catch(err => { line('deploy', red, `Erreur : ${err?.stack || err}`); process.exit(1); });

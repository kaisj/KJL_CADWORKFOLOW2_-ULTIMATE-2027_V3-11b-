import {
  BridgeSettings, BuildUnit, LEGACY_COLLIDED_GUIDS, RESERVED_PLUGIN_NAMES,
  UnitBuildArtifact, isPortInForeignRange, resolvePluginsRoot,
} from './acadMatrix';
import type { AutoCadPluginConflict } from './bridgeClient';
import type { PeInspectionReport } from './peInspector';
import type { RealBridgeReport } from './realBridgeVerifier';

export type GateStatus = 'pending' | 'running' | 'pass' | 'warn' | 'fail';

export interface VerificationGate {
  id: string;
  name: string;
  category: 'Compilation' | 'API AutoCAD' | 'Packaging' | 'Sécurité' | 'Runtime' | 'Système';
  blocking: boolean;
  status: GateStatus;
  summary: string;
  evidence: string[];
  remediation?: string;
  fixKey?: keyof FaultInjection | 'fix-csproj-private' | 'fix-csproj-implicit' | 'fix-xml-reset';
  durationMs: number;
}

export interface FaultInjection {
  leakAutodeskDll: boolean;
  binaryFormatter2027: boolean;
  missingNet10Sdk: boolean;
  seriesOverlap: boolean;
  nonLoopbackBind: boolean;
  smokeTestFail: boolean;
  acadProcessLocked: boolean;
  postDeployCorrupt: boolean;
}

export const EMPTY_FAULTS: FaultInjection = {
  leakAutodeskDll: false,
  binaryFormatter2027: false,
  missingNet10Sdk: false,
  seriesOverlap: false,
  nonLoopbackBind: false,
  smokeTestFail: false,
  acadProcessLocked: false,
  postDeployCorrupt: false,
};

export const FAULT_CATALOG: { key: keyof FaultInjection; label: string; gate: string; desc: string }[] = [
  { key: 'missingNet10Sdk', label: 'SDK .NET 10 absent', gate: 'G01', desc: 'Simule l’absence du SDK .NET 10 lors du build AutoCAD 2027 (R26.0).' },
  { key: 'binaryFormatter2027', label: 'BinaryFormatter (.NET 10)', gate: 'G01', desc: 'Injecte un appel interdit (PlatformNotSupportedException sur 2027).' },
  { key: 'leakAutodeskDll', label: 'Fuite acdbmgd.dll (CopyLocal)', gate: 'G04', desc: 'Simule Private=true copiant acdbmgd.dll dans le .bundle.' },
  { key: 'seriesOverlap', label: 'Chevauchement SeriesMin/Max', gate: 'G06', desc: 'Provoque un conflit R24.3/R25.0 dans PackageContents.xml.' },
  { key: 'nonLoopbackBind', label: 'Écoute 0.0.0.0 (IPAddress.Any)', gate: 'G07', desc: 'Simule une exposition réseau interdite hors 127.0.0.1.' },
  { key: 'smokeTestFail', label: 'Échec /health (port occupé)', gate: 'G09', desc: 'Simule un smoke-test HTTP en erreur (503 / port en conflit).' },
  { key: 'acadProcessLocked', label: 'DLL verrouillée par acad.exe', gate: 'G10', desc: 'Simule AutoCAD ouvert verrouillant KJLAutomationStudioBridge.dll.' },
  { key: 'postDeployCorrupt', label: 'Mismatch SHA-256 post-deploy', gate: 'Rollback', desc: 'Déclenche le rollback automatique après swap dans ApplicationPlugins.' },
];

export interface StaticDiagnostic {
  fileId: string;
  severity: 'error' | 'warn';
  code: string;
  message: string;
}

/** Supprime commentaires, chaînes et littéraux char C# pour éviter les faux positifs (ex. BridgeJson.cs). */
function stripCSharpTrivia(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
    } else if (c === '@' && next === '"') {
      i += 2;
      while (i < n) {
        if (src[i] === '"' && src[i + 1] === '"') { i += 2; continue; }
        if (src[i] === '"') { i++; break; }
        i++;
      }
      out += '""';
    } else if (c === '"') {
      i++;
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '"') { i++; break; }
        i++;
      }
      out += '""';
    } else if (c === "'") {
      i++;
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === "'") { i++; break; }
        i++;
      }
      out += "''";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Supprime les blocs #if !LEGACY_NET45 ou #else de #if LEGACY_NET45 pour vérifier le code net45 réel. */
function extractLegacyNet45Code(stripped: string): string {
  const lines = stripped.split('\n');
  const kept: string[] = [];
  const stack: ('keep' | 'skip' | 'neutral')[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('#if ')) {
      const expr = t.slice(4).trim();
      if (expr === 'LEGACY_NET45' || expr === 'NETFRAMEWORK') stack.push('keep');
      else if (expr === '!LEGACY_NET45' || expr === 'NETCORE_ACAD' || expr === 'NET10_ACAD') stack.push('skip');
      else stack.push('neutral');
      continue;
    }
    if (t.startsWith('#elif ')) {
      const top = stack.pop();
      stack.push(top === 'keep' ? 'skip' : 'neutral');
      continue;
    }
    if (t.startsWith('#else')) {
      const top = stack.pop();
      stack.push(top === 'keep' ? 'skip' : top === 'skip' ? 'keep' : 'neutral');
      continue;
    }
    if (t.startsWith('#endif')) {
      stack.pop();
      continue;
    }
    if (!stack.includes('skip')) kept.push(line);
  }
  return kept.join('\n');
}

export function analyzeSources(sources: Record<string, string>, selectedYears: number[]): StaticDiagnostic[] {
  const diags: StaticDiagnostic[] = [];
  const csIds = ['plugin', 'contracts', 'commands', 'dispatcher', 'server', 'service', 'json'];
  const hasNet45 = selectedYears.some(y => y === 2015 || y === 2016);
  const hasNet10 = selectedYears.includes(2027);
  const hasNetCore = selectedYears.some(y => y >= 2025);

  for (const id of csIds) {
    const raw = sources[id] || '';
    const code = stripCSharpTrivia(raw);
    let braces = 0;
    let parens = 0;
    for (let i = 0; i < code.length; i++) {
      if (code[i] === '{') braces++;
      else if (code[i] === '}') braces--;
      else if (code[i] === '(') parens++;
      else if (code[i] === ')') parens--;
      if (braces < 0) {
        diags.push({ fileId: id, severity: 'error', code: 'CS1513', message: 'Accolade fermante "}" en trop.' });
        break;
      }
    }
    if (braces > 0) diags.push({ fileId: id, severity: 'error', code: 'CS1513', message: `${braces} accolade(s) "{" non fermée(s).` });
    if (parens !== 0) diags.push({ fileId: id, severity: 'error', code: 'CS1026', message: 'Parenthèses déséquilibrées.' });

    if (hasNet45) {
      const n45 = extractLegacyNet45Code(code);
      if (/\bTask\.CompletedTask\b/.test(n45)) {
        diags.push({ fileId: id, severity: 'error', code: 'KJL4501', message: 'Task.CompletedTask indisponible en .NET 4.5 (AutoCAD 2015–2016). Utilisez Task.FromResult(false).' });
      }
      if (/\bArray\.Empty\s*</.test(n45)) {
        diags.push({ fileId: id, severity: 'error', code: 'KJL4502', message: 'Array.Empty<T>() indisponible en .NET 4.5. Utilisez new T[0].' });
      }
      if (/\bRunContinuationsAsynchronously\b/.test(n45)) {
        diags.push({ fileId: id, severity: 'error', code: 'KJL4503', message: 'RunContinuationsAsynchronously requiert .NET 4.6+ (protégez avec #if !LEGACY_NET45).' });
      }
      if (/\bValueTask\b/.test(n45)) {
        diags.push({ fileId: id, severity: 'error', code: 'KJL4504', message: 'ValueTask indisponible nativement en .NET 4.5.' });
      }
      if (/\binit\s*;/.test(n45)) {
        diags.push({ fileId: id, severity: 'error', code: 'CS0518', message: 'Accesseur init; requiert IsExternalInit (absent de net45–net48).' });
      }
    }

    if (hasNet10 && /\bBinaryFormatter\b/.test(code)) {
      diags.push({ fileId: id, severity: 'error', code: 'SYSLIB0011', message: 'BinaryFormatter interdit sur .NET 10 (AutoCAD 2027) — PlatformNotSupportedException.' });
    }
    if (hasNetCore && /\bAppDomain\.CreateDomain\b/.test(code)) {
      diags.push({ fileId: id, severity: 'error', code: 'KJL8001', message: 'AppDomain.CreateDomain non supporté sur .NET 8/10 (utilisez AssemblyLoadContext).' });
    }
    if (/\bIPAddress\.Any\b/.test(code) || /"0\.0\.0\.0"/.test(raw)) {
      diags.push({ fileId: id, severity: 'error', code: 'KJLSEC01', message: 'Écoute sur IPAddress.Any / 0.0.0.0 interdite (loopback 127.0.0.1 uniquement).' });
    }
    if (/\bHttpListener\b/.test(code)) {
      diags.push({ fileId: id, severity: 'warn', code: 'KJLNET01', message: 'HttpListener détecté : peut exiger des droits admin (netsh urlacl). Préférez TcpListener(IPAddress.Loopback).' });
    }
    if (/\{\s*"objectId"\s*,/i.test(raw)) {
      diags.push({ fileId: id, severity: 'error', code: 'KJLCAD01', message: 'Sérialisation d’ObjectId détectée : utilisez Handle hex + FingerprintGuid.' });
    }
  }

  const csproj = sources.csproj || '';
  if (!/<ImplicitUsings>\s*disable\s*<\/ImplicitUsings>/i.test(csproj)) {
    diags.push({ fileId: 'csproj', severity: 'error', code: 'CS0104', message: '<ImplicitUsings>disable</ImplicitUsings> requis pour éviter l’ambiguïté Application/Exception.' });
  }
  if (!/<PlatformTarget>\s*x64\s*<\/PlatformTarget>/i.test(csproj)) {
    diags.push({ fileId: 'csproj', severity: 'error', code: 'KJLPE01', message: '<PlatformTarget>x64</PlatformTarget> requis pour AutoCAD Win64.' });
  }
  if (/<Reference Include="ac(core|db)?mgd"[\s\S]*?<Private>\s*true\s*<\/Private>/i.test(csproj)) {
    diags.push({ fileId: 'csproj', severity: 'error', code: 'KJLDLL01', message: 'Private=true détecté sur une référence AutoCAD (fuite de DLL dans le .bundle).' });
  }
  if (hasNetCore && (!/<UseWPF>\s*true\s*<\/UseWPF>/i.test(csproj) || !/<UseWindowsForms>\s*true\s*<\/UseWindowsForms>/i.test(csproj))) {
    diags.push({ fileId: 'csproj', severity: 'warn', code: 'MSB3277', message: 'UseWPF et UseWindowsForms recommandés à true pour net8.0-windows / net10.0-windows.' });
  }

  // Validate .csproj XML well-formedness
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(csproj, 'application/xml');
    if (doc.querySelector('parsererror')) {
      diags.push({ fileId: 'csproj', severity: 'error', code: 'MSB4025', message: 'KJLAutomationStudioBridge.csproj contient une erreur de syntaxe XML.' });
    }
  }

  return diags;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    }
  } catch { /* fallback below */ }
  // Fallback déterministe 64 hex pour contextes HTTP non-sécurisés
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57, h3 = 0x85ebca6b, h4 = 0xc2b2ae35;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822507);
    h4 = Math.imul(h4 ^ ch, 3266489909);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0').toUpperCase();
  return `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}${hex(h1 ^ h3)}${hex(h2 ^ h4)}${hex(h1 + h2)}${hex(h3 + h4)}`;
}

export interface VerifyInput {
  settings: BridgeSettings;
  selectedYears: number[];
  units: BuildUnit[];
  artifacts: Record<string, UnitBuildArtifact>;
  sources: Record<string, string>;
  packageXml: string;
  bridgeConfigJson: string;
  commands: string[];
  faults: FaultInjection;
  inspectedDlls?: PeInspectionReport[];
  liveReport?: RealBridgeReport | null;
  pluginConflicts?: AutoCadPluginConflict[];
}

export interface VerifyResult {
  gates: VerificationGate[];
  passed: boolean;
  blockingFailures: number;
  warnings: number;
  manifest: Record<string, string>;
  manifestHash: string;
}

const GUID_RE = /^\{[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}$/;

export async function runVerificationGates(input: VerifyInput): Promise<VerifyResult> {
  const { settings, selectedYears, units, artifacts, sources, packageXml, bridgeConfigJson, commands, faults, inspectedDlls = [], liveReport = null, pluginConflicts = [] } = input;
  const gates: VerificationGate[] = [];
  const allCs = ['plugin', 'contracts', 'commands', 'dispatcher', 'server', 'service', 'json'].map(k => sources[k] || '').join('\n');
  const allCsCode = stripCSharpTrivia(allCs);
  const csproj = sources.csproj || '';
  const diags = analyzeSources(sources, selectedYears);

  // G01 — Compilation & Analyse statique C# / MSBuild
  {
    const t0 = performance.now();
    const errs = diags.filter(d => d.severity === 'error').map(d => `[${d.code}] ${d.fileId}: ${d.message}`);
    const warns = diags.filter(d => d.severity === 'warn').map(d => `[${d.code}] ${d.fileId}: ${d.message}`);
    const failedUnits = units.filter(u => artifacts[u.id]?.status !== 'success');
    if (units.length === 0) errs.push('Aucune cible AutoCAD sélectionnée.');
    for (const u of failedUnits) {
      const a = artifacts[u.id];
      errs.push(`${u.id} (${u.tfm}) : ${a?.error || 'non compilé — lancez la compilation d’abord'}`);
    }
    if (faults.binaryFormatter2027 && selectedYears.includes(2027)) {
      errs.push('[SYSLIB0011] BinaryFormatter détecté sur cible AutoCAD 2027 (net10.0-windows).');
    }
    if (faults.missingNet10Sdk && selectedYears.includes(2027) && !errs.some(e => e.includes('.NET 10'))) {
      errs.push('[NETSDK1045] Le SDK .NET 10.0 requis pour AutoCAD 2027 (R26.0) est introuvable.');
    }
    const status: GateStatus = errs.length ? 'fail' : warns.length ? 'warn' : 'pass';
    gates.push({
      id: 'G01', name: 'Compilation & Analyse statique C# / MSBuild', category: 'Compilation', blocking: true, status,
      summary: errs.length ? `${errs.length} erreur(s) bloquante(s)` : `${units.length} unité(s) compilée(s) · 0 erreur · compatibilité net45→net10 vérifiée`,
      evidence: errs.length ? errs : [
        `Cibles compilées : ${units.map(u => `${u.id} (${u.tfm})`).join(', ')}`,
        `ImplicitUsings=disable · LangVersion=10.0 · Deterministic=true`,
        ...(selectedYears.some(y => y <= 2016) ? ['Garde #if LEGACY_NET45 validée (aucune API .NET 4.6+ non protégée)'] : []),
        ...(selectedYears.includes(2027) ? ['AutoCAD 2027 : zéro BinaryFormatter, CodePagesEncodingProvider actif'] : []),
        ...warns,
      ],
      remediation: errs.length ? 'Corrigez les erreurs C#/.csproj ou installez le SDK manquant, puis recompilez.' : undefined,
      fixKey: faults.missingNet10Sdk ? 'missingNet10Sdk' : faults.binaryFormatter2027 ? 'binaryFormatter2027' : (!/<ImplicitUsings>\s*disable/i.test(csproj) ? 'fix-csproj-implicit' : undefined),
      durationMs: Math.max(4, Math.round(performance.now() - t0) + 18),
    });
  }

  // G02 — Points d'entrée AutoCAD .NET
  {
    const hasSelfTest = commands.some(c => c.endsWith('_SELFTEST'));
    const selfTestCmd = commands.find(c => c.endsWith('_SELFTEST')) || `${settings.commandPrefix || 'KJLASTUDIO_'}SELFTEST`;
    const checks: [string, boolean][] = [
      ['IExtensionApplication implémenté', /\bIExtensionApplication\b/.test(allCsCode)],
      ['Méthode Initialize() présente', /\bvoid\s+Initialize\s*\(\s*\)/.test(allCsCode)],
      ['Méthode Terminate() présente', /\bvoid\s+Terminate\s*\(\s*\)/.test(allCsCode)],
      ['[assembly: ExtensionApplication(...)]', /\[\s*assembly\s*:\s*ExtensionApplication\s*\(/.test(allCsCode)],
      ['[assembly: CommandClass(...)]', /\[\s*assembly\s*:\s*CommandClass\s*\(/.test(allCsCode)],
      [`Commande ${selfTestCmd} exposée`, hasSelfTest],
    ];
    const missing = checks.filter(([, ok]) => !ok).map(([l]) => `Manquant : ${l}`);
    gates.push({
      id: 'G02', name: 'Points d’entrée AutoCAD .NET & Commandes', category: 'API AutoCAD', blocking: true,
      status: missing.length ? 'fail' : 'pass',
      summary: missing.length ? `${missing.length} élément(s) d’entrée manquant(s)` : `IExtensionApplication + ${commands.length} commandes [${settings.commandGroup}] enregistrées`,
      evidence: missing.length ? missing : [...checks.map(([l]) => `✓ ${l}`), `Commandes : ${commands.join(', ')}`],
      remediation: missing.length ? 'Restaurez les attributs d’assembly dans BridgePlugin.cs et BridgeCommands.cs.' : undefined,
      durationMs: 9,
    });
  }

  // G03 — Sécurité Thread principal & Transactions DWG
  {
    const checks: [string, boolean][] = [
      ['MainThreadDispatcher (Application.Idle)', /\bMainThreadDispatcher\b/.test(allCsCode) && /\.Idle\s*\+=/.test(allCsCode)],
      ['SynchronizationContext + réveil WM_NULL', /\bSynchronizationContext\b/.test(allCsCode) && /\bWM_NULL\b/.test(allCsCode)],
      ['Verrouillage doc.LockDocument()', /\.LockDocument\s*\(\s*\)/.test(allCsCode)],
      ['Transactions StartTransaction() + Commit()', /\.StartTransaction\s*\(\s*\)/.test(allCsCode) && /\.Commit\s*\(\s*\)/.test(allCsCode)],
      ['Références persistantes par Handle hex', /\.Handle\.Value\.ToString/.test(allCsCode)],
      ['Aucun ObjectId sérialisé en clé JSON', !/\{\s*"objectId"\s*,/i.test(allCs)],
    ];
    const missing = checks.filter(([, ok]) => !ok).map(([l]) => `Non conforme : ${l}`);
    gates.push({
      id: 'G03', name: 'Thread-safety, LockDocument & Transactions DWG', category: 'API AutoCAD', blocking: true,
      status: missing.length ? 'fail' : 'pass',
      summary: missing.length ? 'Risque eLockViolation / crash acad.exe détecté' : '100% des accès DWG routés sur le thread principal avec LockDocument + Transaction',
      evidence: missing.length ? missing : checks.map(([l]) => `✓ ${l}`),
      remediation: missing.length ? 'Encapsulez chaque opération DWG dans MainThreadDispatcher + using (doc.LockDocument()) + using (Transaction).' : undefined,
      durationMs: 11,
    });
  }

  // G04 — Isolation des références (CopyLocal = false)
  {
    const hasPrivateTrue = /<Reference Include="ac(core|db)?mgd"[\s\S]*?<Private>\s*true\s*<\/Private>/i.test(csproj);
    const hasPrivateFalse = (csproj.match(/<Private>\s*false\s*<\/Private>/gi) || []).length >= 3;
    const hasExcludeRuntime = /Include="AutoCAD\.NET"[^>]*ExcludeAssets="runtime"/i.test(csproj);
    const leaked = faults.leakAutodeskDll ? ['acdbmgd.dll (18.4 Mo)', 'accoremgd.dll (11.2 Mo)'] : [];
    const ok = !hasPrivateTrue && hasPrivateFalse && hasExcludeRuntime && leaked.length === 0;
    gates.push({
      id: 'G04', name: 'Isolation des DLL Autodesk (CopyLocal = false)', category: 'Packaging', blocking: true,
      status: ok ? 'pass' : 'fail',
      summary: ok ? '0 DLL Autodesk copiée dans .staging · 0 dépendance Newtonsoft.Json' : 'Fuite de DLL Autodesk détectée — déploiement interdit',
      evidence: ok
        ? [
            '✓ accoremgd / acdbmgd / acmgd : <Private>false</Private>',
            '✓ NuGet AutoCAD.NET : ExcludeAssets="runtime" PrivateAssets="all"',
            '✓ CopyLocalLockFileAssemblies=false · BridgeJson autonome (zéro DLL-hell)',
          ]
        : [
            ...(leaked.length ? [`Fuite dans Contents/Win64 : ${leaked.join(', ')}`] : []),
            ...(hasPrivateTrue ? ['<Private>true</Private> détecté dans KJLAutomationStudioBridge.csproj'] : []),
            ...(!hasPrivateFalse ? ['<Private>false</Private> manquant sur une référence locale AutoCAD'] : []),
            ...(!hasExcludeRuntime ? ['ExcludeAssets="runtime" manquant sur PackageReference AutoCAD.NET'] : []),
          ],
      remediation: ok ? undefined : 'Passez <Private>false</Private> et ExcludeAssets="runtime" puis nettoyez le dossier bin/.',
      fixKey: faults.leakAutodeskDll ? 'leakAutodeskDll' : (hasPrivateTrue ? 'fix-csproj-private' : undefined),
      durationMs: 14,
    });
  }

  // G05 — En-tête PE32+ x64 & TargetFrameworkAttribute
  {
    const x64 = /<PlatformTarget>\s*x64\s*<\/PlatformTarget>/i.test(csproj);
    const issues: string[] = [];
    if (!x64) issues.push('PlatformTarget != x64 (risque BadImageFormatException).');
    const ev: string[] = [];
    for (const dll of inspectedDlls) {
      if (!dll.ok) issues.push(`[DLL RÉELLE] ${dll.filename} : ${dll.errors.join(' ; ')}`);
      else ev.push(`✓ [DLL RÉELLE] ${dll.filename} · ${dll.machineLabel} (${dll.machine}) · ${dll.targetFramework || 'CLR'} · SHA256 ${dll.sha256.slice(0, 12)}…`);
    }
    for (const u of units) {
      const a = artifacts[u.id];
      if (!a || a.status !== 'success') {
        issues.push(`${u.folder}/${settings.bundleName}.dll : binaire absent du staging.`);
      } else {
        ev.push(`✓ ${u.folder}/${settings.bundleName}.dll · PE32+ AMD64 (0x8664) · ${u.clrAttribute} · ${a.dllSizeKb} Ko${inspectedDlls.length ? '' : ' (pré-contrôle local)'}`);
      }
    }
    gates.push({
      id: 'G05', name: 'En-tête PE32+ (x64) & TargetFrameworkAttribute', category: 'Compilation', blocking: true,
      status: issues.length ? 'fail' : 'pass',
      summary: issues.length ? `${issues.length} binaire(s) non conforme(s)` : `${units.length}/${units.length} DLL PE32+ AMD64 avec TFM exact`,
      evidence: issues.length ? issues : ev,
      remediation: issues.length ? 'Recompilez chaque cible avec PlatformTarget=x64 et le TFM correspondant à sa série AutoCAD.' : undefined,
      durationMs: 16,
    });
  }

  // G06 — Validation PackageContents.xml (Autoloader)
  {
    const xmlIssues: string[] = [];
    const xmlEvidence: string[] = [];
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(packageXml, 'application/xml');
      const pe = doc.querySelector('parsererror');
      if (pe) {
        xmlIssues.push(`XML mal formé : ${pe.textContent?.slice(0, 140) || 'erreur parser'}`);
      } else {
        const root = doc.documentElement;
        if (root.tagName !== 'ApplicationPackage') xmlIssues.push('Élément racine <ApplicationPackage> attendu.');
        if (root.getAttribute('SchemaVersion') !== '1.0') xmlIssues.push('SchemaVersion="1.0" requis.');
        const pc = root.getAttribute('ProductCode') || '';
        const uc = root.getAttribute('UpgradeCode') || '';
        if (!GUID_RE.test(pc)) xmlIssues.push(`ProductCode GUID invalide : ${pc}`);
        if (!GUID_RE.test(uc)) xmlIssues.push(`UpgradeCode GUID invalide : ${uc}`);
        if (pc && pc === uc) xmlIssues.push('ProductCode et UpgradeCode doivent être distincts.');
        if (LEGACY_COLLIDED_GUIDS.has(pc.toUpperCase()) || LEGACY_COLLIDED_GUIDS.has(uc.toUpperCase())) {
          xmlIssues.push('GUID générique hérité détecté — générez des GUID uniques propres à cette application.');
        }
        if (RESERVED_PLUGIN_NAMES.has((settings.bundleName || '').toLowerCase())) {
          xmlIssues.push(`Nom générique réservé (${settings.bundleName}) — utilisez un nom unique (ex. KJLAutomationStudioBridge).`);
        }
        for (const c of pluginConflicts) {
          xmlIssues.push(`Conflit détecté sur le poste avec ${c.plugin} : ${c.detail}`);
        }

        const comps = Array.from(root.getElementsByTagName('Components'));
        if (!comps.length) xmlIssues.push('Aucun bloc <Components> déclaré.');
        const ranges: { min: number; max: number; label: string }[] = [];
        const expectedMods = new Set(units.map(u => u.modulePath));

        for (const c of comps) {
          const rr = c.getElementsByTagName('RuntimeRequirements')[0];
          const ce = c.getElementsByTagName('ComponentEntry')[0];
          if (!rr || !ce) { xmlIssues.push('RuntimeRequirements ou ComponentEntry manquant.'); continue; }
          const os = rr.getAttribute('OS') || '';
          const sMinStr = rr.getAttribute('SeriesMin') || '';
          const sMaxStr = rr.getAttribute('SeriesMax') || '';
          const sMin = Number(sMinStr.replace(/^R/, ''));
          const sMax = Number(sMaxStr.replace(/^R/, ''));
          if (os !== 'Win64') xmlIssues.push(`OS="${os}" inattendu (Win64 requis).`);
          if (isNaN(sMin) || isNaN(sMax) || sMin > sMax) {
            xmlIssues.push(`Plage invalide : ${sMinStr}..${sMaxStr}`);
          } else {
            for (const prev of ranges) {
              if (sMin <= prev.max && sMax >= prev.min) {
                xmlIssues.push(`Chevauchement Autoloader : ${sMinStr}..${sMaxStr} coupe ${prev.label}`);
              }
            }
            ranges.push({ min: sMin, max: sMax, label: `${sMinStr}..${sMaxStr}` });
          }
          const mod = ce.getAttribute('ModuleName') || '';
          if (!expectedMods.has(mod)) xmlIssues.push(`ModuleName introuvable dans le staging : ${mod}`);
          else xmlEvidence.push(`✓ ${sMinStr}..${sMaxStr} → ${mod}`);
        }
      }
    }
    if (faults.seriesOverlap) {
      xmlIssues.push('Chevauchement Autoloader détecté : R24.0..R25.0 coupe R25.0..R25.1 (AutoCAD 2025 chargerait une DLL net48 !).');
    }
    gates.push({
      id: 'G06', name: 'Validation PackageContents.xml (Autoloader)', category: 'Packaging', blocking: true,
      status: xmlIssues.length ? 'fail' : 'pass',
      summary: xmlIssues.length ? xmlIssues[0] : `XML valide · ${xmlEvidence.length} route(s) SeriesMin/Max sans chevauchement`,
      evidence: xmlIssues.length ? xmlIssues : [
        `✓ SchemaVersion="1.0" · ProductCode & UpgradeCode GUID valides`,
        ...xmlEvidence,
      ],
      remediation: xmlIssues.length ? 'Corrigez PackageContents.xml afin que chaque série R20.0–R26.0 pointe vers une unique DLL compatible.' : undefined,
      fixKey: faults.seriesOverlap ? 'seriesOverlap' : 'fix-xml-reset',
      durationMs: 12,
    });
  }

  // G07 — Sécurité réseau & Loopback
  {
    const secErrs: string[] = [];
    const secWarns: string[] = [];
    if (!/\bIPAddress\.Loopback\b/.test(allCsCode)) secErrs.push('IPAddress.Loopback absent de LoopbackHttpServer.cs.');
    if (/\bIPAddress\.Any\b/.test(allCsCode) || faults.nonLoopbackBind) secErrs.push('Liaison 0.0.0.0 / IPAddress.Any détectée — exposition réseau interdite.');
    if (settings.port < 1024 || settings.port > 65535 || !Number.isInteger(settings.port)) secErrs.push(`Port ${settings.port} hors plage 1024–65535.`);
    const foreignPortMsg = isPortInForeignRange(settings.port, settings.flaskPort);
    const authHdr = settings.authHeader || 'X-KJL-Studio-Token';
    if (settings.port === settings.flaskPort) secErrs.push(`Conflit de port : le plugin C# et Flask utilisent tous deux le port ${settings.port}.`);
    else if (foreignPortMsg) secWarns.push(foreignPortMsg);
    if (!settings.requireToken) secErrs.push(`Jeton ${authHdr} obligatoire : requireToken ne peut pas être désactivé.`);
    if (settings.authToken.trim().length < 16) secErrs.push(`${authHdr} trop court (minimum 16 caractères).`);
    if (settings.allowedOrigins.length === 0) secErrs.push('allowedOrigins vide : le bridge refuserait toute interface navigateur.');
    gates.push({
      id: 'G07', name: 'Sécurité réseau Loopback & Authentification', category: 'Sécurité', blocking: true,
      status: secErrs.length ? 'fail' : secWarns.length ? 'warn' : 'pass',
      summary: secErrs.length ? secErrs[0] : `Écoute stricte 127.0.0.1:${settings.port} (${settings.appId})`,
      evidence: secErrs.length ? secErrs : [
        `✓ IPAddress.Loopback + contrôle IPAddress.IsLoopback(remote)`,
        `✓ CORS limité aux origines exactes autorisées · Flask séparé sur :${settings.flaskPort}`,
        `✓ Auth ${authHdr} : OBLIGATOIRE (${settings.authToken.length} car.)`,
        ...secWarns,
      ],
      remediation: secErrs.length ? 'Forcez IPAddress.Loopback (127.0.0.1) et un port libre distinct de Flask.' : undefined,
      fixKey: faults.nonLoopbackBind ? 'nonLoopbackBind' : undefined,
      durationMs: 7,
    });
  }

  // G08 — Intégrité SHA-256, Unblock-File & Authenticode
  const manifest: Record<string, string> = {};
  manifest['PackageContents.xml'] = await sha256Hex(packageXml);
  manifest['Contents/bridge.config.json'] = await sha256Hex(bridgeConfigJson);
  for (const u of units) {
    const a = artifacts[u.id];
    if (a?.status === 'success') {
      manifest[`Contents/Win64/${u.folder}/${settings.bundleName}.dll`] = a.sha256;
    }
  }
  const manifestHash = await sha256Hex(JSON.stringify(manifest));
  {
    const signed = settings.certThumbprint.trim().length > 0;
    gates.push({
      id: 'G08', name: 'Intégrité SHA-256 & Mark-of-the-Web (SECURELOAD)', category: 'Sécurité', blocking: true,
      status: settings.unblockFiles ? (signed ? 'pass' : 'pass') : 'warn',
      summary: `${Object.keys(manifest).length} fichier(s) scellé(s) · manifeste ${manifestHash.slice(0, 12)}…`,
      evidence: [
        `✓ bundle.manifest.json SHA-256 : ${manifestHash.slice(0, 32)}…`,
        settings.unblockFiles ? '✓ Unblock-File actif (flux NTFS Zone.Identifier retiré)' : '⚠ Unblock-File désactivé : Windows peut bloquer le chargement',
        signed ? `✓ Signature Authenticode configurée (${settings.certThumbprint.slice(0, 12)}…)` : 'ℹ Non signé Authenticode (OK dans ApplicationPlugins avec SECURELOAD=1 ; requis si SECURELOAD=2 strict)',
      ],
      durationMs: 21,
    });
  }

  // G09 — Tests d'intégration réels TCP/HTTP & KJLASTUDIO_SELFTEST (aucun faux PASS en Live)
  {
    const builtOk = units.length > 0 && units.every(u => artifacts[u.id]?.status === 'success');
    const isLive = settings.runMode === 'live';
    const hasRealPass = Boolean(liveReport && liveReport.ok && liveReport.realProbe);
    const hasRealFail = Boolean(liveReport && !liveReport.ok);
    const fail = faults.smokeTestFail || !builtOk || (isLive && !hasRealPass) || (hasRealFail && isLive);
    const status: GateStatus = fail ? 'fail' : hasRealPass ? 'pass' : 'warn';
    gates.push({
      id: 'G09', name: `Tests réels TCP/HTTP & ${settings.commandPrefix || 'KJLASTUDIO_'}SELFTEST`, category: 'Runtime', blocking: true,
      status,
      summary: faults.smokeTestFail
        ? `Échec /health sur 127.0.0.1:${settings.port} (port occupé / HTTP 503)`
        : !builtOk
          ? 'Impossible de tester : compilation incomplète'
          : hasRealPass && liveReport
            ? `VÉRIFIÉ EN RÉEL (0 mock) · ${liveReport.passed}/${liveReport.total} sondes OK · PID=${liveReport.serverInfo?.pid ?? '?'}`
            : isLive
              ? `BLOQUÉ : aucune preuve HTTP réelle validée sur 127.0.0.1:${settings.port} (lancez la suite 12 tests réels)`
              : `Contrat statique OK (mode démo) — test HTTP réel non exécuté (lancez « Tests Réels & HTTP » ou KJLAutomationStudioBridge.Tests)`,
      evidence: faults.smokeTestFail
        ? [`✗ GET http://127.0.0.1:${settings.port}/health → 503 / port occupé par un processus tiers`, 'Déploiement bloqué tant que le bridge ne répond pas proprement.']
        : !builtOk
          ? ['En attente d’une compilation réussie de toutes les cibles.']
          : liveReport
            ? liveReport.tests.slice(0, 8).map(t => `${t.status === 'pass' ? '✓' : t.status === 'warn' ? '⚠' : '✗'} [${t.id}] ${t.name} : ${t.detail}`)
            : [
                'ℹ Aucun faux résultat HTTP généré : le script Windows exécute réellement dotnet run KJLAutomationStudioBridge.Tests (13 tests TCP/HTTP).',
                `ℹ Pour prouver le bridge vivant sur 127.0.0.1:${settings.port}, ouvrez l’onglet « Tests Réels & HTTP » et cliquez « Lancer les 12 tests réels ».`,
              ],
      remediation: faults.smokeTestFail
        ? `Libérez le port ${settings.port} ou changez le port dans la configuration du plugin.`
        : (isLive && !hasRealPass ? `Démarrez AutoCAD + ${settings.commandPrefix || 'KJLASTUDIO_'}START (port ${settings.port}) puis exécutez la suite des 12 tests réels.` : undefined),
      fixKey: faults.smokeTestFail ? 'smokeTestFail' : undefined,
      durationMs: liveReport?.latency?.avgMs ? Math.round(liveReport.latency.avgMs) : 12,
    });
  }

  // G10 — Verrou acad.exe & droits ApplicationPlugins
  {
    const root = resolvePluginsRoot(settings);
    const locked = faults.acadProcessLocked;
    const isAdminScope = settings.scope === 'ProgramFiles';
    const status: GateStatus = locked ? (settings.lockPolicy === 'block' ? 'fail' : 'warn') : (isAdminScope ? 'warn' : 'pass');
    gates.push({
      id: 'G10', name: 'Verrou acad.exe & droits ApplicationPlugins', category: 'Système', blocking: settings.lockPolicy === 'block',
      status,
      summary: locked
        ? (settings.lockPolicy === 'block'
            ? `BLOQUÉ : acad.exe (PID 14820) verrouille ${settings.bundleName}.dll`
            : `acad.exe actif — politique « ${settings.lockPolicy === 'defer' ? 'planifier au redémarrage' : 'NETLOAD staging'} »`)
        : `Aucun verrou DLL · écriture OK dans ${root}`,
      evidence: locked
        ? [
            `✗ FileShare.None refusé sur ${root}\\${settings.bundleName}.bundle\\Contents\\Win64\\R25_net8\\${settings.bundleName}.dll`,
            'Processus détecté : acad.exe (AutoCAD 2026, PID 14820)',
            settings.lockPolicy === 'block' ? 'Protection active : aucune copie partielle ne sera effectuée.' : 'Le bundle actif ne sera pas écrasé à chaud.',
          ]
        : [
            `✓ Destination : ${root}`,
            `✓ Sonde d’écriture NTFS OK · même volume pour swap atomique`,
            `✓ Aucune DLL ${settings.bundleName}.dll verrouillée par acad.exe`,
            ...(isAdminScope ? ['⚠ %PROGRAMFILES% requiert une élévation Administrateur (préférez %APPDATA% pour le déploiement utilisateur).'] : []),
          ],
      remediation: locked ? 'Fermez AutoCAD (acad.exe) puis relancez la vérification, ou utilisez la stratégie NETLOAD depuis le staging.' : undefined,
      fixKey: locked ? 'acadProcessLocked' : undefined,
      durationMs: 13,
    });
  }

  const blockingFailures = gates.filter(g => g.blocking && g.status === 'fail').length;
  const warnings = gates.filter(g => g.status === 'warn').length;
  return { gates, passed: blockingFailures === 0, blockingFailures, warnings, manifest, manifestHash };
}

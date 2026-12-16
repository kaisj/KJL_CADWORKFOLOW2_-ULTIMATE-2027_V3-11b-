import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Archive, CheckCircle2, ChevronDown, ChevronRight, Code2,
  Copy, Download, FileCode2, FolderCheck, FolderOpen, Hammer, HardDrive, Info,
  Loader2, Lock, Package, Play, PlugZap, RefreshCw, RotateCcw, ShieldAlert,
  ShieldCheck, Terminal, Trash2, Unlock, Wrench, XCircle,
} from 'lucide-react';
import { CadEnt, LayerRow } from '../catalog';
import {
  ACAD_RELEASES, BridgeSettings, BuildConfiguration, BuildStrategy, DeployScope,
  DeploySnapshot, LockPolicy, SdkMode, UnitBuildArtifact, generateBridgeConfigJson,
  generatePackageContentsXml, generatePowerShellCommand, generateReadmeMd,
  resolveBuildUnits, resolveBundlePath, resolveEnvPluginsRoot, resolvePluginsRoot,
} from './acadMatrix';
import { BridgeCodeTab } from './BridgeCodeTab';
import { BridgeTesterTab } from './BridgeTesterTab';
import { AutoCadInventory, LiveDwgSnapshot, callFlaskDeployer } from './bridgeClient';
import { PeInspectionReport } from './peInspector';
import { RealBridgeReport } from './realBridgeVerifier';
import { INITIAL_EDITABLE_SOURCES, PLUGIN_FILE_META, extractCommandsFromSource } from './pluginSources';
import {
  EMPTY_FAULTS, FAULT_CATALOG, FaultInjection, VerificationGate, VerifyResult,
  analyzeSources, runVerificationGates, sha256Hex,
} from './verifier';
import { buildZipBytes, downloadBytes, downloadText } from './zipBuilder';

export type BridgeTab = 'matrix' | 'gates' | 'code' | 'deploy' | 'tester';
type LogKind = 'info' | 'success' | 'error' | 'warn' | 'node';

interface BuildLine {
  id: string;
  kind: 'cmd' | 'info' | 'ok' | 'warn' | 'err';
  text: string;
}

export interface BridgeStudioProps {
  settings: BridgeSettings;
  setSettings: React.Dispatch<React.SetStateAction<BridgeSettings>>;
  connected: boolean;
  setConnected: (v: boolean) => void;
  entities: CadEnt[];
  layers: LayerRow[];
  onHighlightInWorkflow: (handles: string[], msg: string) => void;
  onSyncLiveDwg?: (snap: LiveDwgSnapshot) => void;
  onStatusChange?: (summary: { verified: boolean; liveVerified: boolean; deployedVersion: string | null; deployedCount: number }) => void;
  log: (msg: string, kind?: LogKind) => void;
}

const STORAGE_KEY = 'kjl-autostudio-bridge-snapshots-v1';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 9);
const stampNow = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

const inp = 'bg-[#0b1220] border border-slate-700/70 rounded-md px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500/60';
const btnGhost = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-800/85 hover:bg-slate-700/85 border border-slate-700/60 text-slate-200 text-[11.5px] font-semibold transition-colors disabled:opacity-40';
const btnCyan = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11.5px] font-black transition-colors disabled:opacity-40';

const INITIAL_SNAPSHOTS: DeploySnapshot[] = [];

export function BridgeStudio({
  settings, setSettings, connected, setConnected, entities, layers,
  onHighlightInWorkflow, onSyncLiveDwg, onStatusChange, log,
}: BridgeStudioProps) {
  const [tab, setTab] = useState<BridgeTab>('matrix');
  const [selectedYears, setSelectedYears] = useState<number[]>(() => ACAD_RELEASES.map(r => r.year));
  const [installedYears, setInstalledYears] = useState<number[]>(() =>
    ACAD_RELEASES.filter(r => r.defaultInstalled).map(r => r.year));
  const [customPaths, setCustomPaths] = useState<Record<number, string>>({});
  const [expandedYear, setExpandedYear] = useState<number | null>(2027);
  const [sources, setSources] = useState<Record<string, string>>(() => ({ ...INITIAL_EDITABLE_SOURCES }));
  const [packageXmlOverride, setPackageXmlOverride] = useState<string | null>(null);
  const [faults, setFaults] = useState<FaultInjection>(EMPTY_FAULTS);

  const [artifacts, setArtifacts] = useState<Record<string, UnitBuildArtifact>>({});
  const [gates, setGates] = useState<VerificationGate[]>([]);
  const [verifyState, setVerifyState] = useState<'idle' | 'running' | 'passed' | 'failed' | 'stale'>('idle');
  const [manifest, setManifest] = useState<Record<string, string>>({});
  const [manifestHash, setManifestHash] = useState<string>('');
  const [liveReport, setLiveReport] = useState<RealBridgeReport | null>(null);
  const [inspectedDlls, setInspectedDlls] = useState<PeInspectionReport[]>([]);
  const [snapshots, setSnapshots] = useState<DeploySnapshot[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { snapshots?: DeploySnapshot[] };
        if (Array.isArray(parsed.snapshots) && parsed.snapshots.length) return parsed.snapshots;
      }
    } catch { /* ignore */ }
    return INITIAL_SNAPSHOTS;
  });
  const initialActive = snapshots.find(s => s.status === 'active');
  const [deployedYears, setDeployedYears] = useState<number[]>(() => initialActive ? [...initialActive.years] : []);
  const [deployedVersion, setDeployedVersion] = useState<string | null>(() => initialActive ? initialActive.version : null);
  const [pendingDefer, setPendingDefer] = useState<string | null>(null);

  const [busy, setBusy] = useState<'build' | 'verify' | 'deploy' | 'pipeline' | 'scan' | null>(null);
  const [inventory, setInventory] = useState<AutoCadInventory | null>(null);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const autoScannedRef = useRef(false);
  const [buildLog, setBuildLog] = useState<BuildLine[]>([
    { id: uid(), kind: 'info', text: 'KJL Bridge Builder prêt — 13 versions supportées : AutoCAD 2015 (R20.0 / net45) → AutoCAD 2027 (R26.0 / net10.0-windows).' },
    { id: uid(), kind: 'info', text: 'Règle de sécurité : le déploiement vers %APPDATA%\\Autodesk\\ApplicationPlugins reste VERROUILLÉ tant que les 10 gates (G01–G10) ne sont pas validées.' },
  ]);
  const buildLogRef = useRef<HTMLDivElement>(null);

  const pushLine = (text: string, kind: BuildLine['kind'] = 'info') => {
    setBuildLog(prev => [...prev.slice(-240), { id: uid(), kind, text }]);
  };

  useEffect(() => {
    if (buildLogRef.current) buildLogRef.current.scrollTop = buildLogRef.current.scrollHeight;
  }, [buildLog]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ snapshots })); } catch { /* ignore */ }
  }, [snapshots]);

  useEffect(() => {
    onStatusChange?.({
      verified: verifyState === 'passed',
      liveVerified: Boolean(liveReport?.ok),
      deployedVersion,
      deployedCount: deployedYears.length,
    });
  }, [verifyState, liveReport, deployedVersion, deployedYears.length, onStatusChange]);

  const commands = useMemo(() => {
    const extracted = extractCommandsFromSource(sources.commands || '');
    return extracted.length ? extracted : [`${settings.commandPrefix || 'KJLASTUDIO_'}START`];
  }, [sources.commands]);

  const units = useMemo(
    () => resolveBuildUnits(selectedYears, settings.strategy, settings.bundleName),
    [selectedYears, settings.strategy, settings.bundleName],
  );

  const generatedXml = useMemo(
    () => generatePackageContentsXml(settings, units, commands),
    [settings, units, commands],
  );
  const packageXml = packageXmlOverride ?? generatedXml;
  const bridgeConfigJson = useMemo(() => generateBridgeConfigJson(settings), [settings]);
  const diagnostics = useMemo(() => analyzeSources(sources, selectedYears), [sources, selectedYears]);
  const diagErrors = diagnostics.filter(d => d.severity === 'error').length;
  const bundlePath = resolveBundlePath(settings);
  const envPluginsRoot = resolveEnvPluginsRoot(settings);
  const psCmdDeploy = useMemo(() => generatePowerShellCommand(settings, selectedYears, false), [settings, selectedYears]);
  const psCmdVerify = useMemo(() => generatePowerShellCommand(settings, selectedYears, true), [settings, selectedYears]);

  const invalidate = (resetArtifacts = false) => {
    if (resetArtifacts) setArtifacts({});
    setVerifyState(prev => (prev === 'idle' ? 'idle' : 'stale'));
  };

  const updateSettings = (patch: Partial<BridgeSettings>, shouldInvalidate = true) => {
    setSettings(prev => ({ ...prev, ...patch }));
    if (shouldInvalidate) {
      const rebuild = 'strategy' in patch || 'sdkMode' in patch || 'configuration' in patch || 'bundleName' in patch || 'appVersion' in patch;
      invalidate(rebuild);
    }
  };

  const toggleYear = (year: number) => {
    setSelectedYears(prev => prev.includes(year) ? prev.filter(y => y !== year) : [...prev, year].sort((a, b) => a - b));
    invalidate(false);
  };

  const setPreset = (years: number[]) => {
    setSelectedYears([...years].sort((a, b) => a - b));
    invalidate(false);
  };

  const toggleFault = (key: keyof FaultInjection) => {
    setFaults(prev => ({ ...prev, [key]: !prev[key] }));
    if (key !== 'postDeployCorrupt') invalidate(key === 'missingNet10Sdk');
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).catch(() => { /* fallback */ });
    log(`Copié dans le presse-papiers : ${label}`, 'success');
  };

  const allBuilt = units.length > 0 && units.every(u => artifacts[u.id]?.status === 'success');
  const canDeploy = verifyState === 'passed' && allBuilt && !busy;
  const passedGates = gates.filter(g => g.status === 'pass' || g.status === 'warn').length;
  const failedBlocking = gates.filter(g => g.blocking && g.status === 'fail').length;
  const activeFaultCount = Object.values(faults).filter(Boolean).length;

  /* ---------------- INVENTAIRE REEL DU POSTE (Flask -> registre / disques Windows) ---------------- */
  const scanInventory = async (silent = false) => {
    setBusy('scan');
    setInventoryError(null);
    const invQs = `bundle=${encodeURIComponent(settings.bundleName)}&productCode=${encodeURIComponent(settings.productCode)}&upgradeCode=${encodeURIComponent(settings.upgradeCode)}`;
    if (!silent) pushLine(`> GET http://127.0.0.1:${settings.flaskPort}/api/bridge/inventory?${invQs}`, 'cmd');
    const res = await callFlaskDeployer(settings, `/api/bridge/inventory?${invQs}`, 'GET', undefined, 20000);
    if (!res.ok || res.data.ok !== true) {
      const msg = String(res.data.error || 'Backend Flask injoignable — lancez « python backend/bridge_deployer.py » sur le PC Windows équipé d’AutoCAD.');
      setInventoryError(msg);
      if (!silent) { pushLine(`[ERREUR] ${msg}`, 'err'); log(msg, 'error'); }
      setBusy(null);
      return null;
    }
    const inv = res.data as unknown as AutoCadInventory;
    setInventory(inv);
    if (!inv.windows) {
      setInventoryError(inv.message || 'Détection matérielle AutoCAD disponible uniquement sous Windows.');
      if (!silent) {
        pushLine(`[INFO] ${inv.message || 'Hôte non Windows.'}`, 'info');
        log('Détection AutoCAD : hôte non Windows — aucune installation réelle lue.', 'warn');
      }
      setBusy(null);
      return inv;
    }
    setInventoryError(null);
    setInstalledYears(inv.detectedYears);
    setPreset(inv.detectedYears);
    for (const inst of inv.installations) {
      const line = inst.supported
        ? `AutoCAD ${inst.year} (${inst.series}) → ${inst.tfm}${inst.sdkComplete ? '' : ' · SDK local incomplet'}${inst.sdkAvailable ? '' : ` · SDK .NET ${inst.requiredSdkMajor} manquant`}${inst.pluginForThisVersion ? ' · plugin déjà compatible' : ''}`
        : `Ignoré : ${inst.name} — ${inst.reason}`;
      pushLine(`[SCAN] ${line}`, inst.supported ? 'info' : 'warn');
    }
    pushLine(`[SCAN] ${inv.detectedYears.length} version(s) AutoCAD prise(s) en charge · ${inv.dotnetSdks.length} SDK .NET · ${inv.runningCount} processus AutoCAD actif(s)${inv.bundle ? ` · bundle v${inv.bundle.appVersion || '?'}` : ''}`, inv.detectedYears.length ? 'ok' : 'warn');
    if (!silent) {
      log(inv.detectedYears.length
        ? `Poste scanné : AutoCAD ${inv.detectedYears.join(', ')} détecté(s) — versions sélectionnées pour le build.`
        : 'Aucune installation AutoCAD 2015–2027 détectée sur ce poste.', inv.detectedYears.length ? 'success' : 'warn');
    }
    setBusy(null);
    return inv;
  };

  useEffect(() => {
    if (settings.runMode === 'live' && !autoScannedRef.current) {
      autoScannedRef.current = true;
      void scanInventory(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.runMode]);

  /* ---------------- LIVE PIPELINE (Flask -> PowerShell) ---------------- */
  const runLivePipeline = async (verifyOnly: boolean, targetsOverride?: number[]) => {
    const targets = targetsOverride && targetsOverride.length ? [...targetsOverride].sort((a, b) => a - b) : selectedYears;
    if (!targets.length) { log('Sélectionnez au moins une version AutoCAD (2015–2027).', 'error'); return; }
    if (!verifyOnly) {
      const running = inventory?.runningCount ?? 0;
      if (running > 0 && settings.lockPolicy === 'block') {
        const goOn = window.confirm(`AutoCAD est ouvert (${running} processus acad.exe détecté).\n\nFermez toutes les instances AutoCAD (la DLL du plugin est verrouillée), puis cliquez OK.\n\nLe pipeline compile les DLL, exécute les 10 gates de sécurité et ne copie dans ApplicationPlugins que si tout est vert.`);
        if (!goOn) { log('Déploiement reporté : fermez AutoCAD puis relancez.', 'warn'); return; }
      }
    }
    setBusy(verifyOnly ? 'verify' : 'pipeline');
    pushLine(`> POST http://127.0.0.1:${settings.flaskPort}/api/bridge/pipeline (verifyOnly=${verifyOnly})`, 'cmd');
    pushLine(`  ${generatePowerShellCommand(settings, selectedYears, verifyOnly).replace(/(-AuthToken ")[^"]*(")/, '$1<jeton-masqué>$2')}`, 'info');
    const res = await callFlaskDeployer(settings, '/api/bridge/pipeline', 'POST', {
      targets,
      strategy: settings.strategy,
      sdkMode: settings.sdkMode,
      configuration: settings.configuration,
      scope: settings.scope,
      customPluginsDir: settings.customPluginsDir,
      bundleName: settings.bundleName,
      appId: settings.appId,
      commandGroup: settings.commandGroup,
      commandPrefix: settings.commandPrefix,
      authHeader: settings.authHeader,
      productCode: settings.productCode,
      upgradeCode: settings.upgradeCode,
      appVersion: settings.appVersion,
      port: settings.port,
      requireToken: true,
      authToken: settings.authToken,
      allowedOrigins: settings.allowedOrigins,
      verifyOnly,
    });
    const stdout = String(res.data.stdout || '');
    const stderr = String(res.data.stderr || '');
    if (stdout) stdout.split(/\r?\n/).filter(Boolean).forEach(l => pushLine(l, l.includes('FAIL') || l.includes('BLOQUE') ? 'err' : l.includes('PASS') || l.includes('DEPLOYE') ? 'ok' : 'info'));
    if (stderr) stderr.split(/\r?\n/).filter(Boolean).forEach(l => pushLine(l, 'err'));

    const report = res.data.report as { gates?: { id: string; name: string; blocking: boolean; status: 'pass' | 'warn' | 'fail'; detail: string }[]; deployed?: boolean; targetBundle?: string; backup?: string } | undefined;
    if (report?.gates?.length) {
      setGates(report.gates.map(g => ({
        id: g.id, name: g.name, category: 'Compilation', blocking: g.blocking, status: g.status,
        summary: g.detail, evidence: [g.detail], durationMs: 0,
      })));
      setVerifyState(res.ok ? 'passed' : 'failed');
    } else if (!res.ok) {
      pushLine(`[ERREUR] ${String(res.data.error || 'Échec du pipeline local')}`, 'err');
      setVerifyState('failed');
    }
    const failedGateDetails = report?.gates?.filter(g => g.blocking && g.status === 'fail').map(g => `${g.id} — ${g.detail}`) ?? [];
    if (report?.deployed) {
      setDeployedYears([...targets]);
      setDeployedVersion(settings.appVersion);
      log(`Déploiement RÉEL réussi dans ${report.targetBundle || bundlePath}`, 'success');
    } else if (!res.ok) {
      const message = failedGateDetails.length
        ? `Pipeline refusé par ${failedGateDetails.length} gate(s) : ${failedGateDetails.join(' · ')}`
        : res.status === 0
          ? 'Backend Flask injoignable : vérifiez que npm run dev est lancé.'
          : String(res.data.error || `Pipeline Live en échec (HTTP ${res.status}).`);
      log(message, 'error');
    } else {
      log('Vérification Live réussie (10/10 gates).', 'success');
    }
    setBusy(null);
  };

  /* ---------------- Deploiement securise sur les versions REELLEMENT detectees ---------------- */
  const deployDetected = async () => {
    const detected = inventory?.detectedYears ?? [];
    if (!detected.length) { log('Aucune installation AutoCAD 2015–2027 détectée sur ce poste.', 'error'); return; }
    setPreset(detected);
    setTab('matrix');
    await runLivePipeline(false, detected);
  };

  /* ---------------- STEP 1: BUILD (Simulation + Real static analysis & SHA-256) ---------------- */
  const executeBuild = async (): Promise<{ ok: boolean; map: Record<string, UnitBuildArtifact> }> => {
    if (!units.length) {
      log('Sélectionnez au moins une version AutoCAD (2015–2027).', 'error');
      return { ok: false, map: {} };
    }
    setVerifyState('idle');
    setGates([]);
    pushLine(`════════════════════════════════════════════════════════════════`, 'info');
    pushLine(`> ${psCmdVerify}`, 'cmd');
    pushLine(`[BUILD] Stratégie=${settings.strategy} · ${selectedYears.length} version(s) → ${units.length} DLL(s) · SDK=${settings.sdkMode} · ${settings.configuration}`, 'info');

    const sourceFingerprint = Object.values(sources).join('|') + `|${settings.appVersion}|${settings.configuration}|${settings.bundleName}`;
    const staticErrs = diagnostics.filter(d => d.severity === 'error');
    const next: Record<string, UnitBuildArtifact> = {};
    let allOk = true;

    for (const u of units) {
      next[u.id] = { unitId: u.id, status: 'building', sdkUsed: 'NuGet', dllSizeKb: 0, sha256: '', durationMs: 0, warnings: 0 };
      setArtifacts({ ...next });
      const hasLocal = u.years.some(y => installedYears.includes(y));
      const sdkUsed: 'Local' | 'NuGet' = settings.sdkMode === 'Local' ? 'Local' : (settings.sdkMode === 'Hybrid' && hasLocal ? 'Local' : 'NuGet');
      pushLine(`> dotnet build KJLAutomationStudioBridge.csproj -c ${settings.configuration} -p:AcadYear=${u.buildYear} -p:SdkMode=${settings.sdkMode} -p:AssemblyName=${settings.bundleName}  [${u.tfm} · ${u.seriesMin}..${u.seriesMax}]`, 'cmd');
      await sleep(160);

      let err: string | undefined;
      if (settings.sdkMode === 'Local' && !hasLocal) {
        err = `SDK local introuvable : acdbmgd.dll absent de ${customPaths[u.buildYear] || `C:\\Program Files\\Autodesk\\AutoCAD ${u.buildYear}`}. Passez en mode Hybride ou NuGet.`;
      } else if (faults.missingNet10Sdk && u.tfm === 'net10.0-windows') {
        err = 'error NETSDK1045: Le SDK .NET actuel ne prend pas en charge net10.0-windows (AutoCAD 2027). Installez le SDK .NET 10.0.';
      } else if (faults.binaryFormatter2027 && u.tfm === 'net10.0-windows') {
        err = 'error SYSLIB0011: BinaryFormatter est désactivé sur .NET 10 (AutoCAD 2027).';
      } else if (staticErrs.length > 0) {
        err = `error ${staticErrs[0].code}: ${staticErrs[0].message} (${staticErrs[0].fileId})`;
      }

      if (err) {
        allOk = false;
        next[u.id] = { unitId: u.id, status: 'error', sdkUsed, dllSizeKb: 0, sha256: '', durationMs: 210, warnings: 0, error: err };
        pushLine(`  ✗ ${u.id} — ${err}`, 'err');
      } else {
        const hash = await sha256Hex(`${sourceFingerprint}|${u.id}|${u.tfm}|${u.clrAttribute}`);
        const baseKb = u.tfm.startsWith('net10') ? 54 : u.tfm.startsWith('net8') ? 52 : u.tfm === 'net45' ? 46 : 49;
        const sizeKb = baseKb + Math.max(0, commands.length - 5) * 2 + (settings.configuration === 'Debug' ? 14 : 0);
        const ms = 320 + (u.buildYear % 5) * 95;
        next[u.id] = {
          unitId: u.id, status: 'success', sdkUsed, dllSizeKb: sizeKb, sha256: hash,
          durationMs: ms, warnings: 0, builtAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
        };
        pushLine(`  ✓ ${u.folder}\\${settings.bundleName}.dll (${sizeKb} Ko, ${sdkUsed === 'Local' ? 'SDK local' : `NuGet AutoCAD.NET ${u.nugetVersion}`}, SHA256 ${hash.slice(0, 12)}…)`, 'ok');
      }
      setArtifacts({ ...next });
    }

    pushLine(
      allOk
        ? `[BUILD OK] ${units.length}/${units.length} DLL générée(s) dans .staging\\${settings.bundleName}.bundle (0 erreur).`
        : `[BUILD ÉCHEC] Compilation incomplète — le déploiement restera verrouillé.`,
      allOk ? 'ok' : 'err',
    );
    return { ok: allOk, map: next };
  };

  /* ---------------- STEP 2: VERIFY (10 Gates) ---------------- */
  const executeVerify = async (artMap: Record<string, UnitBuildArtifact>): Promise<VerifyResult> => {
    setVerifyState('running');
    pushLine(`[VERIFY] Exécution des 10 gates de vérification pré-déploiement (G01 → G10)…`, 'info');
    const res = await runVerificationGates({
      settings, selectedYears, units, artifacts: artMap, sources, packageXml, bridgeConfigJson, commands, faults,
      inspectedDlls, liveReport, pluginConflicts: inventory?.conflicts || [],
    });
    const shown: VerificationGate[] = [];
    for (const g of res.gates) {
      await sleep(75);
      shown.push(g);
      setGates([...shown]);
      pushLine(
        `  [${g.id}] ${g.status.toUpperCase().padEnd(4)} ${g.name} — ${g.summary}`,
        g.status === 'fail' ? 'err' : g.status === 'warn' ? 'warn' : 'ok',
      );
    }
    setManifest(res.manifest);
    setManifestHash(res.manifestHash);
    setVerifyState(res.passed ? 'passed' : 'failed');
    if (res.passed) {
      pushLine(`[GATE PASS] Déploiement AUTORISÉ vers ${bundlePath} (manifeste ${res.manifestHash.slice(0, 12)}…).`, 'ok');
    } else {
      pushLine(`[GATE BLOQUÉ] ${res.blockingFailures} gate(s) bloquante(s) en échec — ${bundlePath} N'A PAS été modifié.`, 'err');
    }
    return res;
  };

  /* ---------------- STEP 3: ATOMIC DEPLOY ---------------- */
  const executeDeploy = async (verifiedHash: string, verifiedManifest: Record<string, string>) => {
    const st = stampNow();
    const root = resolvePluginsRoot(settings);
    const stagePath = `${root}\\.${settings.bundleName}.staging_${st}`;
    const backupName = `${settings.bundleName}.bundle_v${deployedVersion || 'prev'}_${st}`;

    if (faults.acadProcessLocked && settings.lockPolicy !== 'block') {
      const msg = settings.lockPolicy === 'defer'
        ? `Déploiement v${settings.appVersion} planifié au prochain arrêt d'AutoCAD (staging : ${stagePath}).`
        : `Staging prêt pour NETLOAD sans écraser la DLL active : ${stagePath}\\Contents\\Win64\\${units[units.length - 1]?.folder}\\${settings.bundleName}.dll`;
      setPendingDefer(msg);
      pushLine(`[DIFFÉRÉ] ${msg}`, 'warn');
      log(msg, 'warn');
      return;
    }

    pushLine(`[DEPLOY] 1/4 Copie staging sur le même volume NTFS → ${stagePath}`, 'info');
    await sleep(180);
    if (settings.autoBackup && deployedVersion) {
      pushLine(`[DEPLOY] 2/4 Sauvegarde de v${deployedVersion} → %LOCALAPPDATA%\\KJLAutomationStudio\\Backups\\${settings.bundleName}\\${backupName}`, 'info');
      await sleep(160);
    }
    pushLine(`[DEPLOY] 3/4 Swap atomique → ${bundlePath}`, 'info');
    await sleep(180);

    if (settings.postDeployHashCheck) {
      pushLine(`[DEPLOY] 4/4 Contrôle SHA-256 post-déploiement (${Object.keys(verifiedManifest).length} fichiers)…`, 'info');
      await sleep(180);
      if (faults.postDeployCorrupt) {
        pushLine(`  ✗ MISMATCH SHA-256 sur Contents/Win64/${units[0]?.folder}/${settings.bundleName}.dll !`, 'err');
        if (settings.autoRollbackOnFail) {
          pushLine(`[ROLLBACK AUTO] Restauration immédiate de ${backupName} → ${bundlePath} (v${deployedVersion || '2.4.0'} intacte).`, 'warn');
          setSnapshots(prev => [{
            id: uid(), backupName: `${settings.bundleName}.bundle_v${settings.appVersion}_${st}_ABORTED`,
            version: settings.appVersion, timestamp: new Date().toLocaleString('fr-FR', { hour12: false }),
            targetPath: bundlePath, strategy: settings.strategy, years: [...selectedYears], unitCount: units.length,
            manifestHash: verifiedHash.slice(0, 32), status: 'rolled-back', mode: 'simulation',
            note: 'Annulé automatiquement : mismatch SHA-256 post-déploiement',
          }, ...prev]);
          log(`Échec SHA-256 post-déploiement : rollback automatique effectué vers v${deployedVersion || '2.4.0'} !`, 'error');
        } else {
          log('Mismatch SHA-256 détecté après déploiement (rollback auto désactivé).', 'error');
        }
        return;
      }
    }

    setPendingDefer(null);
    setDeployedYears([...selectedYears]);
    setDeployedVersion(settings.appVersion);
    if (!selectedYears.includes(settings.activeAcadYear) && selectedYears.length) {
      setSettings(s => ({ ...s, activeAcadYear: selectedYears[selectedYears.length - 1] }));
    }
    setSnapshots(prev => [
      {
        id: uid(),
        backupName: `${settings.bundleName}.bundle_v${settings.appVersion}_${st}`,
        version: settings.appVersion,
        timestamp: new Date().toLocaleString('fr-FR', { hour12: false }),
        targetPath: bundlePath,
        strategy: settings.strategy,
        years: [...selectedYears],
        unitCount: units.length,
        manifestHash: verifiedHash.slice(0, 32),
        status: 'active' as const,
        mode: settings.runMode,
        note: `${units.length} DLL (${selectedYears[0]}–${selectedYears[selectedYears.length - 1]}) · 10/10 gates OK`,
      },
      ...prev.map(s => s.status === 'active' ? { ...s, status: 'backup' as const } : s),
    ].slice(0, 12));
    pushLine(`[DEPLOYÉ (démo) ✓] ${settings.bundleName} v${settings.appVersion} prêt pour ${bundlePath} — redémarrez AutoCAD puis lancez les 12 tests réels.`, 'ok');
    log(`${settings.bundleName} v${settings.appVersion} vérifié (10/10) et déployé dans ${envPluginsRoot}\\${settings.bundleName}.bundle`, 'success');
  };

  /* ---------------- ACTION HANDLERS ---------------- */
  const handleBuildOnly = async () => {
    if (settings.runMode === 'live') { await runLivePipeline(true); return; }
    setBusy('build');
    const r = await executeBuild();
    setBusy(null);
    log(r.ok ? `Compilation réussie : ${units.length} DLL(s). Lancez la vérification (10 gates) avant déploiement.` : 'Compilation échouée — consultez la console MSBuild.', r.ok ? 'success' : 'error');
  };

  const handleVerifyOnly = async () => {
    if (settings.runMode === 'live') { await runLivePipeline(true); return; }
    setBusy('verify');
    const res = await executeVerify(artifacts);
    setBusy(null);
    log(res.passed ? 'Vérification réussie : déploiement déverrouillé !' : `Vérification bloquée : ${res.blockingFailures} gate(s) en échec.`, res.passed ? 'success' : 'error');
  };

  const handleBuildAndVerify = async () => {
    if (settings.runMode === 'live') { await runLivePipeline(true); return; }
    setBusy('verify');
    const b = await executeBuild();
    const res = await executeVerify(b.map);
    setBusy(null);
    log(res.passed ? 'Compilation + 10 Gates OK — déploiement déverrouillé (cliquez sur « Déployer maintenant »).' : `Vérification bloquée : ${res.blockingFailures} gate(s) en échec. ApplicationPlugins intact.`, res.passed ? 'success' : 'error');
  };

  const handleDeployOnly = async () => {
    if (!canDeploy) {
      log('Déploiement refusé : exécutez et validez d’abord les 10 gates de vérification.', 'error');
      return;
    }
    if (settings.runMode === 'live') { await runLivePipeline(false); return; }
    setBusy('deploy');
    await executeDeploy(manifestHash, manifest);
    setBusy(null);
  };

  const handleFullPipeline = async () => {
    if (settings.runMode === 'live') { await runLivePipeline(!settings.autoDeployAfterVerify); return; }
    setBusy('pipeline');
    const b = await executeBuild();
    const v = await executeVerify(b.map);
    if (!v.passed) {
      setBusy(null);
      setTab('gates');
      log(`Déploiement BLOQUÉ : ${v.blockingFailures} gate(s) bloquante(s) en échec. ApplicationPlugins intact.`, 'error');
      return;
    }
    if (settings.autoDeployAfterVerify) {
      await executeDeploy(v.manifestHash, v.manifest);
    } else {
      log('Build + 10 Gates OK — cliquez sur « Déployer » pour installer dans ApplicationPlugins.', 'success');
    }
    setBusy(null);
  };

  const handleAutoFix = (fixKey?: VerificationGate['fixKey']) => {
    if (!fixKey) return;
    if (fixKey === 'fix-csproj-private') {
      setSources(s => ({ ...s, csproj: s.csproj.replace(/<Private>\s*true\s*<\/Private>/gi, '<Private>false</Private>') }));
      invalidate(true);
      log('Correction appliquée : <Private>false</Private> restauré dans KJLAutomationStudioBridge.csproj.', 'success');
    } else if (fixKey === 'fix-csproj-implicit') {
      setSources(s => ({ ...s, csproj: s.csproj.replace(/<ImplicitUsings>[^<]*<\/ImplicitUsings>/i, '<ImplicitUsings>disable</ImplicitUsings>') }));
      invalidate(true);
      log('Correction appliquée : <ImplicitUsings>disable</ImplicitUsings> restauré.', 'success');
    } else if (fixKey === 'fix-xml-reset') {
      setPackageXmlOverride(null);
      invalidate(false);
      log('PackageContents.xml régénéré proprement depuis la matrice.', 'success');
    } else {
      setFaults(prev => ({ ...prev, [fixKey]: false }));
      invalidate(fixKey === 'missingNet10Sdk');
      log(`Anomalie simulée levée : ${fixKey}. Relancez Build → Verify → Deploy.`, 'success');
    }
  };

  const handleRollback = async (snap: DeploySnapshot) => {
    if (settings.runMode === 'live') {
      setBusy('deploy');
      const res = await callFlaskDeployer(settings, '/api/bridge/rollback', 'POST', { backupName: snap.backupName });
      setBusy(null);
      log(res.ok ? `Rollback réel effectué vers ${snap.backupName}` : String(res.data.error || 'Échec rollback'), res.ok ? 'success' : 'error');
      return;
    }
    if (faults.acadProcessLocked) {
      log('Rollback bloqué : fermez acad.exe (DLL verrouillée).', 'error');
      return;
    }
    setDeployedVersion(snap.version);
    setDeployedYears([...snap.years]);
    setSnapshots(prev => prev.map(s => s.id === snap.id ? { ...s, status: 'active' } : s.status === 'active' ? { ...s, status: 'backup' } : s));
    pushLine(`[ROLLBACK ✓] Restauré ${snap.backupName} (v${snap.version}) → ${bundlePath}`, 'warn');
    log(`Rollback effectué vers ${settings.bundleName} v${snap.version} (${snap.years.join(', ')})`, 'success');
  };

  const handleUninstall = async () => {
    if (!window.confirm(`Désinstaller ${settings.bundleName}.bundle de ${bundlePath} ? (une sauvegarde sera conservée)`)) return;
    if (settings.runMode === 'live') {
      const res = await callFlaskDeployer(settings, '/api/bridge/uninstall', 'POST');
      log(res.ok ? 'Bundle désinstallé et sauvegardé.' : String(res.data.error || 'Échec désinstallation'), res.ok ? 'success' : 'error');
      return;
    }
    if (faults.acadProcessLocked) {
      log('Désinstallation bloquée : fermez acad.exe (DLL verrouillée).', 'error');
      return;
    }
    setDeployedVersion(null);
    setDeployedYears([]);
    setSnapshots(prev => prev.map(s => s.status === 'active' ? { ...s, status: 'uninstalled' } : s));
    pushLine(`[UNINSTALL] ${bundlePath} retiré et archivé dans %LOCALAPPDATA%\\KJLAutomationStudio\\Backups.`, 'warn');
    log(`${settings.bundleName}.bundle désinstallé proprement (backup conservé).`, 'warn');
  };

  const exportZipKit = () => {
    const entries = PLUGIN_FILE_META.map(m => ({
      path: m.zipPath,
      content: m.id === 'packageXml' ? packageXml : m.id === 'bridgeCfg' ? bridgeConfigJson : (sources[m.id] || ''),
    }));
    entries.push({ path: 'README_DEPLOY.md', content: generateReadmeMd(settings, selectedYears) });
    if (Object.keys(manifest).length) {
      entries.push({
        path: 'autocad_plugin/KJLAutomationStudioBridge/Bundle/bundle.manifest.json',
        content: JSON.stringify({ bundle: settings.bundleName, version: settings.appVersion, manifestHash, files: manifest }, null, 2),
      });
    }
    if (gates.length) {
      entries.push({
        path: 'verification-report.json',
        content: JSON.stringify({ bundle: settings.bundleName, version: settings.appVersion, passed: verifyState === 'passed', targets: selectedYears, strategy: settings.strategy, gates }, null, 2),
      });
    }
    const bytes = buildZipBytes(entries);
    const filename = `${settings.bundleName}_v${settings.appVersion}_AutoCAD_2015-2027.zip`;
    downloadBytes(filename, bytes, 'application/zip');
    log(`Kit complet exporté : ${filename} (${entries.length} fichiers, ${(bytes.byteLength / 1024).toFixed(1)} Ko)`, 'success');
  };

  const unitForYear = (year: number) => units.find(u => u.years.includes(year));
  const activeUnit = unitForYear(settings.activeAcadYear) || units[units.length - 1];
  const netloadCmd = activeUnit
    ? `(command "_NETLOAD" "${bundlePath.replace(/\\/g, '/')}/Contents/Win64/${activeUnit.folder}/${settings.bundleName}.dll")`
    : '';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0a101d] slide-up">
      {/* ---------- HEADER ---------- */}
      <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 border-b border-slate-800/90 bg-[#0d1526] shrink-0">
        <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-500/25 to-orange-500/20 border border-cyan-500/35 text-cyan-300 flex items-center justify-center shrink-0">
          <PlugZap size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-extrabold text-sm text-slate-50">Bridge C# &amp; Déploiement AutoCAD</h1>
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-500/30">
              {settings.bundleName} v{settings.appVersion}
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-500/30" title="Identifiant unique propre à cette application (évite tout conflit avec d'autres plugins KJL)">
              id: {settings.appId}
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700/60">
              2015 (net45) → 2027 (net10.0)
            </span>
          </div>
          <div className="text-[11px] text-slate-400 truncate font-mono">
            {envPluginsRoot}\{settings.bundleName}.bundle · :{settings.port} · {settings.commandPrefix}*
          </div>
        </div>

        {/* Mode toggle: Simulation vs Live */}
        <div className="flex rounded-md overflow-hidden border border-slate-700/70 text-[11px] font-bold shrink-0">
          <button
            onClick={() => updateSettings({ runMode: 'simulation' }, false)}
            className={`px-2.5 py-1.5 transition-colors ${settings.runMode === 'simulation' ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400 hover:text-slate-200'}`}
            title="Mode hors-ligne : analyse C#/XML/SHA-256 réelle + pré-contrôle local sans AutoCAD"
          >
            Démo hors-ligne
          </button>
          <button
            onClick={() => { updateSettings({ runMode: 'live' }, false); setConnected(Boolean(liveReport?.ok)); }}
            className={`px-2.5 py-1.5 transition-colors ${settings.runMode === 'live' ? 'bg-emerald-500/25 text-emerald-200' : 'bg-slate-900 text-slate-400 hover:text-slate-200'}`}
            title="Vrai Bridge HTTP 127.0.0.1 (zéro mock, aucun fallback) pour le Workflow, les tests et le déploiement"
          >
            Bridge Réel (Live)
          </button>
        </div>

        <button onClick={exportZipKit} className={btnGhost} title="Télécharger le projet C# complet + scripts PowerShell + Flask">
          <Archive size={13} className="text-cyan-300" /> Kit .ZIP
        </button>
        <button
          disabled={!!busy || !units.length}
          onClick={() => void handleFullPipeline()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-gradient-to-r from-cyan-500 to-emerald-400 hover:from-cyan-400 hover:to-emerald-300 text-slate-950 text-xs font-black shadow-lg shadow-cyan-500/20 disabled:opacity-40 shrink-0"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          {settings.autoDeployAfterVerify ? 'Build → Verify → Deploy' : 'Build → Verify'}
        </button>
      </div>

      {/* ---------- SUB-TABS + 4-STEP GATE INDICATOR ---------- */}
      <div className="flex items-center gap-1 px-3 h-10 border-b border-slate-800/80 bg-[#0b1220] shrink-0 overflow-x-auto">
        {([
          { id: 'matrix', icon: Hammer, label: 'Matrice & Build', badge: `${selectedYears.length}/13`, tone: 'slate' },
          {
            id: 'gates', icon: ShieldCheck, label: 'Gates QA',
            badge: gates.length ? `${passedGates}/10` : '10',
            tone: verifyState === 'passed' ? 'emerald' : verifyState === 'failed' ? 'rose' : verifyState === 'stale' ? 'amber' : 'slate',
          },
          {
            id: 'code', icon: Code2, label: 'Code C# & Plugin',
            badge: diagErrors ? `${diagErrors} err` : `${commands.length} cmd`,
            tone: diagErrors ? 'rose' : 'slate',
          },
          {
            id: 'deploy', icon: Package, label: 'Bundle & Déploiement',
            badge: deployedVersion ? `v${deployedVersion}` : 'aucun',
            tone: deployedVersion ? 'cyan' : 'slate',
          },
          {
            id: 'tester', icon: Activity, label: 'Tests Réels & HTTP',
            badge: liveReport ? `${liveReport.passed}/${liveReport.total}` : `:${settings.port}`,
            tone: liveReport ? (liveReport.ok ? 'emerald' : 'rose') : 'amber',
          },
        ] as const).map(t => {
          const active = tab === t.id;
          const badgeCls =
            t.tone === 'emerald' ? 'bg-emerald-500/20 text-emerald-300'
            : t.tone === 'rose' ? 'bg-rose-500/25 text-rose-300'
            : t.tone === 'amber' ? 'bg-amber-500/20 text-amber-300'
            : t.tone === 'cyan' ? 'bg-cyan-500/20 text-cyan-200'
            : 'bg-slate-800 text-slate-400';
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11.5px] font-bold transition-colors ${active ? 'bg-cyan-500/18 text-cyan-200 border border-cyan-500/35' : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200 border border-transparent'}`}
            >
              <t.icon size={13} />
              {t.label}
              <span className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded-full ${badgeCls}`}>{t.badge}</span>
            </button>
          );
        })}

        <div className="flex-1 min-w-4" />

        {/* Mini pipeline status stepper */}
        <div className="hidden xl:flex items-center gap-1.5 text-[10px] font-mono shrink-0">
          <StepPill n="1" label={`${units.length} DLL`} state={units.length ? 'ok' : 'idle'} onClick={() => setTab('matrix')} />
          <span className="text-slate-700">→</span>
          <StepPill n="2" label="Build" state={busy === 'build' ? 'run' : allBuilt ? 'ok' : Object.values(artifacts).some(a => a.status === 'error') ? 'err' : 'idle'} onClick={() => setTab('matrix')} />
          <span className="text-slate-700">→</span>
          <StepPill n="3" label={verifyState === 'passed' ? 'Gate OK' : verifyState === 'failed' ? 'Bloqué' : verifyState === 'stale' ? 'À revérifier' : 'Gate'} state={verifyState === 'running' ? 'run' : verifyState === 'passed' ? 'ok' : verifyState === 'failed' ? 'err' : verifyState === 'stale' ? 'warn' : 'idle'} onClick={() => setTab('gates')} />
          <span className="text-slate-700">→</span>
          <StepPill n="4" label={canDeploy ? 'Prêt' : 'Verrouillé'} state={canDeploy ? 'ok' : 'lock'} onClick={() => setTab('deploy')} />
        </div>
      </div>

      {/* ---------- TAB BODY ---------- */}
      <div className="flex-1 min-h-0 overflow-auto p-3.5">
        {/* ===== TAB 1: MATRIX & BUILD ===== */}
        {tab === 'matrix' && (
          <div className="space-y-3">
            {/* Mode info / Live scan */}
            {settings.runMode === 'live' ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <HardDrive size={15} className="text-emerald-300 shrink-0" />
                  <span className="font-bold text-xs text-emerald-100">Poste Windows — détection réelle des installations AutoCAD</span>
                  <span className="text-[10.5px] text-slate-400">registre Autodesk, programmes désinstallés, dossiers Autodesk, SDK .NET, processus et plugin déjà déployé (lecture seule)</span>
                  <div className="ml-auto flex items-center gap-1.5">
                    {inventory && <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">scan {new Date(inventory.scannedAt).toLocaleTimeString('fr-FR')}</span>}
                    <button disabled={!!busy} onClick={() => void scanInventory()} className={btnGhost}>
                      <RefreshCw size={12} className={busy === 'scan' ? 'animate-spin' : ''} /> Scanner le poste
                    </button>
                  </div>
                </div>

                {!inventory && !inventoryError && (
                  <div className="text-[11px] text-slate-400">
                    Le scan interroge le backend Flask local (<span className="font-mono text-slate-300">/api/bridge/inventory</span>) : lecture du registre AutoCAD, des dossiers d’installation, des SDK .NET installés et des processus en cours. Aucun fichier n’est modifié.
                  </div>
                )}
                {inventoryError && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 whitespace-pre-wrap">{inventoryError}</div>
                )}

                {inventory && inventory.windows && (
                  <>
                    {inventory.installations.length === 0 ? (
                      <div className="rounded-lg border border-slate-700 bg-[#08101e] px-3 py-3 text-[11px] text-slate-400">
                        Aucune installation AutoCAD détectée (registre Autodesk, programmes désinstallés, dossiers « Program Files/Autodesk »). Vérifiez qu’AutoCAD 2015 à 2027 est installé sur ce poste, ou utilisez le mode démo et le Kit .ZIP.
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-800 bg-[#08101e] overflow-x-auto">
                        <table className="w-full text-[11px]">
                          <thead className="bg-slate-900/80 text-slate-400 text-[10px] uppercase tracking-wide">
                            <tr>
                              <th className="text-left px-2.5 py-1.5">AutoCAD</th>
                              <th className="text-left px-2.5 py-1.5">Installation / exécutable</th>
                              <th className="text-left px-2.5 py-1.5">Runtime requis</th>
                              <th className="text-left px-2.5 py-1.5">SDK local</th>
                              <th className="text-left px-2.5 py-1.5">SDK .NET</th>
                              <th className="text-left px-2.5 py-1.5">Plugin déployé</th>
                              <th className="text-left px-2.5 py-1.5">État</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inventory.installations.map((inst, idx) => (
                              <tr key={`${inst.releaseKey}-${inst.installDir}-${idx}`} className="border-t border-slate-800/70 align-top">
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-slate-100">{inst.supported ? `AutoCAD ${inst.year}` : (inst.isLt ? 'AutoCAD LT' : 'AutoCAD')}</span>
                                    {inst.series && <span className="font-mono text-[10px] text-slate-400">{inst.series}</span>}
                                    {inst.isLt && <span className="text-[8.5px] font-black px-1 rounded bg-rose-500/20 text-rose-300">LT</span>}
                                  </div>
                                  <div className="text-[9.5px] font-mono text-slate-500">{inst.source}</div>
                                </td>
                                <td className="px-2.5 py-1.5 min-w-[220px]">
                                  <div className="text-slate-300">{inst.name}</div>
                                  <div className="text-[10px] font-mono text-slate-500 break-all">{inst.exePath || inst.installDir || 'chemin inconnu'}</div>
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {inst.supported
                                    ? (<><div className="text-slate-200 font-semibold">{inst.requiredRuntime}</div><div className="text-[9.5px] font-mono text-slate-500">{inst.tfm} · SDK ≥ {inst.requiredSdkMajor}</div></>)
                                    : <span className="text-[10.5px] text-slate-400">{inst.reason || 'Non pris en charge'}</span>}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {inst.supported ? (inst.sdkComplete
                                    ? <span className="inline-flex items-center gap-1 text-emerald-300"><CheckCircle2 size={11} /> DLL locales OK</span>
                                    : <span className="inline-flex items-center gap-1 text-amber-300" title={`Manquant : ${inst.sdkDllsMissing.join(', ')}`}><AlertTriangle size={11} /> incomplet ({inst.sdkDllsMissing.length})</span>)
                                    : <span className="text-slate-600">—</span>}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {inst.supported ? (inst.sdkAvailable
                                    ? <span className="text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 size={11} /> SDK {inst.requiredSdkMajor} présent</span>
                                    : <span className="text-rose-300 inline-flex items-center gap-1"><XCircle size={11} /> SDK {inst.requiredSdkMajor} manquant</span>)
                                    : <span className="text-slate-600">—</span>}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {inst.supported ? (inst.pluginForThisVersion
                                    ? <span className="text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 size={11} /> compatible</span>
                                    : <span className="text-slate-500">non installé</span>)
                                    : <span className="text-slate-600">—</span>}
                                </td>
                                <td className="px-2.5 py-1.5 whitespace-nowrap">
                                  {inst.supported ? <span className="text-cyan-200 font-semibold">Prêt</span> : <span className="text-slate-500">Ignoré</span>}
                                  {inst.runningInstances > 0 && <div className="text-[9.5px] text-amber-300">● ouvert ({inst.runningInstances})</div>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {inventory.runningCount > 0 && (
                      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-1.5">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                        <span><strong>{inventory.runningCount} processus AutoCAD actif(s)</strong> : {inventory.running.map(proc => `PID ${proc.pid}${proc.title ? ` (${proc.title})` : ''}`).join(' | ')}. Fermez toutes les instances acad.exe avant le déploiement : la DLL du plugin est verrouillée.</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-slate-400">SDK .NET détectés :</span>
                      {inventory.dotnetSdks.length === 0
                        ? <span className="font-mono text-rose-300">aucun — installez le SDK .NET 8.0 (et 10.0 pour AutoCAD 2027)</span>
                        : inventory.dotnetSdks.map(sdk => <span key={sdk.version} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">{sdk.version}</span>)}
                      {inventory.prerequisites.filter(p => !p.ok).map(p => (
                        <span key={p.id} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/35" title={p.detail}>✗ {p.label} manquant{p.neededFor.length ? ` (AutoCAD ${p.neededFor.join(', ')})` : ''}</span>
                      ))}
                      {inventory.prerequisites.length > 0 && inventory.prerequisites.every(p => p.ok) && (
                        <span className="text-emerald-300 text-[10.5px] inline-flex items-center gap-1"><CheckCircle2 size={11} /> Tous les prérequis de compilation sont présents</span>
                      )}
                    </div>

                    {inventory.bundle && (
                      <div className="text-[11px] text-slate-400">
                        Bundle dédié installé : <span className="font-mono text-slate-300 break-all">{inventory.bundle.root}</span> · <span className="text-slate-200">v{inventory.bundle.appVersion || '?'}</span> · {inventory.bundle.entries.filter(e => e.exists).length}/{inventory.bundle.entries.length} DLL présentes · {inventory.bundle.manifestPresent ? 'manifeste SHA-256 présent' : 'manifeste absent'}
                        {inventory.bundle.error && <span className="text-rose-300"> · {inventory.bundle.error}</span>}
                      </div>
                    )}
                    {inventory.otherPlugins && inventory.otherPlugins.length > 0 && (
                      <div className="rounded-lg border border-slate-800 bg-[#08101e] px-3 py-2 text-[10.5px] text-slate-400 space-y-1">
                        <div className="font-bold text-slate-200">Autres plugins AutoCAD détectés sur ce PC (isolés, non modifiés) :</div>
                        <div className="flex flex-wrap gap-1.5">
                          {inventory.otherPlugins.map(op => (
                            <span key={op.path} className={`font-mono px-1.5 py-0.5 rounded border ${op.isLegacyKjl ? 'bg-amber-500/10 border-amber-500/35 text-amber-200' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>
                              {op.folder}{op.appVersion ? ` v${op.appVersion}` : ''} ({op.scope})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {inventory.conflicts && inventory.conflicts.length > 0 && (
                      <div className="rounded-lg border border-rose-500/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 space-y-0.5">
                        <div className="font-bold flex items-center gap-1.5"><XCircle size={13} /> Conflit(s) d’identité détecté(s) avec d’autres plugins :</div>
                        {inventory.conflicts.map((c, idx) => <div key={idx} className="font-mono text-[10.5px]">• {c.detail}</div>)}
                        <div className="text-[10px] text-rose-100/80 pt-0.5">Ouvrez « Code C# &amp; Plugin » → cliquez « ID unique » pour régénérer GUIDs, nom et commandes sans toucher aux autres plugins.</div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/70 pt-2">
                  <button disabled={!inventory?.detectedYears.length || !!busy} onClick={() => { if (!inventory) return; setPreset(inventory.detectedYears); log(`Versions AutoCAD détectées sélectionnées : ${inventory.detectedYears.join(', ')}`, 'success'); }} className={btnGhost}>
                    Utiliser les versions détectées ({inventory?.detectedYears.length ?? 0})
                  </button>
                  <button disabled={!inventory?.detectedYears.length || !!busy} onClick={() => { if (!inventory || !inventory.detectedYears.length) return; const list = inventory.detectedYears.join(', '); if (window.confirm(`Déployer ${settings.bundleName} v${settings.appVersion} pour AutoCAD ${list} ?\n\nLe pipeline compile les DLL, exécute les 10 gates de sécurité puis ne copie dans ApplicationPlugins que si tout est vert.`)) void deployDetected(); }} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-gradient-to-r from-cyan-500 to-emerald-400 hover:from-cyan-400 hover:to-emerald-300 text-slate-950 text-[11.5px] font-black disabled:opacity-40">
                    <Hammer size={12} /> Compiler, vérifier &amp; déployer ({inventory?.detectedYears.length ?? 0})
                  </button>
                  <span className="text-[10.5px] text-slate-400">Flask :{settings.flaskPort} · {inventory?.windows ? (inventory.detectedYears.length ? 'Prêt pour le pipeline réel (PowerShell + dotnet + gates G01–G10)' : 'En attente d’une installation AutoCAD prise en charge') : 'Hôte non Windows : détection matérielle indisponible'}</span>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800 bg-[#0d1526] px-3 py-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <Info size={13} className="text-cyan-300 shrink-0" />
                <span className="flex-1 min-w-[220px]">
                  <span className="text-slate-200 font-semibold">Analyse C#, XML Autoloader et SHA-256 réels.</span> Dans un navigateur, la compilation <span className="font-mono text-slate-300">dotnet build</span> et la copie NTFS sont simulées : passez en <span className="text-emerald-300 font-semibold">Bridge Réel (Live)</span> avec Flask sur le PC Windows pour détecter vos AutoCAD et déployer réellement, ou exportez le <span className="text-cyan-300 font-semibold">Kit .ZIP</span>.
                </span>
                {activeFaultCount > 0 && (
                  <button onClick={() => setTab('gates')} className="text-[10.5px] font-bold px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35">
                    {activeFaultCount} panne(s) simulée(s) active(s)
                  </button>
                )}
              </div>
            )}

            {/* Config & step buttons */}
            <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500 font-bold mb-1">Stratégie .bundle</span>
                <select className={inp} value={settings.strategy} onChange={e => updateSettings({ strategy: e.target.value as BuildStrategy })}>
                  <option value="Family">Par famille binaire (7 DLL max · recommandé)</option>
                  <option value="PerYear">Strict par année (13 DLL isolées)</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500 font-bold mb-1">Source SDK AutoCAD</span>
                <select className={inp} value={settings.sdkMode} onChange={e => updateSettings({ sdkMode: e.target.value as SdkMode })}>
                  <option value="Hybrid">Hybride (Local sinon NuGet)</option>
                  <option value="NuGet">NuGet AutoCAD.NET (sans AutoCAD installé)</option>
                  <option value="Local">Local / ObjectARX uniquement</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500 font-bold mb-1">Config</span>
                <select className={inp} value={settings.configuration} onChange={e => updateSettings({ configuration: e.target.value as BuildConfiguration })}>
                  <option value="Release">Release (x64)</option>
                  <option value="Debug">Debug (x64 + PDB)</option>
                </select>
              </label>
              <label className="block">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500 font-bold mb-1">Instance active</span>
                <select className={inp + ' font-mono'} value={settings.activeAcadYear} onChange={e => updateSettings({ activeAcadYear: Number(e.target.value) }, false)}>
                  {ACAD_RELEASES.map(r => <option key={r.year} value={r.year}>AutoCAD {r.year} ({r.series})</option>)}
                </select>
              </label>

              <div className="flex-1" />

              <div className="flex flex-wrap items-center gap-1.5">
                <button disabled={!!busy || !units.length} onClick={() => void handleBuildOnly()} className={btnGhost}>
                  <Hammer size={13} className="text-cyan-300" /> 1. Compiler
                </button>
                <button disabled={!!busy || !units.length} onClick={() => void handleVerifyOnly()} className={btnGhost}>
                  <ShieldCheck size={13} className="text-amber-300" /> 2. Vérifier (10)
                </button>
                <button
                  disabled={!canDeploy}
                  onClick={() => void handleDeployOnly()}
                  title={canDeploy ? `Déployer dans ${bundlePath}` : 'Verrouillé : compilez et validez les 10 gates d’abord'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11.5px] font-bold border transition-colors ${canDeploy ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400' : 'bg-slate-900 text-slate-500 border-slate-800 cursor-not-allowed'}`}
                >
                  {canDeploy ? <Unlock size={13} /> : <Lock size={13} />} 3. Déployer
                </button>
              </div>
            </div>

            {/* Presets row */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">Sélection :</span>
              {[
                ['Toutes (2015–2027)', ACAD_RELEASES.map(r => r.year)],
                ['Modernes .NET 8/10 (2025–2027)', [2025, 2026, 2027]],
                ['LTS (2021–2027)', [2021, 2022, 2023, 2024, 2025, 2026, 2027]],
                ['Legacy .NET 4.x (2015–2024)', [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024]],
                ['Installées', installedYears],
                ['Aucune', []],
              ].map(([label, yrs]) => (
                <button key={String(label)} onClick={() => setPreset(yrs as number[])} className="text-[10.5px] font-semibold px-2 py-1 rounded bg-slate-800/70 hover:bg-cyan-500/20 hover:text-cyan-200 border border-slate-700/50 text-slate-300">
                  {String(label)}
                </button>
              ))}
              <span className="ml-auto text-[11px] font-mono text-slate-400">
                <strong className="text-cyan-300">{selectedYears.length}</strong> version(s) → <strong className="text-slate-100">{units.length}</strong> DLL compilée(s)
              </span>
            </div>

            {/* 13-version Matrix Table */}
            <div className="rounded-xl border border-slate-800 bg-[#0d1526] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-900/80 text-slate-400 text-[10.5px] uppercase tracking-wide">
                    <tr>
                      <th className="px-2.5 py-2 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={selectedYears.length === ACAD_RELEASES.length}
                          onChange={e => setPreset(e.target.checked ? ACAD_RELEASES.map(r => r.year) : [])}
                          className="accent-cyan-400"
                        />
                      </th>
                      <th className="text-left px-2.5 py-2">Version AutoCAD</th>
                      <th className="text-left px-2.5 py-2">Série</th>
                      <th className="text-left px-2.5 py-2">SDK / TFM</th>
                      <th className="text-left px-2.5 py-2">Dossier .bundle</th>
                      <th className="text-left px-2.5 py-2">Source SDK</th>
                      <th className="text-left px-2.5 py-2">Compilation</th>
                      <th className="text-left px-2.5 py-2">Déployé</th>
                      <th className="px-2 py-2 w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {ACAD_RELEASES.map(r => {
                      const isSel = selectedYears.includes(r.year);
                      const isInst = installedYears.includes(r.year);
                      const u = unitForYear(r.year);
                      const art = u ? artifacts[u.id] : undefined;
                      const isDep = deployedYears.includes(r.year) && deployedVersion !== null;
                      const isExp = expandedYear === r.year;
                      const isShared = u && settings.strategy === 'Family' && u.buildYear !== r.year;
                      return (
                        <FragmentRow
                          key={r.year}
                          expanded={isExp}
                          main={
                            <tr className={`border-t border-slate-800/70 transition-colors ${isSel ? 'hover:bg-slate-800/35' : 'opacity-45 hover:opacity-75'}`}>
                              <td className="px-2.5 py-1.5 text-center" style={{ borderLeft: `3px solid ${r.badgeColor}` }}>
                                <input type="checkbox" checked={isSel} onChange={() => toggleYear(r.year)} className="accent-cyan-400" />
                              </td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-100">AutoCAD {r.year}</span>
                                  {r.breakLabel && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">{r.breakLabel}</span>
                                  )}
                                  {settings.activeAcadYear === r.year && (
                                    <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200">ACTIF</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-slate-300">{r.series}</td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold px-2 py-0.5 rounded" style={{ background: r.badgeColor + '20', color: r.badgeColor }}>
                                  {r.runtimeLabel} <span className="opacity-75 font-normal">({r.tfm})</span>
                                </span>
                              </td>
                              <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                                {u ? (
                                  <span>
                                    Win64/{u.folder}
                                    {isShared && <span className="ml-1 text-[9px] text-slate-500">(partagé {u.buildYear})</span>}
                                  </span>
                                ) : '—'}
                              </td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap">
                                <button
                                  onClick={() => {
                                    setInstalledYears(prev => prev.includes(r.year) ? prev.filter(y => y !== r.year) : [...prev, r.year]);
                                    if (settings.sdkMode === 'Local') invalidate(true);
                                  }}
                                  title="Cliquer pour basculer la présence locale simulée d'AutoCAD"
                                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${isInst ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300' : 'bg-slate-900 border-slate-700/60 text-slate-400'}`}
                                >
                                  {settings.sdkMode === 'NuGet'
                                    ? `NuGet ${r.nugetVersion}`
                                    : isInst
                                      ? 'Local ✓'
                                      : settings.sdkMode === 'Local'
                                        ? 'Absent ✗'
                                        : `NuGet ${r.nugetVersion}`}
                                </button>
                              </td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap font-mono text-[10.5px]">
                                {!isSel || !art ? <span className="text-slate-600">en attente</span>
                                  : art.status === 'building' ? <span className="text-cyan-300 inline-flex items-center gap-1"><Loader2 size={11} className="animate-spin" />build…</span>
                                  : art.status === 'success' ? <span className="text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 size={11} />{art.dllSizeKb} Ko · {art.sha256.slice(0, 8)}</span>
                                  : <span className="text-rose-300 inline-flex items-center gap-1" title={art.error}><XCircle size={11} />échec</span>}
                              </td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap text-[10.5px] font-mono">
                                {isDep ? (
                                  <span className={`px-1.5 py-0.5 rounded ${deployedVersion === settings.appVersion ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                                    v{deployedVersion}
                                  </span>
                                ) : <span className="text-slate-600">—</span>}
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                <button onClick={() => setExpandedYear(isExp ? null : r.year)} className="p-1 rounded hover:bg-slate-800 text-slate-400" title="Détails SDK & notes C#">
                                  {isExp ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                </button>
                              </td>
                            </tr>
                          }
                          detail={
                            <tr className="bg-[#08101e] border-t border-slate-800/60 select-text">
                              <td colSpan={9} className="px-4 py-2.5 text-[11px] space-y-2">
                                <div className="text-slate-300 leading-relaxed">{r.notes}</div>
                                <div className="grid md:grid-cols-3 gap-2 font-mono text-[10.5px] text-slate-400">
                                  <div><span className="text-slate-500">DefineConstants :</span> <span className="text-cyan-300">{r.defines}</span></div>
                                  <div><span className="text-slate-500">Outillage :</span> {r.ide} · {r.arch} · {r.dwgFormat}</div>
                                  <div><span className="text-slate-500">CLR :</span> {r.clrAttribute}</div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[10px] uppercase text-slate-500 font-bold">Chemin SDK local (AcadDir) :</span>
                                  <input
                                    className={inp + ' flex-1 min-w-[260px] font-mono !py-1 text-[11px]'}
                                    value={customPaths[r.year] ?? r.defaultPath}
                                    onChange={e => setCustomPaths(p => ({ ...p, [r.year]: e.target.value }))}
                                  />
                                  <span className="text-[10px] font-mono text-slate-500">NuGet : AutoCAD.NET {r.nugetVersion}</span>
                                </div>
                              </td>
                            </tr>
                          }
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* MSBuild Console + PowerShell one-liner */}
            <div className="rounded-xl border border-slate-800 bg-[#08101e] overflow-hidden select-text">
              <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-[#0d1526] border-b border-slate-800">
                <Terminal size={13} className="text-cyan-300" />
                <span className="text-[11px] font-bold text-slate-200">Sortie MSBuild / Pipeline</span>
                <span className="text-[10px] font-mono text-slate-500 truncate flex-1">{psCmdDeploy}</span>
                <button className={btnGhost + ' !py-1 !px-2 !text-[10.5px]'} onClick={() => copyText(psCmdDeploy, 'Commande PowerShell')}><Copy size={11} /> Copier PS1</button>
                <button className={btnGhost + ' !py-1 !px-2 !text-[10.5px]'} onClick={() => setBuildLog([])}>Vider</button>
              </div>
              <div ref={buildLogRef} className="p-3 font-mono text-[11px] leading-relaxed max-h-52 overflow-y-auto space-y-0.5">
                {buildLog.map(l => (
                  <div key={l.id} className={l.kind === 'err' ? 'text-rose-300' : l.kind === 'warn' ? 'text-amber-300' : l.kind === 'ok' ? 'text-emerald-300' : l.kind === 'cmd' ? 'text-cyan-200' : 'text-slate-400'}>
                    {l.text}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ===== TAB 2: GATES QA ===== */}
        {tab === 'gates' && (
          <div className="space-y-3 select-text">
            {/* Verdict Banner */}
            <div className={`rounded-xl border p-3.5 flex flex-wrap items-center gap-3 ${
              verifyState === 'passed' ? 'border-emerald-500/45 bg-emerald-500/10'
              : verifyState === 'failed' ? 'border-rose-500/45 bg-rose-500/10'
              : 'border-amber-500/35 bg-amber-500/8'
            }`}>
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                verifyState === 'passed' ? 'bg-emerald-500/20 text-emerald-300'
                : verifyState === 'failed' ? 'bg-rose-500/20 text-rose-300'
                : 'bg-amber-500/20 text-amber-300'
              }`}>
                {verifyState === 'passed' ? <ShieldCheck size={22} /> : verifyState === 'failed' ? <ShieldAlert size={22} /> : <Lock size={20} />}
              </div>
              <div className="flex-1 min-w-[220px]">
                <div className="font-black text-sm text-slate-50">
                  {verifyState === 'passed' ? 'DÉPLOIEMENT AUTORISÉ — 10/10 gates validées'
                    : verifyState === 'failed' ? `DÉPLOIEMENT BLOQUÉ — ${failedBlocking} gate(s) bloquante(s) en échec`
                    : verifyState === 'stale' ? 'VÉRIFICATION OBSOLÈTE — déploiement reverrouillé'
                    : 'DÉPLOIEMENT VERROUILLÉ — vérification requise avant copie'}
                </div>
                <div className="text-[11.5px] text-slate-300 mt-0.5">
                  {verifyState === 'passed' ? `Le bundle en staging est conforme et prêt pour le swap atomique vers ${bundlePath}.`
                    : verifyState === 'failed' ? 'Aucun fichier de ApplicationPlugins n’a été touché. Corrigez les points ci-dessous puis relancez.'
                    : 'Modifiez une cible, un fichier C# ou un paramètre → le verrou s’active automatiquement pour empêcher tout déploiement non vérifié.'}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button disabled={!!busy} onClick={() => void (allBuilt ? handleVerifyOnly() : handleBuildAndVerify())} className={btnGhost}>
                  <RefreshCw size={13} className={busy === 'verify' ? 'animate-spin' : ''} /> {allBuilt ? 'Relancer les 10 Gates' : 'Compiler & Vérifier'}
                </button>
                {gates.length > 0 && (
                  <button
                    className={btnGhost}
                    onClick={() => {
                      downloadText('kjl-bridge-verification-report.json', JSON.stringify({ bundle: settings.bundleName, version: settings.appVersion, verifyState, manifestHash, gates }, null, 2), 'application/json');
                      log('Rapport de vérification JSON exporté.', 'success');
                    }}
                  >
                    <Download size={13} /> Rapport JSON
                  </button>
                )}
                <button disabled={!canDeploy} onClick={() => void handleDeployOnly()} className={canDeploy ? 'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black' : btnGhost}>
                  {canDeploy ? <Unlock size={13} /> : <Lock size={13} />} Déployer maintenant
                </button>
              </div>
            </div>

            <div className="grid xl:grid-cols-[1fr_320px] gap-3">
              {/* 10 gates list */}
              <div className="space-y-2">
                {gates.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-8 text-center space-y-2">
                    <ShieldCheck size={32} className="mx-auto text-slate-600" />
                    <div className="font-bold text-sm text-slate-200">Aucune vérification exécutée pour cette configuration</div>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Lancez <span className="text-cyan-300 font-semibold">Build → Verify → Deploy</span> ou testez d’abord le blocage en activant une panne simulée dans le panneau de droite.
                    </p>
                    <button disabled={!!busy} onClick={() => void handleBuildAndVerify()} className={btnCyan + ' mt-2'}><Play size={13} /> Lancer la compilation &amp; les 10 gates</button>
                  </div>
                ) : (
                  gates.map(g => (
                    <div key={g.id} className={`rounded-xl border p-3 bg-[#0d1526] ${g.status === 'fail' ? 'border-rose-500/45' : g.status === 'warn' ? 'border-amber-500/35' : 'border-slate-800'}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        {g.status === 'pass' ? <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                          : g.status === 'warn' ? <AlertTriangle size={16} className="text-amber-400 shrink-0" />
                          : <XCircle size={16} className="text-rose-400 shrink-0" />}
                        <span className="font-mono text-xs font-black text-cyan-300">{g.id}</span>
                        <span className="font-bold text-xs text-slate-100">{g.name}</span>
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">{g.category}</span>
                        {g.blocking && <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-500/12 text-rose-300 border border-rose-500/25">BLOQUANT</span>}
                        <span className="ml-auto text-[10px] font-mono text-slate-500">{g.durationMs} ms</span>
                        {g.status === 'fail' && g.fixKey && (
                          <button onClick={() => handleAutoFix(g.fixKey)} className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/35 border border-cyan-500/35">
                            <Wrench size={11} /> Corriger
                          </button>
                        )}
                      </div>
                      <div className={`text-[11.5px] mt-1 ${g.status === 'fail' ? 'text-rose-200' : g.status === 'warn' ? 'text-amber-200' : 'text-slate-300'}`}>{g.summary}</div>
                      <div className="mt-2 rounded-lg bg-[#08101e] border border-slate-800/80 px-2.5 py-1.5 font-mono text-[10.5px] text-slate-400 space-y-0.5">
                        {g.evidence.map((ev, i) => <div key={i} className={ev.startsWith('✗') || g.status === 'fail' ? 'text-rose-300/90' : ''}>{ev}</div>)}
                      </div>
                      {g.remediation && <div className="mt-1.5 text-[11px] text-amber-200/90">Remédiation : {g.remediation}</div>}
                    </div>
                  ))
                )}
              </div>

              {/* Fault injection workbench */}
              <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2.5 h-fit">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5"><ShieldAlert size={14} className="text-amber-300" /> Banc de test de blocage</span>
                  {activeFaultCount > 0 && (
                    <button onClick={() => { setFaults(EMPTY_FAULTS); invalidate(false); }} className="text-[10px] text-cyan-300 font-bold hover:underline">Tout lever</button>
                  )}
                </div>
                <p className="text-[10.5px] text-slate-400 leading-snug">
                  Activez un scénario de panne pour prouver que la gate bloque réellement le déploiement (ou déclenche le rollback automatique).
                </p>
                <div className="space-y-1.5">
                  {FAULT_CATALOG.map(f => {
                    const on = faults[f.key];
                    return (
                      <label key={f.key} className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${on ? 'border-rose-500/45 bg-rose-500/10' : 'border-slate-800 bg-[#0b1220] hover:border-slate-700'}`}>
                        <input type="checkbox" checked={on} onChange={() => toggleFault(f.key)} className="mt-0.5 accent-rose-500" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-1">
                            <span className={`text-[11px] font-bold ${on ? 'text-rose-200' : 'text-slate-200'}`}>{f.label}</span>
                            <span className="text-[9px] font-mono px-1 rounded bg-slate-800 text-slate-400">{f.gate}</span>
                          </span>
                          <span className="block text-[10px] text-slate-500 leading-snug mt-0.5">{f.desc}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ===== TAB 3: CODE C# & PLUGIN ===== */}
        {tab === 'code' && (
          <BridgeCodeTab
            settings={settings}
            onUpdateSettings={updateSettings}
            sources={sources}
            onChangeSource={(id, val) => { setSources(s => ({ ...s, [id]: val })); invalidate(true); }}
            onResetSource={id => { setSources(s => ({ ...s, [id]: INITIAL_EDITABLE_SOURCES[id] })); invalidate(true); }}
            packageXml={packageXml}
            packageXmlOverride={packageXmlOverride}
            onChangePackageXml={xml => { setPackageXmlOverride(xml); invalidate(false); }}
            bridgeConfigJson={bridgeConfigJson}
            diagnostics={diagnostics}
            commands={commands}
            onCopy={copyText}
            onLog={log}
          />
        )}

        {/* ===== TAB 4: BUNDLE & DEPLOYMENT ===== */}
        {tab === 'deploy' && (
          <div className="space-y-3 select-text">
            {/* Destination card */}
            <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <FolderCheck size={16} className="text-cyan-300" />
                <span className="font-bold text-xs text-slate-100">Destination Autodesk Autoloader</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">Auto-chargé sans APPLOAD</span>
                <div className="ml-auto flex flex-wrap gap-2">
                  <button disabled={!deployedVersion || !!busy} onClick={() => void handleUninstall()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-[11px] font-bold disabled:opacity-35">
                    <Trash2 size={12} /> Désinstaller
                  </button>
                  <button disabled={!canDeploy} onClick={() => void handleDeployOnly()} className={canDeploy ? 'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black' : btnGhost}>
                    {canDeploy ? <Unlock size={13} /> : <Lock size={13} />} {canDeploy ? 'Déployer le .bundle vérifié' : 'Verrouillé (valider Gates QA)'}
                  </button>
                </div>
              </div>

              <div className="grid md:grid-cols-[240px_180px_1fr] gap-2.5">
                <label className="block">
                  <span className="text-[10px] uppercase text-slate-500 font-bold">Portée (Scope)</span>
                  <select className={inp + ' mt-1 w-full'} value={settings.scope} onChange={e => updateSettings({ scope: e.target.value as DeployScope })}>
                    <option value="User">Utilisateur · %APPDATA% (recommandé)</option>
                    <option value="AllUsers">Tous utilisateurs · %PROGRAMDATA%</option>
                    <option value="ProgramFiles">Machine · %PROGRAMFILES% (Admin)</option>
                    <option value="Custom">Chemin personnalisé</option>
                  </select>
                </label>
                {settings.scope === 'User' ? (
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-500 font-bold">Utilisateur Windows</span>
                    <input className={inp + ' mt-1 w-full font-mono'} value={settings.windowsUser} onChange={e => updateSettings({ windowsUser: e.target.value }, false)} />
                  </label>
                ) : settings.scope === 'Custom' ? (
                  <label className="block md:col-span-2">
                    <span className="text-[10px] uppercase text-slate-500 font-bold">Dossier ApplicationPlugins personnalisé</span>
                    <input className={inp + ' mt-1 w-full font-mono'} value={settings.customPluginsDir} onChange={e => updateSettings({ customPluginsDir: e.target.value })} />
                  </label>
                ) : (
                  <div className="text-[11px] text-slate-400 flex items-end pb-2">Dossier partagé Windows</div>
                )}
                {settings.scope !== 'Custom' && (
                  <label className="block">
                    <span className="text-[10px] uppercase text-slate-500 font-bold">Chemin complet résolu</span>
                    <div className="flex gap-1.5 mt-1">
                      <input readOnly value={bundlePath} className={inp + ' w-full font-mono text-[11px] text-cyan-200'} />
                      <button className={btnGhost} onClick={() => copyText(bundlePath, 'Chemin .bundle')}><Copy size={12} /></button>
                    </div>
                  </label>
                )}
              </div>

              {pendingDefer && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 font-mono">
                  {pendingDefer}
                </div>
              )}
            </div>

            <div className="grid lg:grid-cols-2 gap-3">
              {/* Bundle tree + safety options */}
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5"><FolderOpen size={14} className="text-amber-300" /> Arborescence {settings.bundleName}.bundle</span>
                    <span className="text-[10px] font-mono text-slate-500">{units.length} binaire(s) Win64</span>
                  </div>
                  <div className="rounded-lg bg-[#08101e] border border-slate-800 p-3 font-mono text-[11px] space-y-1">
                    <div className="text-amber-200 font-bold">📁 {settings.bundleName}.bundle/</div>
                    <div className="pl-4 text-slate-300 flex justify-between"><span>├── PackageContents.xml</span><span className="text-slate-500">{(manifest['PackageContents.xml'] || '').slice(0, 10) || 'auto'}</span></div>
                    <div className="pl-4 text-slate-300 flex justify-between"><span>├── bundle.manifest.json</span><span className="text-slate-500">{manifestHash ? manifestHash.slice(0, 10) : 'après vérif'}</span></div>
                    <div className="pl-4 text-amber-200/90">└── Contents/</div>
                    <div className="pl-8 text-slate-300">├── bridge.config.json <span className="text-slate-500">(127.0.0.1:{settings.port})</span></div>
                    <div className="pl-8 text-amber-200/90">└── Win64/</div>
                    {units.map((u, idx) => {
                      const art = artifacts[u.id];
                      const branch = idx === units.length - 1 ? '└──' : '├──';
                      return (
                        <div key={u.id} className="pl-12">
                          <div className="flex items-center gap-2">
                            <span className="text-slate-400">{branch} {u.folder}/</span>
                            <span className="text-[9.5px] px-1.5 rounded" style={{ background: u.badgeColor + '20', color: u.badgeColor }}>{u.seriesMin}{u.seriesMin !== u.seriesMax ? `..${u.seriesMax}` : ''}</span>
                            <span className="text-[9.5px] text-slate-500">{u.tfm}</span>
                          </div>
                          <div className="pl-6 flex items-center justify-between text-[10.5px]">
                            <span className={art?.status === 'success' ? 'text-emerald-300' : 'text-slate-500'}>└── {settings.bundleName}.dll</span>
                            <span className="text-slate-500">{art?.status === 'success' ? `${art.dllSizeKb} Ko · ${art.sha256.slice(0, 8)}` : 'non compilé'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2">
                  <div className="text-xs font-bold text-slate-100">Politique de déploiement atomique</div>
                  <div className="grid sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                    {([
                      ['autoBackup', 'Backup automatique avant swap'],
                      ['atomicSwap', 'Staging même volume + swap NTFS'],
                      ['unblockFiles', 'Unblock-File (retire Zone.Identifier)'],
                      ['postDeployHashCheck', 'Vérif SHA-256 post-déploiement'],
                      ['autoRollbackOnFail', 'Rollback auto si échec'],
                      ['autoDeployAfterVerify', 'Déploiement auto si 10/10 gates OK'],
                    ] as const).map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={settings[k]} onChange={e => updateSettings({ [k]: e.target.checked }, k === 'unblockFiles')} className="accent-cyan-400" />
                        {label}
                      </label>
                    ))}
                  </div>
                  <label className="block pt-1">
                    <span className="text-[10px] uppercase text-slate-500 font-bold">Si acad.exe verrouille une DLL</span>
                    <select className={inp + ' mt-1 w-full'} value={settings.lockPolicy} onChange={e => updateSettings({ lockPolicy: e.target.value as LockPolicy })}>
                      <option value="block">Bloquer strictement le déploiement (recommandé)</option>
                      <option value="defer">Planifier dans le staging au prochain arrêt</option>
                      <option value="netload">Préparer le staging pour test NETLOAD</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* Rollback history + Quick commands + XML preview */}
              <div className="space-y-3">
                <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5"><RotateCcw size={13} className="text-cyan-300" /> Historique &amp; Rollback</span>
                    <span className="text-[10px] font-mono text-slate-500">%LOCALAPPDATA%\KJLAutomationStudio\Backups</span>
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {snapshots.map(s => (
                      <div key={s.id} className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-center gap-2 ${s.status === 'active' ? 'border-emerald-500/40 bg-emerald-500/8' : s.status === 'rolled-back' ? 'border-rose-500/35 bg-rose-500/8' : 'border-slate-800 bg-[#0b1220]'}`}>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-100">v{s.version}</span>
                            <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${s.status === 'active' ? 'bg-emerald-500/20 text-emerald-300' : s.status === 'rolled-back' ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-800 text-slate-400'}`}>
                              {s.status === 'active' ? 'ACTIF' : s.status === 'rolled-back' ? 'ANNULÉ' : s.status === 'uninstalled' ? 'ARCHIVÉ' : 'BACKUP'}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">{s.timestamp}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">{s.note}</div>
                        </div>
                        {s.status !== 'active' && s.status !== 'rolled-back' && (
                          <button onClick={() => void handleRollback(s)} className={btnGhost + ' !py-1 !px-2 !text-[10.5px] shrink-0'}>
                            <RotateCcw size={11} /> Restaurer
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2">
                  <div className="text-xs font-bold text-slate-100">Commandes Windows prêtes à l’emploi</div>
                  {[
                    ['Build + Verify + Deploy', psCmdDeploy],
                    ['Vérifier uniquement (sans toucher AppData)', psCmdVerify],
                    ['Rollback dernière sauvegarde', '.\\scripts\\Build-Verify-Deploy-Bridge.ps1 -Rollback'],
                    ...(netloadCmd ? [['Chargement manuel AutoCAD (NETLOAD)', netloadCmd]] : []),
                  ].map(([label, cmd]) => (
                    <div key={label} className="space-y-0.5">
                      <div className="text-[10px] text-slate-500 font-semibold">{label}</div>
                      <div className="flex items-center gap-1.5 bg-[#08101e] border border-slate-800 rounded px-2 py-1">
                        <code className="text-[10px] font-mono text-cyan-200 truncate flex-1">{cmd}</code>
                        <button onClick={() => copyText(cmd, label)} className="text-slate-400 hover:text-cyan-300 shrink-0"><Copy size={12} /></button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5"><FileCode2 size={13} className="text-amber-300" /> PackageContents.xml</span>
                    <button onClick={() => downloadText('PackageContents.xml', packageXml, 'application/xml')} className={btnGhost + ' !py-0.5 !px-2 !text-[10px]'}><Download size={11} /> XML</button>
                  </div>
                  <pre className="rounded-lg bg-[#08101e] border border-slate-800 p-2.5 font-mono text-[10px] leading-relaxed text-slate-300 max-h-44 overflow-auto">{packageXml}</pre>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ===== TAB 5: HTTP TESTER ===== */}
        {tab === 'tester' && (
          <BridgeTesterTab
            settings={settings}
            onUpdateSettings={updateSettings}
            connected={connected}
            setConnected={setConnected}
            entities={entities}
            layers={layers}
            liveReport={liveReport}
            onLiveReport={r => { setLiveReport(r); setVerifyState(prev => prev === 'idle' ? 'idle' : 'stale'); }}
            inspectedDlls={inspectedDlls}
            onInspectedDlls={list => { setInspectedDlls(list); setVerifyState(prev => prev === 'idle' ? 'idle' : 'stale'); }}
            onSyncLiveDwg={onSyncLiveDwg}
            onHighlightInWorkflow={onHighlightInWorkflow}
            onCopy={copyText}
            onLog={log}
          />
        )}
      </div>
    </div>
  );
}

function FragmentRow({ expanded, main, detail }: { expanded: boolean; main: React.ReactNode; detail: React.ReactNode }) {
  return <>{main}{expanded ? detail : null}</>;
}

function StepPill({ n, label, state, onClick }: { n: string; label: string; state: 'idle' | 'run' | 'ok' | 'warn' | 'err' | 'lock'; onClick: () => void }) {
  const cls =
    state === 'ok' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
    : state === 'run' ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40'
    : state === 'err' ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
    : state === 'warn' ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
    : 'bg-slate-900 text-slate-500 border-slate-800';
  return (
    <button onClick={onClick} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border ${cls}`}>
      {state === 'lock' ? <Lock size={9} /> : state === 'ok' ? <CheckCircle2 size={9} /> : state === 'err' ? <XCircle size={9} /> : <span>{n}.</span>}
      {label}
    </button>
  );
}

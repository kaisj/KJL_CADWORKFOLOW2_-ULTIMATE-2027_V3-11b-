import { useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Copy, Crosshair, Download, FileCheck2, FolderSearch,
  HardDriveDownload, Loader2, Play, Send, ShieldAlert, ShieldCheck, Terminal, Trash2,
  Upload, XCircle,
} from 'lucide-react';
import { CadEnt, LayerRow } from '../catalog';
import { BridgeSettings, resolveBundlePath } from './acadMatrix';
import {
  BRIDGE_ENDPOINTS, BridgeCallResult, BridgeEndpointSpec, LiveDwgSnapshot,
  buildBridgeUrl, callFlaskDeployer, callLiveEndpoint, simulateBridgeCall, syncDocumentFromLiveBridge,
} from './bridgeClient';
import { PeInspectionReport, inspectPeBinary } from './peInspector';
import { RealBridgeReport, RealProbeResult, runRealBridgeTestSuite } from './realBridgeVerifier';
import { downloadText } from './zipBuilder';

interface Props {
  settings: BridgeSettings;
  onUpdateSettings: (patch: Partial<BridgeSettings>, invalidate?: boolean) => void;
  connected: boolean;
  setConnected: (v: boolean) => void;
  entities: CadEnt[];
  layers: LayerRow[];
  liveReport: RealBridgeReport | null;
  onLiveReport: (r: RealBridgeReport) => void;
  inspectedDlls: PeInspectionReport[];
  onInspectedDlls: (list: PeInspectionReport[]) => void;
  onSyncLiveDwg?: (snap: LiveDwgSnapshot) => void;
  onHighlightInWorkflow: (handles: string[], msg: string) => void;
  onCopy: (text: string, label: string) => void;
  onLog: (msg: string, kind?: 'info' | 'success' | 'error' | 'warn' | 'node') => void;
}

const btnGhost = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-800/85 hover:bg-slate-700/85 border border-slate-700/60 text-slate-200 text-[11px] font-semibold transition-colors disabled:opacity-40';

export function BridgeTesterTab({
  settings, onUpdateSettings, connected: _connected, setConnected, entities, layers,
  liveReport, onLiveReport, inspectedDlls, onInspectedDlls,
  onSyncLiveDwg, onHighlightInWorkflow, onCopy, onLog,
}: Props) {
  const [selected, setSelected] = useState<BridgeEndpointSpec>(BRIDGE_ENDPOINTS[0]);
  const [body, setBody] = useState('{}');
  const viaFlask = Boolean(settings.viaFlask);
  const setViaFlask = (v: boolean) => onUpdateSettings({ viaFlask: v }, false);
  const [token, setToken] = useState(settings.authToken);
  const [allowOfflinePreview, setAllowOfflinePreview] = useState(false);
  const [busy, setBusy] = useState<'suite' | 'send' | 'dotnet' | 'bundle' | 'sync' | 'flask-verify' | null>(null);
  const [reqCount, setReqCount] = useState(1);
  const [result, setResult] = useState<BridgeCallResult | null>(null);
  const [partialProbes, setPartialProbes] = useState<RealProbeResult[]>([]);
  const [backendOutput, setBackendOutput] = useState<{ title: string; ok: boolean; text: string } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [cliLines, setCliLines] = useState<string[]>([
    `// Envoi réel via POST /api/v1/command/execute sur 127.0.0.1:${settings.port}`,
  ]);
  const dllInputRef = useRef<HTMLInputElement>(null);

  const pick = (ep: BridgeEndpointSpec) => {
    setSelected(ep);
    setBody(ep.sampleBody ?? '{}');
  };

  /** Suite 12 tests REELS — ne passe JAMAIS par un mock. */
  const runRealSuite = async () => {
    setBusy('suite');
    setPartialProbes([]);
    onLog(`[VÉRIF RÉELLE] Lancement des 12 sondes HTTP (zéro mock) vers 127.0.0.1:${settings.port}${viaFlask ? ` via Flask :${settings.flaskPort}` : ''}…`, 'node');
    const report = await runRealBridgeTestSuite(settings, {
      viaFlask,
      token: settings.requireToken ? token : '',
      onProgress: list => setPartialProbes(list),
    });
    onLiveReport(report);
    setConnected(report.ok);
    setBusy(null);
    if (report.ok) {
      onLog(`[VÉRIF RÉELLE ✓] ${report.passed}/${report.total} PASS (${report.warnings} avert.) · PID=${report.serverInfo?.pid} · v${report.serverInfo?.version}`, 'success');
    } else if (!report.reachable) {
      onLog(`[VÉRIF RÉELLE ✗] Bridge injoignable sur 127.0.0.1:${settings.port} (aucun mock utilisé). Lancez AutoCAD + ${settings.commandPrefix || 'KJLASTUDIO_'}START.`, 'error');
    } else {
      onLog(`[VÉRIF RÉELLE ✗] ${report.failed} test(s) en échec sur ${report.total} (${report.passed} PASS).`, 'error');
    }
  };

  /** Vérification côté Python (socket TCP brute + CORS Origin externe + 12 sondes). */
  const runFlaskVerifyLive = async () => {
    setBusy('flask-verify');
    const res = await callFlaskDeployer(settings.flaskPort, '/api/bridge/verify-live', 'POST', {
      port: settings.port,
      authToken: token,
      authHeader: settings.authHeader,
      appId: settings.appId,
      bundleName: settings.bundleName,
      requireToken: settings.requireToken,
    }, 30000);
    setBackendOutput({
      title: 'Python bridge_verifier.py — TCP brut + CORS + 12 sondes',
      ok: res.ok,
      text: JSON.stringify(res.data, null, 2),
    });
    setBusy(null);
    onLog(res.ok ? 'Vérification Python TCP/HTTP : PASS' : `Vérification Python TCP/HTTP : ÉCHEC (${String(res.data.error || res.data.failed + ' échec(s)')})`, res.ok ? 'success' : 'error');
  };

  /** Exécute réellement `dotnet run --project KJLAutomationStudioBridge.Tests` via Flask. */
  const runDotnetTests = async () => {
    setBusy('dotnet');
    const res = await callFlaskDeployer(settings.flaskPort, '/api/bridge/run-tests', 'POST', {}, 120000);
    const stdout = String(res.data.stdout || '');
    const stderr = String(res.data.stderr || '');
    const err = String(res.data.error || '');
    setBackendOutput({
      title: `${settings.bundleName}.Tests (dotnet run · 13 tests TCP/HTTP C#)`,
      ok: res.ok,
      text: [stdout, stderr, err].filter(Boolean).join('\n') || JSON.stringify(res.data, null, 2),
    });
    setBusy(null);
    onLog(res.ok ? `Tests C# ${settings.bundleName}.Tests : 13/13 PASS (réel)` : `Tests C# non validés : ${err || 'voir sortie'}`, res.ok ? 'success' : 'error');
  };

  /** Vérifie le vrai dossier .bundle installé sur disque via Flask. */
  const runVerifyBundleDisk = async () => {
    setBusy('bundle');
    const res = await callFlaskDeployer(settings.flaskPort, '/api/bridge/verify-bundle', 'POST', {
      bundleName: settings.bundleName,
      bundleDir: settings.scope === 'Custom' ? resolveBundlePath(settings) : '',
    }, 30000);
    setBackendOutput({
      title: `Vérification disque .bundle (PE32+ / XML / SHA-256)`,
      ok: res.ok,
      text: JSON.stringify(res.data, null, 2),
    });
    setBusy(null);
    onLog(res.ok ? 'Bundle sur disque vérifié : OK' : `Bundle sur disque : ${String(res.data.error || 'erreurs détectées')}`, res.ok ? 'success' : 'error');
  };

  /** Synchronise le vrai DWG actif d'AutoCAD dans le Workflow. */
  const handleSyncDwg = async () => {
    setBusy('sync');
    const res = await syncDocumentFromLiveBridge(settings, viaFlask);
    setBusy(null);
    if (!res.ok) {
      onLog(res.error, 'error');
      return;
    }
    setConnected(true);
    onSyncLiveDwg?.(res.snapshot);
    onLog(`DWG réel synchronisé : ${res.snapshot.document.name} (${res.snapshot.entities.length} entités, ${res.snapshot.layers.length} calques)`, 'success');
  };

  /** Inspecte de vrais fichiers .dll déposés par l'utilisateur (octets réels PE32+/CLR/SHA-256). */
  const handleDllFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const reports: PeInspectionReport[] = [];
    for (const f of Array.from(files)) {
      const buf = new Uint8Array(await f.arrayBuffer());
      const rep = await inspectPeBinary(buf, f.name);
      reports.push(rep);
      onLog(
        `[PE32+ RÉEL] ${f.name} → ${rep.ok ? `OK (${rep.machineLabel}, ${rep.targetFramework || 'CLR'}, SHA256 ${rep.sha256.slice(0, 10)}…)` : `REJETÉ : ${rep.errors[0]}`}`,
        rep.ok ? 'success' : 'error',
      );
    }
    onInspectedDlls([...reports, ...inspectedDlls].slice(0, 12));
  };

  const send = async () => {
    setBusy('send');
    const nextCount = reqCount + 1;
    setReqCount(nextCount);
    const res = allowOfflinePreview
      ? simulateBridgeCall(settings, selected.method, selected.path, body, { entities, layers, connected: true, viaFlask, token, totalRequests: nextCount })
      : await callLiveEndpoint(settings, selected.method, selected.path, body, viaFlask, settings.requireToken ? token : '');
    setResult(res);
    setBusy(null);
    if (!allowOfflinePreview && selected.id === 'health') {
      const isSim = (res.data as { simulated?: boolean })?.simulated === true;
      setConnected(res.ok && !isSim);
    }
    onLog(
      `[Bridge ${res.source}] ${selected.method} ${selected.path} → HTTP ${res.status || 'UNREACHABLE'} (${res.elapsedMs} ms)`,
      res.ok ? 'success' : 'error',
    );
  };

  const runCli = async (cmd: string) => {
    setCliLines(prev => [...prev.slice(-16), `Commande: ${cmd}`]);
    const pfx = settings.commandPrefix || 'KJLASTUDIO_';
    if (cmd === `${pfx}SELFTEST`) {
      const r = await callLiveEndpoint(settings, 'POST', '/api/v1/selftest', '{}', viaFlask, settings.requireToken ? token : '');
      setCliLines(prev => [...prev.slice(-16), r.ok ? `[RÉEL ${r.status}] ${JSON.stringify(r.data)}` : `[ÉCHEC ${r.status || 'UNREACHABLE'}] ${(r.data as { error?: { message?: string } })?.error?.message || 'Bridge injoignable'}`]);
      return;
    }
    if (cmd === `${pfx}STATUS`) {
      const r = await callLiveEndpoint(settings, 'GET', '/health', undefined, viaFlask, '');
      setCliLines(prev => [...prev.slice(-16), r.ok ? `[RÉEL ${r.status}] ${JSON.stringify(r.data)}` : `[ÉCHEC ${r.status || 'UNREACHABLE'}] Tapez ${pfx}START dans AutoCAD.`]);
      return;
    }
    const r = await callLiveEndpoint(settings, 'POST', '/api/v1/command/execute', JSON.stringify({ command: cmd, simulation: false }), viaFlask, settings.requireToken ? token : '');
    setCliLines(prev => [...prev.slice(-16), r.ok ? `[RÉEL ${r.status}] Mise en file : ${cmd}` : `[ÉCHEC ${r.status || 'UNREACHABLE'}] ${(r.data as { error?: { message?: string } })?.error?.message || 'Bridge injoignable'}`]);
  };

  const returnedHandles = (() => {
    if (!result?.ok || !result.data || typeof result.data !== 'object') return [];
    const arr = (result.data as { entities?: { handle?: string }[] }).entities;
    return Array.isArray(arr) ? arr.map(e => e.handle).filter((h): h is string => Boolean(h)) : [];
  })();

  const displayedProbes = busy === 'suite' ? partialProbes : (liveReport?.tests || []);
  const urlPreview = buildBridgeUrl(settings, selected.path, viaFlask);

  return (
    <div className="space-y-3 select-text">
      {/* ===== 1. SUITE DE VERIFICATION REELLE (ZERO MOCK) ===== */}
      <div className={`rounded-xl border p-3.5 bg-[#0d1526] space-y-3 ${
        liveReport?.ok ? 'border-emerald-500/45' : liveReport && !liveReport.ok ? 'border-rose-500/45' : 'border-cyan-500/30'
      }`}>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
            liveReport?.ok ? 'bg-emerald-500/20 text-emerald-300' : liveReport ? 'bg-rose-500/20 text-rose-300' : 'bg-cyan-500/15 text-cyan-300'
          }`}>
            {liveReport?.ok ? <ShieldCheck size={19} /> : liveReport ? <ShieldAlert size={19} /> : <ShieldCheck size={19} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold text-xs text-slate-50">Vérification RÉELLE du Bridge (12 sondes · ZÉRO MOCK)</span>
              <span className="text-[9.5px] font-mono font-black px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200 border border-cyan-500/30">
                ANTI-MOCK : rejette simulated=true
              </span>
              {liveReport?.serverInfo && (
                <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  PID {liveReport.serverInfo.pid} · v{liveReport.serverInfo.version} · {liveReport.serverInfo.realAutoCadHost ? 'acad.exe' : 'hôte TCP'}
                </span>
              )}
              {liveReport?.latency && (
                <span className="text-[9.5px] font-mono text-slate-400">
                  latence {liveReport.latency.minMs}/{liveReport.latency.avgMs}/{liveReport.latency.maxMs} ms
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {liveReport
                ? `${liveReport.ok ? 'VALIDÉ' : 'ÉCHEC'} à ${liveReport.ranAt} sur ${liveReport.endpoint} — ${liveReport.passed} PASS · ${liveReport.warnings} AVERT · ${liveReport.failed} ÉCHEC · ${liveReport.skipped} IGNORÉ`
                : 'Envoie de vraies requêtes HTTP (nonce, selftest + rollback tr.Abort, pipeline dry-run, 400/401/404, rafale concurrente). Échoue franchement si AutoCAD ne répond pas.'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              disabled={!!busy}
              onClick={() => void runRealSuite()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11.5px] font-black disabled:opacity-40"
            >
              {busy === 'suite' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              Lancer les 12 tests réels
            </button>
            <button disabled={!!busy} onClick={() => void runDotnetTests()} className={btnGhost} title="Exécute KJLAutomationStudioBridge.Tests via Flask (dotnet run)">
              {busy === 'dotnet' ? <Loader2 size={12} className="animate-spin" /> : <Terminal size={12} className="text-violet-300" />} Tests C# (13)
            </button>
            <button disabled={!!busy} onClick={() => void runFlaskVerifyLive()} className={btnGhost} title="Sondes TCP brutes + CORS Origin externe via backend/bridge_verifier.py">
              {busy === 'flask-verify' ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} className="text-sky-300" />} Sonde Python
            </button>
            <button disabled={!!busy} onClick={() => void runVerifyBundleDisk()} className={btnGhost} title="Vérifie le vrai .bundle dans ApplicationPlugins via Flask">
              {busy === 'bundle' ? <Loader2 size={12} className="animate-spin" /> : <FolderSearch size={12} className="text-amber-300" />} Vérifier .bundle
            </button>
            <button disabled={!!busy} onClick={() => void handleSyncDwg()} className={btnGhost} title="Charge le vrai DWG actif, ses calques et ses entités dans le Workflow">
              {busy === 'sync' ? <Loader2 size={12} className="animate-spin" /> : <HardDriveDownload size={12} className="text-cyan-300" />} Sync DWG réel
            </button>
            {liveReport && (
              <button
                className={btnGhost}
                onClick={() => { downloadText('kjl-bridge-real-test-report.json', JSON.stringify(liveReport, null, 2), 'application/json'); onLog('Rapport de tests réels exporté.', 'success'); }}
              >
                <Download size={12} /> JSON
              </button>
            )}
          </div>
        </div>

        {displayedProbes.length > 0 && (
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2">
            {displayedProbes.map(t => (
              <div
                key={t.id}
                className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                  t.status === 'pass' ? 'border-emerald-500/35 bg-emerald-500/6'
                  : t.status === 'warn' ? 'border-amber-500/35 bg-amber-500/6'
                  : t.status === 'fail' ? 'border-rose-500/45 bg-rose-500/10'
                  : 'border-slate-800 bg-[#08101e] opacity-60'
                }`}
              >
                <div className="flex items-center gap-1.5 font-mono font-bold">
                  {t.status === 'pass' ? <CheckCircle2 size={12} className="text-emerald-300 shrink-0" />
                    : t.status === 'warn' ? <AlertTriangle size={12} className="text-amber-300 shrink-0" />
                    : t.status === 'fail' ? <XCircle size={12} className="text-rose-300 shrink-0" />
                    : <span className="w-2.5 h-2.5 rounded-full bg-slate-600 shrink-0" />}
                  <span className="text-cyan-300">{t.id}</span>
                  <span className="truncate text-slate-200 font-sans text-[11px]">{t.name}</span>
                  <span className="ml-auto text-[9.5px] text-slate-500 shrink-0">{t.elapsedMs ? `${t.elapsedMs}ms` : t.status}</span>
                </div>
                <div className="text-[10px] text-slate-300/90 mt-0.5 leading-snug break-words">{t.detail}</div>
                {t.evidence && <div className="text-[9.5px] font-mono text-slate-500 mt-1 truncate" title={t.evidence}>{t.evidence}</div>}
              </div>
            ))}
          </div>
        )}

        {backendOutput && (
          <div className={`rounded-lg border overflow-hidden ${backendOutput.ok ? 'border-emerald-500/35' : 'border-rose-500/40'}`}>
            <div className="flex items-center justify-between px-3 py-1.5 bg-[#08101e] border-b border-slate-800 text-[11px]">
              <span className={`font-bold ${backendOutput.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {backendOutput.ok ? '✓' : '✗'} {backendOutput.title}
              </span>
              <button onClick={() => setBackendOutput(null)} className="text-[10px] text-slate-400 hover:text-slate-200">Fermer</button>
            </div>
            <pre className="p-2.5 bg-[#070d19] font-mono text-[10.5px] text-slate-300 max-h-48 overflow-auto whitespace-pre-wrap">{backendOutput.text}</pre>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500 pt-0.5 border-t border-slate-800/80">
          <span>CLI :</span>
          <button onClick={() => onCopy(`python backend/bridge_verifier.py --port ${settings.port}`, 'Commande Python verifier')} className="px-1.5 py-0.5 rounded bg-[#08101e] border border-slate-800 text-cyan-300 hover:border-cyan-500/40">
            python backend/bridge_verifier.py --port {settings.port}
          </button>
          <button onClick={() => onCopy(`.\\scripts\\Verify-Bridge-Live.ps1 -Port ${settings.port} -RunCSharpTests`, 'Commande Verify-Bridge-Live.ps1')} className="px-1.5 py-0.5 rounded bg-[#08101e] border border-slate-800 text-cyan-300 hover:border-cyan-500/40">
            .\scripts\Verify-Bridge-Live.ps1 -Port {settings.port} -RunCSharpTests
          </button>
          <button onClick={() => onCopy('dotnet run --project autocad_plugin/KJLAutomationStudioBridge.Tests -c Release', 'Commande dotnet run')} className="px-1.5 py-0.5 rounded bg-[#08101e] border border-slate-800 text-violet-300 hover:border-violet-500/40">
            dotnet run --project autocad_plugin/KJLAutomationStudioBridge.Tests -c Release
          </button>
        </div>
      </div>

      {/* ===== 2. INSPECTEUR BINAIRE REEL .DLL (PE32+ / CLR / SHA-256) ===== */}
      <div
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); void handleDllFiles(e.dataTransfer.files); }}
        className={`rounded-xl border p-3 bg-[#0d1526] transition-colors ${dragOver ? 'border-cyan-400 bg-cyan-500/10' : 'border-slate-800'}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <FileCheck2 size={15} className="text-amber-300 shrink-0" />
          <span className="text-xs font-bold text-slate-100">Inspecteur binaire réel de DLL compilée (PE32+ / CLR / SHA-256)</span>
          <span className="text-[10.5px] text-slate-400">Déposez vos vraies <code className="text-slate-200">{settings.bundleName}.dll</code> (alimente directement la Gate G05).</span>
          <div className="ml-auto flex items-center gap-1.5">
            {inspectedDlls.length > 0 && (
              <button onClick={() => onInspectedDlls([])} className={btnGhost + ' !py-1'}><Trash2 size={11} /> Vider</button>
            )}
            <button onClick={() => dllInputRef.current?.click()} className={btnGhost + ' !py-1'}>
              <Upload size={12} className="text-cyan-300" /> Choisir .dll
            </button>
            <input ref={dllInputRef} type="file" multiple accept=".dll,.exe" className="hidden" onChange={e => { void handleDllFiles(e.target.files); e.target.value = ''; }} />
          </div>
        </div>
        {inspectedDlls.length > 0 && (
          <div className="mt-2.5 grid md:grid-cols-2 gap-2">
            {inspectedDlls.map((d, i) => (
              <div key={`${d.sha256}-${i}`} className={`rounded-lg border p-2.5 text-[10.5px] font-mono ${d.ok ? 'border-emerald-500/35 bg-[#08101e]' : 'border-rose-500/45 bg-rose-500/8'}`}>
                <div className="flex items-center gap-1.5 font-bold">
                  {d.ok ? <CheckCircle2 size={13} className="text-emerald-300" /> : <XCircle size={13} className="text-rose-300" />}
                  <span className="text-slate-100 truncate">{d.filename}</span>
                  <span className="ml-auto text-slate-500">{(d.sizeBytes / 1024).toFixed(1)} Ko</span>
                </div>
                <div className="text-slate-400 mt-1">
                  Arch: <span className="text-slate-200">{d.machine} ({d.machineLabel})</span> · PE32+: {d.isPe32Plus ? 'Oui' : 'Non'} · CLR: {d.hasClr ? d.clrRva : 'Non'}
                </div>
                <div className="text-cyan-300 truncate">TFM: {d.targetFramework || '—'} {d.matchedAcadFamily ? `→ ${d.matchedAcadFamily}` : ''}</div>
                <div className="text-slate-500 truncate">SHA-256: {d.sha256}</div>
                {d.errors.map((e, k) => <div key={k} className="text-rose-300 mt-0.5">✗ {e}</div>)}
                {d.warnings.map((w, k) => <div key={k} className="text-amber-300 mt-0.5">⚠ {w}</div>)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ===== 3. CLIENT HTTP MANUEL (14 ENDPOINTS) + CLI AUTOCAD ===== */}
      <div className="grid lg:grid-cols-[290px_1fr] gap-3">
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400">Endpoints C# (v1.2)</span>
              <span className="text-[10px] font-mono text-slate-500">{BRIDGE_ENDPOINTS.length} routes</span>
            </div>
            <div className="space-y-1 max-h-[340px] overflow-y-auto pr-0.5">
              {BRIDGE_ENDPOINTS.map(ep => (
                <button
                  key={ep.id}
                  onClick={() => pick(ep)}
                  className={`w-full text-left px-2 py-1.5 rounded-md flex items-center gap-2 border transition-colors ${selected.id === ep.id ? 'bg-cyan-500/15 border-cyan-500/40 text-slate-100' : 'border-transparent hover:bg-slate-800/70 text-slate-300'}`}
                >
                  <span className={`text-[9px] font-black font-mono px-1.5 py-0.5 rounded w-11 text-center shrink-0 ${ep.method === 'GET' ? 'bg-sky-500/20 text-sky-300' : 'bg-amber-500/20 text-amber-300'}`}>{ep.method}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10.5px] font-mono truncate">{ep.path.split('?')[0]}</span>
                    <span className="block text-[9.5px] text-slate-500 truncate">{ep.label}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-wider text-slate-400">
              <Terminal size={12} className="text-cyan-300" /> Commandes AutoCAD (HTTP réel)
            </div>
            <div className="flex flex-wrap gap-1">
              {['STATUS', 'SELFTEST', 'RESTART', 'STOP'].map(s => {
                const c = `${settings.commandPrefix || 'KJLASTUDIO_'}${s}`;
                return (
                  <button key={c} onClick={() => void runCli(c)} className="text-[9.5px] font-mono px-2 py-1 rounded bg-slate-800 hover:bg-cyan-500/20 hover:text-cyan-200 border border-slate-700/60 text-slate-300">
                    {c}
                  </button>
                );
              })}
            </div>
            <div className="rounded-lg bg-[#070d19] border border-slate-800 p-2 font-mono text-[10px] leading-relaxed text-slate-300 max-h-32 overflow-y-auto break-all">
              {cliLines.map((l, i) => <div key={i} className={l.startsWith('Commande:') ? 'text-cyan-300' : l.startsWith('[RÉEL') ? 'text-emerald-300' : l.startsWith('[ÉCHEC') ? 'text-rose-300' : 'text-slate-500'}>{l}</div>)}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-3 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md overflow-hidden border border-slate-700/70 text-[11px] font-bold">
              <button onClick={() => setViaFlask(false)} className={`px-2.5 py-1.5 ${!viaFlask ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>Direct C# (:{settings.port})</button>
              <button onClick={() => setViaFlask(true)} className={`px-2.5 py-1.5 ${viaFlask ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>Via Flask (:{settings.flaskPort})</button>
            </div>
            <label className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-slate-300 cursor-pointer px-2 py-1 rounded border border-slate-700/60 bg-[#08101e]">
              <input type="checkbox" checked={allowOfflinePreview} onChange={e => setAllowOfflinePreview(e.target.checked)} className="accent-amber-400" />
              Aperçu contrat hors-ligne (démo)
            </label>
            <span className={`text-[9.5px] font-black px-2 py-1 rounded border ${!allowOfflinePreview ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200' : 'bg-amber-500/15 border-amber-500/35 text-amber-200'}`}>
              {!allowOfflinePreview ? 'HTTP RÉEL (fetch · 0 mock)' : 'DÉMO HORS-LIGNE (simulated=true)'}
            </span>
          </div>
          <div className="text-[11px] text-slate-400">{selected.desc}</div>

          <div className="flex flex-wrap sm:flex-nowrap gap-2">
            <span className={`px-2.5 py-2 rounded-md font-mono text-xs font-black shrink-0 ${selected.method === 'GET' ? 'bg-sky-500/20 text-sky-300' : 'bg-amber-500/20 text-amber-300'}`}>{selected.method}</span>
            <input readOnly value={urlPreview} className="flex-1 min-w-0 bg-[#08101e] border border-slate-700/70 rounded-md px-3 py-1.5 font-mono text-xs text-slate-200 outline-none" />
            <button onClick={() => onCopy(urlPreview, 'URL endpoint')} className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700/60 text-slate-300"><Copy size={13} /></button>
            <button disabled={!!busy} onClick={() => void send()} className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black disabled:opacity-40 shrink-0">
              {busy === 'send' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Envoyer
            </button>
          </div>

          {settings.requireToken && (
            <div className="flex items-center gap-2">
              <span className="text-[10.5px] font-mono text-slate-400 shrink-0">{settings.authHeader || 'X-KJL-Studio-Token'}:</span>
              <input value={token} onChange={e => setToken(e.target.value)} className="flex-1 bg-[#08101e] border border-slate-700/70 rounded px-2 py-1 font-mono text-xs text-slate-200 outline-none" placeholder="Jeton (modifiez-le pour tester le rejet HTTP 401)" />
            </div>
          )}

          {selected.method === 'POST' && (
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Corps JSON (DTO + Briques d’options)</div>
              <textarea
                rows={6}
                spellCheck={false}
                value={body}
                onChange={e => setBody(e.target.value)}
                className="w-full bg-[#08101e] border border-slate-700/70 rounded-lg p-2.5 font-mono text-[11px] text-sky-100 outline-none focus:border-cyan-500/60"
              />
            </div>
          )}

          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Réponse</span>
              {result && (
                <>
                  <span className={`text-[10px] font-mono font-black px-2 py-0.5 rounded ${result.ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                    HTTP {result.status || 'UNREACHABLE'}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">{result.elapsedMs} ms · {result.source}</span>
                  {returnedHandles.length > 0 && (
                    <button
                      onClick={() => onHighlightInWorkflow(returnedHandles, `Bridge HTTP : ${returnedHandles.length} entité(s) surlignée(s) dans l’aperçu DWG`)}
                      className="ml-auto inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-500/35 hover:bg-cyan-500/30"
                    >
                      <Crosshair size={11} /> Surligner {returnedHandles.length} dans le Workflow
                    </button>
                  )}
                </>
              )}
            </div>
            <pre className="rounded-lg bg-[#08101e] border border-slate-800 p-3 font-mono text-[11px] leading-relaxed text-slate-200 max-h-[260px] overflow-auto">
              {result ? JSON.stringify(result.data, null, 2) : `// Cliquez sur « Envoyer » pour interroger ${settings.bundleName} (${settings.appId}) sur 127.0.0.1:${settings.port}.`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

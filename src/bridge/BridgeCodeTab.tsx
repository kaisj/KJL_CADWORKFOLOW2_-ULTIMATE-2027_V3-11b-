import { useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Copy, Download, FileCode2, Plus, RefreshCw,
  RotateCcw, Shield, Sparkles, XCircle,
} from 'lucide-react';
import {
  BridgeSettings, DEFAULT_BUNDLE_NAME, DEFAULT_COMMAND_GROUP, DEFAULT_COMMAND_PREFIX,
  LEGACY_COLLIDED_GUIDS, RESERVED_PLUGIN_NAMES, generateGuid, generateToken,
  generateUniqueProfile, isPortInForeignRange, pickDedicatedPort,
} from './acadMatrix';
import {
  CUSTOM_CMD_ANCHOR, CustomCommandSpec, INITIAL_EDITABLE_SOURCES, PLUGIN_FILE_META,
  buildCustomCommandSnippet,
} from './pluginSources';
import { StaticDiagnostic } from './verifier';
import { downloadText } from './zipBuilder';

interface Props {
  settings: BridgeSettings;
  onUpdateSettings: (patch: Partial<BridgeSettings>, invalidate?: boolean) => void;
  sources: Record<string, string>;
  onChangeSource: (fileId: string, content: string) => void;
  onResetSource: (fileId: string) => void;
  packageXml: string;
  packageXmlOverride: string | null;
  onChangePackageXml: (xml: string | null) => void;
  bridgeConfigJson: string;
  diagnostics: StaticDiagnostic[];
  commands: string[];
  onCopy: (text: string, label: string) => void;
  onLog: (msg: string, kind?: 'info' | 'success' | 'error' | 'warn' | 'node') => void;
}

const inp = 'bg-[#0b1220] border border-slate-700/70 rounded-md px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500/60 w-full';
const btnSm = 'inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800/80 hover:bg-slate-700 border border-slate-700/60 text-[11px] font-semibold text-slate-200 transition-colors';

export function BridgeCodeTab({
  settings, onUpdateSettings, sources, onChangeSource, onResetSource,
  packageXml, packageXmlOverride, onChangePackageXml, bridgeConfigJson,
  diagnostics, commands, onCopy, onLog,
}: Props) {
  const [activeId, setActiveId] = useState('plugin');
  const [cmdName, setCmdName] = useState(`${settings.commandPrefix || DEFAULT_COMMAND_PREFIX}COUNT`);
  const [profileSuffix, setProfileSuffix] = useState('');
  const [cmdDesc, setCmdDesc] = useState('Compte les entités actives du ModelSpace');
  const [cmdWrite, setCmdWrite] = useState(false);
  const [cmdFlag, setCmdFlag] = useState<CustomCommandSpec['flag']>('Modal');
  const gutterRef = useRef<HTMLDivElement>(null);

  const meta = PLUGIN_FILE_META.find(f => f.id === activeId) || PLUGIN_FILE_META[0];
  const content =
    activeId === 'packageXml' ? packageXml
    : activeId === 'bridgeCfg' ? bridgeConfigJson
    : (sources[activeId] ?? '');
  const isReadOnly = activeId === 'bridgeCfg';
  const isDirty =
    activeId === 'packageXml' ? packageXmlOverride !== null
    : activeId === 'bridgeCfg' ? false
    : sources[activeId] !== INITIAL_EDITABLE_SOURCES[activeId];

  const fileDiags = diagnostics.filter(d => d.fileId === activeId);
  const totalErrors = diagnostics.filter(d => d.severity === 'error').length;
  const lineCount = content.split('\n').length;

  const groups: ('C# Plugin' | 'Tests Réels' | 'Manifeste & Config' | 'Déploiement & Backend')[] = [
    'C# Plugin', 'Tests Réels', 'Manifeste & Config', 'Déploiement & Backend',
  ];

  const insertCommand = () => {
    const clean = cmdName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!clean || !/^[A-Z]/.test(clean)) {
      onLog('Nom de commande invalide (doit commencer par une lettre A–Z).', 'error');
      return;
    }
    if (commands.includes(clean)) {
      onLog(`La commande ${clean} existe déjà dans BridgeCommands.cs.`, 'warn');
      return;
    }
    const cur = sources.commands || '';
    const snippet = buildCustomCommandSnippet({
      name: clean, description: cmdDesc, writeMode: cmdWrite, flag: cmdFlag,
      groupName: settings.commandGroup || DEFAULT_COMMAND_GROUP,
    });
    let next: string;
    if (cur.includes(CUSTOM_CMD_ANCHOR)) {
      next = cur.replace(CUSTOM_CMD_ANCHOR, snippet + '\n        ' + CUSTOM_CMD_ANCHOR);
    } else {
      const idx = cur.lastIndexOf('}');
      const inner = idx > 0 ? cur.lastIndexOf('}', idx - 1) : -1;
      next = inner > 0 ? cur.slice(0, inner) + '\n' + snippet + cur.slice(inner) : cur + '\n' + snippet;
    }
    onChangeSource('commands', next);
    if (packageXmlOverride !== null) onChangePackageXml(null);
    setActiveId('commands');
    setCmdName(`${settings.commandPrefix || DEFAULT_COMMAND_PREFIX}CUSTOM_${commands.length + 1}`);
    onLog(`Commande [CommandMethod("${clean}")] ajoutée dans BridgeCommands.cs et enregistrée dans PackageContents.xml (recompilation requise).`, 'success');
  };

  return (
    <div className="grid xl:grid-cols-[238px_1fr_300px] lg:grid-cols-[210px_1fr] gap-3 h-full min-h-[500px] select-text">
      {/* File explorer */}
      <div className="rounded-xl border border-slate-800 bg-[#0d1526] flex flex-col min-h-0 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between">
          <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-400">Solution C#</span>
          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${totalErrors ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
            {totalErrors ? `${totalErrors} err` : '0 err'}
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-1.5 space-y-2.5">
          {groups.map(g => (
            <div key={g}>
              <div className="px-2 pb-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-500">{g}</div>
              <div className="space-y-0.5">
                {PLUGIN_FILE_META.filter(f => f.group === g).map(f => {
                  const errs = diagnostics.filter(d => d.fileId === f.id && d.severity === 'error').length;
                  const dirty = f.id === 'packageXml' ? packageXmlOverride !== null : (!f.generated && sources[f.id] !== INITIAL_EDITABLE_SOURCES[f.id]);
                  const active = f.id === activeId;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setActiveId(f.id)}
                      title={f.role}
                      className={`w-full text-left px-2 py-1.5 rounded-md flex items-center gap-2 transition-colors ${active ? 'bg-cyan-500/18 text-cyan-100 border border-cyan-500/35' : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'}`}
                    >
                      <FileCode2 size={13} className={f.lang === 'csharp' ? 'text-violet-300 shrink-0' : f.lang === 'xml' ? 'text-amber-300 shrink-0' : f.lang === 'powershell' ? 'text-sky-300 shrink-0' : f.lang === 'python' ? 'text-emerald-300 shrink-0' : 'text-slate-400 shrink-0'} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-[11px] font-mono truncate">{f.name}</span>
                        <span className="block text-[9px] text-slate-500 truncate">{f.role}</span>
                      </span>
                      {errs > 0 && <span className="text-[9px] font-black px-1 rounded bg-rose-500/25 text-rose-300">{errs}</span>}
                      {dirty && !errs && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Modifié" />}
                      {f.generated && !dirty && <span className="text-[8px] font-mono text-slate-500 shrink-0">AUTO</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="px-3 py-2 border-t border-slate-800 text-[10px] text-slate-500 leading-snug">
          Toute édition invalide automatiquement la Gate QA et reverrouille le déploiement jusqu’à nouvelle vérification.
        </div>
      </div>

      {/* Editor */}
      <div className="rounded-xl border border-slate-800 bg-[#08101e] flex flex-col min-h-[420px] min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-[#0d1526] border-b border-slate-800">
          <span className="font-mono text-xs font-bold text-slate-100 truncate">{meta.zipPath}</span>
          {isDirty && <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">modifié</span>}
          {isReadOnly && <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">généré depuis les paramètres</span>}
          <span className="ml-auto text-[10px] font-mono text-slate-500">{lineCount} lignes · {meta.lang.toUpperCase()}</span>
          {isDirty && (
            <button
              className={btnSm}
              onClick={() => {
                if (activeId === 'packageXml') onChangePackageXml(null);
                else onResetSource(activeId);
                onLog(`${meta.name} restauré à sa version de référence.`, 'info');
              }}
            >
              <RotateCcw size={11} /> {activeId === 'packageXml' ? 'Regénérer' : 'Restaurer'}
            </button>
          )}
          <button className={btnSm} onClick={() => onCopy(content, meta.name)}><Copy size={11} /> Copier</button>
          <button className={btnSm} onClick={() => { downloadText(meta.name, content); onLog(`Fichier téléchargé : ${meta.name}`, 'success'); }}><Download size={11} /> Télécharger</button>
        </div>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          <div
            ref={gutterRef}
            className="py-3 px-2.5 text-right font-mono text-[11px] leading-[1.45rem] text-slate-600 select-none border-r border-slate-800/80 bg-[#070d19] overflow-hidden shrink-0 w-11"
          >
            {Array.from({ length: lineCount }).map((_, i) => <div key={i}>{i + 1}</div>)}
          </div>
          <textarea
            value={content}
            readOnly={isReadOnly}
            spellCheck={false}
            onScroll={e => { if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop; }}
            onChange={e => {
              if (activeId === 'packageXml') onChangePackageXml(e.target.value);
              else if (!isReadOnly) onChangeSource(activeId, e.target.value);
            }}
            className="flex-1 bg-transparent outline-none resize-none p-3 font-mono text-[11.5px] leading-[1.45rem] text-slate-100 whitespace-pre overflow-auto"
          />
        </div>

        {/* Live diagnostics bar */}
        <div className="border-t border-slate-800 bg-[#0b1220] px-3 py-2 max-h-28 overflow-y-auto space-y-1">
          {diagnostics.length === 0 ? (
            <div className="text-[11px] text-emerald-300 flex items-center gap-1.5 font-mono">
              <CheckCircle2 size={13} /> Analyse statique OK — 0 erreur, 0 avertissement (compatibilité net45 → net10.0-windows vérifiée)
            </div>
          ) : (
            (fileDiags.length ? fileDiags : diagnostics).map((d, i) => (
              <div key={i} className={`text-[11px] font-mono flex items-start gap-1.5 ${d.severity === 'error' ? 'text-rose-300' : 'text-amber-300'}`}>
                {d.severity === 'error' ? <XCircle size={12} className="mt-0.5 shrink-0" /> : <AlertTriangle size={12} className="mt-0.5 shrink-0" />}
                <button className="underline shrink-0" onClick={() => setActiveId(d.fileId)}>{d.fileId}</button>
                <span className="font-bold shrink-0">[{d.code}]</span>
                <span>{d.message}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right: Plugin settings + Command wizard */}
      <div className="space-y-3 overflow-y-auto pr-0.5 lg:col-span-2 xl:col-span-1">
        {/* Command wizard */}
        <div className="rounded-xl border border-cyan-500/30 bg-[#0d1526] p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-200">
            <Sparkles size={13} /> Créer une commande C# AutoCAD
          </div>
          <p className="text-[10.5px] text-slate-400 leading-snug">
            Génère un <span className="font-mono text-slate-200">[CommandMethod]</span> thread-safe avec <span className="font-mono">LockDocument</span> + <span className="font-mono">Transaction</span> (2015–2027) et l’ajoute au manifeste.
          </p>
          <label className="block">
            <span className="text-[10px] uppercase text-slate-500 font-bold">Nom global</span>
            <input className={inp + ' mt-0.5 font-mono uppercase'} value={cmdName} onChange={e => setCmdName(e.target.value)} placeholder="KJL_MA_COMMANDE" />
          </label>
          <label className="block">
            <span className="text-[10px] uppercase text-slate-500 font-bold">Description</span>
            <input className={inp + ' mt-0.5'} value={cmdDesc} onChange={e => setCmdDesc(e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">CommandFlags</span>
              <select className={inp + ' mt-0.5'} value={cmdFlag} onChange={e => setCmdFlag(e.target.value as CustomCommandSpec['flag'])}>
                <option value="Modal">Modal</option>
                <option value="Session">Session</option>
                <option value="UsePickSet">Modal | UsePickSet</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[11px] text-slate-300 pt-4 cursor-pointer">
              <input type="checkbox" checked={cmdWrite} onChange={e => setCmdWrite(e.target.checked)} className="accent-cyan-400" />
              Écriture DWG
            </label>
          </div>
          <button onClick={insertCommand} className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-colors">
            <Plus size={13} /> Insérer dans BridgeCommands.cs
          </button>
          <div className="flex flex-wrap gap-1 pt-1">
            {commands.map(c => <span key={c} className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/60">{c}</span>)}
          </div>
        </div>

        {/* Plugin identity & anti-conflict config */}
        <div className="rounded-xl border border-slate-800 bg-[#0d1526] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
              <Shield size={13} className="text-cyan-300" /> Identité unique &amp; Anti-conflit
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              ISOLÉ
            </span>
          </div>

          {(RESERVED_PLUGIN_NAMES.has(settings.bundleName.toLowerCase()) ||
            LEGACY_COLLIDED_GUIDS.has(settings.productCode.toUpperCase()) ||
            LEGACY_COLLIDED_GUIDS.has(settings.upgradeCode.toUpperCase()) ||
            Boolean(isPortInForeignRange(settings.port, settings.flaskPort))) && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] text-amber-200 space-y-1">
              <div className="font-bold flex items-center gap-1"><AlertTriangle size={11} /> Risque de conflit détecté</div>
              {RESERVED_PLUGIN_NAMES.has(settings.bundleName.toLowerCase()) && <div>• Nom générique ({settings.bundleName}) déjà utilisé par d’autres plugins.</div>}
              {(LEGACY_COLLIDED_GUIDS.has(settings.productCode.toUpperCase()) || LEGACY_COLLIDED_GUIDS.has(settings.upgradeCode.toUpperCase())) && <div>• GUID hérité partagé — générez une nouvelle identité unique.</div>}
              {isPortInForeignRange(settings.port, settings.flaskPort) && <div>• {isPortInForeignRange(settings.port, settings.flaskPort)}</div>}
            </div>
          )}

          <label className="block">
            <span className="text-[10px] uppercase text-slate-500 font-bold">App ID unique (vérifié sur /health)</span>
            <input className={inp + ' mt-0.5 font-mono text-[11px]'} value={settings.appId} onChange={e => onUpdateSettings({ appId: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'kjl-automation-studio-bridge' })} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Nom bundle / DLL</span>
              <input className={inp + ' mt-0.5 font-mono'} value={settings.bundleName} onChange={e => onUpdateSettings({ bundleName: e.target.value.replace(/[^A-Za-z0-9_.-]/g, '') || DEFAULT_BUNDLE_NAME })} />
            </label>
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Version (SemVer)</span>
              <input className={inp + ' mt-0.5 font-mono'} value={settings.appVersion} onChange={e => onUpdateSettings({ appVersion: e.target.value })} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Groupe AutoCAD</span>
              <input className={inp + ' mt-0.5 font-mono uppercase'} value={settings.commandGroup} onChange={e => onUpdateSettings({ commandGroup: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') || DEFAULT_COMMAND_GROUP })} />
            </label>
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Préfixe cmd</span>
              <input className={inp + ' mt-0.5 font-mono uppercase'} value={settings.commandPrefix} onChange={e => onUpdateSettings({ commandPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') || DEFAULT_COMMAND_PREFIX })} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="flex justify-between text-[10px] uppercase text-slate-500 font-bold">
                <span>Port dédié</span>
                <button className="text-cyan-300 normal-case font-semibold" onClick={() => onUpdateSettings({ port: pickDedicatedPort(settings.port, settings.flaskPort) })}>Port libre</button>
              </span>
              <input type="number" min={1024} max={65535} className={inp + ' mt-0.5 font-mono'} value={settings.port} onChange={e => onUpdateSettings({ port: Number(e.target.value) || 5280 })} />
            </label>
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Port Flask API</span>
              <input type="number" min={1024} max={65535} className={inp + ' mt-0.5 font-mono'} value={settings.flaskPort} onChange={e => onUpdateSettings({ flaskPort: Number(e.target.value) || 5000 })} />
            </label>
          </div>
          <label className="block">
            <span className="text-[10px] uppercase text-slate-500 font-bold">En-tête Auth HTTP dédié</span>
            <input className={inp + ' mt-0.5 font-mono text-[11px]'} value={settings.authHeader} onChange={e => onUpdateSettings({ authHeader: e.target.value.replace(/[^A-Za-z0-9-]/g, '') || 'X-KJL-Studio-Token' })} />
          </label>

          {/* Cloner / isoler un profil parallèle (ex. Bureau, Test, Prod) */}
          <div className="flex gap-1.5 pt-1 border-t border-slate-800/80">
            <input
              className={inp + ' font-mono text-[10.5px]'}
              value={profileSuffix}
              onChange={e => setProfileSuffix(e.target.value)}
              placeholder="Suffixe optionnel (ex. Dev, Lab)"
            />
            <button
              className={btnSm + ' shrink-0 text-cyan-200 border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20'}
              title="Génère un bundleName, appId, préfixe commandes, port, en-tête et 2 GUIDs neufs"
              onClick={() => {
                const fresh = generateUniqueProfile(profileSuffix);
                onUpdateSettings(fresh);
                onLog(`Identité unique générée : ${fresh.bundleName} (id=${fresh.appId}, port=${fresh.port}, cmd=${fresh.commandPrefix}*)`, 'success');
              }}
            >
              <RefreshCw size={11} /> ID unique
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Plateforme</span>
              <select className={inp + ' mt-0.5'} value={settings.platformFilter} onChange={e => onUpdateSettings({ platformFilter: e.target.value as 'AutoCAD*' | 'AutoCAD' })}>
                <option value="AutoCAD*">AutoCAD* (+ Civil/MEP/Map)</option>
                <option value="AutoCAD">AutoCAD seul</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Timeout (ms)</span>
              <input type="number" step={1000} min={1000} className={inp + ' mt-0.5 font-mono'} value={settings.requestTimeoutMs} onChange={e => onUpdateSettings({ requestTimeoutMs: Math.max(1000, Number(e.target.value) || 15000) })} />
            </label>
          </div>
          <div className="space-y-1.5 pt-0.5 text-[11px] text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={settings.loadOnStartup} onChange={e => onUpdateSettings({ loadOnStartup: e.target.checked })} className="accent-cyan-400" />
              LoadOnAutoCADStartup (Autoloader)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={settings.autoStart} onChange={e => onUpdateSettings({ autoStart: e.target.checked })} className="accent-cyan-400" />
              Démarrer le serveur HTTP au chargement
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={settings.requireToken} onChange={e => onUpdateSettings({ requireToken: e.target.checked })} className="accent-cyan-400" />
              Exiger <span className="font-mono text-cyan-300">{settings.authHeader}</span>
            </label>
          </div>
          {settings.requireToken && (
            <div className="flex gap-1.5">
              <input className={inp + ' font-mono text-[11px]'} value={settings.authToken} onChange={e => onUpdateSettings({ authToken: e.target.value })} />
              <button className={btnSm} title="Générer un jeton" onClick={() => onUpdateSettings({ authToken: generateToken() })}><RefreshCw size={12} /></button>
            </div>
          )}
          <div className="space-y-1.5 pt-1 border-t border-slate-800">
            <label className="block">
              <span className="flex justify-between text-[10px] uppercase text-slate-500 font-bold">
                <span>ProductCode (GUID)</span>
                <button className="text-cyan-300 normal-case font-semibold" onClick={() => onUpdateSettings({ productCode: generateGuid() })}>Nouveau</button>
              </span>
              <input className={inp + ' mt-0.5 font-mono text-[10px]'} value={settings.productCode} onChange={e => onUpdateSettings({ productCode: e.target.value })} />
            </label>
            <label className="block">
              <span className="flex justify-between text-[10px] uppercase text-slate-500 font-bold">
                <span>UpgradeCode (GUID)</span>
                <button className="text-cyan-300 normal-case font-semibold" onClick={() => onUpdateSettings({ upgradeCode: generateGuid() })}>Nouveau</button>
              </span>
              <input className={inp + ' mt-0.5 font-mono text-[10px]'} value={settings.upgradeCode} onChange={e => onUpdateSettings({ upgradeCode: e.target.value })} />
            </label>
            <label className="block">
              <span className="text-[10px] uppercase text-slate-500 font-bold">Empreinte Authenticode (optionnel)</span>
              <input className={inp + ' mt-0.5 font-mono text-[10px]'} value={settings.certThumbprint} onChange={e => onUpdateSettings({ certThumbprint: e.target.value })} placeholder="SHA1 Cert:\CurrentUser\My (SECURELOAD=2)" />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}

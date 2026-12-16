import { useEffect, useMemo, useState } from 'react';
import { dialogService } from '../design/DialogService';
import {
  AlertTriangle, ArrowDown, ArrowRight, ArrowUp, Blocks, CheckCircle2, Copy,
  Loader2, Play, Plus, Send, Trash2, X, XCircle,
} from 'lucide-react';
import {
  BRICK_CATALOG, BRICK_PHASE_META, BRICK_PRESETS, NodeBrick, brickDef,
  compileBricksToBridgeOptions, compileBricksToPipelinePayload, formatAcadPrompt, makeBrick,
} from '../bricks';
import type { BridgeSettings } from '../bridge/acadMatrix';
import { callLiveEndpoint } from '../bridge/bridgeClient';
import { nodeDef } from '../catalog';
import { AciColorField } from './AciColorField';
import type { WNode } from '../engine';

interface Props {
  node: WNode;
  simulation: boolean;
  bridgeSettings: BridgeSettings;
  onChangeBricks: (next: NodeBrick[]) => void;
  onRunNode: () => void;
  onClose: () => void;
  onLog: (msg: string, kind?: 'info' | 'success' | 'error' | 'warn' | 'node') => void;
}

export function PipelineModal({ node, simulation, bridgeSettings, onChangeBricks, onRunNode, onClose, onLog }: Props) {
  const def = nodeDef(node.defId);
  const bricks = node.bricks || [];

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !dialogService.getCurrent()) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const traces = node.brickTraces || [];
  const traceMap = useMemo(() => new Map(traces.map(t => [t.id, t])), [traces]);
  const [selectedBrickId, setSelectedBrickId] = useState<string>(BRICK_CATALOG[1].id);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveResp, setLiveResp] = useState<string | null>(null);

  const payload = useMemo(
    () => compileBricksToPipelinePayload(String(node.params.name || def.code), bricks, {
      simulation,
      atomic: node.params.atomic !== false,
      stopOnError: node.params.stopOnError !== false,
      rollbackOnError: node.params.rollbackOnError !== false,
    }),
    [node.params, def.code, bricks, simulation],
  );
  const compiledOpts = useMemo(() => compileBricksToBridgeOptions(bricks), [bricks]);
  const prompt = useMemo(() => formatAcadPrompt(def, bricks), [def, bricks]);

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= bricks.length) return;
    const c = [...bricks];
    const [it] = c.splice(i, 1);
    c.splice(j, 0, it);
    onChangeBricks(c);
  };

  const sendDryRunToRealBridge = async () => {
    setLiveBusy(true);
    const body = JSON.stringify({ ...payload, simulation: true });
    const res = await callLiveEndpoint(bridgeSettings, 'POST', '/api/v1/pipeline/execute', body, Boolean(bridgeSettings.viaFlask));
    setLiveResp(`HTTP ${res.status || 'UNREACHABLE'} (${res.elapsedMs} ms · ${res.source})\n` + JSON.stringify(res.data, null, 2));
    setLiveBusy(false);
    onLog(
      res.ok ? `Pipeline dry-run exécuté sur le vrai Bridge (${res.elapsedMs} ms)` : `Pipeline Bridge réel échoué (HTTP ${res.status || 'UNREACHABLE'})`,
      res.ok ? 'success' : 'error',
    );
  };

  const copyJson = () => {
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2)).catch(() => {});
    onLog('Payload JSON /api/v1/pipeline/execute copié.', 'success');
  };

  return (
    <div className="kjl-backdrop fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-text" onClick={onClose}>
      <div className="kjl-modal-panel kjl-glass-strong w-full max-w-[980px] max-h-[88vh] rounded-2xl border border-slate-700/80 flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800 bg-[#0b1220]">
          <div className="w-9 h-9 rounded-lg bg-teal-500/15 border border-teal-500/35 text-teal-300 flex items-center justify-center">
            <Blocks size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-extrabold text-sm text-slate-50">Éditeur de Pipeline &amp; Briques — {def.name}</div>
            <div className="font-mono text-[10.5px] text-cyan-300 truncate">{prompt}</div>
          </div>
          <button onClick={onRunNode} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black">
            <Play size={12} /> Exécuter le nœud
          </button>
          <button disabled={liveBusy} onClick={() => void sendDryRunToRealBridge()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-bold disabled:opacity-40" title="Envoie un vrai POST /api/v1/pipeline/execute (simulation=true) vers 127.0.0.1">
            {liveBusy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Tester sur Bridge réel
          </button>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-slate-800 text-slate-400"><X size={16} /></button>
        </div>

        {/* Visual horizontal flow strip */}
        <div className="px-4 py-2.5 border-b border-slate-800 bg-[#08101e] flex items-center gap-1.5 overflow-x-auto">
          <span className="shrink-0 text-[10px] font-mono font-bold px-2 py-1 rounded bg-slate-800 text-slate-300">ENTRÉE</span>
          {bricks.map((b, i) => {
            const bd = brickDef(b.brickId);
            if (!bd) return null;
            const tr = traceMap.get(b.id);
            return (
              <div key={b.id} className="flex items-center gap-1.5 shrink-0">
                <ArrowRight size={12} className="text-slate-600" />
                <div className={`px-2 py-1 rounded-lg border text-[10px] font-mono ${!b.enabled ? 'opacity-40 border-slate-800 bg-slate-900' : tr?.status === 'error' ? 'border-rose-500/50 bg-rose-500/10' : tr?.status === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-700 bg-[#0d1526]'}`}>
                  <div className="flex items-center gap-1 font-bold text-slate-100">
                    <span style={{ color: bd.color }}>{i + 1}.[{bd.key}]</span>
                    <span>{bd.name}</span>
                  </div>
                  <div className="text-[9px] text-slate-400">
                    {tr ? `${tr.inCount}→${tr.outCount} · ${tr.ms}ms` : bd.summary(b.params)}
                  </div>
                </div>
              </div>
            );
          })}
          <ArrowRight size={12} className="text-slate-600 shrink-0" />
          <span className="shrink-0 text-[10px] font-mono font-bold px-2 py-1 rounded bg-teal-500/15 border border-teal-500/35 text-teal-200">
            SORTIE {payload.atomic ? '· TX' : ''}
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-auto p-4 grid lg:grid-cols-[1.15fr_0.85fr] gap-4">
          {/* Left: step list & add bar */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <select value={selectedBrickId} onChange={e => setSelectedBrickId(e.target.value)} className="flex-1 min-w-[200px] bg-[#08101e] border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-200">
                {BRICK_CATALOG.map(b => <option key={b.id} value={b.id}>[{b.key}] {b.name} — {b.acadRef}</option>)}
              </select>
              <button onClick={() => onChangeBricks([...bricks, makeBrick(selectedBrickId)])} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-xs font-bold">
                <Plus size={13} /> Ajouter
              </button>
            </div>

            <div className="flex flex-wrap gap-1">
              {BRICK_PRESETS.map(pr => (
                <button key={pr.id} onClick={() => onChangeBricks(pr.bricks.map(x => makeBrick(x.brickId, x.params || {}, x.onError || 'stop')))} className="text-[10px] px-2 py-1 rounded bg-slate-800/80 hover:bg-teal-500/20 hover:text-teal-200 border border-slate-700/60 text-slate-300 font-semibold" title={pr.desc}>
                  {pr.name}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {bricks.map((b, i) => {
                const bd = brickDef(b.brickId);
                if (!bd) return null;
                const tr = traceMap.get(b.id);
                const ph = BRICK_PHASE_META[b.phase || bd.phase];
                return (
                  <div key={b.id} className={`rounded-xl border p-2.5 bg-[#08101e] ${!b.enabled ? 'opacity-45 border-slate-800' : 'border-slate-700/70'}`}>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={b.enabled} onChange={() => onChangeBricks(bricks.map(x => x.id === b.id ? { ...x, enabled: !x.enabled } : x))} className="accent-cyan-400" />
                      <span className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded" style={{ background: bd.color + '24', color: bd.color }}>#{i + 1} [{bd.key}]</span>
                      <span className="text-xs font-bold text-slate-100">{bd.name}</span>
                      <span className="text-[9.5px] font-mono text-slate-500">{bd.acadRef}</span>
                      <span className="text-[8.5px] font-mono px-1 rounded" style={{ background: ph.color + '1c', color: ph.color }}>{ph.short}</span>
                      <div className="ml-auto flex items-center gap-1">
                        <button disabled={i === 0} onClick={() => move(i, -1)} className="p-1 rounded hover:bg-slate-800 text-slate-400 disabled:opacity-25"><ArrowUp size={12} /></button>
                        <button disabled={i === bricks.length - 1} onClick={() => move(i, 1)} className="p-1 rounded hover:bg-slate-800 text-slate-400 disabled:opacity-25"><ArrowDown size={12} /></button>
                        <button onClick={() => onChangeBricks(bricks.filter(x => x.id !== b.id))} className="p-1 rounded hover:bg-rose-500/20 text-rose-300"><Trash2 size={12} /></button>
                      </div>
                    </div>
                    {bd.params.length > 0 && (
                      <div className="grid sm:grid-cols-3 gap-2 mt-2">
                        {bd.params.map(p => (
                          <label key={p.key} className={p.type === 'bool' ? 'flex items-center gap-1.5 text-[10.5px] text-slate-300 pt-2' : 'block'}>
                            {p.type === 'bool' ? (
                              <>
                                <input type="checkbox" checked={Boolean(b.params[p.key] ?? p.def)} onChange={e => onChangeBricks(bricks.map(x => x.id === b.id ? { ...x, params: { ...x.params, [p.key]: e.target.checked } } : x))} className="accent-cyan-400" />
                                <span className="truncate">{p.label}</span>
                              </>
                            ) : (
                              <>
                                <span className="block text-[9.5px] text-slate-500 truncate">{p.label}</span>
                                {p.type === 'select' ? (
                                  <select className="w-full bg-[#0d1526] border border-slate-700 rounded px-1.5 py-1 text-[10.5px] text-slate-200" value={String(b.params[p.key] ?? p.def)} onChange={e => onChangeBricks(bricks.map(x => x.id === b.id ? { ...x, params: { ...x.params, [p.key]: e.target.value } } : x))}>
                                    {(p.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                                  </select>
                                ) : p.type === 'number' && p.key === 'colorIndex' ? (
                                  <AciColorField value={Number(b.params[p.key] ?? p.def)} onChange={n => onChangeBricks(bricks.map(x => x.id === b.id ? { ...x, params: { ...x.params, [p.key]: n } } : x))} />
                                ) : (
                                  <input type={p.type === 'number' ? 'number' : 'text'} step="any" className="w-full bg-[#0d1526] border border-slate-700 rounded px-1.5 py-1 text-[10.5px] font-mono text-slate-200" value={String(b.params[p.key] ?? p.def)} onChange={e => onChangeBricks(bricks.map(x => x.id === b.id ? { ...x, params: { ...x.params, [p.key]: p.type === 'number' ? (e.target.value === '' ? 0 : Number(e.target.value)) : e.target.value } } : x))} />
                                )}
                              </>
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                    {tr && (
                      <div className={`mt-2 flex items-center gap-1.5 text-[10px] font-mono ${tr.status === 'ok' ? 'text-emerald-300' : tr.status === 'warn' ? 'text-amber-300' : tr.status === 'error' ? 'text-rose-300' : 'text-slate-500'}`}>
                        {tr.status === 'ok' ? <CheckCircle2 size={11} /> : tr.status === 'warn' ? <AlertTriangle size={11} /> : tr.status === 'error' ? <XCircle size={11} /> : null}
                        <span>{tr.summary}</span>
                        <span className="ml-auto text-slate-500">{tr.inCount} → {tr.outCount} · {tr.ms} ms</span>
                      </div>
                    )}
                  </div>
                );
              })}
              {!bricks.length && <div className="text-xs text-slate-500 text-center py-8 border border-dashed border-slate-800 rounded-xl">Ajoutez une brique ou cliquez un preset ci-dessus.</div>}
            </div>
          </div>

          {/* Right: compiled real Bridge DTOs */}
          <div className="space-y-3 min-w-0">
            <div className="rounded-xl border border-slate-800 bg-[#08101e] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-[#0b1220]">
                <span className="text-[10.5px] font-mono font-bold text-cyan-300">POST /api/v1/pipeline/execute</span>
                <button onClick={copyJson} className="inline-flex items-center gap-1 text-[10px] text-slate-300 hover:text-cyan-200"><Copy size={11} /> Copier</button>
              </div>
              <pre className="p-2.5 font-mono text-[10px] leading-relaxed text-slate-300 max-h-64 overflow-auto">{JSON.stringify(payload, null, 2)}</pre>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08101e] overflow-hidden">
              <div className="px-3 py-1.5 border-b border-slate-800 bg-[#0b1220] text-[10px] font-mono font-bold text-amber-300">
                Options compilées (DTO commande C#)
              </div>
              <pre className="p-2.5 font-mono text-[10px] text-slate-400 max-h-32 overflow-auto">{JSON.stringify(compiledOpts, null, 2)}</pre>
            </div>

            {liveResp && (
              <div className="rounded-xl border border-slate-700 bg-[#070d19] overflow-hidden">
                <div className="px-3 py-1.5 border-b border-slate-800 text-[10px] font-mono font-bold text-emerald-300">Réponse Bridge HTTP réel</div>
                <pre className="p-2.5 font-mono text-[10px] text-slate-200 max-h-44 overflow-auto whitespace-pre-wrap">{liveResp}</pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

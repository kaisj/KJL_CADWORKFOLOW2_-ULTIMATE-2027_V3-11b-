import { useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, Blocks, CheckCircle2, ChevronDown, ChevronRight, Copy,
  Maximize2, Plus, Search, Sparkles, Trash2, AlertTriangle, XCircle,
} from 'lucide-react';
import {
  BRICK_CATALOG, BRICK_KIND_META, BRICK_PHASE_META, BRICK_PRESETS, BrickErrorPolicy,
  BrickKind, BrickTrace, NodeBrick, brickDef, formatAcadPrompt, getRecommendedBricks, makeBrick,
} from '../bricks';
import type { NodeDef } from '../catalog';
import { AciColorField } from './AciColorField';

interface Props {
  def: NodeDef;
  bricks: NodeBrick[];
  traces?: BrickTrace[];
  onChange: (next: NodeBrick[]) => void;
  onOpenModal: () => void;
  onCopy?: (text: string, label: string) => void;
}

const inp = 'bg-[#08101e] border border-slate-700/70 rounded px-1.5 py-1 text-[11px] text-slate-200 outline-none focus:border-cyan-500/60 w-full';

export function BrickInspector({ def, bricks, traces = [], onChange, onOpenModal, onCopy }: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<BrickKind | 'all'>('all');

  const isPipeline = def.id === 'pipe.chain' || def.id === 'pipe.transaction' || def.id === 'pipe.foreach';
  const recommended = useMemo(() => getRecommendedBricks(def), [def]);
  const prompt = useMemo(() => formatAcadPrompt(def, bricks), [def, bricks]);
  const traceById = useMemo(() => new Map(traces.map(t => [t.id, t])), [traces]);

  const relevantPresets = useMemo(
    () => BRICK_PRESETS.filter(p => p.forCats.includes('*') || p.forCats.includes(def.cat)),
    [def.cat],
  );

  const catalogFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return BRICK_CATALOG.filter(b => {
      if (kindFilter !== 'all' && b.kind !== kindFilter) return false;
      if (!q) return true;
      return `${b.name} ${b.key} ${b.code} ${b.acadRef} ${b.desc}`.toLowerCase().includes(q);
    });
  }, [query, kindFilter]);

  const add = (brickId: string) => {
    const nb = makeBrick(brickId);
    onChange([...bricks, nb]);
    setExpandedId(nb.id);
  };

  const toggle = (id: string) => onChange(bricks.map(b => b.id === id ? { ...b, enabled: !b.enabled } : b));
  const remove = (id: string) => onChange(bricks.filter(b => b.id !== id));
  const move = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= bricks.length) return;
    const copy = [...bricks];
    const [item] = copy.splice(idx, 1);
    copy.splice(to, 0, item);
    onChange(copy);
  };
  const setParam = (id: string, key: string, val: string | number | boolean) =>
    onChange(bricks.map(b => b.id === id ? { ...b, params: { ...b.params, [key]: val } } : b));
  const setPolicy = (id: string, onError: BrickErrorPolicy) =>
    onChange(bricks.map(b => b.id === id ? { ...b, onError } : b));

  const applyPreset = (presetId: string) => {
    const pr = BRICK_PRESETS.find(p => p.id === presetId);
    if (!pr) return;
    const created = pr.bricks.map(x => makeBrick(x.brickId, x.params || {}, x.onError || 'stop'));
    onChange(created);
    setExpandedId(created[0]?.id || null);
  };

  return (
    <div className="space-y-3 select-text">
      {/* Ligne de commande AutoCAD en direct */}
      <div className="rounded-lg border border-cyan-500/30 bg-[#070d19] p-2">
        <div className="flex items-center justify-between text-[9.5px] uppercase tracking-wider font-bold text-cyan-300/90 mb-1">
          <span>Invite AutoCAD (options actives)</span>
          <div className="flex items-center gap-1">
            {onCopy && (
              <button onClick={() => onCopy(prompt, 'Invite AutoCAD')} className="p-0.5 text-slate-400 hover:text-cyan-200" title="Copier">
                <Copy size={10} />
              </button>
            )}
            <button onClick={onOpenModal} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 normal-case font-bold" title="Ouvrir l’éditeur visuel de pipeline & JSON">
              <Maximize2 size={9} /> Pipeline
            </button>
          </div>
        </div>
        <div className="font-mono text-[10px] leading-snug text-slate-200 break-words">{prompt}</div>
      </div>

      {/* Options recommandées façon AutoCAD [Cl] [Ra] [Ca] */}
      <section>
        <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1">
          Options AutoCAD de cette fonction
        </div>
        <div className="flex flex-wrap gap-1">
          {recommended.map(bd => {
            const attached = bricks.some(b => b.brickId === bd.id && b.enabled);
            return (
              <button
                key={bd.id}
                onClick={() => add(bd.id)}
                title={`${bd.acadRef} — ${bd.desc}`}
                className={`inline-flex items-center gap-1 px-1.5 py-1 rounded text-[10px] font-semibold border transition-colors ${
                  attached
                    ? 'bg-cyan-500/18 border-cyan-500/45 text-cyan-100'
                    : 'bg-[#0d1526] border-slate-700/70 text-slate-300 hover:border-cyan-500/40 hover:text-slate-50'
                }`}
              >
                <span className="font-mono font-black text-[9px] px-1 rounded" style={{ background: bd.color + '26', color: bd.color }}>
                  [{bd.key}]
                </span>
                <span className="truncate max-w-[115px]">{bd.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Presets de pipeline */}
      {relevantPresets.length > 0 && (
        <section>
          <div className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1">
            <Sparkles size={10} className="text-amber-300" /> Chaînes prêtes (presets)
          </div>
          <select
            defaultValue=""
            onChange={e => { if (e.target.value) { applyPreset(e.target.value); e.target.value = ''; } }}
            className={inp}
          >
            <option value="">— Appliquer un preset de briques —</option>
            {relevantPresets.map(p => (
              <option key={p.id} value={p.id}>{p.name} ({p.bricks.length} briques)</option>
            ))}
          </select>
        </section>
      )}

      {/* Pile active de briques / sous-tâches */}
      <section>
        <div className="flex items-center justify-between pb-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
            <Blocks size={11} className="text-teal-300" />
            {isPipeline ? `Étapes du pipeline (${bricks.length})` : `Briques attachées (${bricks.length})`}
          </span>
          {bricks.length > 0 && (
            <button onClick={() => onChange([])} className="text-[9.5px] text-slate-500 hover:text-rose-300">Tout retirer</button>
          )}
        </div>

        {bricks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700/80 bg-[#0d1526]/60 p-3 text-center text-[10.5px] text-slate-500">
            Aucune brique attachée. Cliquez une option <span className="font-mono text-cyan-300">[…]</span> ci-dessus ou glissez une brique depuis la bibliothèque gauche sur ce nœud.
          </div>
        ) : (
          <div className="space-y-1.5">
            {bricks.map((b, idx) => {
              const bd = brickDef(b.brickId);
              if (!bd) return null;
              const ph = BRICK_PHASE_META[b.phase || bd.phase];
              const tr = traceById.get(b.id);
              const open = expandedId === b.id;
              return (
                <div
                  key={b.id}
                  className={`rounded-lg border bg-[#0d1526] overflow-hidden transition-opacity ${
                    !b.enabled ? 'opacity-50 border-slate-800'
                    : tr?.status === 'error' ? 'border-rose-500/50'
                    : tr?.status === 'warn' ? 'border-amber-500/45'
                    : 'border-slate-700/70'
                  }`}
                >
                  <div className="flex items-center gap-1 px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={b.enabled}
                      onChange={() => toggle(b.id)}
                      className="accent-cyan-400 shrink-0"
                      title="Activer / désactiver cette brique"
                    />
                    <button onClick={() => setExpandedId(open ? null : b.id)} className="flex items-center gap-1 min-w-0 flex-1 text-left">
                      {open ? <ChevronDown size={11} className="text-slate-500 shrink-0" /> : <ChevronRight size={11} className="text-slate-500 shrink-0" />}
                      <span className="font-mono text-[9px] font-black px-1 rounded shrink-0" style={{ background: bd.color + '26', color: bd.color }}>
                        {isPipeline ? `${idx + 1}·${bd.key}` : bd.key}
                      </span>
                      <span className="text-[10.5px] font-bold text-slate-100 truncate">{bd.name}</span>
                    </button>
                    {!isPipeline && (
                      <span className="text-[8px] font-mono font-bold px-1 rounded shrink-0" style={{ background: ph.color + '1c', color: ph.color }}>
                        {ph.short}
                      </span>
                    )}
                    <button disabled={idx === 0} onClick={() => move(idx, -1)} className="p-0.5 text-slate-500 hover:text-slate-200 disabled:opacity-25" title="Monter"><ArrowUp size={10} /></button>
                    <button disabled={idx === bricks.length - 1} onClick={() => move(idx, 1)} className="p-0.5 text-slate-500 hover:text-slate-200 disabled:opacity-25" title="Descendre"><ArrowDown size={10} /></button>
                    <button onClick={() => remove(b.id)} className="p-0.5 text-slate-500 hover:text-rose-300" title="Retirer"><Trash2 size={10} /></button>
                  </div>

                  {/* Résumé compact + trace d'exécution */}
                  <div className="px-2 pb-1.5 flex items-center justify-between gap-1 text-[9.5px] font-mono text-slate-400">
                    <span className="truncate">{bd.summary(b.params)}</span>
                    {tr && (
                      <span className={`inline-flex items-center gap-0.5 shrink-0 ${tr.status === 'ok' ? 'text-emerald-300' : tr.status === 'warn' ? 'text-amber-300' : tr.status === 'error' ? 'text-rose-300' : 'text-slate-500'}`} title={tr.summary}>
                        {tr.status === 'ok' ? <CheckCircle2 size={9} /> : tr.status === 'warn' ? <AlertTriangle size={9} /> : tr.status === 'error' ? <XCircle size={9} /> : null}
                        {tr.inCount || tr.outCount ? `${tr.inCount}→${tr.outCount}` : tr.status}
                      </span>
                    )}
                  </div>

                  {open && (
                    <div className="px-2.5 py-2 border-t border-slate-800 bg-[#09101f] space-y-2">
                      <div className="text-[10px] text-slate-400 leading-snug">
                        <span className="font-mono text-cyan-300">{bd.acadRef}</span> — {bd.desc}
                      </div>
                      {bd.params.map(p => (
                        <label key={p.key} className={p.type === 'bool' ? 'flex items-center gap-2 text-[10.5px] text-slate-300 cursor-pointer' : 'block'}>
                          {p.type === 'bool' ? (
                            <>
                              <input type="checkbox" checked={Boolean(b.params[p.key] ?? p.def)} onChange={e => setParam(b.id, p.key, e.target.checked)} className="accent-cyan-400" />
                              <span>{p.label}</span>
                            </>
                          ) : (
                            <>
                              <span className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">{p.label}</span>
                              {p.type === 'select' ? (
                                <select className={inp} value={String(b.params[p.key] ?? p.def)} onChange={e => setParam(b.id, p.key, e.target.value)}>
                                  {(p.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                                </select>
                              ) : p.type === 'number' && p.key === 'colorIndex' ? (
                                <AciColorField value={Number(b.params[p.key] ?? p.def)} onChange={n => setParam(b.id, p.key, n)} />
                              ) : p.type === 'number' ? (
                                <input type="number" step="any" className={inp + ' font-mono'} value={String(b.params[p.key] ?? p.def)} onChange={e => setParam(b.id, p.key, e.target.value === '' ? 0 : Number(e.target.value))} />
                              ) : (
                                <input className={inp + ' font-mono'} value={String(b.params[p.key] ?? p.def)} onChange={e => setParam(b.id, p.key, e.target.value)} />
                              )}
                            </>
                          )}
                        </label>
                      ))}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                        <span className="text-[9.5px] text-slate-500">Si erreur :</span>
                        <select className="bg-[#08101e] border border-slate-700/70 rounded px-1.5 py-0.5 text-[10px] text-slate-300" value={b.onError || 'stop'} onChange={e => setPolicy(b.id, e.target.value as BrickErrorPolicy)}>
                          <option value="stop">Arrêter (+ rollback)</option>
                          <option value="warn">Avertir et continuer</option>
                          <option value="skip">Ignorer l’étape</option>
                        </select>
                      </div>
                      {tr && <div className="text-[9.5px] font-mono text-cyan-200/80 bg-black/30 rounded px-1.5 py-1">Trace : {tr.summary} ({tr.ms} ms)</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Catalogue complet filtrable */}
      <section className="pt-1 border-t border-slate-800/80">
        <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">
          Toutes les briques ({BRICK_CATALOG.length})
        </div>
        <div className="flex items-center gap-1.5 bg-[#08101e] border border-slate-700/60 rounded px-2 py-1 mb-1.5">
          <Search size={11} className="text-slate-500" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="OVERKILL, OSNAP, SCU, Réseau, Garde…" className="bg-transparent outline-none text-[10.5px] w-full placeholder:text-slate-600" />
        </div>
        <div className="flex flex-wrap gap-1 mb-1.5">
          {(['all', 'option', 'subtask', 'aux', 'pipeline'] as const).map(k => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${kindFilter === k ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200' : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'}`}
            >
              {k === 'all' ? 'Tout' : BRICK_KIND_META[k].label.split(' ')[0]}
            </button>
          ))}
        </div>
        <div className="space-y-0.5 max-h-48 overflow-y-auto pr-0.5">
          {catalogFiltered.map(bd => (
            <div key={bd.id} className="flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-slate-800/70" title={`${bd.acadRef} — ${bd.desc}`}>
              <span className="font-mono text-[9px] font-black w-7 text-center py-0.5 rounded shrink-0" style={{ background: bd.color + '22', color: bd.color }}>{bd.key}</span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-[10.5px] font-semibold text-slate-200 truncate">{bd.name}</span>
                <span className="block text-[8.5px] font-mono text-slate-500 truncate">{bd.acadRef}</span>
              </span>
              <button onClick={() => add(bd.id)} className="w-5 h-5 rounded bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 border border-slate-700 text-slate-300 flex items-center justify-center shrink-0" title="Attacher au nœud">
                <Plus size={10} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Brain, Check, FlaskConical, Plus, RotateCcw, Save, ShieldCheck, Sparkles, ThumbsDown, ThumbsUp, Trash2, X,
} from 'lucide-react';
import { catColor } from '../catalog';
import {
  NLP_EXAMPLES, describeStep, evaluateNlp, interpretPrompt, type EvalReport, type NlpStep,
} from '../nlp/nlpEngine';
import { addFeedback, addRule, emptyMemory, loadMemory, pushHistory, removeRule, saveMemory, type NlpMemory } from '../nlp/nlpMemory';
import { dialogService } from '../design/DialogService';

interface Props {
  onClose: () => void;
  onInsert: (name: string, steps: NlpStep[], mode: 'append' | 'replace') => void;
  hasNodes: boolean;
  log: (msg: string, kind?: 'info' | 'success' | 'error' | 'warn' | 'node') => void;
}

type Tab = 'assistant' | 'memory' | 'eval';

export function NlpAssistant({ onClose, onInsert, hasNodes, log }: Props) {
  const [tab, setTab] = useState<Tab>('assistant');
  const [prompt, setPrompt] = useState('');
  const [safety, setSafety] = useState(true);
  const [memory, setMemory] = useState<NlpMemory>(() => loadMemory());
  const [ruleOpen, setRuleOpen] = useState(false);
  const [rulePattern, setRulePattern] = useState('');
  const [rated, setRated] = useState<string | null>(null);
  const [evalReport, setEvalReport] = useState<EvalReport | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { saveMemory(memory); }, [memory]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !dialogService.getCurrent()) onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const proposal = useMemo(
    () => (prompt.trim() ? interpretPrompt(prompt, { learnedRules: memory.rules, insertSafetyPause: safety }) : null),
    [prompt, memory.rules, safety],
  );
  const canInsert = !!proposal && proposal.steps.length > 0 && proposal.validationErrors.length === 0;

  const insert = async (mode: 'append' | 'replace') => {
    if (!proposal || !canInsert) return;
    if (mode === 'replace' && hasNodes) {
      const ok = await dialogService.confirm({
        title: 'Remplacer le workflow actuel ?',
        message: 'Le graphe généré remplacera les nœuds présents sur le canvas.',
        detail: 'Annulable à tout moment avec Ctrl+Z.',
        confirmLabel: 'Remplacer',
        tone: 'warning',
      });
      if (!ok) return;
    }
    setMemory(m => pushHistory(m, proposal.rawUtterance));
    onInsert(proposal.workflowName, proposal.steps, mode);
    log(`Assistant NLP : « ${proposal.rawUtterance} » → ${proposal.steps.length} nœuds (${proposal.engine === 'learned_rule' ? 'règle mémorisée' : 'moteur local'}, confiance ${Math.round(proposal.confidence * 100)} %)`, 'success');
    onClose();
  };
  const rate = (rating: 'positive' | 'negative') => {
    if (!proposal) return;
    setMemory(m => addFeedback(m, { utterance: proposal.rawUtterance, rating, intentName: proposal.intentName, engine: proposal.engine }));
    setRated(proposal.id + rating);
    log(rating === 'positive' ? 'Retour enregistré : interprétation jugée correcte.' : 'Retour enregistré : interprétation à améliorer (mémorisez une règle pour la corriger).', 'info');
  };
  const saveRule = () => {
    if (!proposal) return;
    const before = memory.rules.length;
    const next = addRule(memory, rulePattern, proposal.workflowName, proposal.steps);
    if (next === memory) { log('Règle non enregistrée : motif trop court (3 caractères minimum).', 'warn'); return; }
    setMemory(next); setRuleOpen(false);
    log(`Règle mémorisée « ${rulePattern.trim()} » (${next.rules.length > before ? 'nouvelle' : 'remplacée'}).`, 'success');
  };
  const confColor = (c: number) => (c >= 0.8 ? '#34d399' : c >= 0.55 ? '#fbbf24' : '#f87171');
  const useExample = (u: string) => { setPrompt(u); setTab('assistant'); inputRef.current?.focus(); };

  return (
    <div className="kjl-backdrop fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-start justify-center p-4 pt-[7vh] select-text" onClick={onClose}>
      <div className="kjl-modal-panel kjl-glass-strong w-full max-w-[920px] max-h-[86vh] rounded-2xl border border-slate-700/80 flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800 bg-[#0b1220]">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-500/25 to-violet-500/25 border border-cyan-500/35 text-cyan-300 flex items-center justify-center"><Sparkles size={18} /></div>
          <div className="min-w-0 flex-1">
            <div className="font-extrabold text-sm text-slate-50">Assistant NLP — décrivez, le workflow se construit</div>
            <div className="text-[10.5px] text-slate-400">Moteur local déterministe FR/EN · hors-ligne · {NLP_EXAMPLES.length} exemples · <kbd className="px-1 rounded bg-slate-800 border border-slate-700 font-mono text-[9.5px]">Ctrl K</kbd> ouvre/ferme</div>
          </div>
          <div className="flex rounded-md overflow-hidden border border-slate-700/70 text-[11px] font-bold">
            {([['assistant', 'Assistant', Sparkles], ['memory', `Mémoire (${memory.rules.length})`, Brain], ['eval', 'Évaluation', FlaskConical]] as const).map(([k, label, Icon]) => (
              <button key={k} onClick={() => setTab(k)} className={`inline-flex items-center gap-1 px-2.5 py-1.5 ${tab === k ? 'bg-cyan-500/25 text-cyan-100' : 'bg-slate-900 text-slate-400 hover:text-slate-200'}`}><Icon size={11} />{label}</button>
            ))}
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-slate-800 text-slate-400"><X size={16} /></button>
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 space-y-3">
          {tab === 'assistant' && (
            <>
              <textarea
                ref={inputRef}
                value={prompt}
                onChange={e => { setPrompt(e.target.value); setRated(null); setRuleOpen(false); }}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canInsert) { e.preventDefault(); insert(hasNodes ? 'append' : 'replace'); } }}
                rows={3}
                spellCheck={false}
                placeholder="Ex. : Compter les blocs PT- du calque STRUCTURE et exporter vers Excel…"
                className="w-full bg-[#08101e] border border-slate-700/70 rounded-lg p-3 text-[13px] text-slate-100 outline-none focus:border-cyan-500/60 resize-none"
              />
              <div className="flex flex-wrap gap-1.5">
                {NLP_EXAMPLES.map(u => (
                  <button key={u} onClick={() => useExample(u)} className="text-[10.5px] px-2 py-1 rounded-md bg-slate-800/80 hover:bg-cyan-500/20 hover:text-cyan-100 border border-slate-700/60 text-slate-300 text-left max-w-[420px] truncate" title={u}>{u}</button>
                ))}
              </div>
              {memory.history.length > 0 && !prompt && (
                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="text-slate-500 font-bold uppercase tracking-wider text-[9.5px]">Récents</span>
                  {memory.history.slice(0, 5).map(h => <button key={h} onClick={() => useExample(h)} className="px-2 py-0.5 rounded bg-[#08101e] border border-slate-800 text-slate-400 hover:text-cyan-200 truncate max-w-[300px]" title={h}>{h}</button>)}
                </div>
              )}

              {proposal && (
                <div className="rounded-xl border border-slate-700/70 bg-[#0b1220] p-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[9.5px] font-black px-1.5 py-0.5 rounded ${proposal.engine === 'learned_rule' ? 'bg-violet-500/25 text-violet-200' : 'bg-cyan-500/20 text-cyan-200'}`}>{proposal.engine === 'learned_rule' ? 'RÈGLE MÉMORISÉE' : 'MOTEUR LOCAL'}</span>
                    <span className="text-[12px] font-bold text-slate-100 flex-1 min-w-[200px]">{proposal.intentName || '—'}</span>
                    <div className="flex items-center gap-1.5" title="Confiance heuristique (étapes reconnues + entités extraites)">
                      <div className="w-24 h-1.5 rounded bg-slate-800 overflow-hidden"><div className="h-full" style={{ width: `${Math.round(proposal.confidence * 100)}%`, background: confColor(proposal.confidence) }} /></div>
                      <span className="text-[10.5px] font-mono" style={{ color: confColor(proposal.confidence) }}>{Math.round(proposal.confidence * 100)} %</span>
                    </div>
                  </div>

                  {Object.keys(proposal.entities).length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {Object.entries(proposal.entities).map(([k, v]) => <span key={k} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700/60 text-amber-200/90">{k}={String(v)}</span>)}
                    </div>
                  )}

                  <div className="space-y-1">
                    {proposal.steps.map((s, i) => {
                      const d = describeStep(s);
                      return (
                        <div key={s.key} className="flex items-start gap-2 rounded-lg bg-[#08101e] border border-slate-800 px-2.5 py-1.5">
                          <span className="font-mono text-[10px] text-slate-500 w-4 pt-0.5">{i + 1}</span>
                          <span className="w-1.5 self-stretch rounded" style={{ background: catColor(d.cat) }} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2"><span className="text-[11.5px] font-bold text-slate-100">{d.name}</span><span className="text-[9.5px] font-mono text-slate-500">{d.code}</span>{s.defId === 'pipe.confirm' && <span className="inline-flex items-center gap-0.5 text-[9px] font-bold text-amber-300"><ShieldCheck size={10} />SÉCURITÉ</span>}</div>
                            {(d.params.length > 0 || d.bricks.length > 0) && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {d.params.map(p => <span key={p} className="text-[9.5px] font-mono px-1 rounded bg-slate-800/90 text-slate-300">{p}</span>)}
                                {d.bricks.map(b => <span key={b} className="text-[9.5px] font-mono px-1 rounded bg-teal-500/15 text-teal-200 border border-teal-500/25">{b}</span>)}
                              </div>
                            )}
                          </div>
                          {i < proposal.steps.length - 1 && <ArrowRight size={11} className="text-slate-700 mt-1 shrink-0" />}
                        </div>
                      );
                    })}
                    {proposal.steps.length === 0 && <div className="text-[11px] text-slate-500">Aucune étape générée.</div>}
                  </div>

                  {proposal.warnings.length > 0 && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 px-2.5 py-2 space-y-0.5">
                      {proposal.warnings.map(w => <div key={w} className="flex gap-1.5 text-[10.5px] text-amber-200"><AlertTriangle size={11} className="shrink-0 mt-0.5" />{w}</div>)}
                    </div>
                  )}
                  {proposal.validationErrors.length > 0 && (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-2 text-[10.5px] text-rose-200">{proposal.validationErrors.join(' · ')}</div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800">
                    <label className="inline-flex items-center gap-1.5 text-[10.5px] text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={safety} onChange={e => setSafety(e.target.checked)} className="accent-amber-400" />
                      Pause de confirmation avant les actions destructives
                    </label>
                    <span className="text-[10px] text-slate-500">{proposal.summary}</span>
                    <div className="ml-auto flex flex-wrap items-center gap-1.5">
                      <button disabled={!!rated} onClick={() => rate('positive')} title="Interprétation correcte" className={`p-1.5 rounded border ${rated?.endsWith('positive') ? 'bg-emerald-500/25 border-emerald-500/50 text-emerald-200' : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-emerald-300'} disabled:opacity-60`}><ThumbsUp size={12} /></button>
                      <button disabled={!!rated} onClick={() => rate('negative')} title="Interprétation incorrecte" className={`p-1.5 rounded border ${rated?.endsWith('negative') ? 'bg-rose-500/25 border-rose-500/50 text-rose-200' : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-rose-300'} disabled:opacity-60`}><ThumbsDown size={12} /></button>
                      <button disabled={!canInsert} onClick={() => { setRuleOpen(o => !o); setRulePattern(prompt.trim().slice(0, 60)); }} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-200 text-[11px] font-bold disabled:opacity-40"><Save size={12} />Mémoriser</button>
                      <button disabled={!canInsert} onClick={() => insert('append')} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-bold disabled:opacity-40"><Plus size={12} />Ajouter au canvas</button>
                      <button disabled={!canInsert} onClick={() => insert('replace')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-gradient-to-r from-cyan-500 to-emerald-400 hover:from-cyan-400 hover:to-emerald-300 text-slate-950 text-[11px] font-black disabled:opacity-40"><RotateCcw size={12} />Remplacer le canvas</button>
                    </div>
                  </div>
                  {ruleOpen && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-violet-500/8 border border-violet-500/25 px-2.5 py-2">
                      <span className="text-[10.5px] text-violet-200">Toute demande contenant :</span>
                      <input value={rulePattern} onChange={e => setRulePattern(e.target.value)} className="flex-1 min-w-[200px] bg-[#08101e] border border-slate-700/70 rounded px-2 py-1 text-[11.5px] text-slate-100 outline-none focus:border-violet-400/60" />
                      <span className="text-[10.5px] text-violet-200">produira ce workflow exact.</span>
                      <button onClick={saveRule} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-violet-500 hover:bg-violet-400 text-slate-950 text-[11px] font-black"><Check size={12} />Enregistrer</button>
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500">Astuce : <kbd className="px-1 rounded bg-slate-800 border border-slate-700 font-mono">Ctrl</kbd>+<kbd className="px-1 rounded bg-slate-800 border border-slate-700 font-mono">Entrée</kbd> insère directement. Les accents sont facultatifs.</div>
                </div>
              )}
              {!proposal && <div className="rounded-xl border border-dashed border-slate-700 bg-[#0b1220]/60 p-5 text-center text-[11.5px] text-slate-500">Écrivez une demande ou cliquez un exemple : l’aperçu du pipeline (nœuds, briques, pauses de sécurité) s’affiche en direct.</div>}
            </>
          )}

          {tab === 'memory' && (
            <div className="space-y-3">
              <div className="text-[11px] text-slate-400">Règles apprises et retours sont stockés dans ce navigateur uniquement. Une règle a priorité sur le moteur local.</div>
              <div className="space-y-1.5">
                {memory.rules.length === 0 && <div className="text-[11.5px] text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">Aucune règle. Dans l’onglet Assistant, cliquez « Mémoriser » après une interprétation satisfaisante.</div>}
                {memory.rules.map(r => (
                  <div key={r.id} className="flex items-center gap-2 rounded-lg bg-[#08101e] border border-slate-800 px-3 py-2">
                    <Brain size={13} className="text-violet-300 shrink-0" />
                    <div className="min-w-0 flex-1"><div className="text-[11.5px] font-bold text-slate-100 truncate">« {r.pattern} »</div><div className="text-[10px] text-slate-500 truncate">{r.name} · {r.steps.length} étapes · {new Date(r.createdAt).toLocaleDateString('fr-FR')}</div></div>
                    <button onClick={() => useExample(r.pattern)} className="text-[10.5px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200">Tester</button>
                    <button onClick={() => setMemory(m => removeRule(m, r.id))} className="p-1.5 rounded hover:bg-rose-500/20 text-rose-300"><Trash2 size={12} /></button>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1">Retours ({memory.feedback.length}) — 👍 {memory.feedback.filter(f => f.rating === 'positive').length} · 👎 {memory.feedback.filter(f => f.rating === 'negative').length}</div>
                <div className="space-y-1 max-h-48 overflow-auto">
                  {memory.feedback.slice(0, 30).map(f => (
                    <div key={f.id} className="flex items-center gap-2 text-[10.5px] px-2 py-1 rounded bg-[#08101e] border border-slate-800">
                      {f.rating === 'positive' ? <ThumbsUp size={11} className="text-emerald-300" /> : <ThumbsDown size={11} className="text-rose-300" />}
                      <span className="flex-1 truncate text-slate-300" title={f.utterance}>{f.utterance}</span>
                      <span className="text-slate-500 truncate max-w-[200px]">{f.intentName}</span>
                    </div>
                  ))}
                </div>
              </div>
              {(memory.rules.length > 0 || memory.feedback.length > 0) && (
                <button onClick={async () => { if (await dialogService.confirm({ title: 'Effacer la mémoire NLP ?', message: 'Toutes les règles mémorisées, retours et historiques locaux seront supprimés.', confirmLabel: 'Tout effacer', tone: 'danger' })) setMemory(emptyMemory()); }} className="text-[11px] px-2.5 py-1.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 font-bold">Tout effacer</button>
              )}
            </div>
          )}

          {tab === 'eval' && (
            <div className="space-y-3">
              <div className="text-[11px] text-slate-400 leading-relaxed">Test de <strong className="text-slate-200">non-régression</strong> : rejoue un corpus de demandes types et vérifie nœuds attendus, paramètres extraits et validité du câblage. Ce n’est pas une mesure de précision sur des phrases inconnues.</div>
              <button onClick={() => setEvalReport(evaluateNlp())} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11.5px] font-black"><FlaskConical size={12} />Lancer l’évaluation</button>
              {evalReport && (
                <>
                  <div className="flex flex-wrap items-center gap-3 text-[12px]">
                    <span className="font-black text-xl" style={{ color: evalReport.passed === evalReport.total ? '#34d399' : '#fbbf24' }}>{evalReport.passed}/{evalReport.total}</span>
                    <span className="text-slate-300">{Math.round(evalReport.accuracy * 100)} % de cas réussis</span>
                    <span className="text-slate-500 font-mono text-[10.5px]">{evalReport.latencyMs} ms au total</span>
                  </div>
                  <div className="space-y-1 max-h-[46vh] overflow-auto">
                    {evalReport.cases.map(c => (
                      <button key={c.utterance} onClick={() => useExample(c.utterance)} className={`w-full text-left rounded-lg border px-2.5 py-1.5 ${c.passed ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-rose-500/40 bg-rose-500/8'}`}>
                        <div className="flex items-center gap-2 text-[11px]"><span className={c.passed ? 'text-emerald-300' : 'text-rose-300'}>{c.passed ? '✓' : '✗'}</span><span className="text-slate-200 truncate flex-1">{c.utterance}</span><span className="font-mono text-[10px] text-slate-500">{Math.round(c.confidence * 100)} %</span></div>
                        {!c.passed && <div className="text-[10px] text-rose-200 mt-0.5">{c.problems.join(' · ')}</div>}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

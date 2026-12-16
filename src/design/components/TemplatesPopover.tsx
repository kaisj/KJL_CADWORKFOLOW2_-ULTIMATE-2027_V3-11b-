import { useEffect } from 'react';
import { FolderKanban, Sparkles, Trash2, X } from 'lucide-react';

export interface TemplateEntry {
  id: string;
  label: string;
  group: 'Workflow' | 'Qualité & Sécurité' | 'Géométrie & BIM';
  desc: string;
  accent: string;
  pinned?: boolean;
  onSelect: () => void;
}

interface Props {
  entries: TemplateEntry[];
  onClose: () => void;
  onOpenNlp: () => void;
  onClearAll: () => void;
}

const GROUPS: readonly TemplateEntry['group'][] = ['Workflow', 'Qualité & Sécurité', 'Géométrie & BIM'];

export function TemplatesPopover({ entries, onClose, onOpenNlp, onClearAll }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Bibliothèque de templates"
        onClick={e => e.stopPropagation()}
        className="kjl-modal-panel kjl-glass-strong fixed top-[98px] left-[66px] w-[420px] max-w-[calc(100vw-80px)] max-h-[calc(100vh-120px)] rounded-2xl border border-slate-700/80 flex flex-col overflow-hidden select-none"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-800">
          <div className="w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 flex items-center justify-center">
            <FolderKanban size={14} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[12.5px] font-extrabold text-slate-50 leading-tight">Templates de workflows</div>
            <div className="text-[10px] text-slate-400">{entries.length} modèles prêts à exécuter (annulable avec Ctrl+Z)</div>
          </div>
          <button onClick={onClose} className="kjl-btn-icon" aria-label="Fermer"><X size={14} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {GROUPS.map(g => {
            const list = entries.filter(e => e.group === g);
            if (!list.length) return null;
            return (
              <div key={g}>
                <div className="text-[9.5px] font-black uppercase tracking-wider text-slate-500 px-1 pb-1">{g}</div>
                <div className="space-y-1">
                  {list.map(e => (
                    <button
                      key={e.id}
                      onClick={() => { e.onSelect(); onClose(); }}
                      className="w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-xl border border-slate-800 bg-[#0b1220] hover:border-cyan-500/45 hover:bg-cyan-500/8 transition-all cursor-pointer group"
                    >
                      <span className="w-2 h-2 rounded-full mt-1.5 shrink-0 transition-transform group-hover:scale-125" style={{ background: e.accent }} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-bold text-slate-100 group-hover:text-cyan-200 transition-colors">{e.label}</div>
                        <div className="text-[10px] text-slate-400 leading-snug mt-0.5">{e.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="px-3 py-2 border-t border-slate-800 bg-[#08101e]/70 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-slate-400">Besoin d’un workflow sur mesure ?</span>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => { onClose(); onClearAll(); }}
              className="kjl-btn !py-1 !px-2.5 !text-[10.5px] bg-rose-500/12 hover:bg-rose-500/22 border-rose-500/35 text-rose-300"
              title="Effacer le canvas pour recréer de zéro"
            >
              <Trash2 size={11} /> Repartir de zéro
            </button>
            <button onClick={() => { onClose(); onOpenNlp(); }} className="kjl-btn kjl-btn-accent-soft !py-1 !px-2.5 !text-[10.5px]">
              <Sparkles size={11} /> Assistant NLP
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

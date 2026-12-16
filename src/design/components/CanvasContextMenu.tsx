import { useEffect } from 'react';
import {
  Blocks, Copy, LayoutGrid, Maximize2, Play, Plus, Sparkles, Trash2, Unlink, Workflow,
} from 'lucide-react';
import { NODE_CATALOG, catColor } from '../../catalog';

export interface CanvasMenuState {
  x: number;
  y: number;
  worldX: number;
  worldY: number;
  nodeId: string | null;
}

interface Props {
  menu: CanvasMenuState;
  nodeLabel?: string;
  onClose: () => void;
  onAddNode: (defId: string, wx: number, wy: number) => void;
  onOpenNlp: () => void;
  onAutoLayout: () => void;
  onFitView: () => void;
  onRunNode: (id: string) => void;
  onOpenPipeline: (id: string) => void;
  onOpenBricks: (id: string) => void;
  onDuplicateNode: (id: string) => void;
  onDisconnectNode: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onClearAll: () => void;
}

const QUICK_NODES = ['doc.active', 'sel.advanced', 'pipe.chain', 'qa.audit', 'xl.export', 'core.watch'];

export function CanvasContextMenu({
  menu, nodeLabel, onClose, onAddNode, onOpenNlp, onAutoLayout, onFitView,
  onRunNode, onOpenPipeline, onOpenBricks, onDuplicateNode, onDisconnectNode, onDeleteNode, onClearAll,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const left = Math.min(menu.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 236);
  const top = Math.min(menu.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 310);

  const item = 'w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium text-slate-200 hover:bg-cyan-500/15 hover:text-cyan-100 transition-colors cursor-pointer text-left';

  return (
    <div
      data-overlay="1"
      className="fixed inset-0 z-[65]"
      onClick={onClose}
      onContextMenu={e => { e.preventDefault(); onClose(); }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ left: Math.max(8, left), top: Math.max(8, top) }}
        className="kjl-modal-panel kjl-glass-strong fixed w-[224px] rounded-xl border border-slate-700/80 p-1.5 space-y-0.5 select-none"
      >
        {menu.nodeId ? (
          <>
            <div className="px-2.5 py-1 text-[9.5px] font-mono font-bold uppercase tracking-wider text-slate-400 truncate">
              {nodeLabel || 'Nœud'}
            </div>
            <button onClick={() => { onRunNode(menu.nodeId!); onClose(); }} className={item}>
              <Play size={13} className="text-emerald-300" /> Exécuter ce nœud
            </button>
            <button onClick={() => { onOpenBricks(menu.nodeId!); onClose(); }} className={item}>
              <Blocks size={13} className="text-teal-300" /> Gérer les briques
            </button>
            <button onClick={() => { onOpenPipeline(menu.nodeId!); onClose(); }} className={item}>
              <Workflow size={13} className="text-cyan-300" /> Éditeur de pipeline
            </button>
            <div className="my-1 border-t border-slate-800" />
            <button onClick={() => { onDuplicateNode(menu.nodeId!); onClose(); }} className={item}>
              <Copy size={13} className="text-slate-400" /> Dupliquer
              <span className="ml-auto font-mono text-[9px] text-slate-500">Ctrl D</span>
            </button>
            <button onClick={() => { onDisconnectNode(menu.nodeId!); onClose(); }} className={item}>
              <Unlink size={13} className="text-amber-300" /> Couper les liens
            </button>
            <button
              onClick={() => { onDeleteNode(menu.nodeId!); onClose(); }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-rose-300 hover:bg-rose-500/18 transition-colors cursor-pointer text-left"
            >
              <Trash2 size={13} /> Supprimer
              <span className="ml-auto font-mono text-[9px] opacity-70">Suppr</span>
            </button>
          </>
        ) : (
          <>
            <button onClick={() => { onOpenNlp(); onClose(); }} className={item}>
              <Sparkles size={13} className="text-cyan-300" /> Créer via Assistant NLP
              <span className="ml-auto font-mono text-[9px] text-slate-500">Ctrl K</span>
            </button>
            <div className="my-1 border-t border-slate-800" />
            <div className="px-2.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <Plus size={10} /> Ajout rapide ici
            </div>
            {QUICK_NODES.map(id => {
              const def = NODE_CATALOG.find(d => d.id === id);
              if (!def) return null;
              return (
                <button key={id} onClick={() => { onAddNode(id, menu.worldX, menu.worldY); onClose(); }} className={item}>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: catColor(def.cat) }} />
                  <span className="truncate">{def.name}</span>
                </button>
              );
            })}
            <div className="my-1 border-t border-slate-800" />
            <button onClick={() => { onFitView(); onClose(); }} className={item}>
              <Maximize2 size={13} className="text-slate-400" /> Ajuster à l’écran
              <span className="ml-auto font-mono text-[9px] text-slate-500">F</span>
            </button>
            <button onClick={() => { onAutoLayout(); onClose(); }} className={item}>
              <LayoutGrid size={13} className="text-slate-400" /> Auto-layout
              <span className="ml-auto font-mono text-[9px] text-slate-500">L</span>
            </button>
            <div className="my-1 border-t border-slate-800" />
            <button
              onClick={() => { onClose(); onClearAll(); }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-rose-300 hover:bg-rose-500/18 transition-colors cursor-pointer text-left"
            >
              <Trash2 size={13} /> Tout effacer (repartir de zéro)
            </button>
          </>
        )}
      </div>
    </div>
  );
}

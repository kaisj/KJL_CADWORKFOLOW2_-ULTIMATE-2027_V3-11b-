import {
  Eye, Grid3X3, LayoutGrid, Magnet, Map as MapIcon, Maximize2, Minus, Plus, Sparkles, Spline,
} from 'lucide-react';
import { workspacePrefs, type CanvasGridStyle, type EdgeStyle } from '../WorkspacePrefs';
import { useWorkspacePrefs } from '../useDesignSystem';

interface Props {
  zoom: number;
  showCad: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitView: () => void;
  onAutoLayout: () => void;
  onToggleCad: () => void;
  onOpenNlp: () => void;
}

const GRID_LABEL: Record<CanvasGridStyle, string> = {
  dots: 'Grille : Points',
  blueprint: 'Grille : Plan',
  crosshair: 'Grille : Croix',
  none: 'Grille : Masquée',
};

const EDGE_LABEL: Record<EdgeStyle, string> = {
  bezier: 'Fils : Bézier',
  smoothstep: 'Fils : Orthogonaux',
  straight: 'Fils : Droits',
};

export function SmartCanvasDock({
  zoom, showCad, onZoomIn, onZoomOut, onResetZoom, onFitView, onAutoLayout, onToggleCad, onOpenNlp,
}: Props) {
  const prefs = useWorkspacePrefs();

  const btn = (active = false) =>
    `kjl-dock-btn ${active ? 'is-active' : ''}`;

  return (
    <div
      data-overlay="1"
      onPointerDown={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      className="kjl-glass-strong hidden sm:flex items-center gap-0.5 px-1.5 py-1 rounded-2xl border border-slate-700/70 absolute top-3 right-3 z-20"
    >
      <button onClick={onZoomOut} className={btn()} title="Zoom arrière (−)">
        <Minus size={13} />
      </button>
      <button
        onClick={onResetZoom}
        className="px-2 py-1 rounded-lg text-[10.5px] font-mono font-bold tabular-nums text-slate-200 hover:bg-slate-800/70 min-w-[46px] text-center cursor-pointer transition-colors"
        title="Réinitialiser le zoom (100%)"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button onClick={onZoomIn} className={btn()} title="Zoom avant (+)">
        <Plus size={13} />
      </button>
      <button onClick={onFitView} className={btn()} title="Ajuster tout le graphe à l’écran (F)">
        <Maximize2 size={13} />
      </button>

      <span className="w-px h-4 bg-slate-700/70 mx-1" />

      <button
        onClick={() => workspacePrefs.update({ snapToGrid: !prefs.snapToGrid })}
        className={btn(prefs.snapToGrid)}
        title={prefs.snapToGrid ? 'Aimantation grille active (16 px)' : 'Aimantation grille désactivée'}
      >
        <Magnet size={13} />
      </button>
      <button
        onClick={() => workspacePrefs.cycleGrid()}
        className={btn(prefs.gridStyle !== 'none')}
        title={`${GRID_LABEL[prefs.gridStyle]} — cliquer pour changer`}
      >
        <Grid3X3 size={13} />
      </button>
      <button
        onClick={() => workspacePrefs.cycleEdgeStyle()}
        className={btn()}
        title={`${EDGE_LABEL[prefs.edgeStyle]} — cliquer pour changer`}
      >
        <Spline size={13} />
      </button>
      <button onClick={onAutoLayout} className={btn()} title="Organiser automatiquement (L)">
        <LayoutGrid size={13} />
      </button>

      <span className="w-px h-4 bg-slate-700/70 mx-1" />

      <button onClick={onToggleCad} className={btn(showCad)} title="Afficher / masquer l’aperçu DWG">
        <Eye size={13} />
      </button>
      <button
        onClick={() => workspacePrefs.update({ showMinimap: !prefs.showMinimap })}
        className={btn(prefs.showMinimap)}
        title="Afficher / masquer la minimap"
      >
        <MapIcon size={13} />
      </button>

      <span className="w-px h-4 bg-slate-700/70 mx-1" />

      <button
        onClick={onOpenNlp}
        className="kjl-btn kjl-btn-accent-soft !py-1 !px-2.5 !rounded-xl !text-[10.5px]"
        title="Assistant NLP (Ctrl+K)"
      >
        <Sparkles size={12} /> <span className="hidden xl:inline">Créer…</span>
      </button>
    </div>
  );
}

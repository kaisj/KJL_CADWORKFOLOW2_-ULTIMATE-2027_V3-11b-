import { useEffect } from 'react';
import {
  Check, Eye, Grid3X3, Magnet, Moon, Palette, RotateCcw, Sparkles, Spline, Sun, X,
} from 'lucide-react';
import { themeEngine, type ThemeDefinition } from '../ThemeRegistry';
import {
  workspacePrefs,
  type CanvasGridStyle,
  type EdgeStyle,
} from '../WorkspacePrefs';
import { useTheme, useWorkspacePrefs } from '../useDesignSystem';

interface Props {
  onClose: () => void;
}

const GRID_OPTIONS: { id: CanvasGridStyle; label: string }[] = [
  { id: 'dots', label: 'Points' },
  { id: 'blueprint', label: 'Plan' },
  { id: 'crosshair', label: 'Croix' },
  { id: 'none', label: 'Aucune' },
];

const EDGE_OPTIONS: { id: EdgeStyle; label: string }[] = [
  { id: 'bezier', label: 'Bézier' },
  { id: 'smoothstep', label: 'Ortho' },
  { id: 'straight', label: 'Droit' },
];

function ThemeMiniPreview({ t }: { t: ThemeDefinition }) {
  const [bg, surface, accent, secondary] = t.swatches;
  const line = t.mode === 'light' ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.12)';
  return (
    <div
      className="h-11 w-full rounded-lg overflow-hidden border relative"
      style={{ background: bg, borderColor: line }}
    >
      {/* mini top bar */}
      <div className="h-2.5 px-1.5 flex items-center gap-1 border-b" style={{ background: surface, borderColor: line }}>
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: accent }} />
        <span className="w-4 h-1 rounded-full opacity-50" style={{ background: t.palette.textSecondary }} />
        <span className="ml-auto w-2.5 h-1 rounded-full" style={{ background: secondary }} />
      </div>
      {/* mini nodes + wire */}
      <svg viewBox="0 0 120 34" className="w-full h-[34px]">
        <path d="M 38 14 C 54 14, 58 21, 74 21" fill="none" stroke={accent} strokeWidth="1.6" />
        <rect x="10" y="7" width="28" height="14" rx="3" fill={surface} stroke={accent} strokeWidth="0.9" />
        <rect x="10" y="7" width="28" height="4" rx="1.5" fill={accent} opacity="0.35" />
        <rect x="74" y="13" width="32" height="15" rx="3" fill={surface} stroke={line} strokeWidth="0.9" />
        <rect x="74" y="13" width="32" height="4" rx="1.5" fill={secondary} opacity="0.4" />
        <circle cx="38" cy="14" r="2" fill={accent} />
        <circle cx="74" cy="21" r="2" fill={secondary} />
      </svg>
    </div>
  );
}

export function ThemePopover({ onClose }: Props) {
  const active = useTheme();
  const prefs = useWorkspacePrefs();
  const themes = themeEngine.listThemes();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const seg = (isOn: boolean) =>
    `flex-1 py-1.5 px-2 rounded-md text-[10.5px] font-bold transition-all cursor-pointer ${
      isOn
        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 shadow-sm'
        : 'text-slate-400 hover:text-slate-100 border border-transparent hover:bg-slate-800/60'
    }`;

  return (
    <div className="fixed inset-0 z-50" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Apparence et thèmes"
        onClick={e => e.stopPropagation()}
        className="kjl-modal-panel kjl-glass-strong fixed top-[62px] right-3 w-[380px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-80px)] rounded-2xl border border-slate-700/70 flex flex-col overflow-hidden select-none"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-800">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 flex items-center justify-center">
            <Palette size={15} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-extrabold text-slate-50 leading-tight">Studio d’apparence</div>
            <div className="text-[10.5px] text-slate-400">Thèmes, canvas &amp; ergonomie OOP</div>
          </div>
          <button
            onClick={() => themeEngine.toggleMode()}
            title={active.mode === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre'}
            className="kjl-btn-icon"
          >
            {active.mode === 'dark' ? <Sun size={14} className="text-amber-300" /> : <Moon size={14} className="text-cyan-300" />}
          </button>
          <button onClick={onClose} className="kjl-btn-icon" aria-label="Fermer">
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {/* Themes grid */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Thèmes ({themes.length})</span>
              <span className="text-[10px] font-mono text-cyan-300">{active.name}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {themes.map(t => {
                const isSel = t.id === active.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => themeEngine.setTheme(t.id)}
                    className={`kjl-theme-card group text-left rounded-xl p-2 border transition-all cursor-pointer ${
                      isSel
                        ? 'border-cyan-400 bg-cyan-500/12 ring-1 ring-cyan-400/40'
                        : 'border-slate-800 bg-[#0b1220] hover:border-slate-600'
                    }`}
                  >
                    <ThemeMiniPreview t={t} />
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-slate-100 truncate flex-1">{t.name}</span>
                      <span className="text-[8.5px] font-mono uppercase px-1 rounded bg-slate-800 text-slate-400">
                        {t.mode === 'light' ? 'Clair' : 'Sombre'}
                      </span>
                      {isSel && (
                        <span className="w-4 h-4 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center shrink-0">
                          <Check size={10} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div className="text-[9.5px] text-slate-500 truncate mt-0.5">{t.tagline}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Grid style */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500">
              <Grid3X3 size={11} className="text-cyan-300" /> Grille du canvas
            </div>
            <div className="flex gap-1 p-1 rounded-lg bg-[#070d19] border border-slate-800">
              {GRID_OPTIONS.map(o => (
                <button key={o.id} onClick={() => workspacePrefs.update({ gridStyle: o.id })} className={seg(prefs.gridStyle === o.id)}>
                  {o.label}
                </button>
              ))}
            </div>
          </section>

          {/* Edge style */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-500">
              <Spline size={11} className="text-cyan-300" /> Style des connexions
            </div>
            <div className="flex gap-1 p-1 rounded-lg bg-[#070d19] border border-slate-800">
              {EDGE_OPTIONS.map(o => (
                <button key={o.id} onClick={() => workspacePrefs.update({ edgeStyle: o.id })} className={seg(prefs.edgeStyle === o.id)}>
                  {o.label}
                </button>
              ))}
            </div>
          </section>

          {/* Toggles */}
          <section className="space-y-1.5">
            <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Confort &amp; effets</div>
            <div className="rounded-xl border border-slate-800 bg-[#0b1220] divide-y divide-slate-800/80">
              {[
                {
                  icon: Magnet,
                  label: 'Aimantation grille (16 px)',
                  sub: 'Aligne proprement les nœuds au déplacement',
                  on: prefs.snapToGrid,
                  toggle: () => workspacePrefs.update({ snapToGrid: !prefs.snapToGrid }),
                },
                {
                  icon: Sparkles,
                  label: 'Effets verre dépoli (glass)',
                  sub: 'Surfaces translucides et lueurs subtiles',
                  on: prefs.glass,
                  toggle: () => workspacePrefs.update({ glass: !prefs.glass }),
                },
                {
                  icon: Eye,
                  label: 'Animations fluides',
                  sub: 'Flux sur fils, transitions et micro-effets',
                  on: prefs.motion === 'full',
                  toggle: () => workspacePrefs.update({ motion: prefs.motion === 'full' ? 'reduced' : 'full' }),
                },
              ].map(row => (
                <button
                  key={row.label}
                  onClick={row.toggle}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
                >
                  <row.icon size={14} className={row.on ? 'text-cyan-300 shrink-0' : 'text-slate-500 shrink-0'} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-200">{row.label}</div>
                    <div className="text-[9.5px] text-slate-500">{row.sub}</div>
                  </div>
                  <span className={`kjl-switch ${row.on ? 'is-on' : ''}`} aria-checked={row.on} role="switch" />
                </button>
              ))}
            </div>
          </section>

          <div className="flex items-center justify-between pt-1">
            <div className="flex gap-1 p-0.5 rounded-lg bg-[#070d19] border border-slate-800">
              <button onClick={() => workspacePrefs.update({ density: 'comfortable' })} className={seg(prefs.density === 'comfortable')}>Confort</button>
              <button onClick={() => workspacePrefs.update({ density: 'compact' })} className={seg(prefs.density === 'compact')}>Compact</button>
            </div>
            <button
              onClick={() => workspacePrefs.resetLayout()}
              className="kjl-btn kjl-btn-ghost !text-[10.5px] !py-1.5 !px-2.5"
              title="Rétablir la taille des panneaux"
            >
              <RotateCcw size={12} /> Réinit. panneaux
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

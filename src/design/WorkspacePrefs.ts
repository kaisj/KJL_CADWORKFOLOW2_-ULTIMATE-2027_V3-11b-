/**
 * Gestionnaire OOP des préférences d'espace de travail (grille, fils, densité,
 * animations, verre dépoli, aimantation, dimensions de panneaux redimensionnables).
 */

export type CanvasGridStyle = 'dots' | 'blueprint' | 'crosshair' | 'none';
export type EdgeStyle = 'bezier' | 'smoothstep' | 'straight';
export type UIDensity = 'comfortable' | 'compact';
export type MotionMode = 'full' | 'reduced';

export interface WorkspacePrefs {
  gridStyle: CanvasGridStyle;
  edgeStyle: EdgeStyle;
  density: UIDensity;
  motion: MotionMode;
  glass: boolean;
  snapToGrid: boolean;
  snapSize: number;
  showMinimap: boolean;
  showCanvasHint: boolean;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

export const DEFAULT_WORKSPACE_PREFS: WorkspacePrefs = {
  gridStyle: 'dots',
  edgeStyle: 'bezier',
  density: 'comfortable',
  motion: 'full',
  glass: true,
  snapToGrid: true,
  snapSize: 16,
  showMinimap: true,
  showCanvasHint: true,
  leftWidth: 268,
  rightWidth: 326,
  bottomHeight: 184,
  leftCollapsed: false,
  // L'inspecteur droit est déployable : fermé par défaut, ouvert à la sélection d'un nœud,
  // replié par Échap ou clic dans le vide du canvas.
  rightCollapsed: true,
};

const STORAGE_KEY = 'kjl-workspace-prefs-v1';
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)));

const GRID_ORDER: readonly CanvasGridStyle[] = ['dots', 'blueprint', 'crosshair', 'none'];
const EDGE_ORDER: readonly EdgeStyle[] = ['bezier', 'smoothstep', 'straight'];

export class WorkspacePrefsManager {
  private prefs: WorkspacePrefs;
  private readonly listeners = new Set<() => void>();
  private readonly storageKey: string;

  constructor(storageKey = STORAGE_KEY) {
    this.storageKey = storageKey;
    this.prefs = this.sanitize(this.read());
  }

  public get(): WorkspacePrefs {
    return this.prefs;
  }

  public update(patch: Partial<WorkspacePrefs>): WorkspacePrefs {
    const next = this.sanitize({ ...this.prefs, ...patch });
    this.prefs = next;
    this.persist();
    this.applyToDom();
    this.emit();
    return next;
  }

  public resetLayout(): WorkspacePrefs {
    return this.update({
      leftWidth: DEFAULT_WORKSPACE_PREFS.leftWidth,
      rightWidth: DEFAULT_WORKSPACE_PREFS.rightWidth,
      bottomHeight: DEFAULT_WORKSPACE_PREFS.bottomHeight,
      leftCollapsed: false,
      rightCollapsed: false,
      showMinimap: true,
    });
  }

  public cycleGrid(): WorkspacePrefs {
    const i = GRID_ORDER.indexOf(this.prefs.gridStyle);
    return this.update({ gridStyle: GRID_ORDER[(i + 1) % GRID_ORDER.length] });
  }

  public cycleEdgeStyle(): WorkspacePrefs {
    const i = EDGE_ORDER.indexOf(this.prefs.edgeStyle);
    return this.update({ edgeStyle: EDGE_ORDER[(i + 1) % EDGE_ORDER.length] });
  }

  public snap(value: number): number {
    if (!this.prefs.snapToGrid || this.prefs.snapSize <= 1) return Math.round(value);
    return Math.round(value / this.prefs.snapSize) * this.prefs.snapSize;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  public applyToDom(root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): void {
    if (!root) return;
    root.dataset.density = this.prefs.density;
    root.dataset.motion = this.prefs.motion;
    root.dataset.glass = this.prefs.glass ? 'on' : 'off';
    root.dataset.grid = this.prefs.gridStyle;
  }

  private sanitize(raw: Partial<WorkspacePrefs> | null): WorkspacePrefs {
    const d = DEFAULT_WORKSPACE_PREFS;
    if (!raw || typeof raw !== 'object') return { ...d };
    return {
      gridStyle: GRID_ORDER.includes(raw.gridStyle as CanvasGridStyle) ? raw.gridStyle as CanvasGridStyle : d.gridStyle,
      edgeStyle: EDGE_ORDER.includes(raw.edgeStyle as EdgeStyle) ? raw.edgeStyle as EdgeStyle : d.edgeStyle,
      density: raw.density === 'compact' || raw.density === 'comfortable' ? raw.density : d.density,
      motion: raw.motion === 'reduced' || raw.motion === 'full' ? raw.motion : d.motion,
      glass: typeof raw.glass === 'boolean' ? raw.glass : d.glass,
      snapToGrid: typeof raw.snapToGrid === 'boolean' ? raw.snapToGrid : d.snapToGrid,
      snapSize: typeof raw.snapSize === 'number' && Number.isFinite(raw.snapSize) ? clamp(raw.snapSize, 4, 48) : d.snapSize,
      showMinimap: typeof raw.showMinimap === 'boolean' ? raw.showMinimap : d.showMinimap,
      showCanvasHint: typeof raw.showCanvasHint === 'boolean' ? raw.showCanvasHint : d.showCanvasHint,
      leftWidth: typeof raw.leftWidth === 'number' && Number.isFinite(raw.leftWidth) ? clamp(raw.leftWidth, 212, 390) : d.leftWidth,
      rightWidth: typeof raw.rightWidth === 'number' && Number.isFinite(raw.rightWidth) ? clamp(raw.rightWidth, 268, 460) : d.rightWidth,
      bottomHeight: typeof raw.bottomHeight === 'number' && Number.isFinite(raw.bottomHeight) ? clamp(raw.bottomHeight, 112, 420) : d.bottomHeight,
      leftCollapsed: typeof raw.leftCollapsed === 'boolean' ? raw.leftCollapsed : d.leftCollapsed,
      rightCollapsed: typeof raw.rightCollapsed === 'boolean' ? raw.rightCollapsed : d.rightCollapsed,
    };
  }

  private read(): Partial<WorkspacePrefs> | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const s = localStorage.getItem(this.storageKey);
      return s ? (JSON.parse(s) as Partial<WorkspacePrefs>) : null;
    } catch {
      return null;
    }
  }

  private persist(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(this.storageKey, JSON.stringify(this.prefs));
    } catch { /* ignore */ }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

export const workspacePrefs = new WorkspacePrefsManager();

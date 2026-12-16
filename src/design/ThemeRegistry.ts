/**
 * Architecture OOP du système de thèmes — KJL AutoCAD Automation Studio.
 * Contrats stables (SOLID), registre extensible, moteur observable (Observer pattern)
 * et 6 thèmes haute précision (5 sombres + 1 clair architectural) sans flash au chargement.
 */

export type ThemeMode = 'dark' | 'light';

export interface ThemePalette {
  /** Fond racine (le plus profond) */
  bgRoot: string;
  /** Fond du canvas nodal */
  bgCanvas: string;
  /** Panneaux latéraux / barres secondaires */
  bgPanel: string;
  /** Barre supérieure / rail / status bar */
  bgChrome: string;
  /** Cartes / nœuds / modales */
  bgSurface: string;
  /** Surfaces surélevées (hover, popovers) */
  bgElevated: string;
  /** Champs encastrés / puits / consoles */
  bgInset: string;
  /** Fond des onglets segmentés / code */
  bgDeep: string;
  /** Fond du viewport DWG */
  cadBg: string;
  cadGrid: string;
  cadFrame: string;
  cadLabel: string;
  /** Grille du canvas */
  gridDot: string;
  gridMajor: string;
  /** Bordures */
  borderSubtle: string;
  borderDefault: string;
  borderStrong: string;
  /** Typographie */
  textStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textFaint: string;
  /** Accent primaire & secondaire */
  accent: string;
  accentHover: string;
  accentStrong: string;
  accentSoft: string;
  accentInk: string;
  accentSecondary: string;
  /** Échelle Tailwind slate (50..950) & cyan (100..500) pour harmoniser tout l'existant */
  slate: Record<'50' | '100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900' | '950', string>;
  cyan: Record<'100' | '200' | '300' | '400' | '500', string>;
  /** Lueur ambiante subtile (header / canvas) */
  glowPrimary: string;
  glowSecondary: string;
  /** Ombres */
  shadowNode: string;
  shadowNodeHover: string;
  shadowFloating: string;
  shadowModal: string;
}

export interface ThemeDefinition {
  readonly id: string;
  readonly name: string;
  readonly tagline: string;
  readonly mode: ThemeMode;
  readonly swatches: readonly [string, string, string, string];
  readonly palette: ThemePalette;
}

export interface IThemeRegistry {
  register(theme: ThemeDefinition): void;
  get(id: string): ThemeDefinition | undefined;
  getOrDefault(id: string): ThemeDefinition;
  list(): readonly ThemeDefinition[];
  has(id: string): boolean;
}

export interface IThemeListener {
  (): void;
}

const STORAGE_KEY = 'kjl-theme-v1';
export const DEFAULT_THEME_ID = 'obsidian-cad';

export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  {
    id: 'obsidian-cad',
    name: 'Obsidian CAD',
    tagline: 'Signature KJL · Cyan & Orange',
    mode: 'dark',
    swatches: ['#060a12', '#0e172a', '#22d3ee', '#fb923c'],
    palette: {
      bgRoot: '#050911',
      bgCanvas: '#070c17',
      bgPanel: '#0a101e',
      bgChrome: '#0b1221',
      bgSurface: '#0f182b',
      bgElevated: '#15223b',
      bgInset: '#070d1a',
      bgDeep: '#050a14',
      cadBg: '#060c18',
      cadGrid: '#12213d',
      cadFrame: '#1f416d',
      cadLabel: '#64748b',
      gridDot: 'rgba(99, 134, 189, 0.28)',
      gridMajor: 'rgba(34, 211, 238, 0.11)',
      borderSubtle: 'rgba(148, 163, 184, 0.11)',
      borderDefault: 'rgba(148, 163, 184, 0.18)',
      borderStrong: 'rgba(148, 163, 184, 0.32)',
      textStrong: '#f8fafc',
      textPrimary: '#e2e8f0',
      textSecondary: '#94a3b8',
      textMuted: '#64748b',
      textFaint: '#475569',
      accent: '#22d3ee',
      accentHover: '#67e8f9',
      accentStrong: '#06b6d4',
      accentSoft: 'rgba(34, 211, 238, 0.14)',
      accentInk: '#03131a',
      accentSecondary: '#fb923c',
      slate: {
        '50': '#f8fafc', '100': '#f1f5f9', '200': '#e2e8f0', '300': '#cbd5e1',
        '400': '#94a3b8', '500': '#6b7c93', '600': '#4e607a', '700': '#293852',
        '800': '#18243a', '900': '#0d1526', '950': '#020617',
      },
      cyan: {
        '100': '#cffafe', '200': '#a5f3fc', '300': '#67e8f9', '400': '#22d3ee', '500': '#06b6d4',
      },
      glowPrimary: 'rgba(34, 211, 238, 0.13)',
      glowSecondary: 'rgba(251, 146, 60, 0.08)',
      shadowNode: '0 10px 28px -10px rgba(0, 0, 0, 0.78), 0 1px 0 rgba(255, 255, 255, 0.05) inset',
      shadowNodeHover: '0 18px 38px -12px rgba(0, 0, 0, 0.88), 0 0 0 1px rgba(34, 211, 238, 0.25)',
      shadowFloating: '0 16px 40px -12px rgba(0, 0, 0, 0.72), 0 1px 0 rgba(255, 255, 255, 0.06) inset',
      shadowModal: '0 28px 70px -16px rgba(0, 0, 0, 0.88), 0 1px 0 rgba(255, 255, 255, 0.08) inset',
    },
  },
  {
    id: 'blueprint-studio',
    name: 'Blueprint',
    tagline: 'Bureau d’études · Indigo & Or',
    mode: 'dark',
    swatches: ['#051026', '#0e2450', '#38bdf8', '#fbbf24'],
    palette: {
      bgRoot: '#040d20',
      bgCanvas: '#061430',
      bgPanel: '#081838',
      bgChrome: '#0a1c40',
      bgSurface: '#0d224c',
      bgElevated: '#132e63',
      bgInset: '#051129',
      bgDeep: '#040c1f',
      cadBg: '#061636',
      cadGrid: '#16356b',
      cadFrame: '#2d62b5',
      cadLabel: '#7aa2d9',
      gridDot: 'rgba(125, 180, 255, 0.34)',
      gridMajor: 'rgba(56, 189, 248, 0.18)',
      borderSubtle: 'rgba(125, 180, 255, 0.14)',
      borderDefault: 'rgba(125, 180, 255, 0.24)',
      borderStrong: 'rgba(125, 180, 255, 0.42)',
      textStrong: '#f0f7ff',
      textPrimary: '#dcebff',
      textSecondary: '#9ec0eb',
      textMuted: '#6d93c4',
      textFaint: '#4d70a0',
      accent: '#38bdf8',
      accentHover: '#7dd3fc',
      accentStrong: '#0ea5e9',
      accentSoft: 'rgba(56, 189, 248, 0.16)',
      accentInk: '#031526',
      accentSecondary: '#fbbf24',
      slate: {
        '50': '#f0f7ff', '100': '#e0efff', '200': '#dcebff', '300': '#bdd7f6',
        '400': '#95b9e6', '500': '#6f96c7', '600': '#4e73a6', '700': '#254375',
        '800': '#152e59', '900': '#0b1e40', '950': '#030b1a',
      },
      cyan: {
        '100': '#e0f2fe', '200': '#bae6fd', '300': '#7dd3fc', '400': '#38bdf8', '500': '#0ea5e9',
      },
      glowPrimary: 'rgba(56, 189, 248, 0.18)',
      glowSecondary: 'rgba(251, 191, 36, 0.10)',
      shadowNode: '0 10px 28px -10px rgba(1, 8, 26, 0.85), 0 1px 0 rgba(186, 230, 253, 0.08) inset',
      shadowNodeHover: '0 18px 38px -12px rgba(1, 8, 26, 0.92), 0 0 0 1px rgba(56, 189, 248, 0.35)',
      shadowFloating: '0 16px 40px -12px rgba(1, 8, 26, 0.78), 0 1px 0 rgba(186, 230, 253, 0.08) inset',
      shadowModal: '0 28px 70px -16px rgba(1, 8, 26, 0.92), 0 1px 0 rgba(186, 230, 253, 0.10) inset',
    },
  },
  {
    id: 'graphite-pro',
    name: 'Graphite Pro',
    tagline: 'Carbone neutre · Émeraude',
    mode: 'dark',
    swatches: ['#0e0f11', '#1c1f24', '#34d399', '#38bdf8'],
    palette: {
      bgRoot: '#0c0d0f',
      bgCanvas: '#111316',
      bgPanel: '#15171b',
      bgChrome: '#171a1f',
      bgSurface: '#1d2127',
      bgElevated: '#262b33',
      bgInset: '#101215',
      bgDeep: '#0b0c0e',
      cadBg: '#0f1114',
      cadGrid: '#22262e',
      cadFrame: '#3a4250',
      cadLabel: '#717885',
      gridDot: 'rgba(180, 190, 204, 0.22)',
      gridMajor: 'rgba(52, 211, 153, 0.12)',
      borderSubtle: 'rgba(255, 255, 255, 0.07)',
      borderDefault: 'rgba(255, 255, 255, 0.12)',
      borderStrong: 'rgba(255, 255, 255, 0.24)',
      textStrong: '#fafafa',
      textPrimary: '#e4e4e7',
      textSecondary: '#a1a1aa',
      textMuted: '#71717a',
      textFaint: '#52525b',
      accent: '#34d399',
      accentHover: '#6ee7b7',
      accentStrong: '#10b981',
      accentSoft: 'rgba(52, 211, 153, 0.14)',
      accentInk: '#031a12',
      accentSecondary: '#38bdf8',
      slate: {
        '50': '#fafafa', '100': '#f4f4f5', '200': '#e4e4e7', '300': '#d4d4d8',
        '400': '#a1a1aa', '500': '#7a7a85', '600': '#5a5a64', '700': '#343841',
        '800': '#23262d', '900': '#16181c', '950': '#09090b',
      },
      cyan: {
        '100': '#d1fae5', '200': '#a7f3d0', '300': '#6ee7b7', '400': '#34d399', '500': '#10b981',
      },
      glowPrimary: 'rgba(52, 211, 153, 0.12)',
      glowSecondary: 'rgba(56, 189, 248, 0.07)',
      shadowNode: '0 10px 26px -10px rgba(0, 0, 0, 0.72), 0 1px 0 rgba(255, 255, 255, 0.05) inset',
      shadowNodeHover: '0 18px 36px -12px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(52, 211, 153, 0.28)',
      shadowFloating: '0 16px 38px -12px rgba(0, 0, 0, 0.68), 0 1px 0 rgba(255, 255, 255, 0.06) inset',
      shadowModal: '0 28px 70px -16px rgba(0, 0, 0, 0.85), 0 1px 0 rgba(255, 255, 255, 0.08) inset',
    },
  },
  {
    id: 'amber-foundry',
    name: 'Foundry Amber',
    tagline: 'Console industrielle · Ambre',
    mode: 'dark',
    swatches: ['#0c0a09', '#1e1915', '#f59e0b', '#2dd4bf'],
    palette: {
      bgRoot: '#0a0807',
      bgCanvas: '#100d0b',
      bgPanel: '#14110e',
      bgChrome: '#171310',
      bgSurface: '#1e1915',
      bgElevated: '#29221c',
      bgInset: '#0e0b09',
      bgDeep: '#090706',
      cadBg: '#0e0b09',
      cadGrid: '#26201a',
      cadFrame: '#57422a',
      cadLabel: '#8c7d6e',
      gridDot: 'rgba(214, 186, 150, 0.22)',
      gridMajor: 'rgba(245, 158, 11, 0.14)',
      borderSubtle: 'rgba(245, 222, 195, 0.08)',
      borderDefault: 'rgba(245, 222, 195, 0.14)',
      borderStrong: 'rgba(245, 222, 195, 0.26)',
      textStrong: '#faf7f2',
      textPrimary: '#ece5db',
      textSecondary: '#b2a698',
      textMuted: '#7f7366',
      textFaint: '#595046',
      accent: '#f59e0b',
      accentHover: '#fbbf24',
      accentStrong: '#d97706',
      accentSoft: 'rgba(245, 158, 11, 0.15)',
      accentInk: '#1c1002',
      accentSecondary: '#2dd4bf',
      slate: {
        '50': '#faf7f2', '100': '#f3ede4', '200': '#ece5db', '300': '#d6ccc0',
        '400': '#b2a698', '500': '#867a6d', '600': '#62584d', '700': '#3b332b',
        '800': '#26201a', '900': '#171310', '950': '#0c0907',
      },
      cyan: {
        '100': '#fef3c7', '200': '#fde68a', '300': '#fcd34d', '400': '#fbbf24', '500': '#f59e0b',
      },
      glowPrimary: 'rgba(245, 158, 11, 0.14)',
      glowSecondary: 'rgba(45, 212, 191, 0.08)',
      shadowNode: '0 10px 26px -10px rgba(0, 0, 0, 0.78), 0 1px 0 rgba(254, 243, 199, 0.05) inset',
      shadowNodeHover: '0 18px 36px -12px rgba(0, 0, 0, 0.88), 0 0 0 1px rgba(245, 158, 11, 0.30)',
      shadowFloating: '0 16px 38px -12px rgba(0, 0, 0, 0.72), 0 1px 0 rgba(254, 243, 199, 0.06) inset',
      shadowModal: '0 28px 70px -16px rgba(0, 0, 0, 0.88), 0 1px 0 rgba(254, 243, 199, 0.08) inset',
    },
  },
  {
    id: 'nord-frost',
    name: 'Nordic Frost',
    tagline: 'Arctique doux · Longues sessions',
    mode: 'dark',
    swatches: ['#0f161f', '#1f2b3a', '#5eead4', '#818cf8'],
    palette: {
      bgRoot: '#0c121a',
      bgCanvas: '#111923',
      bgPanel: '#151f2b',
      bgChrome: '#172230',
      bgSurface: '#1d2a3a',
      bgElevated: '#253549',
      bgInset: '#0f1721',
      bgDeep: '#0b1017',
      cadBg: '#0e1620',
      cadGrid: '#1f2f42',
      cadFrame: '#365270',
      cadLabel: '#7890aa',
      gridDot: 'rgba(148, 184, 214, 0.24)',
      gridMajor: 'rgba(94, 234, 212, 0.12)',
      borderSubtle: 'rgba(186, 212, 236, 0.09)',
      borderDefault: 'rgba(186, 212, 236, 0.16)',
      borderStrong: 'rgba(186, 212, 236, 0.30)',
      textStrong: '#f1f6fb',
      textPrimary: '#dbe6f2',
      textSecondary: '#9cb2c9',
      textMuted: '#6f87a1',
      textFaint: '#4f657d',
      accent: '#5eead4',
      accentHover: '#99f6e4',
      accentStrong: '#14b8a6',
      accentSoft: 'rgba(94, 234, 212, 0.14)',
      accentInk: '#04201c',
      accentSecondary: '#818cf8',
      slate: {
        '50': '#f1f6fb', '100': '#e6eef7', '200': '#dbe6f2', '300': '#c0d1e3',
        '400': '#9cb2c9', '500': '#748da6', '600': '#546c85', '700': '#2f4156',
        '800': '#202e40', '900': '#141e2b', '950': '#090e15',
      },
      cyan: {
        '100': '#ccfbf1', '200': '#99f6e4', '300': '#5eead4', '400': '#2dd4bf', '500': '#14b8a6',
      },
      glowPrimary: 'rgba(94, 234, 212, 0.12)',
      glowSecondary: 'rgba(129, 140, 248, 0.09)',
      shadowNode: '0 10px 26px -10px rgba(4, 10, 18, 0.72), 0 1px 0 rgba(255, 255, 255, 0.06) inset',
      shadowNodeHover: '0 18px 36px -12px rgba(4, 10, 18, 0.85), 0 0 0 1px rgba(94, 234, 212, 0.28)',
      shadowFloating: '0 16px 38px -12px rgba(4, 10, 18, 0.68), 0 1px 0 rgba(255, 255, 255, 0.06) inset',
      shadowModal: '0 28px 70px -16px rgba(4, 10, 18, 0.86), 0 1px 0 rgba(255, 255, 255, 0.08) inset',
    },
  },
  {
    id: 'daylight-draft',
    name: 'Daylight CAD',
    tagline: 'Papier technique · Clair',
    mode: 'light',
    swatches: ['#eef2f7', '#ffffff', '#0284c7', '#ea580c'],
    palette: {
      bgRoot: '#e6ecf3',
      bgCanvas: '#edf1f6',
      bgPanel: '#f6f8fb',
      bgChrome: '#ffffff',
      bgSurface: '#ffffff',
      bgElevated: '#f1f5f9',
      bgInset: '#f1f5f9',
      bgDeep: '#e2e8f0',
      cadBg: '#f8fafc',
      cadGrid: '#dde5ef',
      cadFrame: '#94a3b8',
      cadLabel: '#64748b',
      gridDot: 'rgba(51, 65, 85, 0.22)',
      gridMajor: 'rgba(2, 132, 199, 0.13)',
      borderSubtle: 'rgba(15, 23, 42, 0.08)',
      borderDefault: 'rgba(15, 23, 42, 0.14)',
      borderStrong: 'rgba(15, 23, 42, 0.24)',
      textStrong: '#0f172a',
      textPrimary: '#1e293b',
      textSecondary: '#475569',
      textMuted: '#64748b',
      textFaint: '#94a3b8',
      accent: '#0284c7',
      accentHover: '#0369a1',
      accentStrong: '#0284c7',
      accentSoft: 'rgba(2, 132, 199, 0.12)',
      accentInk: '#ffffff',
      accentSecondary: '#ea580c',
      // Échelle inversée pour harmoniser automatiquement toutes les classes slate-* du projet
      slate: {
        '50': '#0f172a', '100': '#0f172a', '200': '#1e293b', '300': '#334155',
        '400': '#475569', '500': '#64748b', '600': '#64748b', '700': '#cbd5e1',
        '800': '#dce3ec', '900': '#e9eef4', '950': '#ffffff',
      },
      cyan: {
        '100': '#0c4a6e', '200': '#075985', '300': '#0369a1', '400': '#0369a1', '500': '#0270ab',
      },
      glowPrimary: 'rgba(2, 132, 199, 0.09)',
      glowSecondary: 'rgba(234, 88, 12, 0.06)',
      shadowNode: '0 6px 18px -6px rgba(15, 23, 42, 0.14), 0 1px 2px rgba(15, 23, 42, 0.06)',
      shadowNodeHover: '0 14px 28px -8px rgba(15, 23, 42, 0.20), 0 0 0 1px rgba(2, 132, 199, 0.30)',
      shadowFloating: '0 12px 32px -8px rgba(15, 23, 42, 0.18), 0 1px 2px rgba(15, 23, 42, 0.08)',
      shadowModal: '0 24px 60px -12px rgba(15, 23, 42, 0.28), 0 2px 6px rgba(15, 23, 42, 0.08)',
    },
  },
];

export class ThemeRegistry implements IThemeRegistry {
  private readonly items = new Map<string, ThemeDefinition>();

  constructor(initial: readonly ThemeDefinition[] = []) {
    for (const theme of initial) this.register(theme);
  }

  public register(theme: ThemeDefinition): void {
    if (!theme.id || !theme.name) throw new Error('ThemeDefinition invalide : id et name requis.');
    this.items.set(theme.id, theme);
  }

  public get(id: string): ThemeDefinition | undefined {
    return this.items.get(id);
  }

  public getOrDefault(id: string): ThemeDefinition {
    return this.items.get(id) ?? this.items.get(DEFAULT_THEME_ID) ?? BUILTIN_THEMES[0];
  }

  public has(id: string): boolean {
    return this.items.has(id);
  }

  public list(): readonly ThemeDefinition[] {
    return Array.from(this.items.values());
  }
}

export class ThemeEngine {
  private readonly registry: IThemeRegistry;
  private readonly listeners = new Set<IThemeListener>();
  private active: ThemeDefinition;
  private readonly storageKey: string;

  constructor(registry: IThemeRegistry, storageKey = STORAGE_KEY) {
    this.registry = registry;
    this.storageKey = storageKey;
    const saved = this.readSavedId();
    this.active = this.registry.getOrDefault(saved ?? DEFAULT_THEME_ID);
  }

  public getActive(): ThemeDefinition {
    return this.active;
  }

  public getRegistry(): IThemeRegistry {
    return this.registry;
  }

  public listThemes(): readonly ThemeDefinition[] {
    return this.registry.list();
  }

  public setTheme(id: string): ThemeDefinition {
    const next = this.registry.getOrDefault(id);
    if (next.id === this.active.id) {
      this.applyToDom();
      return this.active;
    }
    this.active = next;
    this.persistId(next.id);
    this.applyToDom();
    this.emit();
    return next;
  }

  public toggleMode(): ThemeDefinition {
    const targetMode: ThemeMode = this.active.mode === 'dark' ? 'light' : 'dark';
    const match = this.registry.list().find(t => t.mode === targetMode);
    return this.setTheme(match ? match.id : DEFAULT_THEME_ID);
  }

  public cycleTheme(): ThemeDefinition {
    const all = this.registry.list();
    if (!all.length) return this.active;
    const idx = all.findIndex(t => t.id === this.active.id);
    return this.setTheme(all[(idx + 1) % all.length].id);
  }

  public subscribe(listener: IThemeListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  public applyToDom(root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): void {
    if (!root) return;
    const { id, mode, palette: p } = this.active;
    root.dataset.theme = id;
    root.dataset.themeMode = mode;
    root.style.colorScheme = mode;

    const vars: Record<string, string> = {
      '--kjl-bg-root': p.bgRoot,
      '--kjl-bg-canvas': p.bgCanvas,
      '--kjl-bg-panel': p.bgPanel,
      '--kjl-bg-chrome': p.bgChrome,
      '--kjl-bg-surface': p.bgSurface,
      '--kjl-bg-elevated': p.bgElevated,
      '--kjl-bg-inset': p.bgInset,
      '--kjl-bg-deep': p.bgDeep,
      '--kjl-cad-bg': p.cadBg,
      '--kjl-cad-grid': p.cadGrid,
      '--kjl-cad-frame': p.cadFrame,
      '--kjl-cad-label': p.cadLabel,
      '--kjl-grid-dot': p.gridDot,
      '--kjl-grid-major': p.gridMajor,
      '--kjl-border-subtle': p.borderSubtle,
      '--kjl-border': p.borderDefault,
      '--kjl-border-strong': p.borderStrong,
      '--kjl-text-strong': p.textStrong,
      '--kjl-text': p.textPrimary,
      '--kjl-text-secondary': p.textSecondary,
      '--kjl-text-muted': p.textMuted,
      '--kjl-text-faint': p.textFaint,
      '--kjl-accent': p.accent,
      '--kjl-accent-hover': p.accentHover,
      '--kjl-accent-strong': p.accentStrong,
      '--kjl-accent-soft': p.accentSoft,
      '--kjl-accent-ink': p.accentInk,
      '--kjl-accent-2': p.accentSecondary,
      '--kjl-glow-1': p.glowPrimary,
      '--kjl-glow-2': p.glowSecondary,
      '--kjl-shadow-node': p.shadowNode,
      '--kjl-shadow-node-hover': p.shadowNodeHover,
      '--kjl-shadow-floating': p.shadowFloating,
      '--kjl-shadow-modal': p.shadowModal,
    };
    for (const [k, v] of Object.entries(p.slate)) vars[`--color-slate-${k}`] = v;
    for (const [k, v] of Object.entries(p.cyan)) vars[`--color-cyan-${k}`] = v;

    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  }

  private readSavedId(): string | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private persistId(id: string): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(this.storageKey, id);
    } catch { /* ignore quota / private mode */ }
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

export const themeRegistry = new ThemeRegistry(BUILTIN_THEMES);
export const themeEngine = new ThemeEngine(themeRegistry);

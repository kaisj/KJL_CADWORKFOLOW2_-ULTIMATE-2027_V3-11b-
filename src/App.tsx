import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play, Square, Bug, Save, Undo2, Redo2, Download, Upload, Search, Plus, Trash2, Copy, X,
  ChevronDown, ChevronRight, Eye, EyeOff, Maximize2, Minimize2, Crosshair,
  Layers, Box, Shapes, Wrench, Type, Braces, Code, Cpu, FileSpreadsheet, ShieldCheck, FolderOpen,
  File, Network, Workflow, Terminal, History, BarChart3, CheckCircle2, AlertTriangle, XCircle,
  Clock, Zap, Loader2, PlugZap, Server, Database, Filter, Sparkles, Info, Lock, Unlock, Snowflake,
  FileText, GitBranch, Blocks, RefreshCw, Palette, PanelLeftClose, PanelLeftOpen, PanelRightClose,
  PanelRightOpen, FolderKanban, FilePlus2, Broom,
} from 'lucide-react';
import { runRealBridgeTestSuite } from './bridge/realBridgeVerifier';
import {
  NODE_CATALOG, CATEGORIES, TYPE_COLORS, DOCUMENT, INITIAL_ENTITIES, INITIAL_LAYERS, BLOCK_ROWS,
  CadEnt, LayerRow, NodeDef, catColor, catLabel, nodeDef, fmtVal,
} from './catalog';
import {
  BRICK_CATALOG, BRICK_KIND_META, BrickKind, BrickTrace, NodeBrick, brickDef, getAcadCommandName, makeBrick,
} from './bricks';
import { WNode, WEdge, executeNodeAsync, topoSort, asEnts } from './engine';
import { NlpAssistant } from './components/NlpAssistant';
import { buildWorkflow, type NlpStep } from './nlp/nlpEngine';
import { BrickInspector } from './components/BrickInspector';
import { PipelineModal } from './components/PipelineModal';
import { BridgeStudio } from './bridge/BridgeStudio';
import { ACAD_RELEASES, BridgeSettings, migrateLegacyBridgeSettings, resolveEnvPluginsRoot } from './bridge/acadMatrix';
import { LiveDwgSnapshot, callFlaskDeployer, callLiveEndpoint, downloadXlsxFromBackend, syncDocumentFromLiveBridge } from './bridge/bridgeClient';
import { workspacePrefs, DEFAULT_WORKSPACE_PREFS } from './design/WorkspacePrefs';
import { edgeRouter } from './design/EdgeRouter';
import { dialogService } from './design/DialogService';
import { toastService } from './design/ToastService';
import { useTheme, useWorkspacePrefs } from './design/useDesignSystem';
import { ThemePopover } from './design/components/ThemePopover';
import { ConfirmModal } from './design/components/ConfirmModal';
import { ToastStack } from './design/components/ToastStack';
import { SmartCanvasDock } from './design/components/SmartCanvasDock';
import { CanvasContextMenu, type CanvasMenuState } from './design/components/CanvasContextMenu';
import { InteractiveMinimap } from './design/components/InteractiveMinimap';
import { TemplatesPopover, type TemplateEntry } from './design/components/TemplatesPopover';

/* ---------------- helpers ---------------- */
const uid = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const NODE_W = 236;
type LogKind = 'info' | 'success' | 'error' | 'warn' | 'node';
interface LogLine { id: string; time: string; kind: LogKind; msg: string }
interface ExecRecord { id: string; time: string; mode: string; ok: number; fail: number; ms: number }
type Mode = 'workflow' | 'bridge' | 'selection' | 'layers' | 'blocks' | 'geometry' | 'python' | 'excel' | 'qaqc' | 'batch' | 'archi';

function makeNode(defId: string, x: number, y: number, overrides: Record<string, string | number | boolean> = {}, bricks: NodeBrick[] = []): WNode {
  const def = nodeDef(defId);
  const params: Record<string, string | number | boolean> = { ...overrides };
  (def.params || []).forEach(p => { if (params[p.key] === undefined) params[p.key] = p.def; });
  return { id: uid(), defId, x, y, params, bricks, state: 'idle', outputs: {}, inputs: {} };
}
const E = (from: string, fromPort: string, to: string, toPort: string): WEdge => ({ id: uid(), from, fromPort, to, toPort });
const portY = (idx: number) => 34 + 6 + idx * 20 + 10;
function nodeHeight(n: WNode): number {
  const def = nodeDef(n.defId);
  const rows = Math.max(def.ins.length, def.outs.length, 1);
  const chips = (def.params || []).some(p => p.type !== 'textarea') ? 22 : 0;
  const bCount = (n.bricks || []).length;
  const bricksH = bCount === 0 ? 18 : (n.bricksCollapsed ? 22 : 20 + Math.min(bCount, 4) * 19 + (bCount > 4 ? 14 : 0));
  return 34 + 10 + rows * 20 + chips + bricksH + 28;
}
function computeQaIssues(ents: CadEnt[]) {
  const issues: { rule: string; handle: string; msg: string; severity: string; expected: string; actual: string; fix: string }[] = [];
  ents.forEach(e => {
    if (e.layer === 'DEFPOINTS') issues.push({ rule: 'QA-01', handle: e.handle, msg: 'Entité sur DEFPOINTS', severity: 'Majeure', expected: 'Calque métier', actual: 'DEFPOINTS', fix: 'Déplacer vers STRUCTURE' });
    if (e.layer === '0' && e.type === 'LWPOLYLINE') issues.push({ rule: 'QA-02', handle: e.handle, msg: 'Zone dessinée sur le calque 0', severity: 'Majeure', expected: 'ELECTRICITE', actual: '0', fix: 'Changer de calque' });
    if (e.type === 'TEXT' && !e.text) issues.push({ rule: 'QA-03', handle: e.handle, msg: 'Texte vide', severity: 'Mineure', expected: 'Contenu texte', actual: '(vide)', fix: 'Compléter ou supprimer' });
    if (e.type === 'LINE' && e.length === 0) issues.push({ rule: 'QA-04', handle: e.handle, msg: 'Entité de longueur nulle', severity: 'Majeure', expected: '> 0', actual: '0', fix: 'Supprimer' });
    if (e.type === 'INSERT' && !e.mark) issues.push({ rule: 'QA-05', handle: e.handle, msg: 'Attribut MARK manquant', severity: 'Majeure', expected: 'MARK renseigné', actual: '(manquant)', fix: 'Compléter l’attribut' });
    if (e.type === 'TEXT' && e.text && (e.hText || 25) < 15) issues.push({ rule: 'QA-07', handle: e.handle, msg: 'Hauteur de texte hors standard', severity: 'Mineure', expected: '25 mm', actual: `${e.hText} mm`, fix: 'Ajuster la hauteur' });
  });
  return issues;
}
function downloadFile(name: string, content: string, mime = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
const toCsv = (rows: Record<string, string | number>[]) => {
  if (!rows.length) return '';
  const keys = Object.keys(rows[0]);
  return [keys.join(';'), ...rows.map(r => keys.map(k => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
};
function collectHandles(v: unknown, set: Set<string>) {
  if (!v || typeof v !== 'object') return;
  if (Array.isArray(v)) { v.forEach(x => collectHandles(x, set)); return; }
  const o = v as Record<string, unknown>;
  if (typeof o.handle === 'string' && 'type' in o) set.add(o.handle);
  Object.values(o).forEach(x => collectHandles(x, set));
}

/* ---------------- templates ---------------- */
interface Template { name: string; nodes: WNode[]; edges: WEdge[] }
function tplAudit(): Template {
  const a = makeNode('doc.active', 40, 130);
  const b = makeNode('sel.advanced', 320, 80, { layer: 'STRUCTURE', etype: 'INSERT', blockPrefix: 'PT-', markContains: 'PT', xMin: 100, xMax: 500, zMin: '', logic: 'AND' }, [
    makeBrick('sel.space', { space: 'Model' }),
    makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true }),
    makeBrick('aux.sort', { by: 'X', dir: 'ASC' }),
  ]);
  const c = makeNode('core.count', 620, 40);
  const d = makeNode('block.attributes', 620, 170);
  const e = makeNode('qa.audit', 620, 300, {}, [
    makeBrick('qa.rules', { checkDefpoints: true, checkLayer0: true, checkZeroLength: true, checkEmptyText: true, checkMissingMark: true, checkDuplicates: true, minTextHeight: 15 }),
  ]);
  const f = makeNode('py.filter', 910, 50);
  const g = makeNode('xl.export', 910, 190, {}, [makeBrick('io.noOverwrite', { suffix: 'horodatage' })]);
  const h = makeNode('core.watch', 910, 340);
  return { name: 'Audit PT-struct → Excel', nodes: [a, b, c, d, e, f, g, h], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'list'), E(b.id, 'selection', d.id, 'entities'),
    E(b.id, 'selection', e.id, 'entities'), E(b.id, 'selection', f.id, 'entities'), E(d.id, 'table', g.id, 'entities'),
    E(e.id, 'issues', h.id, 'value')] };
}
function tplPipeline(): Template {
  const a = makeNode('doc.active', 30, 140);
  const b = makeNode('sel.all', 300, 120, {}, [
    makeBrick('sel.space', { space: 'Model' }),
    makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true }),
  ]);
  const p = makeNode('pipe.chain', 580, 70, { name: 'Nettoyage-2D-Atomique', atomic: true, stopOnError: true, rollbackOnError: true }, [
    makeBrick('sel.exclude', { excludeLayers: 'DEFPOINTS, 0', excludeTypes: '' }),
    makeBrick('aux.overkill', { tolerance: 0.01, ignoreLayer: false }),
    makeBrick('mod.flatten', { targetZ: 0 }),
    makeBrick('aux.sort', { by: 'X', dir: 'ASC' }),
    makeBrick('pipe.guard', { min: 1, max: 0, message: 'Pipeline vide' }),
    makeBrick('sel.highlight', { highlight: true, zoomTo: true }),
  ]);
  const br = makeNode('pipe.branch', 870, 50, { field: 'layer', op: 'equals', value: 'STRUCTURE' });
  const cp = makeNode('mod.copy', 1160, 40, {}, [
    makeBrick('mod.basePoint', { baseX: 0, baseY: 0, baseZ: 0 }),
    makeBrick('mod.array', { copies: 2, stepX: 60, stepY: 0 }),
    makeBrick('pipe.txAtomic', { atomic: true, rollbackOnError: true, stopOnError: true }),
  ]);
  const qt = makeNode('file.quantity', 870, 260, {}, [
    makeBrick('aux.units', { from: 'mm', to: 'm', scaleCoords: false }),
    makeBrick('aux.round', { decimals: 2 }),
  ]);
  const xl = makeNode('xl.export', 1160, 260, {}, [makeBrick('io.noOverwrite', { suffix: 'horodatage' })]);
  return {
    name: 'Pipeline & Briques AutoCAD',
    nodes: [a, b, p, br, cp, qt, xl],
    edges: [
      E(a.id, 'document', b.id, 'document'),
      E(b.id, 'selection', p.id, 'entities'),
      E(p.id, 'entities', br.id, 'entities'),
      E(br.id, 'matched', cp.id, 'entities'),
      E(p.id, 'entities', qt.id, 'entities'),
      E(qt.id, 'quantities', xl.id, 'entities'),
    ],
  };
}
function tplLayers(): Template {
  const a = makeNode('doc.active', 60, 140), b = makeNode('sel.byLayer', 330, 90, { layer: 'STRUCTURE' });
  const c = makeNode('mod.changeLayer', 600, 90, { layer: 'PT-STRUCT' }), d = makeNode('layer.audit', 330, 280);
  const e = makeNode('layer.groupBy', 600, 240), f = makeNode('xl.table', 870, 160);
  return { name: 'Standardisation des calques', nodes: [a, b, c, d, e, f], edges: [
    E(a.id, 'document', b.id, 'document'), E(a.id, 'document', d.id, 'document'), E(b.id, 'selection', c.id, 'entities'),
    E(c.id, 'entities', e.id, 'entities'), E(e.id, 'groups', f.id, 'entities')] };
}
function tplQuantity(): Template {
  const a = makeNode('doc.active', 60, 140), b = makeNode('sel.all', 330, 120);
  const c = makeNode('geo.length', 600, 50), d = makeNode('geo.area', 600, 150), e = makeNode('file.quantity', 600, 250);
  const f = makeNode('xl.export', 870, 150), g = makeNode('core.watch', 870, 270);
  return { name: 'Métré / Quantités BIM', nodes: [a, b, c, d, e, f, g], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'entities'), E(b.id, 'selection', d.id, 'entities'),
    E(b.id, 'selection', e.id, 'entities'), E(e.id, 'quantities', f.id, 'entities'), E(d.id, 'area', g.id, 'value')] };
}
function tplCleanup(): Template {
  const a = makeNode('doc.active', 60, 140), b = makeNode('sel.advanced', 330, 110, { layer: 'STRUCTURE', blockPrefix: '', markContains: '', xMin: '', xMax: '', zMin: '', etype: '', logic: 'AND' });
  const c = makeNode('qa.audit', 600, 70), d = makeNode('qa.duplicates', 600, 190), e = makeNode('qa.purgeReport', 600, 310);
  const f = makeNode('xl.export', 870, 180);
  return { name: 'Nettoyage & QA/QC', nodes: [a, b, c, d, e, f], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'entities'), E(b.id, 'selection', d.id, 'entities'),
    E(a.id, 'document', e.id, 'document'), E(c.id, 'issues', f.id, 'entities')] };
}
function tplExportXyz(): Template {
  const a = makeNode('doc.active', 40, 130);
  const b = makeNode('sel.byBlock', 320, 100, { prefix: 'PT-' }, [makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true }), makeBrick('aux.sort', { by: 'X', dir: 'ASC' })]);
  const c = makeNode('core.count', 620, 40);
  const d = makeNode('xl.export', 620, 190, { 'in:path': 'C:\\Rapports\\coordonnees_PT.xlsx' }, [makeBrick('aux.round', { decimals: 2 }), makeBrick('io.noOverwrite', { suffix: 'horodatage' })]);
  const e = makeNode('core.watch', 920, 190);
  return { name: 'Export coordonnées XYZ → Excel', nodes: [a, b, c, d, e], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'list'), E(b.id, 'selection', d.id, 'entities'), E(d.id, 'workbook', e.id, 'value')] };
}
function tplReplaceSafe(): Template {
  const a = makeNode('doc.active', 40, 140);
  const b = makeNode('sel.byBlock', 320, 110, { prefix: 'OLD-' }, [makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true })]);
  const c = makeNode('pipe.confirm', 600, 110, { message: 'Remplacer les blocs OLD- par PT-A2 ?' });
  const d = makeNode('block.replace', 880, 110, { 'in:newBlock': 'PT-A2' }, [makeBrick('pipe.txAtomic', { atomic: true, rollbackOnError: true, stopOnError: true })]);
  const e = makeNode('qa.purgeReport', 600, 340);
  const f = makeNode('core.watch', 1160, 110);
  return { name: 'Substitution de blocs sécurisée', nodes: [a, b, c, d, e, f], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'entities'), E(c.id, 'entities', d.id, 'entities'),
    E(a.id, 'document', e.id, 'document'), E(d.id, 'count', f.id, 'value')] };
}
function tplAuditFix(): Template {
  const a = makeNode('doc.active', 40, 200);
  const b = makeNode('sel.all', 320, 50, {}, [makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true })]);
  const c = makeNode('qa.audit', 600, 50, {}, [makeBrick('qa.rules', { checkDefpoints: true, checkLayer0: true, checkZeroLength: true, checkEmptyText: true, checkMissingMark: true, checkDuplicates: true, minTextHeight: 15 })]);
  const d = makeNode('core.watch', 900, 50);
  const e = makeNode('sel.byLayer', 320, 360, { layer: 'DEFPOINTS' });
  const f = makeNode('pipe.confirm', 600, 360, { message: 'Déplacer les entités de DEFPOINTS vers STRUCTURE ?' });
  const g = makeNode('mod.changeLayer', 880, 360, { layer: 'STRUCTURE' }, [makeBrick('prop.layer', { layer: 'STRUCTURE', autoCreateLayer: true })]);
  const h = makeNode('core.count', 1160, 360);
  return { name: 'Audit QA/QC + correction confirmée', nodes: [a, b, c, d, e, f, g, h], edges: [
    E(a.id, 'document', b.id, 'document'), E(b.id, 'selection', c.id, 'entities'), E(c.id, 'issues', d.id, 'value'),
    E(a.id, 'document', e.id, 'document'), E(e.id, 'selection', f.id, 'entities'), E(f.id, 'entities', g.id, 'entities'), E(g.id, 'entities', h.id, 'list')] };
}
function tplCalepinage(): Template {
  const a = makeNode('geo.point', 40, 50, { 'in:x': 0, 'in:y': 0, 'in:z': 0 });
  const b = makeNode('geo.point', 40, 270, { 'in:x': 23, 'in:y': 0, 'in:z': 0 });
  const c = makeNode('geo.divide', 340, 140, { 'in:step': 5, prefix: 'PT-', firstNumber: 1, includeEnd: true });
  const d = makeNode('core.watch', 650, 50);
  const e = makeNode('core.watch', 650, 250);
  return { name: 'Calepinage tous les 5 unités', nodes: [a, b, c, d, e], edges: [
    E(a.id, 'point', c.id, 'start'), E(b.id, 'point', c.id, 'end'), E(c.id, 'points', d.id, 'value'), E(c.id, 'count', e.id, 'value')] };
}
const catIcon = (cat: string) => ({
  document: File, selection: Crosshair, reader: Eye, geometry: Shapes, creation: Plus, modification: Wrench,
  layer: Layers, block: Box, annotation: Type, pipeline: Blocks, core: Braces, python: Code, csharp: Cpu,
  excel: FileSpreadsheet, qaqc: ShieldCheck, file: FolderOpen,
} as Record<string, typeof File>)[cat] || File;

/* ---------------- CAD preview ---------------- */
const LIGHT_ENTITY_COLOR: Record<string, string> = {
  '#e2e8f0': '#334155', '#fde047': '#a16207', '#94a3b8': '#475569',
  '#a3e635': '#4d7c0f', '#38bdf8': '#0284c7', '#fb923c': '#c2410c',
  '#f472b6': '#be185d', '#f87171': '#b91c1c', '#34d399': '#047857',
};
function CadPreview({ entities, highlighted, isLight, tall }: { entities: CadEnt[]; highlighted: Set<string>; isLight: boolean; tall?: boolean }) {
  const hasHl = highlighted.size > 0;
  return (
    <svg viewBox="0 0 620 420" className={`w-full transition-all duration-200 ${tall ? 'h-[260px]' : 'h-[168px]'}`} onClick={e => e.stopPropagation()}>
      <rect width="620" height="420" fill="var(--kjl-cad-bg)" />
      {Array.from({ length: 16 }).map((_, i) => <line key={`v${i}`} x1={i * 40} y1="0" x2={i * 40} y2="420" stroke="var(--kjl-cad-grid)" strokeWidth="1" />)}
      {Array.from({ length: 11 }).map((_, i) => <line key={`h${i}`} x1="0" y1={i * 40} x2="620" y2={i * 40} stroke="var(--kjl-cad-grid)" strokeWidth="1" />)}
      <rect x="2" y="2" width="616" height="416" fill="none" stroke="var(--kjl-cad-frame)" strokeDasharray="6 4" />
      <text x="8" y="16" fill="var(--kjl-cad-label)" fontSize="9" fontFamily="monospace">EXTMIN (0,0) — EXTMAX (600,400) · mm</text>
      {entities.map(e => {
        const hl = highlighted.has(e.handle);
        const baseCol = isLight ? (LIGHT_ENTITY_COLOR[e.color.toLowerCase()] || e.color) : e.color;
        const col = hl ? 'var(--kjl-accent)' : baseCol;
        const op = hasHl && !hl ? 0.32 : 1;
        const y = 420 - e.y;
        const el = (() => {
          switch (e.type) {
            case 'LINE': return <line x1={e.x} y1={y} x2={Math.min(615, e.x + Math.max(e.length * 0.55, 8))} y2={y} stroke={col} strokeWidth={hl ? 2.6 : 1.4} />;
            case 'LWPOLYLINE': { const w = Math.max(e.length / 3.1, 30), hh = Math.max(e.area / w, 18); return <rect x={e.x - w / 2} y={y - hh / 2} width={w} height={hh} fill="none" stroke={col} strokeWidth={hl ? 2.6 : 1.4} />; }
            case 'CIRCLE': return <circle cx={e.x} cy={y} r={16} fill="none" stroke={col} strokeWidth={hl ? 2.6 : 1.4} />;
            case 'INSERT': return (<g><circle cx={e.x} cy={y} r={9} fill="none" stroke={col} strokeWidth={hl ? 2.6 : 1.4} /><path d={`M${e.x - 9} ${y}h18M${e.x} ${y - 9}v18`} stroke={col} strokeWidth="1" /><text x={e.x + 12} y={y + 3} fill={col} fontSize="8.5" fontFamily="monospace">{e.block}</text></g>);
            case 'TEXT': return <text x={e.x} y={y} fill={col} fontSize="11" fontFamily="monospace">{e.text || '∅ vide'}</text>;
            case 'DIMENSION': return (<g><line x1={e.x} y1={y} x2={e.x + 300} y2={y} stroke={col} strokeWidth="1" /><path d={`M${e.x} ${y - 5}v10M${e.x + 300} ${y - 5}v10`} stroke={col} /><text x={e.x + 130} y={y - 5} fill={col} fontSize="9">{e.text}</text></g>);
            default: return <circle cx={e.x} cy={y} r={3} fill={col} />;
          }
        })();
        return <g key={e.handle} opacity={op}><title>{`${e.handle} · ${e.type} · ${e.layer}${e.block ? ' · ' + e.block : ''}${e.mark ? ' · MARK=' + e.mark : ''}`}</title>{el}{hl && <circle cx={e.x} cy={y} r={4} fill="var(--kjl-accent)" />}</g>;
      })}
    </svg>
  );
}

/* ---------------- STUDIOS (Mode A — mêmes services que les nœuds) ---------------- */
function StudioShell({ icon: Icon, title, sub, children, right }: { icon: typeof File; title: string; sub: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#0a101d] slide-up">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-slate-800/90 bg-[#0d1526]">
        <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 flex items-center justify-center shrink-0"><Icon size={18} /></div>
        <div className="flex-1 min-w-0"><div className="font-display font-bold text-sm text-slate-50 tracking-tight">{title}</div><div className="text-[11px] text-slate-400 truncate">{sub}</div></div>
        <div className="flex flex-wrap items-center gap-2">{right}</div>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-4">{children}</div>
    </div>
  );
}
const inpCls = 'kjl-input';
const btnPrimary = 'kjl-btn kjl-btn-primary';
const btnGhost = 'kjl-btn kjl-btn-ghost';

function SelectionStudio({ entities, onApply, log }: { entities: CadEnt[]; onApply: (h: string[], msg: string) => void; log: (m: string, k?: LogKind) => void }) {
  const [layer, setLayer] = useState('STRUCTURE'); const [etype, setEtype] = useState('INSERT');
  const [blockP, setBlockP] = useState('PT-'); const [mark, setMark] = useState('PT');
  const [xMin, setXMin] = useState('100'); const [xMax, setXMax] = useState('500'); const [zMin, setZMin] = useState('');
  const [logic, setLogic] = useState<'AND' | 'OR'>('AND'); const [saved, setSaved] = useState<string[]>(['PT-STRUCT · INSERT · MARK∋PT']);
  const filtered = useMemo(() => entities.filter(e => {
    const c: boolean[] = [];
    if (layer) c.push(e.layer === layer); if (etype) c.push(e.type === etype);
    if (blockP) c.push((e.block || '').startsWith(blockP)); if (mark) c.push((e.mark || '').includes(mark));
    if (xMin !== '') c.push(e.x >= Number(xMin)); if (xMax !== '') c.push(e.x <= Number(xMax)); if (zMin !== '') c.push(e.z > Number(zMin));
    return !c.length ? true : logic === 'AND' ? c.every(Boolean) : c.some(Boolean);
  }), [entities, layer, etype, blockP, mark, xMin, xMax, zMin, logic]);
  const F = (label: string, val: string, set: (v: string) => void, opts?: string[]) => (
    <label className="block"><span className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">{label}</span>
      {opts ? <select className={inpCls + ' mt-1'} value={val} onChange={e => set(e.target.value)}><option value="">— tous —</option>{opts.map(o => <option key={o}>{o}</option>)}</select>
        : <input className={inpCls + ' mt-1'} value={val} onChange={e => set(e.target.value)} placeholder="—" />}</label>);
  return (
    <StudioShell icon={Crosshair} title="Selection Studio" sub="Filtre visuel avancé — le même service que le nœud Selection.FilterBuilder" right={<>
      <span className="text-[11px] px-2 py-1 rounded bg-[#0b1220] border border-slate-700/70 text-slate-400">Logique</span>
      <div className="flex rounded-md overflow-hidden border border-slate-700/70 text-xs font-bold">
        {(['AND', 'OR'] as const).map(l => <button key={l} onClick={() => setLogic(l)} className={`px-3 py-1.5 ${logic === l ? 'bg-cyan-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}>{l}</button>)}
      </div></>}>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {F('Calque =', layer, setLayer, ['STRUCTURE', 'ARCHI', 'PLOMBERIE', 'ELECTRICITE', 'PT-STRUCT', '0', 'DEFPOINTS'])}
        {F('Type =', etype, setEtype, ['INSERT', 'LINE', 'TEXT', 'LWPOLYLINE', 'CIRCLE', 'DIMENSION', 'MTEXT'])}
        {F('Bloc commence par', blockP, setBlockP)}
        {F('Attribut MARK contient', mark, setMark)}
        {F('X ≥', xMin, setXMin)}{F('X ≤', xMax, setXMax)}{F('Z >', zMin, setZMin)}
        <div className="flex items-end gap-2">
          <button className={btnPrimary} onClick={() => { onApply(filtered.map(e => e.handle), `Selection Studio : ${filtered.length} entités mises en surbrillance dans AutoCAD`); log(`Sélection appliquée : ${filtered.length} entité(s) — logique ${logic}`, 'success'); }}><Eye size={13} /> Appliquer & surligner</button>
          <button className={btnGhost} onClick={() => { setLayer(''); setEtype(''); setBlockP(''); setMark(''); setXMin(''); setXMax(''); setZMin(''); }}>Reset</button>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="px-4 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30"><span className="text-2xl font-black text-cyan-300">{filtered.length}</span> <span className="text-xs text-cyan-200/80">entités · preview temps réel</span></div>
        <p className="text-xs text-slate-400 font-mono flex-1 min-w-[240px]">{`Layer=${layer || '*'} ∧ Type=${etype || '*'} ∧ Block^${blockP || '*'} ∧ MARK∋${mark || '*'} ∧ X∈[${xMin || '−∞'},${xMax || '+∞'}] ∧ Z>${zMin || '−∞'}`}</p>
        <button className={btnGhost} onClick={() => { setSaved(s => [`${layer || '*'} · ${etype || '*'} · MARK∋${mark || '*'} (${logic})`, ...s]); log('Filtre de sélection enregistré dans la bibliothèque', 'success'); }}><Save size={13} /> Enregistrer le filtre</button>
      </div>
      <div className="mt-4 grid lg:grid-cols-[1fr_300px] gap-4">
        <div className="rounded-lg border border-slate-800 overflow-hidden">
          <table className="w-full text-xs"><thead className="bg-slate-800/70 text-slate-400"><tr>{['Handle', 'Type', 'Calque', 'Bloc', 'MARK', 'X', 'Y', 'Z'].map(h => <th key={h} className="text-left px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{filtered.slice(0, 12).map(e => <tr key={e.handle} className="border-t border-slate-800/60 hover:bg-cyan-500/5"><td className="px-3 py-1.5 font-mono text-cyan-300">{e.handle}</td><td className="px-3 py-1.5">{e.type}</td><td className="px-3 py-1.5">{e.layer}</td><td className="px-3 py-1.5">{e.block || '—'}</td><td className="px-3 py-1.5">{e.mark || '—'}</td><td className="px-3 py-1.5 font-mono">{Math.round(e.x)}</td><td className="px-3 py-1.5 font-mono">{Math.round(e.y)}</td><td className="px-3 py-1.5 font-mono">{e.z}</td></tr>)}{!filtered.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">Aucun résultat pour ces critères.</td></tr>}</tbody></table>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#0d1526] p-3">
          <div className="text-xs font-bold text-slate-300 flex items-center gap-1.5"><Filter size={13} className="text-cyan-300" /> Filtres enregistrés</div>
          <div className="mt-2 space-y-1.5">{saved.map((s, i) => <button key={i} onClick={() => log(`Filtre chargé : ${s}`)} className="w-full text-left text-[11px] font-mono px-2 py-1.5 rounded bg-slate-800/60 hover:bg-slate-700/70 text-slate-300">{s}</button>)}</div>
          <p className="mt-3 text-[11px] text-slate-500 leading-relaxed">La sélection interactive passe par une requête non-bloquante au bridge : l’UI React ne se fige jamais en attente d’un clic AutoCAD.</p>
        </div>
      </div>
    </StudioShell>
  );
}

function LayerStudio({ layers, setLayers, entities, log }: { layers: LayerRow[]; setLayers: React.Dispatch<React.SetStateAction<LayerRow[]>>; entities: CadEnt[]; log: (m: string, k?: LogKind) => void }) {
  const [newName, setNewName] = useState(''); const [issues, setIssues] = useState<string[]>([]);
  const toggle = (name: string, key: 'on' | 'locked' | 'frozen') => setLayers(ls => ls.map(l => l.name === name ? { ...l, [key]: !l[key] } : l));
  return (
    <StudioShell icon={Layers} title="Layer Manager" sub="Standards configurables — profils nommés, jamais de standard imposé" right={<button className={btnGhost} onClick={() => { const iss = computeQaIssues(entities).filter(i => i.rule.startsWith('QA-0') && (i.rule === 'QA-01' || i.rule === 'QA-02')); setIssues(iss.map(i => `${i.rule} · ${i.handle} — ${i.msg} (attendu : ${i.expected})`)); log(`Audit des calques : ${iss.length} non-conformité(s)`, iss.length ? 'warn' : 'success'); }}><ShieldCheck size={13} /> Auditer les standards</button>}>
      <div className="flex gap-2 max-w-xl mb-4">
        <input className={inpCls} value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nom du nouveau calque (ex. PT-NOUVEAU)…" />
        <button className={btnPrimary} onClick={() => { if (!newName.trim()) return; setLayers(ls => [...ls, { name: newName.trim().toUpperCase(), color: '#22d3ee', on: true, locked: false, frozen: false, count: 0 }]); log(`Calque créé : ${newName.toUpperCase()} (transaction C#)`, 'success'); setNewName(''); }}><Plus size={13} /> Créer</button>
      </div>
      <div className="rounded-lg border border-slate-800 overflow-hidden">
        <table className="w-full text-xs"><thead className="bg-slate-800/70 text-slate-400"><tr>{['Calque', 'Entités', 'Visible', 'Verrouillé', 'Gelé', 'Actions'].map(h => <th key={h} className="text-left px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{layers.map(l => { const count = entities.filter(e => e.layer === l.name).length; return (
            <tr key={l.name} className="border-t border-slate-800/60 hover:bg-slate-800/30">
              <td className="px-3 py-2"><span className="inline-flex items-center gap-2 font-semibold text-slate-200"><span className="w-3 h-3 rounded-sm" style={{ background: l.color }} />{l.name}</span></td>
              <td className="px-3 py-2 font-mono">{count}</td>
              <td className="px-3 py-2"><button title="On/Off" onClick={() => toggle(l.name, 'on')} className={l.on ? 'text-emerald-300' : 'text-slate-600'}>{l.on ? <Eye size={15} /> : <EyeOff size={15} />}</button></td>
              <td className="px-3 py-2"><button title="Lock/Unlock" onClick={() => toggle(l.name, 'locked')} className={l.locked ? 'text-amber-300' : 'text-slate-500'}>{l.locked ? <Lock size={15} /> : <Unlock size={15} />}</button></td>
              <td className="px-3 py-2"><button title="Freeze/Thaw" onClick={() => toggle(l.name, 'frozen')} className={l.frozen ? 'text-sky-300' : 'text-slate-500'}><Snowflake size={15} /></button></td>
              <td className="px-3 py-2"><span className="text-slate-600 text-[11px]">Renommer · Mapper · Exporter…</span></td>
            </tr>); })}</tbody></table>
      </div>
      {issues.length > 0 && <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">{issues.map((s, i) => <div key={i} className="text-xs text-amber-200 py-0.5 flex gap-2"><AlertTriangle size={13} className="shrink-0 mt-0.5" />{s}</div>)}</div>}
    </StudioShell>
  );
}

function BlockStudio({ entities, log }: { entities: CadEnt[]; log: (m: string, k?: LogKind) => void }) {
  const rows = BLOCK_ROWS.map(b => ({ ...b, live: entities.filter(e => e.block === b.name).length }));
  return (
    <StudioShell icon={Box} title="Block Manager" sub="Inventaire des définitions, blocs dynamiques, attributs et blocs inutilisés" right={<button className={btnPrimary} onClick={() => { downloadFile('schedule_blocs.csv', toCsv(rows.map(r => ({ Bloc: r.name, Occurrences: r.live, Attributs: r.attrs, Dynamique: r.dyn ? 'Oui' : 'Non', Inutilisé: r.unused ? 'Oui' : 'Non' }))), 'text/csv'); log('Block Schedule exporté en CSV', 'success'); }}><Download size={13} /> Exporter le schedule</button>}>
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {rows.map(b => (
          <div key={b.name} className={`rounded-lg border p-3 bg-[#0d1526] ${b.unused ? 'border-rose-500/40' : 'border-slate-800'}`}>
            <div className="flex items-center gap-2"><div className="w-8 h-8 rounded bg-pink-500/15 text-pink-300 flex items-center justify-center"><Box size={15} /></div>
              <div className="flex-1"><div className="font-bold text-sm font-mono">{b.name}</div><div className="text-[10px] text-slate-500">{b.dyn ? 'Bloc dynamique' : 'Bloc statique'} · Attributs : {b.attrs}</div></div>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${b.unused ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'}`}>{b.unused ? 'INUTILISÉ' : 'EN USAGE'}</span></div>
            <div className="mt-3 flex items-end justify-between"><span className="text-[11px] text-slate-500">Occurrences dans le DWG</span><span className="text-2xl font-black text-slate-100">{b.live}</span></div>
            <div className="mt-2 h-1.5 rounded bg-slate-800"><div className="h-full rounded bg-pink-400" style={{ width: `${Math.min(100, b.live * 14)}%` }} /></div>
          </div>))}
      </div>
      <p className="mt-4 text-xs text-slate-500">Le nœud <span className="font-mono text-pink-300">Block.FindUnused</span> et <span className="font-mono text-pink-300">Block.ExtractAttributes</span> consomment exactement ce service.</p>
    </StudioShell>
  );
}

function GeometryStudio({ entities, log }: { entities: CadEnt[]; log: (m: string, k?: LogKind) => void }) {
  const [ax, setAx] = useState(120), [ay, setAy] = useState(120), [bx, setBx] = useState(420), [by, setBy] = useState(300);
  const dist = Math.hypot(bx - ax, by - ay);
  const ang = ((Math.atan2(by - ay, bx - ax) * 180 / Math.PI) + 360) % 360;
  const poly = [{ x: 90, y: 320 }, { x: 240, y: 330 }, { x: 330, y: 250 }, { x: 210, y: 180 }, { x: 100, y: 230 }];
  const area = Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const perim = poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + Math.hypot(q.x - p.x, q.y - p.y); }, 0);
  const Slider = ({ label, val, set }: { label: string; val: number; set: (n: number) => void }) => (
    <label className="block"><span className="flex justify-between text-[11px] text-slate-400"><span>{label}</span><span className="font-mono text-cyan-300">{val} mm</span></span>
      <input type="range" min={0} max={600} value={val} onChange={e => set(Number(e.target.value))} className="w-full mt-1" /></label>);
  return (
    <StudioShell icon={Shapes} title="Geometry Studio" sub="Points, distances, polygones — tolérance et système de coordonnées explicites" right={<button className={btnGhost} onClick={() => log(`Calcul géométrique : A(${ax},${ay}) → B(${bx},${by}) · d=${dist.toFixed(1)} mm`)}><Plus size={13} /> Journaliser le calcul</button>}>
      <div className="grid lg:grid-cols-[340px_1fr] gap-4">
        <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0d1526] p-4">
          <div className="text-xs font-bold text-violet-300">POINT A</div><Slider label="A.x" val={ax} set={setAx} /><Slider label="A.y" val={ay} set={setAy} />
          <div className="text-xs font-bold text-violet-300 pt-1">POINT B</div><Slider label="B.x" val={bx} set={setBx} /><Slider label="B.y" val={by} set={setBy} />
          <div className="grid grid-cols-2 gap-2 pt-2">
            {[['Distance', `${dist.toFixed(1)} mm`], ['Angle', `${ang.toFixed(1)}°`], ['Milieu', `${Math.round((ax + bx) / 2)}, ${Math.round((ay + by) / 2)}`], ['ΔX / ΔY', `${bx - ax} / ${by - ay}`]].map(([k, v]) => (
              <div key={k} className="rounded bg-[#0b1220] border border-slate-800 px-2 py-2"><div className="text-[10px] text-slate-500 uppercase">{k}</div><div className="font-mono font-bold text-sm text-slate-100">{v}</div></div>))}
          </div>
          <div className="text-[11px] text-slate-400 leading-relaxed pt-1">Polygone de contrôle : <span className="text-violet-200 font-mono">Surface = {area.toFixed(0)} mm² · Périmètre = {perim.toFixed(0)} mm</span> · {entities.filter(e => e.type === 'LWPOLYLINE').length} polylignes fermées dans le DWG.</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-[#08101e] p-2">
          <svg viewBox="0 0 620 420" className="w-full h-[360px]">
            <defs><pattern id="gg" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="var(--kjl-cad-grid)" /></pattern></defs>
            <rect width="620" height="420" fill="var(--kjl-cad-bg)" />
            <rect width="620" height="420" fill="url(#gg)" />
            <polygon points={poly.map(p => `${p.x},${420 - p.y}`).join(' ')} fill="rgba(168,85,247,.14)" stroke="#a855f7" strokeWidth="2" />
            <line x1={ax} y1={420 - ay} x2={bx} y2={420 - by} stroke="var(--kjl-accent)" strokeWidth="2.5" strokeDasharray="7 4" />
            <circle cx={ax} cy={420 - ay} r="6" fill="var(--kjl-accent)" /><circle cx={bx} cy={420 - by} r="6" fill="var(--kjl-accent-2)" />
            <text x={ax + 10} y={420 - ay - 8} fill="var(--kjl-accent)" fontSize="12" fontFamily="monospace">A ({ax},{ay})</text>
            <text x={bx + 10} y={420 - by - 8} fill="var(--kjl-accent-2)" fontSize="12" fontFamily="monospace">B ({bx},{by})</text>
            <text x={(ax + bx) / 2 - 30} y={420 - (ay + by) / 2 - 10} fill="var(--kjl-text-strong)" fontSize="13" fontFamily="monospace">{dist.toFixed(0)} mm</text>
          </svg>
        </div>
      </div>
    </StudioShell>
  );
}

const PY_TEMPLATES = [
  { name: 'Filtrer la sélection par calque', code: "# Entrées déclarées : entities (CadEntityCollection)\nresult = [e for e in entities if e['layer'] == 'STRUCTURE']\nprint(f\"Sélection : {len(result)} entités\")" },
  { name: 'Somme des longueurs (linéique)', code: "# Entrées déclarées : entities\ntotal = sum(e['length'] for e in entities)\nresult = total  # mm\nprint(f\"Linéique total : {total:.0f} mm\")" },
  { name: 'Centroïde de la sélection', code: "# Entrées déclarées : entities\nn = len(entities)\nresult = {\n    'x': sum(e['x'] for e in entities) / n,\n    'y': sum(e['y'] for e in entities) / n,\n    'z': 0.0,\n}" },
];
function PythonStudio({ entities, settings, log }: { entities: CadEnt[]; settings: BridgeSettings; log: (m: string, k?: LogKind) => void }) {
  const [tpl, setTpl] = useState(0); const [code, setCode] = useState(PY_TEMPLATES[0].code);
  const [out, setOut] = useState<string[]>(['Worker Python local prêt — processus isolé, timeout 10 s, imports contrôlés.', 'Modules autorisés : math, statistics, json, re, datetime, collections, itertools, functools.']);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    const t0 = performance.now();
    const res = await callFlaskDeployer(settings, '/api/bridge/python/execute', 'POST', { code, entities }, 15000);
    const ms = Math.max(1, Math.round(performance.now() - t0));
    const data = res.data as { result?: unknown; stdout?: string; error?: unknown };
    const lines: string[] = [`$ python worker --timeout 10s script.py  (${ms} ms)`];
    if (data.stdout) lines.push(...data.stdout.trimEnd().split(/\r?\n/));
    if (res.ok) {
      lines.push(`result → ${JSON.stringify(data.result ?? null)}`, '✓ script Python réel terminé · sortie JSON validée');
      setOut(lines); setRunning(false); log(`Script Python réel exécuté dans le worker (${ms} ms)`, 'success');
      return;
    }
    const rawError = data.error as { message?: string; code?: string } | string | undefined;
    const message = typeof rawError === 'string' ? rawError : rawError?.message || `HTTP ${res.status || 'worker injoignable'}`;
    const codeError = typeof rawError === 'object' && rawError?.code ? ` [${rawError.code}]` : '';
    lines.push(`✗ ${message}${codeError}`);
    setOut(lines); setRunning(false); log(`Python Studio : ${message}`, 'error');
  };
  return (
    <StudioShell icon={Code} title="Python Script Studio" sub="Exécution Python réelle · processus isolé · timeout et imports contrôlés · sortie JSON validée" right={<button className={btnPrimary} disabled={running} onClick={run}>{running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Tester l’exécution</button>}>
      <div className="grid lg:grid-cols-[1fr_300px] gap-4 h-full">
        <div className="flex flex-col rounded-lg border border-slate-800 overflow-hidden min-h-[380px]">
          <div className="flex items-center gap-2 px-3 py-2 bg-slate-800/60 border-b border-slate-800">
            <span className="flex gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" /><span className="w-2.5 h-2.5 rounded-full bg-amber-400" /><span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /></span>
            <select className="bg-transparent text-xs text-slate-300 outline-none font-mono ml-2" value={tpl} onChange={e => { setTpl(Number(e.target.value)); setCode(PY_TEMPLATES[Number(e.target.value)].code); }}>
              {PY_TEMPLATES.map((t, i) => <option key={t.name} value={i}>{t.name}</option>)}
            </select>
            <span className="ml-auto text-[10px] font-mono text-slate-500">script.py · Python 3.12</span>
          </div>
          <div className="flex flex-1 min-h-0 bg-[#08101e]">
            <div className="py-3 px-2 text-right font-mono text-[11px] leading-5 text-slate-600 select-none border-r border-slate-800/80">{code.split('\n').map((_, i) => <div key={i}>{i + 1}</div>)}</div>
            <textarea value={code} onChange={e => setCode(e.target.value)} spellCheck={false} className="flex-1 bg-transparent outline-none resize-none p-3 font-mono text-[12.5px] leading-5 text-sky-100 placeholder:text-slate-600" />
          </div>
          <div className="border-t border-slate-800 bg-black/40 px-3 py-2 font-mono text-[11px] leading-relaxed max-h-36 overflow-auto">
            {out.map((l, i) => <div key={i} className={l.startsWith('✓') ? 'text-emerald-300' : l.startsWith('$') ? 'text-slate-500' : 'text-slate-300'}>{l}</div>)}
          </div>
        </div>
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-800 bg-[#0d1526] p-3">
            <div className="text-xs font-bold text-slate-200">Entrées déclarées</div>
            <table className="w-full text-[11px] mt-2"><tbody>
              <tr className="border-b border-slate-800"><td className="py-1.5 font-mono text-cyan-300">entities</td><td className="text-slate-400">CadEntityCollection</td><td className="text-right text-slate-500">requis</td></tr>
            </tbody></table>
            <div className="text-xs font-bold text-slate-200 mt-3">Sortie déclarée</div>
            <table className="w-full text-[11px] mt-2"><tbody>
              <tr><td className="py-1.5 font-mono text-cyan-300">result</td><td className="text-slate-400">Any (validé au runtime)</td></tr>
            </tbody></table>
            <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">Le script ne reçoit que les entrées déclarées ; la sortie est validée contre le schéma du nœud avant retour au graphe.</p>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0d1526] p-3 text-[11px] text-slate-400 leading-relaxed">
            <div className="text-xs font-bold text-slate-200 mb-1">Bibliothèque standard</div>
            Variables · listes/dicts · maths · trigonométrie · stats · tri/filtre · JSON · regex · dates · collections — imports réseau, fichiers et processus interdits.
          </div>
        </div>
      </div>
    </StudioShell>
  );
}

function ExcelStudio({ entities, settings, log }: { entities: CadEnt[]; settings: BridgeSettings; log: (m: string, k?: LogKind) => void }) {
  const [sheet, setSheet] = useState(0); const [cell, setCell] = useState('B4');
  const [exporting, setExporting] = useState(false);
  const sheets: { name: string; rows: Record<string, string | number>[] }[] = useMemo(() => {
    const inv = entities.map(e => ({ Handle: e.handle, Type: e.type, Layer: e.layer, Bloc: e.block || '', MARK: e.mark || '', X: Math.round(e.x), Y: Math.round(e.y), Z: e.z, Length: Math.round(e.length), Area: Math.round(e.area) }));
    const byLayer: Record<string, { n: number; len: number; area: number }> = {};
    entities.forEach(e => { byLayer[e.layer] = byLayer[e.layer] || { n: 0, len: 0, area: 0 }; byLayer[e.layer].n++; byLayer[e.layer].len += e.length; byLayer[e.layer].area += e.area; });
    const met = Object.entries(byLayer).map(([layer, v]) => ({ Layer: layer, Count: v.n, 'Length_mm': Math.round(v.len), 'Area_mm2': Math.round(v.area) }));
    const attrs = entities.filter(e => e.block).map(e => ({ Handle: e.handle, Bloc: e.block || '', MARK: e.mark || '', Layer: e.layer, X: Math.round(e.x), Y: Math.round(e.y) }));
    return [{ name: 'Inventaire', rows: inv }, { name: 'Métré par calque', rows: met }, { name: 'Attributs blocs', rows: attrs }];
  }, [entities]);
  const rows = sheets[sheet].rows;
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const colIdx = Math.max(0, keys.indexOf(cell.replace(/\d+$/, '')));
  const rowIdx = Math.max(0, Number(cell.replace(/^[A-Z]+/, '')) - 2);
  const cellVal = rows[rowIdx] ? String(rows[rowIdx][keys[colIdx]] ?? '') : '';
  const exportXlsx = async () => {
    setExporting(true);
    const result = await downloadXlsxFromBackend(settings, sheets, 'kjl_inventaire_R+2.xlsx');
    setExporting(false);
    if (result.ok) log(`Classeur XLSX réel généré via OpenPyXL : kjl_inventaire_R+2.xlsx — ${result.rows} lignes, ${sheets.length} feuilles`, 'success');
    else log(`Export XLSX impossible : ${result.error}`, 'error');
  };
  return (
    <StudioShell icon={FileSpreadsheet} title="Excel Studio" sub="Export XLSX réel via OpenPyXL · fichier généré en mémoire · protection contre l’injection de formules" right={<>
      <button className={btnGhost} onClick={() => { downloadFile(`kjl_${sheets[sheet].name.replace(/\s+/g, '_')}.csv`, toCsv(rows as Record<string, string | number>[]), 'text/csv'); log(`Feuille « ${sheets[sheet].name} » exportée en CSV (${rows.length} lignes)`, 'success'); }}><Download size={13} /> CSV</button>
      <button className={btnPrimary} disabled={exporting} onClick={exportXlsx}>{exporting ? <Loader2 size={13} className="animate-spin" /> : <FileSpreadsheet size={13} />} {exporting ? 'Génération…' : 'Exporter XLSX'}</button></>}>
      <div className="rounded-lg border border-slate-800 bg-[#0d1526] overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-800">
          <span className="font-mono text-xs bg-slate-800 rounded px-2 py-1 text-cyan-300 w-16 text-center">{cell}</span>
          <span className="font-mono text-xs text-slate-400 flex-1 truncate">fx&nbsp;&nbsp;{cellVal ? `="${cellVal}"` : '— feuille lisible, suivre le modèle OpenPyXL'}</span>
          <span className="text-[10px] text-slate-500 font-mono">inventaire_R+2.xlsx</span>
        </div>
        <div className="overflow-auto max-h-[380px]">
          <table className="w-full text-xs"><thead className="bg-slate-800/70 text-slate-400 sticky top-0"><tr><th className="px-2 py-1.5 text-slate-600 font-mono w-10"></th>{keys.map((k, ci) => <th key={k} onClick={() => setCell(`${String.fromCharCode(65 + ci)}${rowIdx + 2}`)} className={`text-left px-3 py-1.5 font-mono cursor-pointer ${ci === colIdx ? 'text-emerald-300 bg-emerald-500/10' : ''}`}>{k}</th>)}</tr></thead>
            <tbody>{rows.slice(0, 40).map((r, ri) => <tr key={ri} className="border-t border-slate-800/50">{keys.map((k, ci) => <td key={k} onClick={() => setCell(`${String.fromCharCode(65 + ci)}${ri + 2}`)} className={`px-3 py-1 font-mono cursor-cell ${ci === colIdx && ri === rowIdx ? 'outline outline-1 outline-emerald-400 bg-emerald-500/10 text-emerald-200' : 'text-slate-300'}`}>{String(r[k] ?? '')}</td>)}</tr>)}</tbody></table>
        </div>
        <div className="flex items-center gap-1 px-2 py-1.5 border-t border-slate-800 bg-slate-900/60">
          {sheets.map((s, i) => <button key={s.name} onClick={() => setSheet(i)} className={`text-xs px-3 py-1 rounded ${sheet === i ? 'bg-emerald-500/25 text-emerald-200 font-bold' : 'text-slate-400 hover:bg-slate-800'}`}>{s.name}</button>)}
          <span className="ml-auto text-[11px] text-slate-500">{rows.length} lignes · cliquez une cellule</span>
        </div>
      </div>
    </StudioShell>
  );
}

function QaStudio({ entities, setEntities, log }: { entities: CadEnt[]; setEntities: React.Dispatch<React.SetStateAction<CadEnt[]>>; log: (m: string, k?: LogKind) => void }) {
  const [ran, setRan] = useState(false); const [fixed, setFixed] = useState<Set<string>>(new Set());
  const issues = useMemo(() => computeQaIssues(entities), [entities]);
  const score = Math.max(0, 100 - issues.filter(i => !fixed.has(i.handle + i.rule)).length * 9);
  const sevColor = (s: string) => s === 'Critique' ? 'bg-rose-500/20 text-rose-300' : s === 'Majeure' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/20 text-sky-300';
  const canFix = (rule: string) => rule === 'QA-01' || rule === 'QA-02';
  return (
    <StudioShell icon={ShieldCheck} title="QA/QC Studio" sub="Règles configurables — correction automatique uniquement pour les règles explicitement supportées" right={<>
      <div className="flex items-center gap-2 text-xs"><span className="text-slate-500">Score conformité</span><span className={`text-lg font-black ${score >= 80 ? 'text-emerald-300' : score >= 55 ? 'text-amber-300' : 'text-rose-300'}`}>{score}/100</span></div>
      <button className={btnPrimary} onClick={() => { setRan(true); log(`QA/QC : ${issues.length} anomalie(s) détectée(s) — score ${score}/100`, issues.length ? 'warn' : 'success'); }}><Play size={13} /> Lancer les contrôles</button></>}>
      <div className="rounded-lg border border-slate-800 overflow-hidden">
        <table className="w-full text-xs"><thead className="bg-slate-800/70 text-slate-400"><tr>{['Règle', 'Handle', 'Description', 'Sévérité', 'Attendu', 'Réel', 'Correction suggérée', ''].map(h => <th key={h} className="text-left px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {(ran ? issues : issues.slice(0, 3)).map((i, ix) => { const key = i.handle + i.rule; const isFixed = fixed.has(key); return (
              <tr key={ix} className={`border-t border-slate-800/60 ${isFixed ? 'opacity-50' : ''}`}>
                <td className="px-3 py-2 font-mono text-rose-300">{i.rule}</td><td className="px-3 py-2 font-mono text-cyan-300">{i.handle}</td>
                <td className="px-3 py-2 text-slate-200">{i.msg}</td><td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${sevColor(i.severity)}`}>{i.severity}</span></td>
                <td className="px-3 py-2 text-slate-400">{i.expected}</td><td className="px-3 py-2 font-mono text-amber-200">{i.actual}</td><td className="px-3 py-2 text-slate-400">{i.fix}</td>
                <td className="px-3 py-2">{isFixed ? <span className="text-emerald-300 text-[11px] font-bold">CORRIGÉ</span> : canFix(i.rule) ? <button className="text-[11px] font-bold px-2 py-1 rounded bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/35" onClick={() => { setEntities(es => es.map(e => e.handle === i.handle ? { ...e, layer: i.rule === 'QA-01' ? 'STRUCTURE' : 'ELECTRICITE' } : e)); setFixed(s => new Set(s).add(key)); log(`Correction locale ${i.rule} sur ${i.handle} — aucune transaction AutoCAD`, 'success'); }}>Corriger</button> : <span className="text-slate-600 text-[11px]">manuel</span>}</td>
              </tr>); })}
            {!issues.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-emerald-300">✓ Aucune anomalie — dessin conforme aux règles actives.</td></tr>}
          </tbody></table>
      </div>
      {!ran && issues.length > 0 && <p className="mt-3 text-xs text-slate-500">Aperçu : {issues.length} anomalies au total. Lancez les contrôles pour le rapport complet (Rule ID, handles, attendu/réel, correction).</p>}
    </StudioShell>
  );
}

function BatchStudio({ log }: { log: (m: string, k?: LogKind) => void }) {
  const folders = ['C:\\KJL\\Projets\\Tour Horizon\\R+2', 'C:\\KJL\\Projets\\Tour Horizon\\R+3', 'C:\\KJL\\Exports\\Archive_2025'];
  const allFiles = [
    { name: 'PLAN_ETAGE_R+2.dwg', size: '4,2 Mo', status: 'En attente' }, { name: 'PLAN_ETAGE_R+3.dwg', size: '3,8 Mo', status: 'En attente' },
    { name: 'COUPE_A-A.dwg', size: '2,1 Mo', status: 'En attente' }, { name: 'FAUX_PLAFOND.dwg', size: '1,4 Mo', status: 'En attente' },
    { name: 'PLAN_MASSE.dwg', size: '6,9 Mo', status: 'En attente' }, { name: 'DETAIL_PT.dwg', size: '0,8 Mo', status: 'En attente' },
  ];
  const [folder, setFolder] = useState(0);
  const [files, setFiles] = useState(allFiles);
  const [sel, setSel] = useState<Set<number>>(new Set(allFiles.map((_, i) => i)));
  const [running, setRunning] = useState(false); const [done, setDone] = useState(false);
  const toggle = (i: number) => setSel(s => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const run = async () => {
    setRunning(true); setDone(false); setFiles(allFiles);
    log(`Simulation batch : ${sel.size} DWG fictifs dans ${folders[folder]} — aucun accès disque`, 'node');
    for (let i = 0; i < allFiles.length; i++) {
      if (!sel.has(i)) continue;
      setFiles(fs => fs.map((f, ix) => ix === i ? { ...f, status: 'Traitement…' } : f));
      await sleep(750);
      const fail = i === 2;
      setFiles(fs => fs.map((f, ix) => ix === i ? { ...f, status: fail ? 'Échec — XREF manquante (repris/isolé)' : 'OK — workflow appliqué' } : f));
      log(fail ? `Batch : ${allFiles[i].name} en échec (XREF) — les autres documents continuent` : `Batch : ${allFiles[i].name} OK`, fail ? 'error' : 'success');
    }
    setRunning(false); setDone(true);
    log('Simulation batch terminée — aucun fichier réel traité', 'success');
  };
  const progress = files.filter(f => f.status.startsWith('OK') || f.status.startsWith('Échec')).length / Math.max(1, sel.size);
  return (
    <StudioShell icon={FolderOpen} title="Batch Processing Studio — DÉMONSTRATION" sub="Maquette avec fichiers fictifs · aucun DWG réel n’est ouvert ni modifié" right={<button className={btnPrimary} disabled={running} onClick={run}>{running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Simuler le batch</button>}>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <FolderOpen size={15} className="text-slate-400" />
        <select className="bg-[#0b1220] border border-slate-700/70 rounded-md px-2 py-1.5 text-xs font-mono text-slate-200" value={folder} onChange={e => { setFolder(Number(e.target.value)); setFiles(allFiles); setDone(false); }}>
          {folders.map((f, i) => <option key={f} value={i}>{f}</option>)}
        </select>
        <span className="text-xs text-slate-500">6 fichiers DWG · {sel.size} sélectionné(s)</span>
        <button className={btnGhost} onClick={() => setSel(new Set(allFiles.map((_, i) => i)))}>Tout cocher</button>
        {done && <button className={btnGhost} onClick={() => { downloadFile('rapport_batch.json', JSON.stringify({ folder: folders[folder], files: files.filter((_, i) => sel.has(i)) }, null, 2)); log('Rapport consolidé batch téléchargé (JSON)', 'success'); }}><Download size={13} /> Rapport consolidé</button>}
      </div>
      <div className="h-2 rounded-full bg-slate-800 mb-4 overflow-hidden"><div className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all" style={{ width: `${progress * 100}%` }} /></div>
      <div className="rounded-lg border border-slate-800 overflow-hidden">
        <table className="w-full text-xs"><thead className="bg-slate-800/70 text-slate-400"><tr><th className="px-3 py-2 w-8"></th><th className="text-left px-3 py-2 font-semibold">Fichier DWG</th><th className="text-left px-3 py-2 font-semibold">Taille</th><th className="text-left px-3 py-2 font-semibold">Statut</th></tr></thead>
          <tbody>{files.map((f, i) => (
            <tr key={f.name} className="border-t border-slate-800/60">
              <td className="px-3 py-2"><input type="checkbox" checked={sel.has(i)} onChange={() => toggle(i)} className="accent-cyan-400" /></td>
              <td className="px-3 py-2 font-mono text-slate-200 flex items-center gap-2"><File size={13} className="text-slate-500" />{f.name}</td>
              <td className="px-3 py-2 text-slate-400">{f.size}</td>
              <td className="px-3 py-2">{f.status.startsWith('OK') ? <span className="text-emerald-300 inline-flex items-center gap-1"><CheckCircle2 size={13} />{f.status}</span> : f.status.startsWith('Échec') ? <span className="text-rose-300 inline-flex items-center gap-1"><XCircle size={13} />{f.status}</span> : f.status.includes('Traitement') ? <span className="text-cyan-300 inline-flex items-center gap-1"><Loader2 size={13} className="animate-spin" />{f.status}</span> : <span className="text-slate-500">{f.status}</span>}</td>
            </tr>))}</tbody></table>
      </div>
    </StudioShell>
  );
}

function ArchStudio({ log }: { log: (m: string, k?: LogKind) => void }) {
  const stack = [
    ['Présentation', 'React 19 · TypeScript strict · Vite · build HTML autonome', '#22d3ee'],
    ['Application', 'WorkflowEngine · ExecutionScheduler · ValidationService · cas d’usage · orchestration', '#a78bfa'],
    ['Domaine', 'WorkflowGraph · WorkflowNode · types de données · interfaces IConnector / INodeExecutor / INodeRegistry…', '#34d399'],
    ['Infrastructure', 'Flask · worker Python isolé · OpenPyXL · bridge HTTP local authentifié', '#fb923c'],
    ['Moteur CAD', 'Plugin C# AutoCAD .NET (2025/2026) · transactions · DTO sérialisables · jamais d’ObjectId persistant', '#f87171'],
  ];
  const phases: [string, number, string][] = [
    ['Phase 0 — Audit & architecture', 100, 'Inventaire Workflows Studio, bridge, CADService, endpoints, risques'],
    ['Phase 1 — Fondation', 100, 'Shell React/Vite + Flask, schémas partagés, logging'],
    ['Phase 2 — Moteur de workflow', 92, 'Registry, DAG, types, sérialisation, debug, historique ← cette UI'],
    ['Phase 3 — Connecteur AutoCAD', 95, 'KJLAutomationStudioBridge C# 2015–2027 (id unique, port 5280, net45→net10), 10 gates anti-conflit'],
    ['Phase 4 — Bibliothèque AutoCAD', 88, `${NODE_CATALOG.length} nœuds catalogués : sélection, lecture, géométrie, calques, blocs, bridge C#…`],
    ['Phase 5 — Python Studio', 70, 'Script Node + worker isolé (UI complète ici, runtime côté Flask)'],
    ['Phase 6 — C# Extension Studio', 82, 'Éditeur C#, créateur [CommandMethod], PackageContents.xml, Kit .ZIP & rollback'],
    ['Phase 7 — CAD/BIM Manager', 66, 'Standards, QA/QC, batch, métré, registres de plans'],
    ['Phase 8 — Connecteur Excel', 60, 'OpenPyXL + COM optionnel isolé, transferts AutoCAD ⇄ Excel'],
    ['Phase 9 — Finalisation', 30, 'Perf, packaging Electron, installeur Windows, documentation'],
  ];
  const exportAudit = () => {
    const markdown = [
      '# KJL AutoCAD Automation Studio — Audit architecture', '',
      '## Chaîne d’exécution',
      ...stack.map(([title, detail]) => `- **${title}** : ${detail}`), '',
      '## Roadmap',
      ...phases.map(([title, progress, detail]) => `- **${title} — ${progress}%** : ${detail}`), '',
    ].join('\n');
    downloadFile('ARCHITECTURE.md', markdown, 'text/markdown;charset=utf-8');
    log('Audit Phase 0 téléchargé : ARCHITECTURE.md', 'success');
  };
  return (
    <StudioShell icon={Network} title="Architecture & Phase 0 — Audit technique" sub="Clean / Hexagonal · OOP · plugin-based — un moteur, plusieurs outils, zéro logique dupliquée" right={<button className={btnGhost} onClick={exportAudit}><Download size={13} /> Journal d’audit</button>}>
      <div className="grid lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-slate-400">Chaîne d’exécution (préservée)</div>
          {stack.map(([t, d, c], i) => (
            <div key={t}><div className="rounded-lg border p-3 bg-[#0d1526]" style={{ borderColor: c + '55' }}>
              <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: c }} /><span className="font-bold text-sm" style={{ color: c }}>{t}</span></div>
              <div className="text-[11.5px] text-slate-400 mt-1 leading-relaxed">{d}</div></div>
              {i < stack.length - 1 && <div className="text-center text-slate-600 text-xs py-0.5">↓</div>}</div>))}
          <p className="text-[11.5px] text-slate-500 leading-relaxed pt-1">React UI → Workflow Engine → Connector Manager → Adaptateur AutoCAD → Flask CADService → Bridge HTTP local → Plugin C# → AutoCAD .NET → Base DWG.</p>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-slate-400">Roadmap incrémentale (phases vérifiables)</div>
          {phases.map(([t, p, d]) => (
            <div key={t} className="rounded-lg border border-slate-800 bg-[#0d1526] px-3 py-2">
              <div className="flex justify-between text-xs"><span className="font-semibold text-slate-200">{t}</span><span className="font-mono text-cyan-300">{p}%</span></div>
              <div className="text-[11px] text-slate-500 mt-0.5">{d}</div>
              <div className="h-1.5 rounded bg-slate-800 mt-1.5"><div className="h-full rounded bg-gradient-to-r from-cyan-500 to-violet-400" style={{ width: `${p}%` }} /></div>
            </div>))}
        </div>
      </div>
      <div className="mt-4 rounded-lg border border-slate-800 bg-[#08101e] p-4 font-mono text-[11px] leading-relaxed text-slate-400 overflow-auto">
        <span className="text-slate-200 font-bold">KJL_AUTOCAD_AUTOMATION_STUDIO/</span>{'\n'}├── frontend/src/{'{ app · workspace · workflow-editor · node-catalog · inspectors · debugger · studios/{selection,geometry,layers,blocks,standards,qaqc,batch,python,excel} · stores · services · themes }'}{'\n'}├── backend/app/{'{ domain/{workflows,nodes,data_types,connectors} · application/{workflow_engine,execution,validation,use_cases} · infrastructure/{api,persistence,logging,events} · connectors/{autocad,excel,dxf,filesystem} · node_libraries · plugins }'}{'\n'}├── autocad_plugin/KJLAutomationStudioBridge/{'{ Commands · Services · Transactions · Geometry · Entities · DTOs · Extensions }'}{'\n'}├── sdk/{'{ python · dotnet · node_schemas }'} · shared/{'{ contracts · schemas · serialization }'} · electron/{'{ main · preload · packaging }'}{'\n'}└── tests/{'{ unit · integration · autocad · excel · regression }'} · docs/ · examples/ · templates/
      </div>
    </StudioShell>
  );
}

/* ---------------- APP ---------------- */
export default function App() {
  const loadInitial = (): Template => {
    try {
      const raw = localStorage.getItem('kjl-workflow-v1');
      if (raw) {
        const wf = JSON.parse(raw) as Template;
        if (Array.isArray(wf.nodes) && wf.nodes.length && wf.nodes.every(n => NODE_CATALOG.some(d => d.id === n.defId))) {
          return { name: wf.name || 'Workflow restauré', nodes: wf.nodes.map(n => ({ ...n, state: 'idle' as const })), edges: wf.edges || [] };
        }
      }
    } catch { /* fallback template */ }
    return tplAudit();
  };
  const initial = useRef(loadInitial()).current;
  const [workflowName, setWorkflowName] = useState(initial.name);
  const [nodes, setNodes] = useState<WNode[]>(initial.nodes);
  const [edges, setEdges] = useState<WEdge[]>(initial.edges);
  const [mode, setMode] = useState<Mode>('workflow');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState({ x: 24, y: 16, k: 0.82 });
  const [search, setSearch] = useState('');
  const [libTab, setLibTab] = useState<'nodes' | 'bricks'>('nodes');
  const [inspTab, setInspTab] = useState<'bricks' | 'params' | 'io'>('bricks');
  const [pipelineNodeId, setPipelineNodeId] = useState<string | null>(null);
  const [brickDropTarget, setBrickDropTarget] = useState<string | null>(null);
  const [showNlp, setShowNlp] = useState(false);
  const [liveDocName, setLiveDocName] = useState<string | null>(null);
  const [catOpen, setCatOpen] = useState<Record<string, boolean>>({ document: true, selection: true, pipeline: true, reader: true, geometry: true, core: true });
  const [favorites, setFavorites] = useState<Set<string>>(new Set(['pipe.chain', 'sel.advanced', 'cs.bridgeVerify', 'xl.export', 'qa.audit']));
  const [simulation, setSimulation] = useState(true);
  const [connected, setConnected] = useState(false); // true uniquement après vraie réponse HTTP /health (simulated !== true)
  const [activeDoc, setActiveDoc] = useState<{ name: string; path: string; identity: string; units: string; layout: string; isLive: boolean }>({
    name: DOCUMENT.name, path: DOCUMENT.path, identity: 'DEMO-9F3C-LOCAL', units: DOCUMENT.units, layout: DOCUMENT.layout, isLive: false,
  });
  const [showConnector, setShowConnector] = useState(false);
  const [bridgeSettings, setBridgeSettings] = useState<BridgeSettings>(() => {
    try {
      const raw = localStorage.getItem('kjl-autostudio-bridge-settings-v2') || localStorage.getItem('kjl-bridge-settings-v1');
      if (raw) return migrateLegacyBridgeSettings(JSON.parse(raw) as Partial<BridgeSettings>);
    } catch { /* fallback */ }
    return migrateLegacyBridgeSettings({});
  });
  const [bridgeSummary, setBridgeSummary] = useState<{ verified: boolean; liveVerified: boolean; deployedVersion: string | null; deployedCount: number }>({
    verified: false, liveVerified: false, deployedVersion: null, deployedCount: 0,
  });
  const [bridgeMounted, setBridgeMounted] = useState(false);
  useEffect(() => { if (mode === 'bridge') setBridgeMounted(true); }, [mode]);
  useEffect(() => {
    try { localStorage.setItem('kjl-autostudio-bridge-settings-v2', JSON.stringify(bridgeSettings)); } catch { /* ignore */ }
  }, [bridgeSettings]);
  const activeRelease = ACAD_RELEASES.find(r => r.year === bridgeSettings.activeAcadYear) || ACAD_RELEASES[11];
  const [showCad, setShowCad] = useState(true);
  const [running, setRunning] = useState(false);
  const [bottomTab, setBottomTab] = useState<'console' | 'history' | 'results' | 'stats'>('console');
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bridgeBottomOpen, setBridgeBottomOpen] = useState(false);
  const isBottomOpen = mode === 'bridge' ? bridgeBottomOpen : bottomOpen;
  const setIsBottomOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    if (mode === 'bridge') setBridgeBottomOpen(next);
    else setBottomOpen(next);
  };
  const [entities, setEntities] = useState<CadEnt[]>(INITIAL_ENTITIES);
  const [layers, setLayers] = useState<LayerRow[]>(INITIAL_LAYERS);
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const [excelRows, setExcelRows] = useState<Record<string, string | number>[]>([]);
  const [executions, setExecutions] = useState<ExecRecord[]>([]);
  const theme = useTheme();
  const prefs = useWorkspacePrefs();
  const [showTheme, setShowTheme] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [waitingNodeId, setWaitingNodeId] = useState<string | null>(null);
  const [runProgress, setRunProgress] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<CanvasMenuState | null>(null);
  const [logFilter, setLogFilter] = useState<'all' | LogKind>('all');
  const [cadExpanded, setCadExpanded] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ w: 920, h: 560 });
  const [logs, setLogs] = useState<LogLine[]>([
    { id: uid(), time: '—', kind: 'info', msg: `KJL AutoCAD Automation Studio v3.0 · plugin dédié KJLAutomationStudioBridge (id: kjl-automation-studio-bridge, port 5280, cmd: KJLASTUDIO_*)` },
    { id: uid(), time: '—', kind: 'info', msg: 'Mode initial : démo locale (aucun faux « connecté »). Passez en « Bridge Réel (Live) » et lancez les 12 tests HTTP réels pour vérifier l’identité unique du plugin.' },
    { id: uid(), time: '—', kind: 'info', msg: 'Astuce : clic droit sur le canvas ou un nœud pour le menu rapide · Ctrl+K pour l’assistant NLP · F pour ajuster la vue.' },
  ]);
  const [savedAt, setSavedAt] = useState<string>('autosave activé');
  const [wire, setWire] = useState<{ from: string; fromPort: string; x: number; y: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef(false);
  const undoStack = useRef<string[]>([]); const redoStack = useRef<string[]>([]);
  const [, setHistTick] = useState(0);

  const log = (msg: string, kind: LogKind = 'info') => {
    const time = new Date().toLocaleTimeString('fr-FR', { hour12: false });
    setLogs(ls => [...ls.slice(-260), { id: uid(), time, kind, msg }]);
    if (kind === 'error' || kind === 'success') toastService.push(msg, kind);
    else if (kind === 'warn' && /refus|annul|bloqué|échou/i.test(msg)) toastService.push(msg, 'warn');
  };
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setCanvasSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [logs, bottomTab, logFilter]);
  // Inspecteur droit déployable : s'ouvre automatiquement à la sélection d'un nœud.
  useEffect(() => {
    if (selectedId && mode === 'workflow' && prefs.rightCollapsed) {
      workspacePrefs.update({ rightCollapsed: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, mode]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setShowNlp(v => !v); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  // Surveillance du bridge réel (lecture seule). Suspendue dans le studio Bridge pour ne pas fausser ses compteurs de test.
  useEffect(() => {
    if (bridgeSettings.runMode !== 'live' || mode === 'bridge') return;
    let alive = true;
    let prev = '';
    const probe = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const viaFlask = Boolean(bridgeSettings.viaFlask);
      const h = await callLiveEndpoint(bridgeSettings, 'GET', '/health', undefined, viaFlask, '', 2500);
      const hd = (h.data && typeof h.data === 'object' ? h.data : {}) as { simulated?: boolean; service?: string; appId?: string; version?: string; pid?: number };
      const identityOk = (!hd.service || hd.service === bridgeSettings.bundleName) && (!hd.appId || hd.appId === bridgeSettings.appId);
      const ok = h.ok && hd.simulated !== true && identityOk;
      let doc: string | null = null;
      if (ok) {
        const d = await callLiveEndpoint(bridgeSettings, 'GET', '/api/v1/document/active', undefined, viaFlask, undefined, 2500);
        const dd = (d.data && typeof d.data === 'object' ? d.data : {}) as { document?: { name?: string } };
        if (d.ok) doc = dd.document?.name ?? null;
      }
      if (!alive) return;
      setConnected(ok);
      setLiveDocName(ok ? doc : null);
      const key = ok ? `up:${doc ?? '-'}` : 'down';
      if (key !== prev) {
        prev = key;
        if (ok) log(`${hd.service ?? bridgeSettings.bundleName} détecté (v${hd.version ?? '?'} · PID ${hd.pid ?? '?'}) — ${doc ? `document actif : ${doc}` : 'aucun DWG ouvert'}`, 'info');
        else if (h.ok && !identityOk) log(`Conflit de plugin sur :${bridgeSettings.port} — ${hd.service ?? '?'} (${hd.appId ?? '?'}) détecté au lieu de ${bridgeSettings.bundleName} !`, 'error');
        else log(`Bridge dédié injoignable sur 127.0.0.1:${bridgeSettings.port} (surveillance toutes les 5 s)`, 'warn');
      }
    };
    void probe();
    const t = window.setInterval(() => { void probe(); }, 5000);
    return () => { alive = false; window.clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeSettings.runMode, bridgeSettings.port, bridgeSettings.viaFlask, bridgeSettings.flaskPort, mode]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      try { localStorage.setItem('kjl-workflow-v1', JSON.stringify({ name: workflowName, nodes, edges })); setSavedAt('Enregistré · ' + new Date().toLocaleTimeString('fr-FR', { hour12: false })); } catch { /* stockage plein */ }
    }, 700);
    return () => window.clearTimeout(t);
  }, [nodes, edges, workflowName]);

  const snapshot = () => JSON.stringify({ nodes, edges });
  const pushHistory = () => { undoStack.current.push(snapshot()); if (undoStack.current.length > 60) undoStack.current.shift(); redoStack.current = []; setHistTick(t => t + 1); };
  const applySnap = (s: string) => { const wf = JSON.parse(s) as Template; setNodes(wf.nodes); setEdges(wf.edges); setSelectedId(null); };
  const undo = () => { const prev = undoStack.current.pop(); if (!prev) return; redoStack.current.push(snapshot()); applySnap(prev); setHistTick(t => t + 1); };
  const redo = () => { const nxt = redoStack.current.pop(); if (!nxt) return; undoStack.current.push(snapshot()); applySnap(nxt); setHistTick(t => t + 1); };

  const selected = nodes.find(n => n.id === selectedId) || null;
  const selDef: NodeDef | null = selected ? nodeDef(selected.defId) : null;

  /* ----- workflow mutations ----- */
  const addNode = (defId: string, wx: number, wy: number) => {
    pushHistory();
    const n = makeNode(defId, Math.round(wx), Math.round(wy));
    setNodes(ns => [...ns, n]); setSelectedId(n.id);
    log(`Nœud ajouté : ${nodeDef(defId).code}`, 'node');
    return n;
  };
  const deleteNode = (id: string) => { pushHistory(); setNodes(ns => ns.filter(n => n.id !== id)); setEdges(es => es.filter(e => e.from !== id && e.to !== id)); if (selectedId === id) setSelectedId(null); log('Nœud supprimé (et ses connexions)'); };
  const duplicateNode = (n: WNode) => {
    pushHistory();
    const clonedBricks = (n.bricks || []).map(b => ({ ...b, id: 'brk_' + uid(), params: { ...b.params } }));
    const c = makeNode(n.defId, n.x + 36, n.y + 36, { ...n.params }, clonedBricks);
    setNodes(ns => [...ns, c]); setSelectedId(c.id); log(`Nœud dupliqué : ${nodeDef(n.defId).code}`);
  };
  const updateParam = (id: string, key: string, val: string | number | boolean) => setNodes(ns => ns.map(n => n.id === id ? { ...n, params: { ...n.params, [key]: val }, state: n.state === 'success' ? 'ready' : n.state } : n));
  const updateBricks = (id: string, bricks: NodeBrick[]) => {
    pushHistory();
    setNodes(ns => ns.map(n => n.id === id ? { ...n, bricks, state: n.state === 'success' ? 'ready' : n.state } : n));
  };
  const attachBrickToNode = (nodeId: string, brickId: string) => {
    const bd = brickDef(brickId); if (!bd) return;
    pushHistory();
    const nb = makeBrick(brickId);
    setNodes(ns => ns.map(n => n.id === nodeId ? { ...n, bricks: [...(n.bricks || []), nb], bricksCollapsed: false, state: n.state === 'success' ? 'ready' : n.state } : n));
    setSelectedId(nodeId); setInspTab('bricks');
    log(`Brique [${bd.key}] ${bd.name} attachée au nœud`, 'node');
  };
  const toggleNodeBrick = (nodeId: string, brickInstanceId: string) => {
    setNodes(ns => ns.map(n => n.id === nodeId ? { ...n, bricks: (n.bricks || []).map(b => b.id === brickInstanceId ? { ...b, enabled: !b.enabled } : b), state: n.state === 'success' ? 'ready' : n.state } : n));
  };
  const applyLiveDwgSnapshot = (snap: LiveDwgSnapshot) => {
    setEntities(snap.entities);
    setLayers(snap.layers);
    setActiveDoc({ ...snap.document, isLive: true });
    setConnected(true);
  };
  const disconnect = (edgeId: string) => {
    pushHistory();
    setEdges(es => es.filter(e => e.id !== edgeId));
    if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
    if (hoveredEdgeId === edgeId) setHoveredEdgeId(null);
    log('Connexion supprimée');
  };
  const disconnectNode = (nodeId: string) => {
    pushHistory();
    setEdges(es => es.filter(e => e.from !== nodeId && e.to !== nodeId));
    setSelectedEdgeId(null);
    log('Connexions du nœud coupées');
  };

  /* ----- sélection & inspecteur déployable (fermé par défaut) ----- */
  const clearSelectionAndCollapse = () => {
    setSelectedId(null);
    setSelectedEdgeId(null);
    workspacePrefs.update({ rightCollapsed: true });
  };
  const clearCanvas = async (opts: { name?: string } = {}) => {
    if (!nodes.length && !edges.length) {
      log('Le canvas est déjà vide.', 'info');
      return;
    }
    const ok = await dialogService.confirm({
      title: 'Repartir de zéro ?',
      message: `Les ${nodes.length} nœud(s) et ${edges.length} connexion(s) seront retirés du canvas.`,
      detail: 'Annulable immédiatement avec Ctrl+Z.',
      confirmLabel: 'Tout effacer',
      tone: 'danger',
    });
    if (!ok) return;
    pushHistory();
    setNodes([]);
    setEdges([]);
    setSelectedId(null);
    setSelectedEdgeId(null);
    setHighlighted(new Set());
    setCtxMenu(null);
    setShowTemplates(false);
    if (opts.name) setWorkflowName(opts.name);
    setView({ x: 24, y: 16, k: 0.82 });
    log('Canvas effacé — prêt pour un nouveau workflow (Ctrl+Z pour annuler).', 'success');
  };
  const tidyView = () => {
    setSelectedId(null);
    setSelectedEdgeId(null);
    setCtxMenu(null);
    setShowTemplates(false);
    setShowTheme(false);
    workspacePrefs.update({ rightCollapsed: true });
    fitView();
    log('Vue nettoyée : sélection effacée, vue ajustée au graphe (nœuds conservés).', 'info');
  };

  const insertNlpWorkflow = (name: string, steps: NlpStep[], insertMode: 'append' | 'replace') => {
    const origin = insertMode === 'append' && nodes.length
      ? { x: Math.min(...nodes.map(n => n.x)), y: Math.max(...nodes.map(n => n.y + nodeHeight(n))) + 70 }
      : { x: 40, y: 60 };
    const wf = buildWorkflow(steps, { origin });
    pushHistory();
    if (insertMode === 'replace') { setNodes(wf.nodes); setEdges(wf.edges); setWorkflowName(name); }
    else { setNodes(ns => [...ns, ...wf.nodes]); setEdges(es => [...es, ...wf.edges]); }
    setSelectedId(null); setMode('workflow');
    setView({ x: 24, y: 16 - (origin.y - 60) * 0.82, k: 0.82 });
    wf.warnings.forEach(w => log(w, 'warn'));
  };
  const loadTemplate = (t: Template) => { pushHistory(); setNodes(t.nodes); setEdges(t.edges); setWorkflowName(t.name); setSelectedId(null); setView({ x: 24, y: 16, k: 0.82 }); log(`Template chargé : « ${t.name} » — ${t.nodes.length} nœuds, ${t.edges.length} connexions`, 'success'); };

  const autoLayout = () => {
    pushHistory();
    const order = topoSort(nodes, edges) || nodes.map(n => n.id);
    const depth = new Map<string, number>(nodes.map(n => [n.id, 0]));
    order.forEach(id => edges.filter(e => e.from === id).forEach(e => depth.set(e.to, Math.max(depth.get(e.to) || 0, (depth.get(id) || 0) + 1))));
    const nextY = new Map<number, number>();
    setNodes(ns => ns.map(n => {
      const d = depth.get(n.id) || 0;
      const y = nextY.get(d) ?? 48;
      nextY.set(d, y + nodeHeight(n) + 28);
      return { ...n, x: 48 + d * (NODE_W + 56), y };
    }));
    log('Layout automatique appliqué (par profondeur DAG + hauteur des briques)', 'success');
  };

  const fitView = () => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r || !nodes.length) { setView({ x: 32, y: 28, k: 0.85 }); return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + NODE_W);
      maxY = Math.max(maxY, n.y + nodeHeight(n));
    }
    const padX = 72, padTop = 64, padBottom = showCad ? 200 : 88;
    const availW = Math.max(200, r.width - padX * 2);
    const availH = Math.max(160, r.height - padTop - padBottom);
    const k = Math.min(1.15, Math.max(0.28, Math.min(availW / Math.max(1, maxX - minX), availH / Math.max(1, maxY - minY))));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    setView({ k, x: Math.round(r.width / 2 - cx * k), y: Math.round(padTop + availH / 2 - cy * k) });
  };

  const centerWorld = (wx: number, wy: number) => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r) return;
    setView(v => ({ ...v, x: Math.round(r.width / 2 - wx * v.k), y: Math.round(r.height / 2 - wy * v.k) }));
  };

  const startPanelResize = (axis: 'left' | 'right' | 'bottom', e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY;
    const initL = prefs.leftWidth, initR = prefs.rightWidth, initB = prefs.bottomHeight;
    document.body.style.cursor = axis === 'bottom' ? 'row-resize' : 'col-resize';
    const move = (ev: PointerEvent) => {
      if (axis === 'left') workspacePrefs.update({ leftWidth: initL + (ev.clientX - startX), leftCollapsed: false });
      else if (axis === 'right') workspacePrefs.update({ rightWidth: initR - (ev.clientX - startX), rightCollapsed: false });
      else workspacePrefs.update({ bottomHeight: initB - (ev.clientY - startY) });
    };
    const up = () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ----- canvas interactions ----- */
  const toWorld = (cx: number, cy: number) => {
    const r = canvasRef.current?.getBoundingClientRect(); if (!r) return { x: 0, y: 0 };
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };
  const onWheel = (e: React.WheelEvent) => {
    if ((e.target as HTMLElement).closest('[data-overlay]')) return;
    const r = canvasRef.current?.getBoundingClientRect(); if (!r) return;
    const k2 = Math.min(2.2, Math.max(0.22, view.k * (e.deltaY < 0 ? 1.09 : 0.92)));
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const wx = (mx - view.x) / view.k, wy = (my - view.y) / view.k;
    setView({ k: k2, x: mx - wx * k2, y: my - wy * k2 });
  };
  const onCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-node],[data-overlay],[data-edge-hit]')) return;
    clearSelectionAndCollapse();
    setCtxMenu(null);
    const sx = e.clientX, sy = e.clientY, ox = view.x, oy = view.y;
    const move = (ev: PointerEvent) => setView(v => ({ ...v, x: ox + ev.clientX - sx, y: oy + ev.clientY - sy }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const onCanvasContextMenu = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-overlay]')) return;
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    const nodeEl = (e.target as HTMLElement).closest('[data-node]') as HTMLElement | null;
    const nodeId = nodeEl?.dataset.nodeid ?? null;
    if (nodeId) setSelectedId(nodeId);
    setCtxMenu({ x: e.clientX, y: e.clientY, worldX: Math.round(w.x), worldY: Math.round(w.y), nodeId });
  };
  const startNodeDrag = (e: React.PointerEvent, n: WNode) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-port],[data-nodrag]')) return;
    e.preventDefault();
    setSelectedId(n.id);
    setSelectedEdgeId(null);
    setCtxMenu(null);
    const w0 = toWorld(e.clientX, e.clientY); const ox = n.x, oy = n.y;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved) { moved = true; pushHistory(); setDraggingId(n.id); }
      const w = toWorld(ev.clientX, ev.clientY);
      const nx = ox + w.x - w0.x, ny = oy + w.y - w0.y;
      setNodes(ns => ns.map(x => x.id === n.id ? {
        ...x,
        x: ev.altKey ? Math.round(nx) : workspacePrefs.snap(nx),
        y: ev.altKey ? Math.round(ny) : workspacePrefs.snap(ny),
      } : x));
    };
    const up = () => {
      setDraggingId(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const startWire = (e: React.PointerEvent, nodeId: string, port: string, idx: number) => {
    e.preventDefault(); e.stopPropagation();
    const node = nodes.find(n => n.id === nodeId); if (!node) return;
    setWire({ from: nodeId, fromPort: port, x: node.x + NODE_W, y: node.y + portY(idx) });
    const move = (ev: PointerEvent) => { const w = toWorld(ev.clientX, ev.clientY); setWire({ from: nodeId, fromPort: port, x: w.x, y: w.y }); };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-inport]') as HTMLElement | null;
      if (el && el.dataset.node !== nodeId) {
        pushHistory();
        const toNode = el.dataset.node!, toPort = el.dataset.toport!;
        setEdges(es => [...es.filter(x => x.to !== toNode || x.toPort !== toPort), { id: uid(), from: nodeId, fromPort: port, to: toNode, toPort }]);
        log(`Connexion : ${nodeDef(node.defId).code}.${port} → ${nodeDef(nodes.find(n => n.id === toNode)?.defId || '').code}.${toPort}`, 'node');
      }
      setWire(null);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  /* ----- execution ----- */
  const applyResults = (working: WNode[]) => {
    const handles = new Set<string>();
    working.forEach(n => Object.values(n.outputs).forEach(v => collectHandles(v, handles)));
    setHighlighted(handles);
    const xl = working.find(n => n.defId.startsWith('xl.') && n.outputs.table && Array.isArray((n.outputs.table as { rows?: unknown }).rows));
    if (xl) setExcelRows(((xl.outputs.table as { rows: Record<string, string | number>[] }).rows));
  };
  const executeGraph = async (kind: 'all' | 'step' | 'selected', onlyId?: string) => {
    if (running) return;
    const isLive = bridgeSettings.runMode === 'live';
    const orderAll = topoSort(nodes, edges);
    if (!orderAll) { log('Cycle détecté dans le graphe — le DAG ne peut pas s’exécuter. Supprimez une connexion.', 'error'); return; }
    const targets = kind === 'selected' && onlyId ? [onlyId] : orderAll;
    const destructive = nodes.filter(n => targets.includes(n.id) && nodeDef(n.defId).destructive);
    let confirmDestructive = false;
    if (!simulation && destructive.length) {
      const accepted = await dialogService.confirm({
        title: `${destructive.length} opération(s) destructive(s) détectée(s)`,
        message: 'Le mode ÉCRITURE est actif. Ces nœuds peuvent modifier ou supprimer définitivement des entités du dessin.',
        detail: destructive.map(n => nodeDef(n.defId).code).join(' · '),
        confirmLabel: 'Continuer en écriture',
        cancelLabel: 'Annuler',
        tone: 'danger',
      });
      if (!accepted) {
        log('Exécution annulée par l’utilisateur (opérations destructives)', 'warn'); return;
      }
      confirmDestructive = true;
    }
    cancelRef.current = false; setRunning(true); setRunProgress(6);
    const t0 = performance.now();
    let working = nodes.map(n => targets.includes(n.id) ? { ...n, state: 'ready' as const, error: undefined } : n);
    setNodes(working);
    const transportLabel = isLive ? `BRIDGE RÉEL :${bridgeSettings.port}` : 'DÉMO LOCALE';
    log(kind === 'selected' ? `Exécution du nœud sélectionné (${transportLabel})…` : `▶ Exécution ${kind === 'step' ? 'pas à pas' : 'complète'} — ${targets.length} nœuds · ${transportLabel} · ${simulation ? 'DRY-RUN' : 'ÉCRITURE'}`, 'node');
    let ok = 0, fail = 0, stepIdx = 0;
    let explicitHighlight: string[] | null = null;
    for (const id of targets) {
      stepIdx++;
      setRunProgress(Math.round((stepIdx / Math.max(1, targets.length)) * 94));
      if (cancelRef.current) {
        working = working.map(n => n.id === id ? { ...n, state: 'skipped' } : n); setNodes([...working]);
        log('Exécution interrompue par l’utilisateur — nœuds restants ignorés', 'warn'); break;
      }
      const cur = working.find(n => n.id === id)!;
      const def = nodeDef(cur.defId);
      if (def.id === 'pipe.confirm') {
        const autoOk = simulation && cur.params.autoApproveDryRun !== false;
        let approved = autoOk;
        if (!autoOk) {
          setWaitingNodeId(id);
          approved = await dialogService.confirm({
            title: 'Pause de confirmation (WaitingForUser)',
            message: String(cur.params.message || 'Confirmer l’étape critique ?'),
            detail: `${def.code} · Annuler arrête le workflow ici sans exécuter les étapes suivantes.`,
            confirmLabel: 'Continuer le workflow',
            cancelLabel: 'Arrêter ici',
            tone: 'warning',
          });
          setWaitingNodeId(null);
        }
        if (!approved) {
          const rest = targets.slice(targets.indexOf(id) + 1);
          working = working.map(n => n.id === id ? { ...n, state: 'warning' as const, outputs: { confirmed: false }, error: undefined } : rest.includes(n.id) ? { ...n, state: 'skipped' as const } : n);
          setNodes([...working]);
          log(`${def.code} : confirmation refusée — workflow arrêté avant ${rest.length} étape(s) restante(s).`, 'warn');
          break;
        }
        if (autoOk) log(`${def.code} : confirmation auto-validée (dry-run, aucune écriture).`, 'info');
      }
      working = working.map(n => n.id === id ? { ...n, state: 'running' } : n); setNodes([...working]);
      await sleep(kind === 'step' ? 650 : (isLive ? 40 : 180));
      const byId = new Map(working.map(n => [n.id, n]));
      const started = performance.now();
      try {
        const res = await executeNodeAsync(cur, edges, byId, {
          entities,
          layers,
          simulation,
          confirmDestructive,
          bridgeSettings,
          bridge: {
            version: bridgeSummary.deployedVersion || bridgeSettings.appVersion,
            port: bridgeSettings.port,
            target: `${activeRelease.series} (${activeRelease.year} / ${activeRelease.tfm})`,
            verified: bridgeSummary.liveVerified,
          },
        });
        const outs = res.outputs;
        const ms = Math.max(0.5, Math.round((performance.now() - started) * 10) / 10);
        const isWarn = Boolean((def.destructive && simulation) || res.hasWarning);
        if (res.execSource === 'live-direct' || res.execSource === 'live-flask') setConnected(true);
        if (res.highlightHandles) explicitHighlight = res.highlightHandles;
        working = working.map(n => n.id === id ? {
          ...n, state: isWarn ? 'warning' : 'success', outputs: outs, inputs: res.inputs,
          brickTraces: res.brickTraces, execSource: res.execSource, lastPrompt: res.lastPrompt,
          ms, error: undefined,
        } : n);
        setNodes([...working]); ok++;
        const firstOut = Object.entries(outs)[0];
        const bInfo = res.brickTraces.length ? ` · ${res.brickTraces.filter(t => t.status === 'ok').length}/${res.brickTraces.length} briques` : '';
        const srcTag = res.execSource.startsWith('live') ? 'LIVE' : res.execSource === 'local-core' ? 'CORE' : 'DÉMO';
        log(`${def.code} [${srcTag}] ${isWarn ? '⚠' : '✓'} ${firstOut ? firstOut[0] + ' = ' + fmtVal(firstOut[1]) : 'OK'} (${ms} ms${bInfo})`, isWarn ? 'warn' : 'node');
        for (const tr of res.brickTraces) {
          if (tr.status === 'warn' || tr.status === 'error' || def.id === 'pipe.chain') {
            log(`   ↳ [${tr.key}] ${tr.name} : ${tr.summary}${tr.inCount || tr.outCount ? ` (${tr.inCount}→${tr.outCount})` : ''}`, tr.status === 'error' ? 'error' : tr.status === 'warn' ? 'warn' : 'info');
          }
        }
        if (!simulation && !isLive && def.cat === 'modification' && outs.entities) {
          const transformed = asEnts(outs.entities);
          if (transformed.length) setEntities(es => es.map(e => transformed.find(t => t.handle === e.handle) || e));
        }
        if (!simulation && !isLive && def.cat === 'creation' && outs.entity && typeof outs.entity === 'object' && 'handle' in (outs.entity as object)) {
          setEntities(es => [...es, outs.entity as CadEnt]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erreur';
        const errTraces = (err as { brickTraces?: BrickTrace[] })?.brickTraces;
        if (isLive && msg.includes('UNREACHABLE')) setConnected(false);
        working = working.map(n => n.id === id ? { ...n, state: 'error', error: msg, brickTraces: errTraces ?? n.brickTraces, ms: 0 } : n);
        setNodes([...working]); fail++;
        log(`${def.code} ✗ ${msg}`, 'error');
      }
    }
    const totalMs = Math.round(performance.now() - t0);
    if (explicitHighlight) setHighlighted(new Set(explicitHighlight));
    else applyResults(working);
    setExecutions(ex => [{ id: uid(), time: new Date().toLocaleTimeString('fr-FR', { hour12: false }), mode: `${isLive ? 'LIVE' : 'Démo'} · ${simulation ? 'Dry-run' : 'Écriture'} · ${kind}`, ok, fail, ms: totalMs }, ...ex].slice(0, 20));
    setRunProgress(100);
    log(`Exécution terminée : ${ok} succès, ${fail} erreur(s) en ${(totalMs / 1000).toFixed(2)} s (${transportLabel})`, fail ? 'error' : 'success');
    setRunning(false);
    window.setTimeout(() => setRunProgress(0), 320);
  };
  const stopRun = () => { cancelRef.current = true; log('Arrêt demandé — annulation au prochain nœud…', 'warn'); };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (mode !== 'workflow') return;
      const tag = (e.target as HTMLElement)?.tagName;
      const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        if (dialogService.getCurrent()) return;
        if (editing) { (e.target as HTMLElement).blur?.(); return; }
        if (ctxMenu) setCtxMenu(null);
        else if (wire) setWire(null);
        else if (showConnector) setShowConnector(false);
        else if (showTheme) setShowTheme(false);
        else if (showTemplates) setShowTemplates(false);
        else if (pipelineNodeId) setPipelineNodeId(null);
        else if (showNlp) setShowNlp(false);
        else if (selectedEdgeId) setSelectedEdgeId(null);
        else if (selectedId) clearSelectionAndCollapse();
      } else if (!editing && (e.ctrlKey || e.metaKey) && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (!editing && (e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (!editing && (e.ctrlKey || e.metaKey) && k === 'd' && selectedId) {
        e.preventDefault();
        const target = nodes.find(n => n.id === selectedId);
        if (target) duplicateNode(target);
      } else if (!editing && (e.ctrlKey || e.metaKey) && k === 'b') {
        e.preventDefault();
        const bothClosed = prefs.leftCollapsed && prefs.rightCollapsed;
        workspacePrefs.update({ leftCollapsed: !bothClosed, rightCollapsed: !bothClosed });
      } else if (!editing && (e.key === 'Delete' || e.key === 'Backspace')) {
        if (selectedId) deleteNode(selectedId);
        else if (selectedEdgeId) disconnect(selectedEdgeId);
      } else if (!editing && !e.ctrlKey && !e.metaKey && !e.altKey && k === 'f') { e.preventDefault(); fitView(); }
      else if (!editing && !e.ctrlKey && !e.metaKey && !e.altKey && k === 'l') { e.preventDefault(); autoLayout(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !showNlp && !pipelineNodeId) { e.preventDefault(); void executeGraph('all'); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedId, selectedEdgeId, nodes, edges, connected, simulation, running, ctxMenu, wire, showConnector, showTheme, showTemplates, showNlp, pipelineNodeId, prefs.leftCollapsed, prefs.rightCollapsed]);

  const exportWorkflow = () => {
    downloadFile(workflowName.replace(/\s+/g, '_') + '.kjlflow.json', JSON.stringify({ workflowId: 'wf-' + uid(), name: workflowName, version: '1.2', engine: 'KJL WorkflowEngine 2.6', created: new Date().toISOString(), nodes: nodes.map(n => ({ id: n.id, def: n.defId, x: n.x, y: n.y, params: n.params, bricks: n.bricks || [] })), connections: edges }, null, 2));
    log('Workflow exporté en .kjlflow.json (nœuds + briques + pipelines)', 'success');
  };
  const importWorkflow = (file: File) => {
    file.text().then(txt => {
      try {
        const wf = JSON.parse(txt) as { name?: string; nodes?: { id: string; def: string; x: number; y: number; params?: WNode['params']; bricks?: NodeBrick[] }[]; connections?: WEdge[] };
        if (!Array.isArray(wf.nodes)) throw new Error('format invalide');
        pushHistory();
        setNodes(wf.nodes.filter(n => NODE_CATALOG.some(d => d.id === n.def)).map(n => ({ id: n.id, defId: n.def, x: n.x, y: n.y, params: n.params || {}, bricks: Array.isArray(n.bricks) ? n.bricks.filter(b => Boolean(brickDef(b.brickId))) : [], state: 'idle', outputs: {}, inputs: {} })));
        setEdges(wf.connections || []); if (wf.name) setWorkflowName(wf.name);
        log('Workflow importé : ' + (wf.name || file.name), 'success');
      } catch { log('Import impossible : fichier .kjlflow.json invalide', 'error'); }
    });
  };

  const addAtCenter = (defId: string) => {
    const c = canvasRef.current?.getBoundingClientRect();
    if (!c) { addNode(defId, 300, 200); return; }
    const wx = (c.width / 2 - view.x) / view.k, wy = (c.height / 2 - view.y) / view.k;
    addNode(defId, wx - NODE_W / 2 + (Math.random() * 90 - 45), wy - 50 + (Math.random() * 90 - 45));
  };
  const toggleFav = (id: string) => setFavorites(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const filteredCatalog = NODE_CATALOG.filter(d => !search || `${d.name} ${d.code} ${d.id} ${catLabel(d.cat)}`.toLowerCase().includes(search.toLowerCase()));
  const filteredBricks = BRICK_CATALOG.filter(b => !search || `${b.name} ${b.key} ${b.code} ${b.acadRef} ${b.desc}`.toLowerCase().includes(search.toLowerCase()));
  const totalBricks = nodes.reduce((s, n) => s + (n.bricks?.length || 0), 0);
  const pipelineNode = pipelineNodeId ? (nodes.find(n => n.id === pipelineNodeId) || null) : null;
  const isLiveMode = bridgeSettings.runMode === 'live';
  const successCount = nodes.filter(n => n.state === 'success' || n.state === 'warning').length;
  const qaTotal = computeQaIssues(entities).length;
  const inboundEdges = selected ? edges.filter(e => e.to === selected.id) : [];
  const outboundEdges = selected ? edges.filter(e => e.from === selected.id) : [];

  const railItems: { mode: Mode; icon: typeof File; label: string }[] = [
    { mode: 'workflow', icon: Workflow, label: 'Workflow' },
    { mode: 'bridge', icon: PlugZap, label: 'Bridge C#' },
    { mode: 'selection', icon: Crosshair, label: 'Sélection' },
    { mode: 'layers', icon: Layers, label: 'Calques' },
    { mode: 'blocks', icon: Box, label: 'Blocs' },
    { mode: 'geometry', icon: Shapes, label: 'Géométrie' },
    { mode: 'python', icon: Code, label: 'Python' },
    { mode: 'excel', icon: FileSpreadsheet, label: 'Excel' },
    { mode: 'qaqc', icon: ShieldCheck, label: 'QA/QC' },
    { mode: 'batch', icon: FolderOpen, label: 'Batch' },
    { mode: 'archi', icon: Network, label: 'Architecture' },
  ];
  const stateDot = (s: WNode['state']) => s === 'success' ? '#34d399' : s === 'running' ? '#22d3ee' : s === 'error' ? '#f87171' : s === 'warning' ? '#fbbf24' : s === 'skipped' ? '#64748b' : s === 'ready' ? '#a78bfa' : '#475569';
  const isLight = theme.mode === 'light';
  const visibleLogs = logFilter === 'all' ? logs : logs.filter(l => l.kind === logFilter);
  const errorLogCount = logs.filter(l => l.kind === 'error').length;
  const warnLogCount = logs.filter(l => l.kind === 'warn').length;
  const templateEntries: TemplateEntry[] = [
    { id: 'audit', label: 'Audit PT → Excel', group: 'Workflow', desc: 'Filtre les blocs PT-, extrait les attributs, audite et exporte sans écrasement.', accent: '#22d3ee', pinned: true, onSelect: () => loadTemplate(tplAudit()) },
    { id: 'pipeline', label: 'Pipeline & Briques', group: 'Workflow', desc: 'Chaîne atomique OVERKILL + FLATTEN 2D + aiguillage + copie réseau ×2 + métré.', accent: '#2dd4bf', pinned: true, onSelect: () => loadTemplate(tplPipeline()) },
    { id: 'xyz', label: 'Export XYZ → Excel', group: 'Workflow', desc: 'Sélection PT- triée par X, arrondie à 2 décimales et exportée en tableur.', accent: '#4ade80', pinned: true, onSelect: () => loadTemplate(tplExportXyz()) },
    { id: 'layers', label: 'Standardisation calques', group: 'Workflow', desc: 'Bascule STRUCTURE → PT-STRUCT, audite les calques et génère un tableau groupé.', accent: '#a3e635', onSelect: () => loadTemplate(tplLayers()) },
    { id: 'replace', label: 'Substitution blocs (pause)', group: 'Qualité & Sécurité', desc: 'Remplacement OLD- → PT-A2 protégé par pause de confirmation + rapport purge.', accent: '#fbbf24', onSelect: () => loadTemplate(tplReplaceSafe()) },
    { id: 'auditfix', label: 'Audit + correction confirmée', group: 'Qualité & Sécurité', desc: 'Audit complet QA/QC puis déplacement DEFPOINTS → STRUCTURE après accord.', accent: '#fb7185', onSelect: () => loadTemplate(tplAuditFix()) },
    { id: 'cleanup', label: 'Nettoyage QA/QC', group: 'Qualité & Sécurité', desc: 'Détecte anomalies, doublons géométriques et éléments purgeables vers Excel.', accent: '#f43f5e', onSelect: () => loadTemplate(tplCleanup()) },
    { id: 'calepinage', label: 'Calepinage 5 m', group: 'Géométrie & BIM', desc: 'Divise un segment au pas de 5 unités avec numérotation automatique PT-1…', accent: '#c084fc', pinned: true, onSelect: () => loadTemplate(tplCalepinage()) },
    { id: 'quantity', label: 'Métré / Quantités BIM', group: 'Géométrie & BIM', desc: 'Calcule linéiques, surfaces et quantités par calque puis exporte vers Excel.', accent: '#38bdf8', onSelect: () => loadTemplate(tplQuantity()) },
  ];
  const gridStep = Math.max(10, Math.min(64, 24 * view.k));
  const canvasStyle = {
    '--kjl-gx': `${view.x}px`,
    '--kjl-gy': `${view.y}px`,
    '--kjl-g-step': `${gridStep}px`,
    '--kjl-g-major': `${gridStep * 5}px`,
  } as React.CSSProperties;

  return (
    <div className="h-screen flex flex-col bg-[#070b14] text-slate-200 overflow-hidden select-none">
      {/* ---------- TOP BAR ---------- */}
      <header className="kjl-header shrink-0 flex items-center gap-2 px-3 z-30 overflow-x-auto">
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="kjl-logo w-9 h-9 rounded-xl flex items-center justify-center font-display font-bold text-[13px] tracking-tight shrink-0">KJL</div>
          <div className="leading-tight hidden md:block">
            <div className="font-display font-bold text-[13.5px] tracking-tight text-slate-50">KJL AutoCAD Studio</div>
            <div className="text-[10px] text-slate-500">Visual Programming · AutoCAD 2015–2027</div>
          </div>
        </div>
        <div className="h-7 w-px bg-slate-800 mx-0.5 hidden lg:block shrink-0" />
        <div className="hidden lg:block leading-tight shrink-0">
          <input value={workflowName} onChange={e => setWorkflowName(e.target.value)} className="bg-transparent font-bold text-[12.5px] text-slate-100 outline-none w-40 xl:w-52 hover:bg-slate-800/60 rounded-md px-1.5 py-0.5 focus:bg-slate-800 transition-colors" />
          <div className="text-[9.5px] text-emerald-400 flex items-center gap-1 px-1.5 tabular-nums"><CheckCircle2 size={10} />{savedAt}</div>
        </div>
        <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-[#070d19] border border-slate-800 ml-1 shrink-0">
          <button title="Annuler (Ctrl+Z)" disabled={!undoStack.current.length} onClick={undo} className="kjl-btn-icon !w-7 !h-7"><Undo2 size={14} /></button>
          <button title="Rétablir (Ctrl+Y)" disabled={!redoStack.current.length} onClick={redo} className="kjl-btn-icon !w-7 !h-7"><Redo2 size={14} /></button>
          <span className="w-px h-4 bg-slate-800 mx-0.5" />
          <button title="Nouveau workflow vierge — efface le canvas (annulable Ctrl+Z)" onClick={() => void clearCanvas({ name: 'Nouveau workflow' })} className="kjl-btn-icon !w-7 !h-7"><FilePlus2 size={14} /></button>
          <button title="Exporter .kjlflow.json" onClick={exportWorkflow} className="kjl-btn-icon !w-7 !h-7"><Save size={14} /></button>
          <button title="Importer un workflow" onClick={() => fileRef.current?.click()} className="kjl-btn-icon !w-7 !h-7"><Upload size={14} /></button>
          <input ref={fileRef} type="file" accept=".json,.kjlflow.json" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importWorkflow(f); e.target.value = ''; }} />
        </div>
        <div className="flex-1 min-w-2" />
        <button onClick={() => setSimulation(s => { log(s ? 'Mode ÉCRITURE activé — les écritures DWG seront transactionnelles et confirmées si destructives' : 'Mode DRY-RUN — aucune modification du DWG', s ? 'warn' : 'info'); return !s; })}
          className={`kjl-btn hidden sm:inline-flex !py-1.5 !px-2.5 !text-[10.5px] ${simulation ? 'bg-amber-500/14 text-amber-300 border-amber-500/40 hover:bg-amber-500/22' : 'bg-rose-500/14 text-rose-300 border-rose-500/40 hover:bg-rose-500/22'}`}
          title="Dry-run ne modifie jamais le dessin">
          {simulation ? <Eye size={12} /> : <Zap size={12} />}{simulation ? 'DRY-RUN' : 'ÉCRITURE'}
        </button>
        <button onClick={() => setShowNlp(true)} title="Assistant NLP : décrivez un workflow en français (Ctrl+K)" className="kjl-btn kjl-btn-accent-soft !py-1.5 !px-2.5 shrink-0">
          <Sparkles size={13} className="text-cyan-300" />
          <span className="hidden md:inline">Assistant</span>
          <kbd className="kjl-kbd hidden lg:inline-flex">Ctrl K</kbd>
        </button>
        <button onClick={() => void executeGraph('step')} disabled={running || mode !== 'workflow'} title="Debug pas à pas" className="kjl-btn kjl-btn-ghost hidden sm:inline-flex !py-1.5 !px-2.5">
          <Bug size={13} />Debug
        </button>
        {running
          ? <button onClick={stopRun} className="kjl-btn kjl-btn-danger !py-1.5 !px-3.5 shrink-0"><Square size={12} />Arrêter</button>
          : <button onClick={() => void executeGraph('all')} disabled={mode !== 'workflow'} title="Exécuter tout le graphe (Ctrl+Entrée)" className="kjl-btn kjl-btn-primary !py-1.5 !px-3.5 shrink-0"><Play size={12} />Exécuter</button>}
        <button
          onClick={() => setMode(m => m === 'bridge' ? 'workflow' : 'bridge')}
          title="Compiler, vérifier (10 gates) et déployer le plugin Bridge C# (AutoCAD 2015–2027)"
          className={`kjl-btn !py-1.5 !px-2.5 shrink-0 ${mode === 'bridge' ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200' : 'kjl-btn-ghost'}`}
        >
          <Cpu size={13} className="text-cyan-300" />
          <span className="hidden sm:inline">{mode === 'bridge' ? '← Workflow' : 'Bridge C#'}</span>
        </button>
        <button onClick={() => setShowConnector(true)} title="Connecteur AutoCAD — basculer Démo / Bridge Réel (HTTP 127.0.0.1)"
          className={`kjl-btn !py-1.5 !px-2.5 !text-[10.5px] shrink-0 ${
            isLiveMode
              ? (connected ? 'bg-emerald-500/14 border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/22' : 'bg-rose-500/14 border-rose-500/45 text-rose-200 hover:bg-rose-500/22')
              : 'kjl-btn-ghost border-amber-500/30 text-amber-200'
          }`}>
          <span className={`w-2 h-2 rounded-full ${isLiveMode ? (connected ? 'bg-emerald-400 pulse-dot' : 'bg-rose-400') : 'bg-amber-400'}`} />
          <PlugZap size={12} className="hidden xl:block" />
          <span className="hidden md:inline max-w-[160px] truncate">
            {isLiveMode ? (connected ? `LIVE :${bridgeSettings.port} · ${liveDocName ?? 'OK'}` : `LIVE :${bridgeSettings.port} · hors-ligne`) : `AutoCAD ${activeRelease.year} · démo`}
          </span>
        </button>
        <button
          onClick={() => { setShowTemplates(false); setShowTheme(v => !v); }}
          title={`Apparence & thèmes — actif : ${theme.name}`}
          className={`kjl-btn kjl-btn-ghost !py-1.5 !px-2 shrink-0 ${showTheme ? 'border-cyan-400/60 bg-cyan-500/15' : ''}`}
          aria-label="Choisir un thème"
        >
          <Palette size={13} className="text-cyan-300" />
          <span className="flex -space-x-1">
            <span className="w-2.5 h-2.5 rounded-full border border-slate-900" style={{ background: theme.swatches[2] }} />
            <span className="w-2.5 h-2.5 rounded-full border border-slate-900" style={{ background: theme.swatches[3] }} />
          </span>
        </button>
        {running && (
          <div className="kjl-run-bar">
            <div className="kjl-run-bar-fill" style={{ width: `${Math.max(8, runProgress)}%` }} />
          </div>
        )}
      </header>

      {/* ---------- SUB BAR (workflow) ---------- */}
      {mode === 'workflow' && (
      <div className="h-10 shrink-0 flex items-center gap-1.5 px-2.5 bg-[#0a101d] border-b border-slate-800/80 z-20 overflow-x-auto">
        <button
          onClick={() => workspacePrefs.update({ leftCollapsed: !prefs.leftCollapsed })}
          title={prefs.leftCollapsed ? 'Afficher la bibliothèque (Ctrl+B)' : 'Masquer la bibliothèque (Ctrl+B)'}
          className="kjl-btn-icon !w-7 !h-7 shrink-0"
        >
          {prefs.leftCollapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
        <button
          onClick={() => { setShowTheme(false); setShowTemplates(v => !v); }}
          className={`kjl-btn kjl-btn-ghost !py-1 !px-2.5 !text-[11px] shrink-0 ${showTemplates ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200' : ''}`}
        >
          <FolderKanban size={12} className="text-cyan-300" />
          Templates
          <ChevronDown size={11} className={`transition-transform duration-150 ${showTemplates ? 'rotate-180' : ''}`} />
        </button>
        <span className="w-px h-4 bg-slate-800 mx-0.5 shrink-0 hidden sm:block" />
        <div className="hidden sm:flex items-center gap-1">
          {templateEntries.filter(t => t.pinned).map(t => (
            <button
              key={t.id}
              onClick={t.onSelect}
              title={t.desc}
              className="shrink-0 inline-flex items-center gap-1.5 text-[10.5px] font-semibold px-2.5 py-1 rounded-lg bg-slate-800/55 hover:bg-cyan-500/15 hover:text-cyan-200 border border-slate-800 hover:border-cyan-500/35 text-slate-300 transition-all"
            >
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: t.accent }} />
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex-1 min-w-2" />
        <span className="hidden xl:inline-flex items-center gap-1.5 text-[10px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-[#070d19] border border-slate-800 text-slate-400 shrink-0">
          {nodes.length} nœuds · {totalBricks} briques · {edges.length} liens
        </span>
        <button
          onClick={tidyView}
          disabled={!nodes.length}
          title="Nettoyer : efface la sélection, ferme les menus et ajuste la vue (conserve les nœuds)"
          className="kjl-btn kjl-btn-ghost !py-1 !px-2 !text-[10.5px] shrink-0"
        >
          <Broom size={12} /> <span className="hidden md:inline">Nettoyer la vue</span>
        </button>
        <button
          onClick={() => void clearCanvas()}
          disabled={!nodes.length}
          title="Tout effacer pour recréer de zéro (annulable Ctrl+Z)"
          className="kjl-btn kjl-btn-ghost !py-1 !px-2 !text-[10.5px] hover:!border-rose-500/45 hover:!text-rose-300 shrink-0"
        >
          <Trash2 size={12} /> <span className="hidden md:inline">Tout effacer</span>
        </button>
        <button
          onClick={() => workspacePrefs.update({ rightCollapsed: !prefs.rightCollapsed })}
          title={prefs.rightCollapsed ? 'Afficher l’inspecteur (Ctrl+B)' : 'Masquer l’inspecteur (Ctrl+B)'}
          className="kjl-btn-icon !w-7 !h-7 shrink-0"
        >
          {prefs.rightCollapsed ? <PanelRightOpen size={14} /> : <PanelRightClose size={14} />}
        </button>
      </div>
      )}

      {/* ---------- BODY ---------- */}
      <div className="flex-1 flex min-h-0">
        {/* rail */}
        <nav className="w-[58px] shrink-0 bg-[#0b1220] border-r border-slate-800/90 flex flex-col items-center py-2 gap-1 z-20 overflow-y-auto">
          {railItems.map(r => (
            <button key={r.mode} title={r.label + (r.mode === 'workflow' ? ' (Mode B)' : r.mode === 'bridge' ? ' (Compiler, vérifier & déployer 2015–2027)' : ' (Mode A — outil autonome)')} onClick={() => setMode(r.mode)}
              className={`kjl-rail-btn ${mode === r.mode ? 'is-active' : ''}`}>
              <r.icon size={16} />{r.label}
              {r.mode === 'bridge' && (
                <span className={`absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full ${bridgeSummary.liveVerified ? 'bg-emerald-400 pulse-dot' : bridgeSummary.verified ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              )}
            </button>))}
          <div className="flex-1" />
          <div className="text-[7.5px] text-slate-500 font-mono text-center leading-tight px-1 py-1 opacity-75">v2.9<br />OOP</div>
        </nav>

        {/* library */}
        {mode === 'workflow' && !prefs.leftCollapsed && (
          <>
          <aside style={{ width: prefs.leftWidth }} className="shrink-0 bg-[#0a101d] flex flex-col min-h-0 z-10">
            <div className="p-2.5 border-b border-slate-800/80 space-y-2">
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#070d19] border border-slate-800 text-[10.5px] font-bold">
                <button onClick={() => setLibTab('nodes')} className={`py-1 rounded-md transition-colors ${libTab === 'nodes' ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/35' : 'text-slate-400 hover:text-slate-200'}`}>
                  Nœuds ({NODE_CATALOG.length})
                </button>
                <button onClick={() => setLibTab('bricks')} className={`py-1 rounded-md transition-colors inline-flex items-center justify-center gap-1 ${libTab === 'bricks' ? 'bg-teal-500/20 text-teal-200 border border-teal-500/35' : 'text-slate-400 hover:text-slate-200'}`}>
                  <Blocks size={11} /> Briques ({BRICK_CATALOG.length})
                </button>
              </div>
              <div className="flex items-center gap-2 bg-[#0b1220] border border-slate-700/60 rounded-md px-2 py-1.5 focus-within:border-cyan-500/60">
                <Search size={13} className="text-slate-500 shrink-0" />
                <input value={search} onChange={e => setSearch(e.target.value)} placeholder={libTab === 'nodes' ? 'Nœud… (pipeline, PT, calque)' : 'Brique… (OVERKILL, OSNAP, Réseau)'} className="bg-transparent outline-none text-xs w-full placeholder:text-slate-600" />
                {search && <button onClick={() => setSearch('')}><X size={12} className="text-slate-500" /></button>}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto pb-3">
              {libTab === 'nodes' ? (
                <>
                  {favorites.size > 0 && !search && (
                    <div className="px-2 pt-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300/90 px-1 pb-1">★ Favoris</div>
                      {NODE_CATALOG.filter(d => favorites.has(d.id)).map(d => <LibraryRow key={d.id} def={d} fav onToggleFav={() => toggleFav(d.id)} onAdd={() => addAtCenter(d.id)} />)}
                    </div>)}
                  {CATEGORIES.map(cat => {
                    const items = filteredCatalog.filter(d => d.cat === cat.id);
                    if (!items.length) return null;
                    const open = search ? true : catOpen[cat.id] !== false;
                    return (
                      <div key={cat.id} className="px-2 pt-2">
                        <button onClick={() => setCatOpen(s => ({ ...s, [cat.id]: !(s[cat.id] !== false) }))} className="w-full flex items-center gap-1.5 px-1 py-1 text-left">
                          {open ? <ChevronDown size={12} className="text-slate-500" /> : <ChevronRight size={12} className="text-slate-500" />}
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cat.color }} />
                          <span className="text-[11px] font-bold text-slate-200 flex-1">{cat.label}</span>
                          <span className="text-[10px] font-mono text-slate-600">{items.length}</span>
                        </button>
                        {open && items.map(d => <LibraryRow key={d.id} def={d} fav={favorites.has(d.id)} onToggleFav={() => toggleFav(d.id)} onAdd={() => addAtCenter(d.id)} />)}
                      </div>);
                  })}
                  {!filteredCatalog.length && <div className="p-4 text-xs text-slate-500 text-center">Aucun nœud pour « {search} ».</div>}
                </>
              ) : (
                <>
                  {(['option', 'subtask', 'aux', 'pipeline'] as BrickKind[]).map(kind => {
                    const items = filteredBricks.filter(b => b.kind === kind);
                    if (!items.length) return null;
                    const km = BRICK_KIND_META[kind];
                    return (
                      <div key={kind} className="px-2 pt-2">
                        <div className="flex items-center gap-1.5 px-1 pb-1 text-[10px] font-black uppercase tracking-wider" style={{ color: km.color }}>
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: km.color }} />
                          {km.label}
                          <span className="ml-auto font-mono text-slate-600">{items.length}</span>
                        </div>
                        {items.map(bd => (
                          <div
                            key={bd.id}
                            draggable
                            onDragStart={e => { e.dataTransfer.setData('brick-def', bd.id); e.dataTransfer.effectAllowed = 'copy'; }}
                            title={`${bd.acadRef} — ${bd.desc}`}
                            className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-800/80 border border-transparent hover:border-teal-500/35 cursor-grab active:cursor-grabbing"
                          >
                            <span className="font-mono text-[9.5px] font-black w-7 py-0.5 text-center rounded shrink-0" style={{ background: bd.color + '24', color: bd.color }}>[{bd.key}]</span>
                            <span className="flex-1 min-w-0 leading-tight">
                              <span className="block text-[11px] font-semibold text-slate-200 truncate">{bd.name}</span>
                              <span className="block text-[8.5px] font-mono text-slate-500 truncate">{bd.acadRef}</span>
                            </span>
                            <button
                              onClick={() => {
                                if (selectedId) attachBrickToNode(selectedId, bd.id);
                                else {
                                  const created = addNode('pipe.chain', 320, 160);
                                  attachBrickToNode(created.id, bd.id);
                                }
                              }}
                              title={selectedId ? 'Attacher au nœud sélectionné' : 'Créer un Pipeline avec cette brique'}
                              className="w-5 h-5 rounded bg-slate-800 border border-slate-700 text-slate-300 hover:bg-teal-400 hover:text-slate-950 flex items-center justify-center shrink-0"
                            >
                              <Plus size={10} />
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                  {!filteredBricks.length && <div className="p-4 text-xs text-slate-500 text-center">Aucune brique pour « {search} ».</div>}
                </>
              )}
            </div>
            <div className="p-2 border-t border-slate-800/80 text-[10px] text-slate-500 leading-relaxed">
              {libTab === 'bricks'
                ? <>Glissez une brique sur <span className="text-teal-300 font-semibold">n’importe quel nœud</span> (ou sur le fond pour créer un Pipeline AutoCAD).</>
                : <>Chaque nœud accepte des <span className="text-cyan-300 font-semibold">briques d’options AutoCAD</span> (PRÉ / OPT / POST) envoyées au vrai Bridge C#.</>}
            </div>
          </aside>
          <div
            className="kjl-splitter-x"
            onPointerDown={e => startPanelResize('left', e)}
            onDoubleClick={() => workspacePrefs.update({ leftWidth: DEFAULT_WORKSPACE_PREFS.leftWidth })}
            title="Glisser pour redimensionner · double-clic pour réinitialiser"
          />
          </>
        )}

        {/* center */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {mode === 'workflow' ? (
            <div ref={canvasRef} onPointerDown={onCanvasPointerDown} onContextMenu={onCanvasContextMenu} onWheel={onWheel}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                setBrickDropTarget(null);
                const w = toWorld(e.clientX, e.clientY);
                const defId = e.dataTransfer.getData('node-def');
                if (defId) { addNode(defId, workspacePrefs.snap(w.x - NODE_W / 2), workspacePrefs.snap(w.y - 20)); return; }
                const bId = e.dataTransfer.getData('brick-def');
                if (bId && brickDef(bId)) {
                  const created = addNode('pipe.chain', workspacePrefs.snap(w.x - NODE_W / 2), workspacePrefs.snap(w.y - 20));
                  attachBrickToNode(created.id, bId);
                }
              }}
              style={canvasStyle}
              className={`kjl-canvas kjl-canvas-${prefs.gridStyle} flex-1 relative overflow-hidden cursor-grab active:cursor-grabbing min-h-0`}>
              {/* world */}
              <div className="absolute inset-0 pointer-events-none z-[1]" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})`, transformOrigin: '0 0' }}>
                <svg className="absolute left-0 top-0 overflow-visible" width="6000" height="4000">
                  {edges.map(e => {
                    const fn = nodes.find(n => n.id === e.from), tn = nodes.find(n => n.id === e.to);
                    if (!fn || !tn) return null;
                    const fo = nodeDef(fn.defId).outs.findIndex(o => o.name === e.fromPort);
                    const ti = nodeDef(tn.defId).ins.findIndex(o => o.name === e.toPort);
                    const x1 = fn.x + NODE_W, y1 = fn.y + portY(Math.max(0, fo));
                    const x2 = tn.x, y2 = tn.y + portY(Math.max(0, ti));
                    const col = TYPE_COLORS[nodeDef(fn.defId).outs[Math.max(0, fo)]?.type || 'Any'];
                    const active = fn.state === 'success';
                    const isRun = fn.state === 'running' || tn.state === 'running';
                    const isEdgeSel = selectedEdgeId === e.id;
                    const isEdgeHov = hoveredEdgeId === e.id;
                    const showDel = isEdgeSel || isEdgeHov;
                    const geom = edgeRouter.route(prefs.edgeStyle, x1, y1, x2, y2);
                    return (
                      <g
                        key={e.id}
                        data-edge-hit="1"
                        onMouseEnter={() => setHoveredEdgeId(e.id)}
                        onMouseLeave={() => setHoveredEdgeId(h => h === e.id ? null : h)}
                        onPointerDown={ev => { ev.stopPropagation(); setSelectedEdgeId(e.id); setSelectedId(null); }}
                      >
                        <path d={geom.d} fill="none" stroke="transparent" strokeWidth={16} className="kjl-edge-hit" />
                        {(active || showDel || isRun) && (
                          <path d={geom.d} fill="none" stroke={col} strokeWidth={showDel ? 8 : 6} opacity={showDel ? 0.28 : 0.14} />
                        )}
                        <path
                          d={geom.d}
                          fill="none"
                          stroke={col}
                          strokeWidth={showDel ? 3 : active ? 2.6 : 2}
                          strokeLinecap="round"
                          opacity={showDel || active || isRun ? 0.96 : (isLight ? 0.72 : 0.52)}
                          className={isRun ? 'kjl-edge-running' : undefined}
                        />
                        {showDel && (
                          <g
                            data-edge-del="1"
                            style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                            onPointerDown={ev => { ev.stopPropagation(); disconnect(e.id); }}
                          >
                            <title>Couper cette connexion</title>
                            <circle cx={geom.midX} cy={geom.midY} r={10} fill="#f43f5e" stroke="var(--kjl-bg-surface)" strokeWidth={2} />
                            <path d={`M ${geom.midX - 3.2} ${geom.midY - 3.2} L ${geom.midX + 3.2} ${geom.midY + 3.2} M ${geom.midX + 3.2} ${geom.midY - 3.2} L ${geom.midX - 3.2} ${geom.midY + 3.2}`} stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" />
                          </g>
                        )}
                      </g>
                    );
                  })}
                  {wire && (() => {
                    const fn = nodes.find(n => n.id === wire.from); if (!fn) return null;
                    const fo = nodeDef(fn.defId).outs.findIndex(o => o.name === wire.fromPort);
                    const col = TYPE_COLORS[nodeDef(fn.defId).outs[Math.max(0, fo)]?.type || 'Any'];
                    const x1 = fn.x + NODE_W, y1 = fn.y + portY(Math.max(0, fo));
                    const geom = edgeRouter.route(prefs.edgeStyle, x1, y1, wire.x, wire.y);
                    return (
                      <g>
                        <path d={geom.d} fill="none" stroke={col} strokeWidth={6} opacity={0.22} />
                        <path d={geom.d} fill="none" stroke={col} strokeWidth={2.5} strokeLinecap="round" className="kjl-edge-running" opacity={0.96} />
                        <circle cx={wire.x} cy={wire.y} r={4.5} fill={col} />
                      </g>
                    );
                  })()}
                </svg>
                {nodes.map(n => {
                  const def = nodeDef(n.defId);
                  const Icon = catIcon(def.cat);
                  const isSel = n.id === selectedId;
                  const isWaiting = n.id === waitingNodeId;
                  const isDrag = n.id === draggingId;
                  const connectedIns = new Set(edges.filter(e => e.to === n.id).map(e => e.toPort));
                  const connectedOuts = new Set(edges.filter(e => e.from === n.id).map(e => e.fromPort));
                  const firstOut = Object.entries(n.outputs)[0];
                  const rows = Math.max(def.ins.length, def.outs.length, 1);
                  const nBricks = n.bricks || [];
                  const isDrop = brickDropTarget === n.id;
                  const traceMap = new Map((n.brickTraces || []).map(t => [t.id, t]));
                  const stateCls = isDrop ? 'is-drop' : isWaiting ? 'is-waiting' : n.state === 'running' ? 'is-running' : n.state === 'error' ? 'is-error' : isSel ? 'is-selected' : '';
                  return (
                    <div key={n.id} data-node="1" data-nodeid={n.id}
                      onPointerDown={e => startNodeDrag(e, n)}
                      onDoubleClick={() => void executeGraph('selected', n.id)}
                      onDragOver={e => { if (e.dataTransfer.types.includes('brick-def')) { e.preventDefault(); e.stopPropagation(); if (brickDropTarget !== n.id) setBrickDropTarget(n.id); } }}
                      onDragLeave={() => { if (brickDropTarget === n.id) setBrickDropTarget(null); }}
                      onDrop={e => {
                        const bId = e.dataTransfer.getData('brick-def');
                        if (bId) { e.preventDefault(); e.stopPropagation(); setBrickDropTarget(null); attachBrickToNode(n.id, bId); }
                      }}
                      className={`kjl-node absolute pointer-events-auto ${stateCls} ${isDrag ? 'is-dragging' : ''}`}
                      style={{ left: n.x, top: n.y, width: NODE_W }}>
                      {/* Floating quick actions on hover/select */}
                      <div data-nodrag="1" className="kjl-node-actions kjl-glass-strong absolute -top-7 right-0 flex items-center gap-0.5 px-1 py-0.5 rounded-lg border border-slate-700/80">
                        <button onClick={() => void executeGraph('selected', n.id)} title="Exécuter ce nœud" className="p-1 rounded hover:bg-emerald-500/20 text-emerald-300"><Play size={10} /></button>
                        <button onClick={() => { setSelectedId(n.id); setPipelineNodeId(n.id); }} title="Éditeur de pipeline" className="p-1 rounded hover:bg-cyan-500/20 text-cyan-300"><Workflow size={10} /></button>
                        <button onClick={() => duplicateNode(n)} title="Dupliquer (Ctrl+D)" className="p-1 rounded hover:bg-slate-800 text-slate-300"><Copy size={10} /></button>
                        <button onClick={() => deleteNode(n.id)} title="Supprimer (Suppr)" className="p-1 rounded hover:bg-rose-500/20 text-rose-300"><Trash2 size={10} /></button>
                      </div>
                      <div className="h-[35px] rounded-t-[11px] flex items-center gap-1.5 px-2 cursor-grab active:cursor-grabbing border-b border-black/40 relative overflow-hidden" style={{ background: `linear-gradient(90deg, ${catColor(def.cat)}${isLight ? '28' : '38'}, var(--kjl-bg-surface) 74%)` }}>
                        <span className="absolute left-0 top-0 bottom-0 w-[2.5px]" style={{ background: catColor(def.cat) }} />
                        <span className="w-5 h-5 rounded-md flex items-center justify-center shrink-0" style={{ background: catColor(def.cat) + '2c', color: catColor(def.cat) }}><Icon size={12} /></span>
                        <div className="flex-1 min-w-0 leading-tight">
                          <div className="text-[10.5px] font-bold text-slate-100 truncate">{def.name}</div>
                          <div className="text-[8px] font-mono text-slate-500 truncate">{getAcadCommandName(def)} · {def.code}</div>
                        </div>
                        <span className={`text-[7.5px] font-black px-1 py-0.5 rounded shrink-0 ${n.execSource?.startsWith('live') ? 'bg-emerald-500/25 text-emerald-200' : 'bg-black/40 text-slate-400'}`}>
                          {n.execSource?.startsWith('live') ? 'LIVE' : def.engine}
                        </span>
                        {n.state === 'running' ? <Loader2 size={12} className="text-cyan-300 animate-spin shrink-0" /> : <span className={`w-2 h-2 rounded-full shrink-0 ${isWaiting ? 'pulse-dot' : ''}`} style={{ background: isWaiting ? '#fbbf24' : stateDot(n.state) }} title={isWaiting ? 'En attente de confirmation' : n.state} />}
                      </div>
                      <div className="rounded-b-[11px] px-1.5 pt-1.5 pb-1.5 text-slate-300">
                        {Array.from({ length: rows }).map((_, i) => (
                          <div key={i} className="flex items-center justify-between h-5 relative">
                            <span className="flex items-center gap-1 min-w-0">
                              {def.ins[i] ? <>
                                <button data-port="in" data-inport="1" data-node={n.id} data-toport={def.ins[i].name}
                                  className="kjl-port -ml-[13px]"
                                  style={{ color: TYPE_COLORS[def.ins[i].type], borderColor: TYPE_COLORS[def.ins[i].type], background: connectedIns.has(def.ins[i].name) ? TYPE_COLORS[def.ins[i].type] : 'var(--kjl-bg-chrome)' }}
                                  title={`${def.ins[i].name} : ${def.ins[i].type}${def.ins[i].def !== undefined ? ' = ' + def.ins[i].def : ''}`} />
                                <span className="text-[9.5px] truncate">{def.ins[i].name}</span>
                                <span className="text-[7.5px] font-mono shrink-0" style={{ color: TYPE_COLORS[def.ins[i].type] }}>{def.ins[i].type}</span>
                              </> : <span />}
                            </span>
                            <span className="flex items-center gap-1 min-w-0">
                              {def.outs[i] ? <>
                                <span className="text-[7.5px] font-mono shrink-0" style={{ color: TYPE_COLORS[def.outs[i].type] }}>{def.outs[i].type}</span>
                                <span className="text-[9.5px] truncate">{def.outs[i].name}</span>
                                <button data-port="out" onPointerDown={e => startWire(e, n.id, def.outs[i].name, i)}
                                  className="kjl-port -mr-[13px]"
                                  style={{ color: TYPE_COLORS[def.outs[i].type], borderColor: TYPE_COLORS[def.outs[i].type], background: connectedOuts.has(def.outs[i].name) ? TYPE_COLORS[def.outs[i].type] : 'var(--kjl-bg-chrome)' }}
                                  title={`Glisser pour connecter · ${def.outs[i].name} : ${def.outs[i].type}`} />
                              </> : <span />}
                            </span>
                          </div>))}
                        {(def.params || []).some(p => p.type !== 'textarea') && (
                          <div className="flex flex-wrap gap-1 pt-1 px-0.5">
                            {(def.params || []).filter(p => p.type !== 'textarea').slice(0, 3).map(p => (
                              <span key={p.key} className="text-[8.5px] font-mono px-1.5 py-0.5 rounded bg-slate-800/90 text-amber-200/90 border border-slate-700/50 truncate max-w-[106px]">{p.label.replace(' =', '')}={String(n.params[p.key] ?? p.def)}</span>))}
                          </div>)}
                        {/* Pile de briques / options AutoCAD */}
                        <div data-nodrag="1" className="mt-1.5 pt-1 border-t border-slate-800/80 space-y-0.5">
                          <div className="flex items-center justify-between px-0.5">
                            <button
                              onClick={() => setNodes(ns => ns.map(x => x.id === n.id ? { ...x, bricksCollapsed: !x.bricksCollapsed } : x))}
                              className="inline-flex items-center gap-1 text-[8px] font-mono font-bold uppercase tracking-wide text-slate-400 hover:text-teal-200"
                            >
                              <Blocks size={8.5} className="text-teal-300" />
                              {nBricks.length ? `${nBricks.filter(b => b.enabled).length}/${nBricks.length} brique${nBricks.length > 1 ? 's' : ''}` : 'Options'}
                              {nBricks.length > 0 && (n.bricksCollapsed ? <ChevronRight size={8.5} /> : <ChevronDown size={8.5} />)}
                            </button>
                            <div className="flex items-center gap-1">
                              {nBricks.length > 0 && (
                                <button onClick={() => { setSelectedId(n.id); setPipelineNodeId(n.id); }} className="text-[7.5px] font-mono text-slate-500 hover:text-cyan-300" title="Ouvrir le pipeline">
                                  flux
                                </button>
                              )}
                              <button
                                onClick={() => { setSelectedId(n.id); setInspTab('bricks'); }}
                                className="text-[8px] font-bold px-1 rounded bg-teal-500/12 hover:bg-teal-500/25 text-teal-300 border border-teal-500/25"
                                title="Ajouter une brique d’option ou sous-tâche AutoCAD"
                              >
                                + Brique
                              </button>
                            </div>
                          </div>
                          {!n.bricksCollapsed && nBricks.slice(0, 4).map(b => {
                            const bd = brickDef(b.brickId);
                            if (!bd) return null;
                            const tr = traceMap.get(b.id);
                            return (
                              <div
                                key={b.id}
                                onClick={() => toggleNodeBrick(n.id, b.id)}
                                title={`${bd.acadRef} — ${bd.summary(b.params)} (cliquer pour activer/désactiver)`}
                                className={`flex items-center gap-1 px-1 py-[2px] rounded bg-[#08101e] border text-[8.5px] cursor-pointer ${!b.enabled ? 'opacity-40 border-slate-800/60 line-through' : tr?.status === 'error' ? 'border-rose-500/50' : 'border-slate-800 hover:border-teal-500/35'}`}
                              >
                                <span className="font-mono font-black text-[7.5px] px-1 rounded shrink-0" style={{ background: bd.color + '24', color: bd.color }}>[{bd.key}]</span>
                                <span className="truncate text-slate-200 flex-1">{bd.name}</span>
                                <span className="font-mono text-[7.5px] text-slate-400 truncate max-w-[66px]">
                                  {tr && (tr.inCount || tr.outCount) ? `${tr.inCount}→${tr.outCount}` : bd.summary(b.params)}
                                </span>
                                {tr && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: tr.status === 'ok' ? '#34d399' : tr.status === 'warn' ? '#fbbf24' : tr.status === 'error' ? '#f87171' : '#64748b' }} />}
                              </div>
                            );
                          })}
                          {!n.bricksCollapsed && nBricks.length > 4 && (
                            <button onClick={() => { setSelectedId(n.id); setPipelineNodeId(n.id); }} className="w-full text-center text-[8px] font-mono text-teal-300/80 hover:text-teal-200">
                              +{nBricks.length - 4} autre(s) étape(s)…
                            </button>
                          )}
                        </div>
                        <div className={`mt-1.5 px-1.5 py-1 rounded bg-black/40 border-t border-slate-800 font-mono text-[8.5px] truncate ${n.state === 'error' ? 'text-rose-300' : 'text-cyan-200/85'}`} title={n.state === 'error' ? n.error : firstOut ? fmtVal(firstOut[1]) : undefined}>
                          {isWaiting ? '⏳ en attente de confirmation…'
                            : n.state === 'error' ? '✗ ' + (n.error || 'erreur')
                            : n.state === 'running' ? '◌ exécution via ' + def.engine + '…'
                            : firstOut ? `${firstOut[0]} = ${fmtVal(firstOut[1])}`
                            : def.destructive ? '⚠ destructif — confirmation requise'
                            : 'En attente d’exécution'}
                          {n.ms != null && n.state === 'success' ? <span className="text-slate-500"> · {n.ms} ms</span> : null}
                        </div>
                      </div>
                    </div>);
                })}
              </div>

              {/* overlays */}
              {prefs.showCanvasHint && (
                <div data-overlay="1" className="kjl-glass hidden 2xl:flex absolute top-3 left-3 z-10 rounded-xl border border-slate-700/60 px-2.5 py-1.5 text-[10.5px] text-slate-400 items-center gap-2 max-w-[360px]">
                  <span className="truncate">
                    <strong className="text-slate-200">Clic droit</strong> menu · <span className="text-cyan-300 font-semibold">pastille → pastille</span> relier · <span className="font-mono text-slate-300">Alt</span> libre · <span className="font-mono text-slate-300">F</span> ajuster
                  </span>
                  <button
                    onClick={() => workspacePrefs.update({ showCanvasHint: false })}
                    className="p-0.5 rounded text-slate-500 hover:text-slate-100 shrink-0"
                    title="Masquer l’astuce"
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              {nodes.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none p-4">
                  <div data-overlay="1" className="kjl-glass-strong pointer-events-auto rounded-2xl border border-slate-700/70 px-7 py-6 text-center max-w-sm space-y-3 slide-up">
                    <div className="w-12 h-12 mx-auto rounded-2xl bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 flex items-center justify-center">
                      <Workflow size={24} />
                    </div>
                    <div>
                      <div className="font-display font-bold text-base text-slate-50">Votre canvas est prêt</div>
                      <div className="text-xs text-slate-400 mt-1 leading-relaxed">Décrivez un workflow en français, chargez un modèle ou faites un clic droit pour poser un nœud.</div>
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button onClick={() => setShowNlp(true)} className="kjl-btn kjl-btn-primary"><Sparkles size={13} /> Assistant NLP</button>
                      <button onClick={() => setShowTemplates(true)} className="kjl-btn kjl-btn-ghost"><FolderKanban size={13} /> Templates</button>
                    </div>
                  </div>
                </div>)}
              {showCad && (
                <div data-overlay="1" onPointerDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}
                  className={`kjl-glass-strong absolute left-3 bottom-3 z-10 max-w-[calc(100%-24px)] rounded-2xl overflow-hidden border border-slate-700/70 transition-all duration-200 ${cadExpanded ? 'w-[460px]' : 'w-[300px] lg:w-[324px]'}`}>
                  <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-slate-800">
                    <FileText size={13} className="text-cyan-300 shrink-0" />
                    <div className="flex-1 min-w-0 leading-tight">
                      <div className="text-[10.5px] font-bold font-mono text-slate-100 truncate">{activeDoc.name}</div>
                      <div className="text-[9px] text-slate-500 truncate tabular-nums">{activeDoc.units} · {activeDoc.isLive ? 'DWG RÉEL' : 'démo locale'} · {entities.length} ent.</div>
                    </div>
                    <span className={`text-[8.5px] font-black px-1.5 py-0.5 rounded-full tabular-nums ${highlighted.size ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/35' : 'bg-slate-800 text-slate-400'}`}>{highlighted.size ? `${highlighted.size} sel.` : 'DWG'}</span>
                    <button onClick={() => setCadExpanded(v => !v)} className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100" title={cadExpanded ? 'Réduire' : 'Agrandir'}>
                      {cadExpanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                    </button>
                    <button onClick={() => setShowCad(false)} className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100" title="Masquer l’aperçu">
                      <X size={11} />
                    </button>
                  </div>
                  <CadPreview entities={entities} highlighted={highlighted} isLight={isLight} tall={cadExpanded} />
                  <div className="flex items-center gap-2 px-2.5 py-1 border-t border-slate-800 text-[9px] text-slate-500">
                    <GitBranch size={10} className="text-slate-500 shrink-0" />
                    <span className="truncate">Surbrillance temps réel des sélections DWG.</span>
                    {highlighted.size > 0 && <button onClick={() => setHighlighted(new Set())} className="ml-auto shrink-0 text-cyan-300 font-bold hover:text-cyan-200">Effacer</button>}
                  </div>
                </div>)}
              <SmartCanvasDock
                zoom={view.k}
                showCad={showCad}
                onZoomIn={() => setView(v => ({ ...v, k: Math.min(2.2, v.k * 1.18) }))}
                onZoomOut={() => setView(v => ({ ...v, k: Math.max(0.22, v.k * 0.85) }))}
                onResetZoom={() => setView(v => ({ ...v, k: 1 }))}
                onFitView={fitView}
                onAutoLayout={autoLayout}
                onToggleCad={() => setShowCad(s => !s)}
                onOpenNlp={() => setShowNlp(true)}
              />
              {prefs.showMinimap && (
                <InteractiveMinimap
                  nodes={nodes}
                  edges={edges}
                  nodeWidth={NODE_W}
                  nodeHeight={nodeHeight}
                  view={view}
                  viewportSize={canvasSize}
                  onCenterWorld={centerWorld}
                />
              )}
              {ctxMenu && (
                <CanvasContextMenu
                  menu={ctxMenu}
                  nodeLabel={ctxMenu.nodeId ? nodeDef(nodes.find(n => n.id === ctxMenu.nodeId)?.defId || 'doc.active')?.name : undefined}
                  onClose={() => setCtxMenu(null)}
                  onAddNode={(defId, wx, wy) => addNode(defId, workspacePrefs.snap(wx - NODE_W / 2), workspacePrefs.snap(wy - 20))}
                  onOpenNlp={() => setShowNlp(true)}
                  onAutoLayout={autoLayout}
                  onFitView={fitView}
                  onRunNode={id => void executeGraph('selected', id)}
                  onOpenPipeline={id => { setSelectedId(id); setPipelineNodeId(id); }}
                  onOpenBricks={id => { setSelectedId(id); setInspTab('bricks'); workspacePrefs.update({ rightCollapsed: false }); }}
                  onDuplicateNode={id => { const t = nodes.find(n => n.id === id); if (t) duplicateNode(t); }}
                  onDisconnectNode={disconnectNode}
                  onDeleteNode={deleteNode}
                  onClearAll={() => void clearCanvas()}
                />
              )}
            </div>
          ) : mode === 'bridge' ? null
            : mode === 'selection' ? <SelectionStudio entities={entities} log={log} onApply={(h, m) => { setHighlighted(new Set(h)); setMode('workflow'); log(m, 'success'); }} />
            : mode === 'layers' ? <LayerStudio layers={layers} setLayers={setLayers} entities={entities} log={log} />
            : mode === 'blocks' ? <BlockStudio entities={entities} log={log} />
            : mode === 'geometry' ? <GeometryStudio entities={entities} log={log} />
            : mode === 'python' ? <PythonStudio entities={entities} settings={bridgeSettings} log={log} />
            : mode === 'excel' ? <ExcelStudio entities={entities} settings={bridgeSettings} log={log} />
            : mode === 'qaqc' ? <QaStudio entities={entities} setEntities={setEntities} log={log} />
            : mode === 'batch' ? <BatchStudio log={log} />
            : <ArchStudio log={log} />}

          {(bridgeMounted || mode === 'bridge') && (
            <div className={mode === 'bridge' ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}>
              <BridgeStudio
                settings={bridgeSettings}
                setSettings={setBridgeSettings}
                connected={connected}
                setConnected={setConnected}
                entities={entities}
                layers={layers}
                onHighlightInWorkflow={(h, m) => { setHighlighted(new Set(h)); setMode('workflow'); log(m, 'success'); }}
                onSyncLiveDwg={applyLiveDwgSnapshot}
                onStatusChange={setBridgeSummary}
                log={log}
              />
            </div>
          )}

          {/* ---------- BOTTOM PANEL ---------- */}
          {isBottomOpen && (
            <div
              className="kjl-splitter-y"
              onPointerDown={e => startPanelResize('bottom', e)}
              onDoubleClick={() => workspacePrefs.update({ bottomHeight: DEFAULT_WORKSPACE_PREFS.bottomHeight })}
              title="Glisser pour redimensionner la console · double-clic pour réinitialiser"
            />
          )}
          <div style={isBottomOpen ? { height: prefs.bottomHeight } : undefined} className={`shrink-0 bg-[#090f1c] flex flex-col ${isBottomOpen ? '' : 'h-9 border-t border-slate-800'}`}>
            <div className="flex items-center gap-1 px-2 h-9 shrink-0 overflow-x-auto">
              {([['console', Terminal, 'Console'], ['history', History, 'Historique'], ['results', CheckCircle2, 'Résultats'], ['stats', BarChart3, 'Statistiques']] as const).map(([k, Icon, l]) => (
                <button key={k} onClick={() => { setBottomTab(k); setIsBottomOpen(true); }} className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${bottomTab === k && isBottomOpen ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30' : 'text-slate-400 hover:bg-slate-800/80 border border-transparent'}`}>
                  <Icon size={12} />{l}
                  {k === 'results' && successCount > 0 ? <span className="text-[9px] bg-cyan-500 text-slate-950 rounded-full px-1.5 font-black tabular-nums">{successCount}</span> : null}
                  {k === 'console' && errorLogCount > 0 ? <span className="text-[9px] bg-rose-500 text-white rounded-full px-1.5 font-black tabular-nums">{errorLogCount}</span> : null}
                </button>))}
              <div className="flex-1 min-w-2" />
              {bottomTab === 'console' && isBottomOpen && (
                <div className="hidden md:flex items-center gap-1 text-[10px]">
                  {([
                    ['all', `Tout (${logs.length})`],
                    ['node', 'Nœuds'],
                    ['success', 'Succès'],
                    ['warn', warnLogCount ? `Avert. (${warnLogCount})` : 'Avert.'],
                    ['error', errorLogCount ? `Erreurs (${errorLogCount})` : 'Erreurs'],
                  ] as const).map(([fk, fl]) => (
                    <button
                      key={fk}
                      onClick={() => setLogFilter(fk)}
                      className={`px-2 py-0.5 rounded-md font-semibold transition-colors tabular-nums ${logFilter === fk ? 'bg-slate-800 text-slate-100 border border-slate-700' : 'text-slate-500 hover:text-slate-300 border border-transparent'}`}
                    >
                      {fl}
                    </button>
                  ))}
                  <button onClick={() => setLogs([])} className="ml-1 px-2 py-0.5 rounded-md text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 font-semibold transition-colors">
                    Vider
                  </button>
                </div>
              )}
              <button onClick={() => setIsBottomOpen(o => !o)} className="kjl-btn-icon !w-7 !h-7 shrink-0">{isBottomOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} className="-rotate-90" />}</button>
            </div>
            {isBottomOpen && (
              <div className="flex-1 min-h-0 overflow-hidden">
                {bottomTab === 'console' && (
                  <div ref={logRef} className="h-full overflow-y-auto px-3 pb-2 font-mono text-[11px] leading-[1.6] select-text">
                    {visibleLogs.length === 0 ? (
                      <div className="text-xs text-slate-500 py-4 text-center font-sans">Aucune entrée pour ce filtre.</div>
                    ) : visibleLogs.map(l => (
                      <div key={l.id} className="flex gap-2">
                        <span className="text-slate-600 shrink-0 tabular-nums">{l.time}</span>
                        <span className={l.kind === 'error' ? 'text-rose-300' : l.kind === 'warn' ? 'text-amber-300' : l.kind === 'success' ? 'text-emerald-300' : l.kind === 'node' ? 'text-cyan-200' : 'text-slate-400'}>{l.msg}</span>
                      </div>))}
                  </div>)}
                {bottomTab === 'history' && (
                  <div className="h-full overflow-y-auto px-3 pb-2">
                    {executions.length === 0 ? <div className="text-xs text-slate-500 py-4 text-center">Aucune exécution pour le moment — cliquez sur <span className="text-cyan-300 font-bold">Exécuter</span>.</div>
                      : executions.map(ex => (
                        <div key={ex.id} className="flex items-center gap-3 py-1.5 border-b border-slate-800/60 text-xs">
                          <Clock size={12} className="text-slate-500" /><span className="font-mono text-slate-400">{ex.time}</span>
                          <span className="font-semibold text-slate-200">{ex.mode}</span>
                          <span className="text-emerald-300">✓ {ex.ok}</span><span className="text-rose-300">✗ {ex.fail}</span>
                          <span className="font-mono text-slate-500 ml-auto">{(ex.ms / 1000).toFixed(1)} s</span>
                        </div>))}
                  </div>)}
                {bottomTab === 'results' && (
                  <div className="h-full overflow-y-auto px-3 pb-2 grid sm:grid-cols-2 xl:grid-cols-3 gap-2 content-start">
                    {nodes.filter(n => Object.keys(n.outputs).length).length === 0 ? <div className="text-xs text-slate-500 py-4 col-span-full text-center">Aucun résultat — exécutez le graphe pour voir les sorties persistantes des nœuds.</div>
                      : nodes.filter(n => Object.keys(n.outputs).length).map(n => (
                        <div key={n.id} className="rounded-lg border border-slate-800 bg-[#0d1526] px-2.5 py-2 cursor-pointer hover:border-cyan-500/40" onClick={() => { setSelectedId(n.id); setMode('workflow'); }}>
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-200"><span className="w-2 h-2 rounded-full" style={{ background: stateDot(n.state) }} />{nodeDef(n.defId).code}<span className="ml-auto font-mono font-normal text-slate-500">{n.ms ?? '—'} ms</span></div>
                          {Object.entries(n.outputs).slice(0, 2).map(([k, v]) => <div key={k} className="font-mono text-[10px] text-cyan-200/85 truncate mt-0.5">{k} = {fmtVal(v)}</div>)}
                        </div>))}
                  </div>)}
                {bottomTab === 'stats' && (
                  <div className="h-full overflow-y-auto px-3 pb-2 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 content-start">
                    {([
                      { label: 'Nœuds', value: nodes.length, Icon: Workflow },
                      { label: 'Connexions typées', value: edges.length, Icon: GitBranch },
                      { label: 'Taux de succès', value: nodes.length ? `${Math.round(successCount / Math.max(1, nodes.filter(n => n.state !== 'idle').length) * 100)}%` : '—', Icon: CheckCircle2 },
                      { label: 'Entités sélectionnées', value: highlighted.size, Icon: Crosshair },
                      { label: 'Anomalies QA/QC', value: qaTotal, Icon: ShieldCheck },
                      { label: 'Lignes Excel', value: excelRows.length || entities.length, Icon: FileSpreadsheet },
                    ] as { label: string; value: React.ReactNode; Icon: typeof File }[]).map(s => {
                      const I = s.Icon;
                      return <div key={s.label} className="rounded-lg border border-slate-800 bg-[#0d1526] px-3 py-2.5"><div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-slate-500 font-bold"><I size={12} className="text-cyan-300" />{s.label}</div><div className="text-xl font-black text-slate-100 mt-0.5">{s.value}</div></div>;
                    })}
                  </div>)}
              </div>)}
          </div>
        </main>

        {/* inspector */}
        {mode === 'workflow' && !prefs.rightCollapsed && (
          <>
          <div
            className="kjl-splitter-x"
            onPointerDown={e => startPanelResize('right', e)}
            onDoubleClick={() => workspacePrefs.update({ rightWidth: DEFAULT_WORKSPACE_PREFS.rightWidth })}
            title="Glisser pour redimensionner l’inspecteur · double-clic pour réinitialiser"
          />
          <aside style={{ width: prefs.rightWidth }} className="shrink-0 bg-[#0a101d] flex flex-col min-h-0 z-10">
            {selected && selDef ? (
              <>
                <div className="px-3 py-2.5 border-b border-slate-800/80" style={{ background: `linear-gradient(135deg, ${catColor(selDef.cat)}22, transparent)` }}>
                  <div className="flex items-start gap-2">
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: catColor(selDef.cat) + '2e', color: catColor(selDef.cat) }}>{(() => { const I = catIcon(selDef.cat); return <I size={16} />; })()}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-[13px] text-slate-50 leading-tight">{selDef.name}</div>
                      <div className="text-[10px] font-mono text-slate-500">{selDef.code} · {catLabel(selDef.cat)} · moteur {selDef.engine}</div>
                    </div>
                    <button onClick={() => duplicateNode(selected)} title="Dupliquer" className="p-1.5 rounded hover:bg-slate-800 text-slate-400"><Copy size={13} /></button>
                    <button onClick={() => deleteNode(selected.id)} title="Supprimer (Suppr)" className="p-1.5 rounded hover:bg-rose-500/20 text-rose-300"><Trash2 size={13} /></button>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed mt-2">{selDef.desc}</p>
                  <div className="flex items-center gap-2 mt-2">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: stateDot(selected.state) + '22', color: stateDot(selected.state) }}><span className="w-1.5 h-1.5 rounded-full" style={{ background: stateDot(selected.state) }} />{selected.state}</span>
                    {selected.ms != null && <span className="text-[10px] font-mono text-slate-500">{selected.ms} ms</span>}
                    {selDef.destructive && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300">DESTRUCTIF</span>}
                    <button onClick={() => void executeGraph('selected', selected.id)} className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 border border-cyan-500/35"><Play size={11} />Exécuter ce nœud</button>
                  </div>
                  {selected.state === 'error' && <div className="mt-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1.5 break-words">{selected.error}</div>}
                  <div className="grid grid-cols-3 gap-1 mt-2.5 p-0.5 rounded-lg bg-[#070d19] border border-slate-800 text-[10px] font-bold">
                    <button onClick={() => setInspTab('bricks')} className={`py-1 rounded-md inline-flex items-center justify-center gap-1 ${inspTab === 'bricks' ? 'bg-teal-500/20 text-teal-200 border border-teal-500/35' : 'text-slate-400 hover:text-slate-200'}`}>
                      <Blocks size={10} /> Briques ({selected.bricks?.length || 0})
                    </button>
                    <button onClick={() => setInspTab('params')} className={`py-1 rounded-md ${inspTab === 'params' ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/35' : 'text-slate-400 hover:text-slate-200'}`}>
                      Paramètres
                    </button>
                    <button onClick={() => setInspTab('io')} className={`py-1 rounded-md ${inspTab === 'io' ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/35' : 'text-slate-400 hover:text-slate-200'}`}>
                      Ports &amp; I/O
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-3 space-y-4">
                  {inspTab === 'bricks' && (
                    <BrickInspector
                      def={selDef}
                      bricks={selected.bricks || []}
                      traces={selected.brickTraces}
                      onChange={next => updateBricks(selected.id, next)}
                      onOpenModal={() => setPipelineNodeId(selected.id)}
                      onCopy={(txt, lbl) => { navigator.clipboard?.writeText(txt).catch(() => {}); log(`Copié : ${lbl}`, 'success'); }}
                    />
                  )}
                  {inspTab === 'params' && (<>
                  {(selDef.params || []).length === 0 && !selDef.ins.some(p => p.def !== undefined) && (
                    <div className="text-[11px] text-slate-500 text-center py-6">Aucun paramètre direct sur ce nœud. Utilisez l’onglet <button onClick={() => setInspTab('bricks')} className="text-teal-300 underline font-bold">Briques</button> pour ajouter des options AutoCAD.</div>
                  )}
                  {(selDef.params || []).length > 0 && (
                    <section>
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Paramètres</div>
                      <div className="space-y-2">
                        {selDef.params!.map(p => (
                          <label key={p.key} className="block">
                            <span className="text-[11px] text-slate-400 font-semibold">{p.label}</span>
                            {p.type === 'select' ? <select className={inpCls + ' mt-1'} value={String(selected.params[p.key] ?? p.def)} onChange={e => updateParam(selected.id, p.key, e.target.value)}>{(p.options || []).map(o => <option key={o} value={o}>{o}</option>)}</select>
                              : p.type === 'number' ? <input type="number" className={inpCls + ' mt-1 font-mono'} value={String(selected.params[p.key] ?? p.def)} onChange={e => updateParam(selected.id, p.key, e.target.value === '' ? '' : Number(e.target.value))} />
                              : p.type === 'bool' ? <input type="checkbox" checked={Boolean(selected.params[p.key] ?? p.def)} onChange={e => updateParam(selected.id, p.key, e.target.checked)} className="mt-1 accent-cyan-400 w-4 h-4 block" />
                              : p.type === 'textarea' ? <>
                                <textarea rows={4} spellCheck={false} className={inpCls + ' mt-1 font-mono text-[11px] leading-relaxed'} value={String(selected.params[p.key] ?? p.def)} onChange={e => updateParam(selected.id, p.key, e.target.value)} />
                                <button onClick={() => setMode('python')} className="text-[10.5px] text-cyan-300 font-bold mt-1 inline-flex items-center gap-1"><Code size={11} />Ouvrir le Python Studio complet</button>
                              </>
                              : <input className={inpCls + ' mt-1 font-mono'} value={String(selected.params[p.key] ?? p.def)} onChange={e => updateParam(selected.id, p.key, e.target.value)} placeholder="(vide = critère ignoré)" />}
                          </label>))}
                      </div>
                    </section>)}
                  {selDef.ins.some(p => p.def !== undefined) && (
                    <section>
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Valeurs par défaut des entrées <span className="normal-case font-semibold text-slate-600">(si non connectées)</span></div>
                      <div className="space-y-1.5">
                        {selDef.ins.filter(p => p.def !== undefined).map(p => {
                          const key = 'in:' + p.name; const isConn = inboundEdges.some(e => e.toPort === p.name);
                          return <div key={p.name} className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: TYPE_COLORS[p.type] }} />
                            <span className="text-[11px] text-slate-300 w-20 shrink-0 truncate">{p.name}</span>
                            <input disabled={isConn} className={inpCls + ' font-mono !py-1 disabled:opacity-40'} value={String(selected.params[key] ?? p.def)} onChange={e => updateParam(selected.id, key, typeof p.def === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />
                            {isConn && <span className="text-[9px] text-cyan-300 font-bold shrink-0">connecté</span>}
                          </div>;
                        })}
                      </div>
                    </section>)}
                  </>)}
                  {inspTab === 'io' && (<>
                  <section>
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Ports</div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-slate-800 bg-[#0d1526] p-2">
                        <div className="text-[10px] font-bold text-slate-400 pb-1">ENTRÉES</div>
                        {selDef.ins.map(p => <div key={p.name} className="flex items-center gap-1.5 py-0.5 text-[10.5px]"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: TYPE_COLORS[p.type] }} /><span className="font-mono text-slate-200">{p.name}</span><span className="text-slate-600 font-mono text-[9px]">{p.type}</span></div>)}
                        {!selDef.ins.length && <div className="text-[10.5px] text-slate-600">— source —</div>}
                      </div>
                      <div className="rounded-lg border border-slate-800 bg-[#0d1526] p-2">
                        <div className="text-[10px] font-bold text-slate-400 pb-1">SORTIES</div>
                        {selDef.outs.map(p => <div key={p.name} className="flex items-center gap-1.5 py-0.5 text-[10.5px]"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: TYPE_COLORS[p.type] }} /><span className="font-mono text-slate-200">{p.name}</span><span className="text-slate-600 font-mono text-[9px]">{p.type}</span></div>)}
                      </div>
                    </div>
                  </section>
                  {(inboundEdges.length > 0 || outboundEdges.length > 0) && (
                    <section>
                      <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Connexions</div>
                      {inboundEdges.map(e => { const src = nodes.find(n => n.id === e.from); const srcDef = src ? nodeDef(src.defId) : null; return <div key={e.id} className="flex items-center gap-1.5 text-[10.5px] py-0.5"><span className="w-2 h-2 rounded-full" style={{ background: TYPE_COLORS[srcDef?.outs.find(o => o.name === e.fromPort)?.type || 'Any'] }} /><span className="font-mono text-slate-300 truncate">{srcDef ? srcDef.code : '?'}.{e.fromPort} → {e.toPort}</span><button onClick={() => disconnect(e.id)} className="ml-auto text-rose-300 hover:text-rose-200 shrink-0"><X size={12} /></button></div>; })}
                      {outboundEdges.map(e => { const dst = nodes.find(n => n.id === e.to); return <div key={e.id} className="flex items-center gap-1.5 text-[10.5px] py-0.5"><span className="font-mono text-slate-400 truncate">{e.fromPort} → {dst ? nodeDef(dst.defId).code : '?'}.{e.toPort}</span><button onClick={() => disconnect(e.id)} className="ml-auto text-rose-300 hover:text-rose-200 shrink-0"><X size={12} /></button></div>; })}
                    </section>)}
                  <section>
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Entrées reçues <span className="normal-case font-semibold text-slate-600">(dernière exécution)</span></div>
                    {Object.keys(selected.inputs).length ? Object.entries(selected.inputs).map(([k, v]) => <div key={k} className="font-mono text-[10.5px] py-0.5 flex gap-2"><span className="text-slate-500 w-24 shrink-0 truncate">{k}</span><span className="text-slate-200 truncate" title={fmtVal(v)}>{fmtVal(v)}</span></div>) : <div className="text-[11px] text-slate-600">— aucune valeur résolue —</div>}
                  </section>
                  <section>
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Sorties</div>
                    {Object.keys(selected.outputs).length ? Object.entries(selected.outputs).map(([k, v]) => <div key={k} className="font-mono text-[10.5px] py-0.5 flex gap-2"><span className="text-cyan-300 w-24 shrink-0 truncate">{k}</span><span className="text-slate-200 truncate" title={fmtVal(v)}>{fmtVal(v)}</span></div>) : <div className="text-[11px] text-slate-600">— pas encore exécuté —</div>}
                  </section>
                  <section className="rounded-lg border border-slate-800 bg-[#0d1526] p-2.5 text-[10.5px] text-slate-500 leading-relaxed">
                    <span className="text-slate-300 font-bold inline-flex items-center gap-1"><Info size={11} />Contrat du nœud</span><br />
                    Exécuteur : <span className="font-mono text-slate-300">{selDef.engine}</span> · source : <span className="font-mono text-cyan-300">{selected.execSource || '—'}</span> · DTO sérialisables uniquement (Handles hex).
                  </section>
                  </>)}
                </div>
              </>
            ) : (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <div>
                  <div className="flex items-center gap-2"><Workflow size={15} className="text-cyan-300" /><span className="font-bold text-sm text-slate-100">Inspecteur de workflow</span></div>
                  <p className="text-[11px] text-slate-500 leading-relaxed mt-1">Sélectionnez un nœud du canvas pour éditer ses paramètres, ses valeurs par défaut (les « sliders » Dynamo) et ses connexions.</p>
                </div>
                <section className="rounded-lg border border-slate-800 bg-[#0d1526] p-3 space-y-2 text-[11.5px]">
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Document AutoCAD actif</div>
                  <div className="font-mono text-slate-100 font-bold flex items-center gap-1.5">
                    <span className="truncate">{activeDoc.name}</span>
                    <span className={`text-[8.5px] px-1.5 py-0.5 rounded shrink-0 ${activeDoc.isLive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>{activeDoc.isLive ? 'RÉEL' : 'DÉMO'}</span>
                  </div>
                  <div className="text-slate-400 leading-relaxed break-all">{activeDoc.path}<br />{activeDoc.units} · Layout {activeDoc.layout} · id <span className="font-mono text-cyan-300">{activeDoc.identity}</span></div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button onClick={() => setMode('bridge')} className={btnGhost}><PlugZap size={12} className="text-cyan-300" />Bridge C#</button>
                    <button onClick={() => setMode('selection')} className={btnGhost}><Crosshair size={12} />Selection Studio</button>
                  </div>
                </section>
                <section>
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Variables du workflow</div>
                  {[['seuil_pt', 'Float', 'PT-'], ['dossier_plans', 'FilePath', 'C:\\KJL\\…\\R+2'], ['mode_batch', 'Boolean', 'true']].map(([n, t, v]) => (
                    <div key={n} className="flex items-center gap-2 py-1 text-[11px]"><span className="w-2 h-2 rounded-full" style={{ background: TYPE_COLORS[t] }} /><span className="font-mono text-slate-200">{n}</span><span className="text-slate-600 font-mono text-[9.5px]">{t}</span><span className="ml-auto font-mono text-slate-400 truncate">{v}</span></div>))}
                </section>
                <section>
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Chaîne du connecteur</div>
                  {['React (UI)', 'WorkflowEngine (DAG)', 'ConnectorManager', `Flask CADService · :${bridgeSettings.flaskPort}`, `Bridge HTTP local · :${bridgeSettings.port}`, `Plugin C# ${bridgeSettings.bundleName}`, 'AutoCAD .NET API', 'Base de données DWG'].map((s, i, a) => (
                    <div key={s}><div className="flex items-center gap-2 text-[11px]"><span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-400' : isLiveMode ? 'bg-rose-400' : 'bg-amber-400'}`} /><span className="text-slate-300">{s}</span></div>{i < a.length - 1 && <div className="ml-[3.5px] h-2.5 w-px bg-slate-700" />}</div>))}
                </section>
                <section>
                  <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 pb-1.5">Raccourcis</div>
                  {[['Ctrl + K', 'Assistant NLP'], ['Ctrl + Entrée', 'Exécuter tout le graphe'], ['Ctrl + Z / Y', 'Annuler / Rétablir'], ['Ctrl + D', 'Dupliquer le nœud'], ['Ctrl + B', 'Masquer/afficher panneaux'], ['F / L', 'Ajuster vue / Auto-layout'], ['Suppr', 'Supprimer nœud ou lien'], ['Échap', 'Fermer / désélectionner']].map(([k, v]) => (
                    <div key={k} className="flex gap-2 py-0.5 text-[11px]"><span className="font-mono text-cyan-300 w-28 shrink-0">{k}</span><span className="text-slate-400">{v}</span></div>))}
                </section>
                <section className="rounded-lg border border-cyan-500/25 bg-cyan-500/5 p-3 text-[11px] leading-relaxed text-cyan-100/80">
                  <span className="font-bold inline-flex items-center gap-1"><Sparkles size={12} />Mode A ⇄ Mode B</span><br />
                  Les studios (rail gauche) sont les mêmes services que les nœuds, utilisables sans graphe. <button className="underline font-bold" onClick={() => setMode('archi')}>Voir l’architecture Phase 0 →</button>
                </section>
              </div>
            )}
          </aside>
          </>
        )}
      </div>

      {/* ---------- STATUS BAR ---------- */}
      <footer className="h-6 shrink-0 flex items-center gap-3.5 px-3 bg-[#0b1220] border-t border-slate-800/90 text-[10px] font-mono tabular-nums text-slate-500 overflow-x-auto whitespace-nowrap z-30">
        <span className="inline-flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${running ? 'bg-cyan-400 pulse-dot' : isLiveMode ? (connected ? 'bg-emerald-400' : 'bg-rose-400') : 'bg-amber-400'}`} />{running ? 'Exécution…' : isLiveMode ? (connected ? `LIVE OK · :${bridgeSettings.port}` : `LIVE hors-ligne · :${bridgeSettings.port}`) : 'Démo locale'}</span>
        <span>Flask :{bridgeSettings.flaskPort} · {bridgeSettings.bundleName} {bridgeSummary.deployedVersion ? `v${bridgeSummary.deployedVersion}` : '—'}</span>
        <span>{nodes.length} nœuds · {totalBricks} briques · {edges.length} liens</span>
        <span className="hidden md:inline">DWG : {highlighted.size} sel.</span>
        <span className={`hidden md:inline font-bold ${simulation ? 'text-amber-300' : 'text-rose-300'}`}>{simulation ? 'DRY-RUN' : 'ÉCRITURE'}</span>
        <div className="flex-1" />
        <button onClick={() => setShowTheme(v => !v)} className="inline-flex items-center gap-1.5 text-slate-400 hover:text-cyan-300 transition-colors" title="Changer de thème">
          <span className="w-2 h-2 rounded-full" style={{ background: theme.swatches[2] }} />
          {theme.name}
        </button>
        <span className="hidden lg:inline">Contrat v1.2 · KJL Studio 2.9.1</span>
      </footer>

      {/* ---------- CONNECTOR MODAL ---------- */}
      {showConnector && (
        <div className="kjl-backdrop fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowConnector(false)}>
          <div className="kjl-modal-panel kjl-glass-strong w-full max-w-[540px] rounded-2xl border border-slate-700/70" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-slate-800">
              <div className="w-9 h-9 rounded-lg bg-cyan-500/15 text-cyan-300 flex items-center justify-center"><PlugZap size={17} /></div>
              <div className="flex-1"><div className="font-bold text-sm">Connecteur AutoCAD</div><div className="text-[11px] text-slate-500">Architecture existante préservée — loopback 127.0.0.1, pas de COM de convenance.</div></div>
              <button onClick={() => setShowConnector(false)} className="p-1.5 rounded hover:bg-slate-800 text-slate-400"><X size={16} /></button>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#070d19] border border-slate-800 text-xs font-bold">
                <button onClick={() => { setBridgeSettings(s => ({ ...s, runMode: 'simulation' })); log('Transport : Démo locale (données d’exemple).', 'info'); }} className={`py-1.5 rounded-md ${!isLiveMode ? 'bg-amber-500/25 text-amber-200' : 'text-slate-400 hover:text-slate-200'}`}>
                  Démo hors-ligne
                </button>
                <button onClick={() => { setBridgeSettings(s => ({ ...s, runMode: 'live' })); log(`Transport : Bridge RÉEL HTTP 127.0.0.1:${bridgeSettings.port} (zéro fallback mock).`, 'node'); }} className={`py-1.5 rounded-md ${isLiveMode ? 'bg-emerald-500/25 text-emerald-200' : 'text-slate-400 hover:text-slate-200'}`}>
                  Bridge Réel (Live · 0 mock)
                </button>
              </div>
              {[
                [PlugZap, `Plugin C# ${bridgeSettings.bundleName} (HTTP réel)`, `http://127.0.0.1:${bridgeSettings.port} · AutoCAD ${activeRelease.year} (${activeRelease.series} / ${activeRelease.tfm})`, connected ? 'LIVE OK' : 'NON VÉRIFIÉ', connected],
                [Server, 'Flask CADService & Verifier', `http://127.0.0.1:${bridgeSettings.flaskPort}/api/bridge · verify-live / run-tests`, bridgeSettings.viaFlask ? 'PROXY' : 'DIRECT', Boolean(bridgeSettings.viaFlask)],
                [FolderOpen, 'Bundle Autoloader', `${resolveEnvPluginsRoot(bridgeSettings)}\\${bridgeSettings.bundleName}.bundle (${bridgeSummary.deployedVersion ? 'v' + bridgeSummary.deployedVersion : 'aucun'})`, bridgeSummary.deployedVersion ? 'PRÊT' : 'ABSENT', Boolean(bridgeSummary.deployedVersion)],
                [FileText, 'Document actif', `${activeDoc.name} · ${activeDoc.identity}`, activeDoc.isLive ? 'RÉEL' : 'DÉMO', activeDoc.isLive],
                [Database, 'Base DWG (transactions)', 'Handles hex + FingerprintGuid · pipeline atomique v1.2', 'v1.2', true],
              ].map(([Icon, t, d, badge, ok]) => {
                const I = Icon as typeof File;
                return <div key={String(t)} className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0b1220] px-3 py-2">
                  <I size={15} className={ok ? 'text-emerald-300' : 'text-amber-300'} />
                  <div className="flex-1 min-w-0"><div className="text-xs font-bold text-slate-200">{String(t)}</div><div className="text-[10.5px] text-slate-500 font-mono truncate">{String(d)}</div></div>
                  <span className={`text-[9.5px] font-black px-2 py-0.5 rounded-full shrink-0 ${ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>{String(badge)}</span>
                </div>;
              })}
              <div className="flex flex-wrap gap-2 pt-1.5">
                <button className={btnPrimary} onClick={async () => {
                  const res = await callLiveEndpoint(bridgeSettings, 'GET', '/health', undefined, Boolean(bridgeSettings.viaFlask));
                  const d = (res.data && typeof res.data === 'object' ? res.data : {}) as { simulated?: boolean; service?: string; appId?: string; version?: string; pid?: number };
                  const isSim = d.simulated === true;
                  const wrongPlugin = (Boolean(d.service) && d.service !== bridgeSettings.bundleName) || (Boolean(d.appId) && d.appId !== bridgeSettings.appId);
                  const realOk = res.ok && !isSim && !wrongPlugin;
                  setConnected(realOk);
                  if (realOk) {
                    log(`Health-check RÉEL OK (${res.elapsedMs} ms) · ${d.service || bridgeSettings.bundleName} v${d.version || '?'} PID=${d.pid || '?'}`, 'success');
                  } else if (wrongPlugin) {
                    log(`CONFLIT DE PLUGIN sur :${bridgeSettings.port} — ${d.service || '?'} (${d.appId || '?'}) répond au lieu de ${bridgeSettings.bundleName} !`, 'error');
                  } else {
                    log(`Health-check RÉEL échoué sur 127.0.0.1:${bridgeSettings.port} (${isSim ? 'mock rejeté' : `injoignable — lancez AutoCAD + ${bridgeSettings.commandPrefix}START`})`, 'error');
                  }
                }}><Zap size={13} />Ping HTTP réel</button>
                <button className={btnGhost} onClick={async () => {
                  const rep = await runRealBridgeTestSuite(bridgeSettings, { viaFlask: Boolean(bridgeSettings.viaFlask), checkFlask: Boolean(bridgeSettings.viaFlask) });
                  setConnected(rep.ok);
                  log(
                    rep.ok
                      ? `Diagnostic réel : ${rep.passed}/${rep.total} PASS · PID=${rep.serverInfo?.pid ?? '?'} · ${rep.latency?.avgMs ?? '?'} ms moy.`
                      : `Diagnostic réel : ${rep.failed} échec(s) sur ${rep.total} (${rep.endpoint}) — le bridge n'est pas vérifié sans faute.`,
                    rep.ok ? 'success' : 'error',
                  );
                }}><ShieldCheck size={13} />12 tests réels</button>
                <button className={btnGhost} onClick={async () => {
                  const r = await syncDocumentFromLiveBridge(bridgeSettings, Boolean(bridgeSettings.viaFlask));
                  if (r.ok) { applyLiveDwgSnapshot(r.snapshot); log(`DWG réel chargé : ${r.snapshot.document.name} (${r.snapshot.entities.length} ent.)`, 'success'); }
                  else log(r.error, 'error');
                }}><RefreshCw size={13} />Sync DWG réel</button>
                <button className={btnGhost} onClick={() => { setShowConnector(false); setMode('bridge'); }}>
                  <Cpu size={13} /> Bridge Studio &amp; 12 tests
                </button>
              </div>
              <p className="text-[10.5px] text-slate-500 leading-relaxed">En mode <strong className="text-emerald-300">Bridge Réel</strong>, chaque nœud AutoCAD/Pipeline appelle directement <code className="text-slate-300">127.0.0.1:{bridgeSettings.port}</code> sans jamais basculer sur un mock.</p>
            </div>
          </div>
        </div>)}
      {showNlp && (
        <NlpAssistant
          onClose={() => setShowNlp(false)}
          onInsert={insertNlpWorkflow}
          hasNodes={nodes.length > 0}
          log={log}
        />
      )}
      {pipelineNode && (
        <PipelineModal
          node={pipelineNode}
          simulation={simulation}
          bridgeSettings={bridgeSettings}
          onChangeBricks={next => updateBricks(pipelineNode.id, next)}
          onRunNode={() => void executeGraph('selected', pipelineNode.id)}
          onClose={() => setPipelineNodeId(null)}
          onLog={log}
        />
      )}
      {showTheme && <ThemePopover onClose={() => setShowTheme(false)} />}
      {showTemplates && (
        <TemplatesPopover
          entries={templateEntries}
          onClose={() => setShowTemplates(false)}
          onOpenNlp={() => setShowNlp(true)}
          onClearAll={() => void clearCanvas()}
        />
      )}
      <ConfirmModal />
      <ToastStack />
    </div>
  );
}

/* ---------------- library row ---------------- */
function LibraryRow({ def, fav, onToggleFav, onAdd }: { def: NodeDef; fav: boolean; onToggleFav: () => void; onAdd: () => void }) {
  const Icon = catIcon(def.cat);
  return (
    <div draggable onDragStart={e => { e.dataTransfer.setData('node-def', def.id); e.dataTransfer.effectAllowed = 'copy'; }} onDoubleClick={onAdd}
      className="group flex items-center gap-2 px-2 py-[7px] mx-0.5 rounded-lg hover:bg-slate-800/75 cursor-grab active:cursor-grabbing border border-transparent hover:border-slate-700/70 transition-all" title={`${def.code} — ${def.desc}`}>
      <span className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105" style={{ background: catColor(def.cat) + '26', color: catColor(def.cat) }}><Icon size={13} /></span>
      <span className="flex-1 min-w-0 leading-tight">
        <span className="block text-[11.5px] font-semibold text-slate-200 truncate">{def.name}</span>
        <span className="block text-[9px] font-mono text-slate-500 truncate">{def.code} · {def.outs[0]?.type || ''}</span>
      </span>
      <button onClick={e => { e.stopPropagation(); onToggleFav(); }} title="Favori" className={`text-[11px] shrink-0 transition-opacity ${fav ? 'text-amber-300' : 'text-slate-500 opacity-0 group-hover:opacity-100'}`}>★</button>
      <button onClick={onAdd} title="Ajouter au canvas" className="shrink-0 w-5 h-5 rounded-md bg-slate-800 border border-slate-700/60 text-slate-300 flex items-center justify-center hover:bg-cyan-500 hover:text-slate-950 hover:border-cyan-400 transition-all"><Plus size={11} /></button>
    </div>
  );
}

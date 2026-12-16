import { BLOCK_ROWS, CadEnt, DOCUMENT, INITIAL_LAYERS, LayerRow, nodeDef } from './catalog';
import {
  BrickTrace, NodeBrick, applyBricksToEntities, applyPostBricksToOutputs, brickDef,
  compileBricksToBridgeOptions, compileBricksToPipelinePayload, formatAcadPrompt, getRetryConfig,
  makeBrick,
} from './bricks';
import type { BridgeSettings } from './bridge/acadMatrix';
import { BridgeCallResult, callFlaskDeployer, callLiveEndpoint, downloadXlsxFromBackend, mapDtoToCadEnt } from './bridge/bridgeClient';
import { runRealBridgeTestSuite } from './bridge/realBridgeVerifier';

export type ExecSource = 'live-direct' | 'live-flask' | 'local-core' | 'demo';

export interface WNode {
  id: string; defId: string; x: number; y: number;
  params: Record<string, string | number | boolean>;
  bricks?: NodeBrick[];
  brickTraces?: BrickTrace[];
  bricksCollapsed?: boolean;
  execSource?: ExecSource;
  lastPrompt?: string;
  state: 'idle' | 'ready' | 'running' | 'success' | 'warning' | 'error' | 'skipped';
  outputs: Record<string, unknown>; inputs: Record<string, unknown>;
  ms?: number; error?: string;
}
export interface WEdge { id: string; from: string; fromPort: string; to: string; toPort: string }

export const asEnts = (v: unknown): CadEnt[] => {
  if (Array.isArray(v)) return v.filter(x => x && typeof x === 'object' && 'handle' in (x as object)) as CadEnt[];
  if (v && typeof v === 'object' && Array.isArray((v as { entities?: unknown }).entities)) return (v as { entities: CadEnt[] }).entities;
  if (v && typeof v === 'object' && 'handle' in (v as object)) return [v as CadEnt];
  return [];
};
export const asList = (v: unknown): unknown[] => Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
const num = (v: unknown, d = 0): number => (typeof v === 'number' && isFinite(v) ? v : v != null && String(v).trim() !== '' && !isNaN(Number(v)) ? Number(v) : d);
const pt = (v: unknown, fallback = { x: 250, y: 180, z: 0 }) => {
  if (v && typeof v === 'object' && 'x' in (v as object)) { const o = v as { x: number; y: number; z?: number }; return { x: num(o.x), y: num(o.y), z: num(o.z) }; }
  if (typeof v === 'string') { const m = v.match(/-?\d+(\.\d+)?/g); if (m && m.length >= 2) return { x: +m[0], y: +m[1], z: +(m[2] || 0) }; }
  return fallback;
};
const sel = (list: CadEnt[]) => ({ __type: 'SelectionSet', entities: list, count: list.length });
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));

const ACI_HEX: Record<number, string> = {
  1: '#f87171', 2: '#fde047', 3: '#4ade80', 4: '#22d3ee', 5: '#60a5fa', 6: '#f472b6', 7: '#e2e8f0',
  30: '#fb923c', 40: '#fbbf24', 80: '#a3e635',
};

export function topoSort(nodes: WNode[], edges: WEdge[]): string[] | null {
  const indeg = new Map(nodes.map(n => [n.id, 0]));
  const adj = new Map<string, string[]>(nodes.map(n => [n.id, []]));
  edges.forEach(e => {
    if (!indeg.has(e.from) || !indeg.has(e.to)) return;
    adj.get(e.from)?.push(e.to);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  });
  const q = nodes.filter(n => !indeg.get(n.id)).map(n => n.id);
  const out: string[] = [];
  while (q.length) { const id = q.shift()!; out.push(id); (adj.get(id) || []).forEach(t => { indeg.set(t, (indeg.get(t) || 0) - 1); if (!indeg.get(t)) q.push(t); }); }
  return out.length === nodes.length ? out : null;
}

export interface ExecCtx {
  entities: CadEnt[];
  layers?: LayerRow[];
  simulation: boolean;
  confirmDestructive?: boolean;
  bridge?: { version: string; port: number; target: string; verified: boolean };
  bridgeSettings?: BridgeSettings;
}

export interface NodeExecResult {
  outputs: Record<string, unknown>;
  inputs: Record<string, unknown>;
  brickTraces: BrickTrace[];
  hasWarning: boolean;
  execSource: ExecSource;
  lastPrompt: string;
  highlightHandles?: string[];
  zoomRequested?: boolean;
}

function resolveInputs(node: WNode, edges: WEdge[], byId: Map<string, WNode>): Record<string, unknown> {
  const def = nodeDef(node.defId);
  const inp: Record<string, unknown> = {};
  const prm = node.params;
  def.ins.forEach(p => {
    const e = edges.find(x => x.to === node.id && x.toPort === p.name);
    if (e) { const src = byId.get(e.from); inp[p.name] = src ? src.outputs[e.fromPort] : undefined; }
    else if (prm['in:' + p.name] !== undefined) inp[p.name] = prm['in:' + p.name];
    else if (p.def !== undefined) inp[p.name] = p.def;
  });
  return inp;
}

function optionTraces(bricks: NodeBrick[]): BrickTrace[] {
  return bricks
    .filter(b => (b.phase || brickDef(b.brickId)?.phase) === 'option')
    .map(b => {
      const bd = brickDef(b.brickId);
      return {
        id: b.id, brickId: b.brickId, key: bd?.key || '?', name: bd?.name || b.brickId,
        phase: 'option' as const, status: b.enabled ? 'ok' as const : 'skipped' as const,
        inCount: 0, outCount: 0,
        summary: b.enabled ? (bd ? bd.summary(b.params) : 'actif') : 'Désactivée',
        ms: 0,
      };
    });
}

function buildExcelRows(inp: Record<string, unknown>, entities: CadEnt[]): Record<string, string | number>[] {
  const srcTable = Object.values(inp).find(v => v && typeof v === 'object' && Array.isArray((v as { rows?: unknown }).rows)) as { rows: Record<string, string | number>[] } | undefined;
  const isCadEnt = (o: unknown) => isObj(o) && 'handle' in o && 'layer' in o && 'type' in o;
  const plainList = Object.values(inp).find(v => Array.isArray(v) && v.length > 0 && v.every(isObj) && !isCadEnt(v[0])) as Record<string, unknown>[] | undefined;
  const plainRows = plainList ? plainList.map(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? v : (v && typeof v === 'object') ? JSON.stringify(v) : String(v ?? '')]))) as Record<string, string | number>[] : undefined;
  return srcTable ? srcTable.rows : plainRows ? plainRows : entities.map(e => ({ Handle: e.handle, Type: e.type, Layer: e.layer, Block: e.block || '', MARK: e.mark || '', X: Math.round(e.x), Y: Math.round(e.y), Z: e.z, Length: e.length, Area: e.area }));
}

function withNoOverwrite(path: string, bricks: NodeBrick[]): string {
  const b = bricks.find(x => x.enabled && x.brickId === 'io.noOverwrite');
  if (!b) return path;
  const mode = String(b.params.suffix || 'horodatage');
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const suf = mode === 'horodatage'
    ? `_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`
    : mode;
  const dot = path.lastIndexOf('.');
  return dot > 0 ? `${path.slice(0, dot)}${suf}${path.slice(dot)}` : `${path}${suf}`;
}

async function callWithRetry(
  settings: BridgeSettings,
  method: 'GET' | 'POST',
  path: string,
  payload: Record<string, unknown> | undefined,
  bricks: NodeBrick[],
): Promise<BridgeCallResult> {
  const { attempts, delayMs, timeoutMs } = getRetryConfig(bricks);
  const viaFlask = Boolean(settings.viaFlask);
  const body = method === 'POST' ? JSON.stringify(payload ?? {}) : undefined;
  let last: BridgeCallResult | null = null;
  for (let i = 0; i < attempts; i++) {
    last = await callLiveEndpoint(settings, method, path, body, viaFlask, undefined, timeoutMs);
    if (last.ok || (last.status >= 400 && last.status < 500)) break;
    if (i < attempts - 1 && delayMs > 0) await new Promise(r => globalThis.setTimeout(r, delayMs));
  }
  const res = last!;
  if (!res.ok) {
    const errObj = isObj(res.data) && isObj(res.data.error) ? res.data.error : null;
    const msg = errObj ? `${String(errObj.code || 'ERR')}: ${String(errObj.message || '')}` : `HTTP ${res.status || 'UNREACHABLE'}`;
    throw new Error(`[BRIDGE RÉEL ${res.url}] ${msg}`);
  }
  if (isObj(res.data) && res.data.simulated === true) {
    throw new Error(`[BRIDGE RÉEL] Réponse mock rejetée (simulated=true) sur ${res.url}`);
  }
  if (isObj(res.data)) {
    const gotService = typeof res.data.service === 'string' ? res.data.service : '';
    const gotAppId = typeof res.data.appId === 'string' ? res.data.appId : '';
    if ((gotService && settings.bundleName && gotService !== settings.bundleName) ||
        (gotAppId && settings.appId && gotAppId !== settings.appId)) {
      throw new Error(`[CONFLIT PLUGIN] ${gotService || '?'} (${gotAppId || '?'}) répond sur ${res.url} au lieu de ${settings.bundleName} (${settings.appId})`);
    }
  }
  return res;
}

/** Exécute un nœud sur le VRAI bridge HTTP C# (retourne null si c'est un nœud purement local/Core). */
async function tryExecuteLive(
  node: WNode,
  inp: Record<string, unknown>,
  firstEnts: CadEnt[],
  bricks: NodeBrick[],
  ctx: ExecCtx,
): Promise<{ outputs: Record<string, unknown>; source: ExecSource; traces?: BrickTrace[]; hasWarning?: boolean } | null> {
  const settings = ctx.bridgeSettings;
  if (!settings || settings.runMode !== 'live') return null;
  const id = node.defId;
  const prm = node.params;
  const bOpts = compileBricksToBridgeOptions(bricks);
  const src: ExecSource = settings.viaFlask ? 'live-flask' : 'live-direct';

  if (id === 'py.script') {
    const res = await callFlaskDeployer(settings, '/api/bridge/python/execute', 'POST', {
      code: String(prm.code || ''), entities: firstEnts,
    }, 15000);
    if (!res.ok) {
      const error = res.data.error as { message?: string; code?: string } | string | undefined;
      const message = typeof error === 'string' ? error : error?.message || `HTTP ${res.status}`;
      throw new Error(`[PYTHON RÉEL] ${message}`);
    }
    return { outputs: { result: res.data.result, stdout: res.data.stdout || '', simulated: false }, source: 'live-flask' };
  }

  if (id === 'xl.export') {
    const rows = buildExcelRows(inp, firstEnts);
    const rawName = String(inp.path || 'inventaire_R+2.xlsx').split(/[\\/]/).pop() || 'inventaire_R+2.xlsx';
    const finalName = withNoOverwrite(rawName, bricks);
    const table = { __type: 'DataTable', rows };
    if (ctx.simulation) {
      return { outputs: { table, rows: rows.length, workbook: `${finalName} (aperçu — aucun fichier téléchargé)`, simulation: true }, source: 'live-flask' };
    }
    const result = await downloadXlsxFromBackend(settings, [{ name: 'Inventaire', rows }], finalName);
    if (!result.ok) throw new Error(`[XLSX RÉEL] ${result.error || 'Export impossible'}`);
    return { outputs: { table, rows: result.rows ?? rows.length, workbook: finalName, downloaded: true, simulated: false }, source: 'live-flask' };
  }

  if (id === 'cs.bridgeHealth') {
    const r = await callWithRetry(settings, 'GET', '/health', undefined, bricks);
    return { outputs: { status: r.data, ok: true }, source: src };
  }
  if (id === 'cs.bridgeSelfTest') {
    const r = await callWithRetry(settings, 'POST', '/api/v1/selftest', {}, bricks);
    const d = isObj(r.data) ? r.data : {};
    if (d.passed !== true) throw new Error(`${settings.commandPrefix || 'KJLASTUDIO_'}SELFTEST FAIL : ${JSON.stringify(d.checks || d)}`);
    return { outputs: { report: d, passed: true }, source: src };
  }
  if (id === 'cs.bridgeCommand') {
    const cmd = String(inp.command || `${settings.commandPrefix || 'KJLASTUDIO_'}STATUS`);
    const r = await callWithRetry(settings, 'POST', '/api/v1/command/execute', { command: cmd, simulation: ctx.simulation }, bricks);
    const d = isObj(r.data) ? r.data : {};
    return { outputs: { status: ctx.simulation ? `DRY-RUN LIVE : ${String(d.queued || cmd)}` : `ENVOYÉE LIVE : ${String(d.queued || cmd)}` }, source: src };
  }
  if (id === 'doc.active' || id === 'doc.info' || id === 'doc.units' || id === 'doc.layout' || id === 'doc.extents') {
    const r = await callWithRetry(settings, 'GET', '/api/v1/document/active', undefined, bricks);
    const d = (isObj(r.data) && isObj(r.data.document) ? r.data.document : {}) as Record<string, unknown>;
    if (id === 'doc.active') return { outputs: { document: d }, source: src };
    if (id === 'doc.info') return { outputs: { info: d }, source: src };
    if (id === 'doc.units') return { outputs: { units: String(d.units || '') }, source: src };
    if (id === 'doc.layout') return { outputs: { layout: String(d.layout || 'Model') }, source: src };
    return { outputs: { min: d.extentsMin, max: d.extentsMax }, source: src };
  }
  if (id === 'doc.regen') {
    await callWithRetry(settings, 'POST', '/api/v1/command/execute', { command: '_.REGEN', simulation: ctx.simulation }, bricks);
    return { outputs: { status: ctx.simulation ? 'REGEN (dry-run live)' : 'REGEN envoyé à AutoCAD' }, source: src };
  }
  if (id === 'sel.all' || id === 'sel.byLayer' || id === 'sel.byType' || id === 'sel.byBlock' ||
      id === 'sel.byHandle' || id === 'sel.window' || id === 'sel.crossing' || id === 'sel.advanced' ||
      id === 'cs.nativeSelection') {
    const payload: Record<string, unknown> = { limit: 1000, ...bOpts };
    if (id === 'sel.byLayer' || id === 'cs.nativeSelection') payload.layer = String(prm.layer || inp.layer || 'STRUCTURE');
    if (id === 'sel.byType') payload.etype = String(prm.etype || 'INSERT');
    if (id === 'sel.byBlock') payload.blockPrefix = String(prm.prefix || 'PT-');
    if (id === 'sel.byHandle') payload.handle = String(inp.handle || '');
    if (id === 'sel.window' || id === 'sel.crossing') {
      payload.xMin = num(inp.xMin); payload.xMax = num(inp.xMax, 600);
      payload.yMin = num(inp.yMin); payload.yMax = num(inp.yMax, 400);
    }
    if (id === 'sel.advanced') {
      payload.logic = String(prm.logic || 'AND');
      if (prm.layer) payload.layer = String(prm.layer);
      if (prm.etype) payload.etype = String(prm.etype);
      if (prm.blockPrefix) payload.blockPrefix = String(prm.blockPrefix);
      if (prm.markContains) payload.markContains = String(prm.markContains);
      if (prm.xMin !== '' && prm.xMin != null) payload.xMin = num(prm.xMin);
      if (prm.xMax !== '' && prm.xMax != null) payload.xMax = num(prm.xMax);
      if (prm.zMin !== '' && prm.zMin != null) payload.zMin = num(prm.zMin);
    }
    const r = await callWithRetry(settings, 'POST', '/api/v1/selection/query', payload, bricks);
    const d = isObj(r.data) ? r.data : {};
    const list = (Array.isArray(d.entities) ? d.entities : []).map(x => mapDtoToCadEnt(x as Record<string, unknown>));
    return {
      outputs: id === 'sel.advanced'
        ? { selection: sel(list), explanation: `LIVE : ${list.length}/${String(d.totalMatched ?? list.length)} entité(s) · doc=${String(d.documentIdentity || '').slice(0, 12)}` }
        : { selection: sel(list) },
      source: src,
    };
  }
  if (id === 'layer.list') {
    const r = await callWithRetry(settings, 'GET', '/api/v1/layers', undefined, bricks);
    return { outputs: { layers: isObj(r.data) ? (r.data.layers || []) : [] }, source: src };
  }
  if (id === 'layer.create') {
    const r = await callWithRetry(settings, 'POST', '/api/v1/layers', { name: String(inp.name || 'KJL-NOUVEAU'), simulation: ctx.simulation, ...bOpts }, bricks);
    return { outputs: { layer: r.data }, source: src };
  }
  if (id === 'layer.current') {
    const name = String(inp.layer || bOpts.layer || 'STRUCTURE');
    await callWithRetry(settings, 'POST', '/api/v1/layers/state', { name, setCurrent: true, simulation: ctx.simulation }, bricks);
    return { outputs: { status: `CLAYER = ${name}${ctx.simulation ? ' (dry-run)' : ' (LIVE)'}` }, source: src };
  }
  if (id === 'block.list' || id === 'block.unused') {
    const r = await callWithRetry(settings, 'GET', '/api/v1/blocks', undefined, bricks);
    const blks = (isObj(r.data) && Array.isArray(r.data.blocks) ? r.data.blocks : []) as Record<string, unknown>[];
    return {
      outputs: { blocks: (id === 'block.unused' ? blks.filter(b => b.unused) : blks).map(b => String(b.name || '')) },
      source: src,
    };
  }
  if (id.startsWith('create.')) {
    const kindMap: Record<string, string> = {
      'create.line': 'LINE', 'create.polyline': 'LWPOLYLINE', 'create.circle': 'CIRCLE',
      'create.text': 'TEXT', 'create.blockref': 'INSERT', 'create.rectangle': 'RECTANGLE',
    };
    const c = pt(inp.center || inp.position || inp.start || inp.corner1, { x: 0, y: 0, z: 0 });
    const c2 = pt(inp.end || inp.corner2, { x: c.x + 100, y: c.y + 60, z: c.z });
    const payload: Record<string, unknown> = {
      kind: kindMap[id] || 'LINE',
      layer: String(inp.layer || '0'),
      x: c.x, y: c.y, z: c.z, x1: c.x, y1: c.y, z1: c.z, x2: c2.x, y2: c2.y, z2: c2.z,
      radius: num(inp.radius, 75),
      text: inp.text !== undefined ? String(inp.text) : undefined,
      height: num(inp.height, 25),
      block: inp.block !== undefined ? String(inp.block) : undefined,
      closed: inp.closed !== undefined ? Boolean(inp.closed) : true,
      points: Array.isArray(inp.points) ? inp.points : undefined,
      ...bOpts,
      simulation: ctx.simulation,
    };
    const r = await callWithRetry(settings, 'POST', '/api/v1/entities/create', payload, bricks);
    const d = isObj(r.data) ? r.data : {};
    return {
      outputs: { entity: d.handle ? mapDtoToCadEnt({ handle: d.handle, type: payload.kind, layer: d.layer || payload.layer, x: c.x, y: c.y, z: bOpts.elevation ?? c.z }) : d },
      source: src,
    };
  }
  if (id === 'mod.move' || id === 'mod.copy' || id === 'mod.rotate' || id === 'mod.scale' || id === 'mod.mirror' || id === 'mod.changeLayer' || id === 'mod.erase') {
    const opMap: Record<string, string> = {
      'mod.move': 'MOVE', 'mod.copy': 'COPY', 'mod.rotate': 'ROTATE', 'mod.scale': 'SCALE',
      'mod.mirror': 'MIRROR', 'mod.changeLayer': 'CHANGE_LAYER', 'mod.erase': 'ERASE',
    };
    const handles = firstEnts.map(e => e.handle);
    const payload: Record<string, unknown> = {
      op: opMap[id],
      handles,
      dx: num(inp.dx, 0), dy: num(inp.dy, 0),
      angle: num(inp.angle, 0), factor: num(inp.factor, 1),
      mirrorX: num(inp.mirrorX, 0), mirrorY: num(inp.mirrorY, 100),
      layer: id === 'mod.changeLayer' ? String(prm.layer || 'STRUCTURE') : undefined,
      confirmDestructive: Boolean(ctx.confirmDestructive),
      ...bOpts,
      simulation: ctx.simulation,
    };
    const r = await callWithRetry(settings, 'POST', '/api/v1/entities/modify', payload, bricks);
    const d = isObj(r.data) ? r.data : {};
    if (id === 'mod.erase') {
      return { outputs: { status: ctx.simulation ? `DRY-RUN LIVE : ${String(d.modified ?? 0)} ciblée(s), 0 supprimée` : `LIVE : ${String(d.modified ?? 0)} supprimée(s)` }, source: src };
    }
    return { outputs: { entities: sel(firstEnts), modified: d.modified, createdHandles: d.createdHandles }, source: src };
  }
  if (id === 'qa.audit' || id === 'qa.duplicates' || id === 'cs.validate') {
    const payload: Record<string, unknown> = {
      checkDuplicates: id === 'qa.duplicates',
      ...bOpts,
      simulation: ctx.simulation,
    };
    const r = await callWithRetry(settings, 'POST', '/api/v1/qa/audit', payload, bricks);
    const d = isObj(r.data) ? r.data : {};
    return { outputs: { issues: d.issues || [], score: d.score ?? 100 }, source: src };
  }
  if (id === 'pipe.chain' || id === 'pipe.transaction') {
    const payload = compileBricksToPipelinePayload(String(prm.name || node.defId), bricks, {
      simulation: ctx.simulation,
      handles: firstEnts.map(e => e.handle),
      atomic: prm.atomic !== false,
      stopOnError: prm.stopOnError !== false,
      rollbackOnError: prm.rollbackOnError !== false,
    });
    const r = await callWithRetry(settings, 'POST', '/api/v1/pipeline/execute', payload, bricks);
    const d = isObj(r.data) ? r.data : {};
    const rawSteps = (Array.isArray(d.steps) ? d.steps : []) as Record<string, unknown>[];
    const traces: BrickTrace[] = rawSteps.map((s, i) => {
      const b = bricks[i];
      const bd = b ? brickDef(b.brickId) : undefined;
      const st = String(s.status || 'ok') as BrickTrace['status'];
      return {
        id: String(s.id || `s${i + 1}`), brickId: b?.brickId || String(s.op || 'step'),
        key: bd?.key || 'St', name: String(s.label || s.op || 'Étape'),
        phase: 'post', status: st, inCount: Number(s.inCount ?? 0), outCount: Number(s.outCount ?? 0),
        summary: String(s.summary || 'OK'), ms: Number(s.elapsedMs ?? 0),
      };
    });
    if (d.ok !== true) {
      const err = new Error(`Pipeline LIVE échoué${d.rolledBack ? ' (ROLLBACK effectué)' : ''} : ${traces.find(t => t.status === 'error')?.summary || 'erreur étape'}`) as Error & { brickTraces?: BrickTrace[] };
      err.brickTraces = traces;
      throw err;
    }
    const list = (Array.isArray(d.entities) ? d.entities : []).map(x => mapDtoToCadEnt(x as Record<string, unknown>));
    const traceTable = { __type: 'DataTable', rows: traces.map((t, i) => ({ '#': i + 1, Brique: `[${t.key}] ${t.name}`, Statut: t.status, In: t.inCount, Out: t.outCount, 'ms': t.ms, Résumé: t.summary })) };
    return {
      outputs: id === 'pipe.chain'
        ? { entities: sel(list), trace: traceTable, ok: true }
        : { entities: sel(list), status: d.committed ? `TX LIVE commitée (${list.length} ent.)` : `TX LIVE dry-run annulée (${list.length} ent.)` },
      source: src,
      traces,
      hasWarning: traces.some(t => t.status === 'warn'),
    };
  }
  return null;
}

function executeCoreLocal(
  node: WNode,
  inp: Record<string, unknown>,
  ctx: ExecCtx,
  bricks: NodeBrick[],
): { outputs: Record<string, unknown>; traces: BrickTrace[]; hasWarning: boolean; highlightHandles?: string[]; zoomRequested?: boolean; isPureCore: boolean } {
  const def = nodeDef(node.defId);
  const prm = node.params;
  const layers = ctx.layers || INITIAL_LAYERS;
  const bOpts = compileBricksToBridgeOptions(bricks);
  const id = def.id;
  const isPipelineNode = id === 'pipe.chain' || id === 'pipe.transaction' || id === 'pipe.foreach';
  const traces: BrickTrace[] = [];
  let hasWarning = false;
  let highlightHandles: string[] | undefined;
  let zoomRequested = false;

  // Pré-briques (sur les entités sources ou en entrée)
  const preBricks = isPipelineNode ? [] : bricks.filter(b => (b.phase || brickDef(b.brickId)?.phase) === 'pre');
  let ents: CadEnt[] = ctx.entities;
  let rawFirst: CadEnt[] = [];
  let hasEntInput = false;
  for (const k of Object.keys(inp)) {
    const v = inp[k];
    if (v && typeof v === 'object' && (Array.isArray((v as { entities?: unknown }).entities) || 'handle' in (v as object) || (Array.isArray(v) && v.length && isObj(v[0]) && 'handle' in v[0]))) {
      rawFirst = asEnts(v);
      hasEntInput = true;
      break;
    }
  }

  if (preBricks.length) {
    if (hasEntInput) {
      const pr = applyBricksToEntities(rawFirst, preBricks, { layers });
      rawFirst = pr.entities; traces.push(...pr.traces); hasWarning = hasWarning || pr.hasWarning;
    } else if (def.cat === 'selection' || id === 'cs.nativeSelection' || id === 'qa.audit') {
      const pr = applyBricksToEntities(ents, preBricks, { layers });
      ents = pr.entities; traces.push(...pr.traces); hasWarning = hasWarning || pr.hasWarning;
    }
  }
  if (!isPipelineNode) traces.push(...optionTraces(bricks));

  const firstEntInput = (): CadEnt[] => rawFirst;
  const out: Record<string, unknown> = {};
  const isPureCore = def.engine === 'Core' || def.cat === 'reader' || def.cat === 'geometry' || def.cat === 'excel' || id === 'file.quantity' || id === 'layer.groupBy' || id === 'block.groupBy' || id === 'block.attributes' || id === 'block.count' || id === 'aux.overkill' || id === 'aux.flatten';

  const applyRegexOpt = (list: CadEnt[]) => {
    if (!bOpts.regex) return list;
    const rx = new RegExp(String(bOpts.regex), bOpts.caseSensitive ? '' : 'i');
    return list.filter(e => rx.test(e.block || '') || rx.test(e.mark || '') || rx.test(e.text || '') || rx.test(e.layer));
  };

  switch (id) {
    case 'doc.active': case 'doc.open': case 'doc.switch':
      out.document = { ...DOCUMENT, identity: 'DEMO-9F3C-AUTO2026' }; break;
    case 'doc.list': out.documents = [DOCUMENT.name, '_recup.dwg', 'XREF_PLAN.dwg']; break;
    case 'doc.info': out.info = { name: DOCUMENT.name, units: DOCUMENT.units, layout: DOCUMENT.layout, entities: ents.length, version: DOCUMENT.version }; break;
    case 'doc.units': out.units = DOCUMENT.units; break;
    case 'doc.layout': out.layout = DOCUMENT.layout; break;
    case 'doc.extents': out.min = DOCUMENT.extentsMin; out.max = DOCUMENT.extentsMax; break;
    case 'doc.regen': out.status = 'REGEN OK (démo locale)'; break;
    case 'sel.all': out.selection = sel(applyRegexOpt(ents)); break;
    case 'sel.interactive': {
      const l = ents.filter(e => e.layer === 'STRUCTURE');
      out.selection = sel(l); out.status = `Sélection interactive (démo) : ${l.length} entités`; break;
    }
    case 'sel.byLayer': out.selection = sel(applyRegexOpt(ents.filter(e => e.layer === String(prm.layer || inp.layer || 'STRUCTURE')))); break;
    case 'sel.byType': out.selection = sel(applyRegexOpt(ents.filter(e => e.type === String(prm.etype || 'INSERT')))); break;
    case 'sel.byBlock': { const pfx = String(prm.prefix || 'PT-'); out.selection = sel(applyRegexOpt(ents.filter(e => (e.block || '').startsWith(pfx)))); break; }
    case 'sel.byHandle': out.selection = sel(ents.filter(e => e.handle === String(inp.handle || '2A1F'))); break;
    case 'sel.previous': out.selection = sel(ents.filter(e => e.layer === 'ARCHI')); break;
    case 'sel.window': case 'sel.crossing': {
      const x0 = num(inp.xMin), x1 = num(inp.xMax, 600), y0 = num(inp.yMin), y1 = num(inp.yMax, 400);
      out.selection = sel(applyRegexOpt(ents.filter(e => e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1))); break;
    }
    case 'sel.advanced': {
      const logic = String(prm.logic || 'AND');
      const cs = Boolean(bOpts.caseSensitive);
      const norm = (s: string) => cs ? s : s.toLowerCase();
      const crits: ((e: CadEnt) => boolean)[] = [];
      if (prm.layer) crits.push(e => norm(e.layer) === norm(String(prm.layer)));
      if (prm.etype) crits.push(e => e.type.toUpperCase() === String(prm.etype).toUpperCase());
      if (prm.blockPrefix) crits.push(e => norm(e.block || '').startsWith(norm(String(prm.blockPrefix))));
      if (prm.markContains) crits.push(e => norm(e.mark || '').includes(norm(String(prm.markContains))));
      if (prm.xMin !== '' && prm.xMin != null) crits.push(e => e.x >= num(prm.xMin));
      if (prm.xMax !== '' && prm.xMax != null) crits.push(e => e.x <= num(prm.xMax, 9999));
      if (prm.zMin !== '' && prm.zMin != null) crits.push(e => e.z > num(prm.zMin));
      const list = applyRegexOpt(!crits.length ? ents : ents.filter(e => logic === 'OR' ? crits.some(c => c(e)) : crits.every(c => c(e))));
      out.selection = sel(list);
      out.explanation = `${list.length} résultat(s) — logique ${logic} · ${crits.length} critère(s)${bricks.filter(b => b.enabled).length ? ` · ${bricks.filter(b => b.enabled).length} brique(s)` : ''}`;
      break;
    }
    case 'read.property': case 'read.handle': case 'read.text': {
      const list = firstEntInput(); const prop = String(prm.property || (id === 'read.handle' ? 'Handle' : id === 'read.text' ? 'Text' : 'Center'));
      out.values = list.map(e => prop === 'Handle' ? e.handle : prop === 'Layer' ? e.layer : prop === 'Type' ? e.type :
        prop === 'Center' ? { x: e.x, y: e.y, z: e.z } : prop === 'Length' ? e.length : prop === 'Area' ? e.area :
        prop === 'Text' ? (e.text || '') : prop === 'BlockName' ? (e.block || '—') : prop === 'Mark' ? (e.mark || '—') :
        prop === 'Color' ? e.color : e.lt);
      if (id === 'read.handle') out.handles = out.values;
      if (id === 'read.text') out.texts = out.values;
      break;
    }
    case 'read.bbox': {
      const l = firstEntInput(); if (!l.length) { out.min = DOCUMENT.extentsMin; out.max = DOCUMENT.extentsMax; break; }
      out.min = { x: Math.min(...l.map(e => e.x)), y: Math.min(...l.map(e => e.y)), z: Math.min(...l.map(e => e.z)) };
      out.max = { x: Math.max(...l.map(e => e.x)), y: Math.max(...l.map(e => e.y)), z: Math.max(...l.map(e => e.z)) };
      break;
    }
    case 'read.geometry': { const l = firstEntInput(); out.geometry = l[0] || { type: 'LINE', x: 0, y: 0 }; break; }
    case 'read.attributes': out.attributes = firstEntInput().filter(e => e.block).map(e => ({ handle: e.handle, MARK: e.mark || '—', BLOCK: e.block })); break;
    case 'geo.point': {
      const g = num(bOpts.osnapGrid, 0);
      const sn = (v: number) => g > 0 ? Math.round(v / g) * g : v;
      out.point = { x: sn(num(inp.x, 250)), y: sn(num(inp.y, 180)), z: bOpts.elevation !== undefined ? num(bOpts.elevation) : num(inp.z) };
      break;
    }
    case 'geo.distance': case 'geo.angle': {
      const a = pt(inp.a), b = pt(inp.b, { x: 400, y: 300, z: 0 });
      if (id === 'geo.distance') out.distance = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      else { const ang = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI; out.angle = ang < 0 ? ang + 360 : ang; }
      break;
    }
    case 'geo.centroid': { const l = firstEntInput(); out.centroid = l.length ? { x: l.reduce((s, e) => s + e.x, 0) / l.length, y: l.reduce((s, e) => s + e.y, 0) / l.length, z: l.reduce((s, e) => s + e.z, 0) / l.length } : { x: 0, y: 0, z: 0 }; break; }
    case 'geo.area': out.area = firstEntInput().reduce((s, e) => s + e.area, 0); break;
    case 'geo.length': out.length = firstEntInput().reduce((s, e) => s + e.length, 0); break;
    case 'geo.offset': out.geometry = firstEntInput().map(e => ({ ...e, layer: bOpts.layer ? String(bOpts.layer) : e.layer, length: e.type === 'LINE' ? e.length + num(inp.distance, 50) * 2 : e.length })); break;
    case 'geo.transform': { const dx = num(inp.dx, 100), dy = num(inp.dy); out.geometry = firstEntInput().map(e => ({ ...e, x: e.x + dx, y: e.y + dy })); break; }
    case 'geo.divide': {
      const a = pt(inp.start, { x: 0, y: 0, z: 0 }), b = pt(inp.end, { x: 100, y: 0, z: 0 });
      const step = num(inp.step, 5);
      if (!(step > 0)) throw new Error('Le pas doit être strictement positif');
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const n = Math.floor(len / step + 1e-9);
      if (n > 5000) throw new Error(`Trop de points (${n} > 5000) : augmentez le pas`);
      const pts: { x: number; y: number; z: number }[] = [];
      for (let i = 0; i <= n; i++) {
        const t = len === 0 ? 0 : (i * step) / len;
        pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
      }
      if (prm.includeEnd !== false && len > 0 && len - n * step > 1e-6) pts.push({ ...b });
      const pfx = String(prm.prefix ?? 'PT-'), first = num(prm.firstNumber, 1);
      out.points = pts; out.count = pts.length; out.labels = pts.map((_, i) => `${pfx}${first + i}`);
      break;
    }
    case 'pipe.confirm': out.entities = sel(firstEntInput()); out.confirmed = true; break;
    case 'geo.closest': { const p = pt(inp.point); const l = firstEntInput(); let best = p, bd = 1e18; l.forEach(e => { const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) { bd = d; best = { x: e.x, y: e.y, z: e.z }; } }); out.point = best; break; }
    case 'create.line': case 'create.rectangle': case 'create.polyline': case 'create.circle': case 'create.text': case 'create.blockref': {
      const layer = String(bOpts.layer || inp.layer || 'STRUCTURE');
      const g = num(bOpts.osnapGrid, 0);
      const sn = (v: number) => g > 0 ? Math.round(v / g) * g : v;
      const c = pt(inp.center || inp.position || inp.start || inp.corner1, { x: 300, y: 220, z: 0 });
      const ci = num(bOpts.colorIndex, 256);
      const created: CadEnt = {
        handle: 'NEW' + Math.floor(Math.random() * 0xFFFF).toString(16).toUpperCase(),
        type: id.includes('text') ? 'TEXT' : id.includes('circle') ? 'CIRCLE' : id.includes('block') ? 'INSERT' : id.includes('polyline') || id.includes('rectangle') ? 'LWPOLYLINE' : 'LINE',
        layer,
        block: inp.block ? String(inp.block) : undefined,
        text: inp.text ? String(inp.text) : undefined,
        x: sn(c.x), y: sn(c.y), z: bOpts.elevation !== undefined ? num(bOpts.elevation) : c.z,
        length: id === 'create.line' ? 250 : 0,
        area: id.includes('circle') ? Math.PI * num(inp.radius, 75) ** 2 : (id.includes('rectangle') || (id.includes('polyline') && bOpts.closed !== false)) ? 18000 : 0,
        color: ci !== 256 ? (ACI_HEX[ci] || '#34d399') : '#34d399',
        lt: String(bOpts.linetype || 'Continuous'),
        mark: bOpts.mark ? String(bOpts.mark) : (inp.text ? String(inp.text) : undefined),
        rot: num(bOpts.rotation, 0),
      };
      out.entity = created; break;
    }
    case 'mod.move': case 'mod.copy': {
      const dx = bOpts.dx !== undefined ? num(bOpts.dx) : num(inp.dx, id === 'mod.copy' ? 0 : 100);
      const dy = bOpts.dy !== undefined ? num(bOpts.dy) : num(inp.dy, id === 'mod.copy' ? 200 : 0);
      const copies = Math.max(1, Math.min(50, num(bOpts.copies, 1)));
      const keep = id === 'mod.copy' || Boolean(bOpts.keepSource);
      const src = firstEntInput();
      const res: CadEnt[] = keep && bOpts.keepSource ? [...src] : [];
      for (let c = 1; c <= copies; c++) {
        for (const e of src) {
          res.push({
            ...e,
            handle: keep ? `${e.handle}_C${c}` : e.handle,
            layer: bOpts.layer ? String(bOpts.layer) : e.layer,
            x: e.x + dx * c, y: e.y + dy * c,
            z: bOpts.elevation !== undefined ? num(bOpts.elevation) : e.z,
          });
        }
      }
      out.entities = sel(res); break;
    }
    case 'mod.changeLayer': out.entities = sel(firstEntInput().map(e => ({ ...e, layer: String(bOpts.layer || prm.layer || 'STRUCTURE') }))); break;
    case 'mod.rotate': {
      const ang = num(inp.angle, 15) - num(bOpts.refAngle, 0);
      const bx = num(bOpts.baseX, 0), by = num(bOpts.baseY, 0);
      const rad = ang * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      const src = firstEntInput();
      const rotated = src.map(e => ({
        ...e,
        handle: bOpts.keepSource ? `${e.handle}_R` : e.handle,
        x: bOpts.baseX !== undefined || bOpts.baseY !== undefined ? bx + (e.x - bx) * cos - (e.y - by) * sin : e.x,
        y: bOpts.baseX !== undefined || bOpts.baseY !== undefined ? by + (e.x - bx) * sin + (e.y - by) * cos : e.y,
        rot: ((e.rot + ang) % 360 + 360) % 360,
      }));
      out.entities = sel(bOpts.keepSource ? [...src, ...rotated] : rotated); break;
    }
    case 'mod.scale': {
      const f = num(inp.factor, 1.5);
      const bx = num(bOpts.baseX, 0), by = num(bOpts.baseY, 0);
      const src = firstEntInput();
      const scaled = src.map(e => ({
        ...e,
        handle: bOpts.keepSource ? `${e.handle}_S` : e.handle,
        x: bOpts.baseX !== undefined ? bx + (e.x - bx) * f : e.x,
        y: bOpts.baseY !== undefined ? by + (e.y - by) * f : e.y,
        length: e.length * f, area: e.area * f * f,
      }));
      out.entities = sel(bOpts.keepSource ? [...src, ...scaled] : scaled); break;
    }
    case 'mod.mirror': {
      const axis = String(prm.axis || 'Vertical (X)');
      const mx = num(bOpts.baseX ?? inp.mirrorX, 300);
      const my = num(bOpts.baseY ?? inp.mirrorY, 200);
      const erase = Boolean(bOpts.eraseSource);
      const src = firstEntInput();
      const mirrored = src.map(e => ({
        ...e,
        handle: erase ? e.handle : `${e.handle}_M`,
        layer: bOpts.layer ? String(bOpts.layer) : e.layer,
        x: axis.startsWith('Vertical') ? 2 * mx - e.x : e.x,
        y: axis.startsWith('Horizontal') ? 2 * my - e.y : e.y,
      }));
      out.entities = sel(erase ? mirrored : [...src, ...mirrored]); break;
    }
    case 'mod.erase': out.status = ctx.simulation ? 'SIMULATION — suppression non appliquée (0 entité supprimée)' : `Supprimé : ${firstEntInput().length} entité(s)`; break;
    case 'layer.list': out.layers = layers.map(l => ({ ...l })); break;
    case 'layer.create': out.layer = { name: String(inp.name || 'KJL-NOUVEAU'), color: ACI_HEX[num(bOpts.colorIndex, 4)] || '#22d3ee', on: true, locked: false, frozen: false, count: 0 }; break;
    case 'layer.current': out.status = `CLAYER = ${inp.layer || bOpts.layer || 'STRUCTURE'}`; break;
    case 'layer.audit': out.issues = [{ rule: 'LAY-01', msg: 'Calque « 0 » utilisé pour une polyligne (zone)', severity: 'Majeure' }, { rule: 'LAY-02', msg: 'DEFPOINTS présent avec entité', severity: 'Mineure' }]; break;
    case 'layer.groupBy': { const g: Record<string, number> = {}; firstEntInput().forEach(e => { g[e.layer] = (g[e.layer] || 0) + 1; }); out.groups = g; break; }
    case 'block.list': out.blocks = BLOCK_ROWS.map(b => b.name); break;
    case 'block.count': { const name = String(prm.blockName || 'PT-A1'); const pool = hasEntInput ? firstEntInput() : ents; out.count = pool.filter(e => e.block === name).length; break; }
    case 'block.groupBy': { const g: Record<string, number> = {}; firstEntInput().forEach(e => { if (e.block) g[e.block] = (g[e.block] || 0) + 1; }); out.groups = g; break; }
    case 'block.attributes': case 'anno.numbering': out.table = { __type: 'DataTable', rows: firstEntInput().filter(e => e.block || e.mark).map((e, i) => ({ Handle: e.handle, MARK: id === 'anno.numbering' ? `${inp.prefix || 'PT-'}${201 + i}` : (e.mark || '—'), Block: e.block || '—', Layer: e.layer, X: Math.round(e.x), Y: Math.round(e.y) })) }; break;
    case 'block.unused': out.blocks = BLOCK_ROWS.filter(b => b.unused).map(b => b.name); break;
    case 'block.replace': out.count = firstEntInput().filter(e => e.block).length; break;
    case 'anno.findReplace': { const f = String(inp.find || 'PT-'); out.count = firstEntInput().filter(e => (e.text || e.mark || '').includes(f)).length; break; }
    case 'anno.audit': out.issues = (hasEntInput ? firstEntInput() : ents).filter(e => e.type === 'TEXT' && ((e.hText || 25) < 15 || !e.text)).map(e => ({ handle: e.handle, msg: !e.text ? 'Texte vide' : `Hauteur ${e.hText} < standard 25`, severity: 'Mineure' })); break;
    case 'core.count': out.count = (inp.list && typeof inp.list === 'object' && Array.isArray((inp.list as { entities?: unknown }).entities)) ? ((inp.list as { entities: unknown[] }).entities.length) : Array.isArray(inp.list) ? inp.list.length : asEnts(inp.list).length || asList(inp.list).length; break;
    case 'core.sum': { const l = firstEntInput(); out.sum = l.length ? l.reduce((s, e) => s + e.length, 0) : asList(inp.list).reduce((s: number, x) => s + num(x), 0); break; }
    case 'core.sort': { const by = String(prm.by || 'X'); out.sorted = [...firstEntInput()].sort((a, b) => by === 'Length' ? a.length - b.length : by === 'Area' ? a.area - b.area : by === 'Handle' ? a.handle.localeCompare(b.handle) : a.x - b.x); break; }
    case 'core.math': { const a = num(inp.a, 12), b = num(inp.b, 3), op = String(prm.op || '+'); out.result = op === '+' ? a + b : op === '−' ? a - b : op === '×' ? a * b : op === '÷' ? (b ? a / b : 0) : op === 'min' ? Math.min(a, b) : Math.max(a, b); break; }
    case 'core.if': out.result = (inp.condition !== false ? inp.ifTrue : inp.ifFalse) ?? inp.ifTrue ?? inp.ifFalse ?? '—'; break;
    case 'core.watch': out.value = inp.value; break;
    case 'core.string': out.result = `${inp.text ?? ''}${inp.value !== undefined ? (Array.isArray((inp.value as { entities?: unknown })?.entities) ? ((inp.value as { entities: unknown[] }).entities.length + ' entités') : String(inp.value)) : ''}`; break;
    case 'py.script': {
      const code = String(prm.code || ''); const l = firstEntInput();
      if (/STRUCTURE/.test(code)) out.result = sel(l.filter(e => e.layer === 'STRUCTURE'));
      else if (/sum\(/i.test(code) || /longueur/i.test(code)) out.result = l.reduce((s, e) => s + e.length, 0);
      else if (/centroid/i.test(code)) out.result = l.length ? { x: l.reduce((s, e) => s + e.x, 0) / l.length, y: l.reduce((s, e) => s + e.y, 0) / l.length, z: 0 } : { x: 0, y: 0, z: 0 };
      else out.result = sel(l);
      break;
    }
    case 'py.filter': {
      const expr = String(prm.expr || "layer == 'STRUCTURE'"); const l = firstEntInput();
      const f = expr.includes('STRUCTURE') ? l.filter(e => e.layer === 'STRUCTURE') : expr.includes('length') ? l.filter(e => e.length > 100) : expr.includes('INSERT') ? l.filter(e => e.type === 'INSERT') : expr.includes('z >') ? l.filter(e => e.z > 0) : l.filter(e => e.x > 250);
      out.filtered = sel(f); break;
    }
    case 'py.stats': { const vals = firstEntInput().length ? firstEntInput().map(e => e.length).filter(v => v > 0) : asList(inp.values).map(v => num(v)); const s = [...vals].sort((a, b) => a - b); out.stats = vals.length ? { n: vals.length, moyenne: +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1), médiane: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1] } : { n: 0 }; break; }
    case 'py.json': out.json = JSON.stringify(inp.value ?? sel(firstEntInput()), null, 1).slice(0, 400); break;
    case 'cs.nativeSelection': out.selection = sel(ents.filter(e => e.layer === String(prm.layer || 'PT-STRUCT'))); break;
    case 'cs.transaction': out.status = `Transaction C# (démo) — ${firstEntInput().length} entité(s)`; break;
    case 'cs.validate': out.issues = [{ rule: 'CS-01', msg: '1 référence externe résolue (démo)', severity: 'Info' }]; break;
    case 'cs.bridgeHealth': {
      const b = ctx.bridge || { version: '3.0.0', port: 5280, target: 'R25.1 (2026 / net8.0-windows)', verified: false };
      out.status = { ok: false, simulated: true, mode: 'demo-offline', note: 'Passez en Bridge Réel (Live) pour interroger 127.0.0.1', endpoint: `127.0.0.1:${b.port}`, version: b.version };
      out.ok = false;
      hasWarning = true;
      break;
    }
    case 'cs.bridgeSelfTest':
      out.report = { passed: false, simulated: true, note: 'Non exécuté dans AutoCAD (mode démo hors-ligne)' };
      out.passed = false;
      hasWarning = true;
      break;
    case 'cs.bridgeCommand': {
      const cmd = String(inp.command || 'KJLASTUDIO_STATUS');
      out.status = `DÉMO HORS-LIGNE — non envoyée à AutoCAD : ${cmd}`;
      hasWarning = true;
      break;
    }
    case 'cs.bridgeVerify':
      out.report = { ok: false, note: 'Utilisez executeNodeAsync pour lancer les 12 vraies sondes HTTP.' };
      out.ok = false;
      break;
    case 'xl.export': case 'xl.table': case 'xl.merge': {
      const rows = buildExcelRows(inp, firstEntInput());
      const rawName = String(inp.path || 'inventaire_R+2.xlsx').split(/[\\/]/).pop() || 'inventaire_R+2.xlsx';
      const finalName = withNoOverwrite(rawName, bricks);
      out.table = { __type: 'DataTable', rows }; out.rows = rows.length; out.workbook = `${finalName} (${rows.length} lignes)`; break;
    }
    case 'xl.readCell': out.value = ({ B4: 'PT-104', C2: 'STRUCTURE' } as Record<string, string>)[String(inp.cell || 'B4')] || '—'; break;
    case 'qa.audit': {
      const tol = num(bOpts.tolerance, 0.01);
      const minH = num(bOpts.minTextHeight, 0);
      const pool = hasEntInput && firstEntInput().length && prm.scope === 'input' ? firstEntInput() : ents;
      const issues: { rule: string; handle: string; msg: string; severity: string; expected: string; actual: string; fix: string }[] = [];
      const seen = new Set<string>();
      pool.forEach(e => {
        if (bOpts.checkDefpoints !== false && e.layer === 'DEFPOINTS') issues.push({ rule: 'QA-01', handle: e.handle, msg: 'Entité sur DEFPOINTS', severity: 'Majeure', expected: 'Calque métier', actual: 'DEFPOINTS', fix: `Déplacer vers ${String(bOpts.fallbackLayer || 'STRUCTURE')}` });
        if (bOpts.checkLayer0 !== false && e.layer === '0' && e.type === 'LWPOLYLINE') issues.push({ rule: 'QA-02', handle: e.handle, msg: 'Zone sur calque 0', severity: 'Majeure', expected: 'ELECTRICITE', actual: '0', fix: 'Changer de calque' });
        if (bOpts.checkEmptyText !== false && e.type === 'TEXT' && !e.text) issues.push({ rule: 'QA-03', handle: e.handle, msg: 'Texte vide', severity: 'Mineure', expected: 'Contenu texte', actual: '(vide)', fix: 'Supprimer ou compléter' });
        if (minH > 0 && e.type === 'TEXT' && e.text && (e.hText || 25) < minH) issues.push({ rule: 'QA-07', handle: e.handle, msg: `Hauteur texte ${e.hText} < ${minH}`, severity: 'Mineure', expected: `≥ ${minH}`, actual: String(e.hText), fix: 'Ajuster hauteur' });
        if (bOpts.checkZeroLength !== false && e.type === 'LINE' && e.length <= tol) issues.push({ rule: 'QA-04', handle: e.handle, msg: 'Longueur nulle', severity: 'Majeure', expected: `> ${tol}`, actual: String(e.length), fix: 'Supprimer' });
        if (bOpts.checkMissingMark !== false && e.type === 'INSERT' && !e.mark) issues.push({ rule: 'QA-05', handle: e.handle, msg: 'Attribut MARK manquant', severity: 'Majeure', expected: 'MARK renseigné', actual: '(manquant)', fix: 'Compléter attribut' });
        if (e.x > 600 || e.y > 400) issues.push({ rule: 'QA-06', handle: e.handle, msg: 'Hors limites du dessin', severity: 'Critique', expected: '0–600 / 0–400', actual: `${Math.round(e.x)}, ${Math.round(e.y)}`, fix: 'Repositionner' });
        if (bOpts.checkDuplicates) {
          const k = `${e.type}|${e.layer}|${Math.round(e.x / tol)}|${Math.round(e.y / tol)}|${Math.round(e.length / tol)}`;
          if (seen.has(k)) issues.push({ rule: 'CL-01', handle: e.handle, msg: `Doublon (tol=${tol})`, severity: 'Majeure', expected: 'Unique', actual: 'Doublon', fix: 'OVERKILL' });
          else seen.add(k);
        }
      });
      out.issues = issues; out.score = Math.max(0, 100 - issues.length * 9); break;
    }
    case 'qa.duplicates': {
      const tol = num(bOpts.tolerance, 0.01);
      const pool = hasEntInput ? firstEntInput() : ents;
      const r = applyBricksToEntities(pool, [makeBrick('aux.overkill', { tolerance: tol })], { layers });
      const kept = new Set(r.entities.map(e => e.handle));
      out.issues = pool.filter(e => !kept.has(e.handle)).map(e => ({ rule: 'CL-01', handle: e.handle, msg: `Doublon géométrique (tol=${tol})`, severity: 'Majeure' }));
      break;
    }
    case 'qa.purgeReport': out.report = { unusedLayers: layers.filter(l => !ents.some(e => e.layer === l.name)).length, unusedBlocks: BLOCK_ROWS.filter(b => b.unused).length, zeroLength: ents.filter(e => e.type === 'LINE' && e.length === 0).length, emptyText: ents.filter(e => e.type === 'TEXT' && !e.text).length }; break;
    case 'file.batch': out.report = { __type: 'DataTable', rows: [{ Fichier: 'PLAN_R+2.dwg', Statut: 'OK', Entités: 248 }, { Fichier: 'PLAN_R+3.dwg', Statut: 'OK', Entités: 231 }, { Fichier: 'COUPE_A.dwg', Statut: 'Échec — XREF manquante', Entités: 0 }] }; break;
    case 'file.exportPdf': out.path = withNoOverwrite('C:\\Exports\\PLAN_ETAGE_R+2.pdf', bricks); break;
    case 'file.exportDxf': out.path = withNoOverwrite('C:\\Exports\\PLAN_ETAGE_R+2.dxf', bricks); break;
    case 'file.quantity': {
      const byLayer: Record<string, { n: number; len: number; area: number }> = {};
      firstEntInput().forEach(e => { byLayer[e.layer] = byLayer[e.layer] || { n: 0, len: 0, area: 0 }; byLayer[e.layer].n++; byLayer[e.layer].len += e.length; byLayer[e.layer].area += e.area; });
      out.quantities = { __type: 'DataTable', rows: Object.entries(byLayer).map(([layer, v]) => ({ Layer: layer, Count: v.n, Length: Math.round(v.len * 100) / 100, Area: Math.round(v.area * 100) / 100 })) };
      break;
    }
    // ===== PIPELINES & AUXILIAIRES =====
    case 'pipe.chain':
    case 'pipe.transaction': {
      const seed = hasEntInput ? firstEntInput() : ents;
      const res = applyBricksToEntities(seed, bricks, {
        layers,
        stopOnError: prm.stopOnError !== false,
        rollbackOnError: prm.rollbackOnError !== false,
      });
      traces.push(...res.traces);
      hasWarning = hasWarning || res.hasWarning;
      highlightHandles = res.highlightHandles;
      zoomRequested = Boolean(res.zoomRequested);
      out.entities = sel(res.entities);
      if (id === 'pipe.chain') {
        out.trace = { __type: 'DataTable', rows: res.traces.map((t, i) => ({ '#': i + 1, Brique: `[${t.key}] ${t.name}`, Statut: t.status, In: t.inCount, Out: t.outCount, ms: t.ms, Résumé: t.summary })) };
        out.ok = true;
      } else {
        out.status = `${String(prm.name || 'TX-KJL')} : ${res.traces.filter(t => t.status === 'ok').length} étape(s) · ${res.entities.length} ent. (${ctx.simulation ? 'dry-run' : 'commit'})`;
      }
      break;
    }
    case 'pipe.branch': {
      const field = String(prm.field || 'layer');
      const op = String(prm.op || 'equals');
      const val = String(prm.value || '').toLowerCase();
      const matched: CadEnt[] = [];
      const rejected: CadEnt[] = [];
      for (const e of firstEntInput()) {
        const raw = String(field === 'layer' ? e.layer : field === 'type' ? e.type : field === 'block' ? (e.block || '') : (e.mark || ''));
        const ok = op === 'notEmpty' ? raw.trim().length > 0
          : op === 'startsWith' ? raw.toLowerCase().startsWith(val)
          : op === 'contains' ? raw.toLowerCase().includes(val)
          : raw.toLowerCase() === val;
        (ok ? matched : rejected).push(e);
      }
      out.matched = sel(matched); out.rejected = sel(rejected); break;
    }
    case 'pipe.merge': {
      const a = asEnts(inp.a), b = asEnts(inp.b);
      const mode = String(prm.mode || 'Union');
      const setB = new Set(b.map(e => e.handle));
      if (mode === 'Intersection') out.selection = sel(a.filter(e => setB.has(e.handle)));
      else if (mode.startsWith('Diff')) out.selection = sel(a.filter(e => !setB.has(e.handle)));
      else {
        const map = new Map<string, CadEnt>();
        [...a, ...b].forEach(e => map.set(e.handle, e));
        out.selection = sel(Array.from(map.values()));
      }
      break;
    }
    case 'pipe.guard': {
      const l = firstEntInput();
      const mn = num(prm.min, 1), mx = num(prm.max, 0);
      const valid = l.length >= mn && (mx <= 0 || l.length <= mx);
      if (!valid && String(prm.onFail || 'Bloquer') === 'Bloquer') {
        throw new Error(`Garde bloquée : ${l.length} entité(s) hors [${mn}, ${mx > 0 ? mx : '∞'}]`);
      }
      if (!valid) hasWarning = true;
      out.entities = sel(l); out.valid = valid; break;
    }
    case 'pipe.foreach': {
      const groups = new Map<string, CadEnt[]>();
      for (const e of firstEntInput()) {
        const arr = groups.get(e.layer) || [];
        arr.push(e); groups.set(e.layer, arr);
      }
      const allOut: CadEnt[] = [];
      const rows: Record<string, string | number>[] = [];
      for (const [lay, grp] of groups) {
        const r = applyBricksToEntities(grp, bricks, { layers });
        allOut.push(...r.entities);
        hasWarning = hasWarning || r.hasWarning;
        rows.push({ Calque: lay, Entrée: grp.length, Sortie: r.entities.length, Briques: r.traces.filter(t => t.status === 'ok').length });
      }
      out.entities = sel(allOut);
      out.summary = { __type: 'DataTable', rows };
      break;
    }
    case 'aux.osnap': {
      const r = applyBricksToEntities(firstEntInput(), [makeBrick('aux.osnap', { grid: num(prm.grid, 10), snapZ: Boolean(prm.snapZ) })], { layers });
      out.entities = sel(r.entities); break;
    }
    case 'aux.ucs': {
      const r = applyBricksToEntities(firstEntInput(), [makeBrick('aux.ucs', { dir: String(prm.dir || 'WCS→UCS'), ox: num(prm.ox), oy: num(prm.oy), angle: num(prm.angle) })], { layers });
      out.entities = sel(r.entities); break;
    }
    case 'aux.units': {
      const r = applyBricksToEntities(firstEntInput(), [makeBrick('aux.units', { from: String(prm.from || 'mm'), to: String(prm.to || 'm'), scaleCoords: false })], { layers });
      out.entities = sel(r.entities); break;
    }
    case 'aux.overkill': {
      const src = firstEntInput();
      const r = applyBricksToEntities(src, [makeBrick('aux.overkill', { tolerance: num(prm.tolerance, 0.01), ignoreLayer: Boolean(prm.ignoreLayer) })], { layers });
      out.entities = sel(r.entities); out.removed = src.length - r.entities.length; break;
    }
    case 'aux.flatten': {
      const r = applyBricksToEntities(firstEntInput(), [makeBrick('mod.flatten', { targetZ: num(prm.targetZ, 0) })], { layers });
      out.entities = sel(r.entities); break;
    }
    default: {
      def.outs.forEach(o => {
        const same = Object.values(inp).find(v => v !== undefined);
        out[o.name] = o.type === 'String' ? `${def.name} — OK` : o.type === 'Integer' || o.type === 'Float' ? firstEntInput().length : o.type === 'SelectionSet' || o.type === 'List' ? sel(firstEntInput()) : same;
      });
    }
  }

  let finalOut = out;
  if (!isPipelineNode) {
    const post = applyPostBricksToOutputs(out, bricks, layers);
    finalOut = post.outputs;
    traces.push(...post.traces);
    hasWarning = hasWarning || post.hasWarning;
    if (post.highlightHandles) highlightHandles = post.highlightHandles;
    if (post.zoomRequested) zoomRequested = true;
  }

  return { outputs: finalOut, traces, hasWarning, highlightHandles, zoomRequested, isPureCore };
}

/** Exécution synchrone rétro-compatible (mode démo/local + briques). */
export function executeNode(node: WNode, edges: WEdge[], byId: Map<string, WNode>, ctx: ExecCtx): Record<string, unknown> {
  const def = nodeDef(node.defId);
  const inp = resolveInputs(node, edges, byId);
  const bricks = node.bricks || [];
  try {
    const res = executeCoreLocal(node, inp, ctx, bricks);
    node.inputs = inp;
    node.brickTraces = res.traces;
    node.lastPrompt = formatAcadPrompt(def, bricks);
    return res.outputs;
  } catch (err) {
    throw new Error(def.code + ' : ' + (err instanceof Error ? err.message : 'erreur d’exécution'));
  }
}

/**
 * Exécution asynchrone complète :
 * - En mode `live` (Bridge Réel), appelle réellement KJLAutomationStudioBridge sur 127.0.0.1:5280 (zéro fallback mock).
 * - Exécute les briques AutoCAD (PRÉ / OPTION / POST) et les pipelines atomiques.
 */
export async function executeNodeAsync(
  node: WNode,
  edges: WEdge[],
  byId: Map<string, WNode>,
  ctx: ExecCtx,
): Promise<NodeExecResult> {
  const def = nodeDef(node.defId);
  const inp = resolveInputs(node, edges, byId);
  const bricks = node.bricks || [];
  const layers = ctx.layers || INITIAL_LAYERS;
  const lastPrompt = formatAcadPrompt(def, bricks);

  try {
    // cs.bridgeVerify est TOUJOURS une vraie sonde HTTP (jamais un mock)
    if (def.id === 'cs.bridgeVerify' && ctx.bridgeSettings) {
      const rep = await runRealBridgeTestSuite(ctx.bridgeSettings, { viaFlask: ctx.bridgeSettings.viaFlask, checkFlask: Boolean(ctx.bridgeSettings.viaFlask) });
      if (!rep.ok) {
        throw new Error(`Vérification réelle échouée (${rep.passed}/${rep.total} PASS, ${rep.failed} ÉCHEC) sur ${rep.endpoint}`);
      }
      return {
        outputs: { report: { ok: rep.ok, passed: rep.passed, total: rep.total, pid: rep.serverInfo?.pid, version: rep.serverInfo?.version }, ok: true },
        inputs: inp, brickTraces: optionTraces(bricks), hasWarning: rep.warnings > 0,
        execSource: ctx.bridgeSettings.viaFlask ? 'live-flask' : 'live-direct', lastPrompt,
      };
    }

    // Mode Bridge Réel (Live)
    if (ctx.bridgeSettings?.runMode === 'live') {
      let firstEnts: CadEnt[] = [];
      for (const k of Object.keys(inp)) { const l = asEnts(inp[k]); if (l.length) { firstEnts = l; break; } }
      const live = await tryExecuteLive(node, inp, firstEnts, bricks, ctx);
      if (live) {
        let outputs = live.outputs;
        const traces: BrickTrace[] = live.traces ? [...live.traces] : [...optionTraces(bricks)];
        let hasWarning = Boolean(live.hasWarning);
        let highlightHandles: string[] | undefined;
        let zoomRequested = false;
        // Applique les briques post client-side (ex. units, round, renumber, guard, highlight) sur les nœuds hors pipeline
        if (!live.traces && bricks.length) {
          const post = applyPostBricksToOutputs(outputs, bricks, layers);
          outputs = post.outputs;
          traces.push(...post.traces);
          hasWarning = hasWarning || post.hasWarning;
          highlightHandles = post.highlightHandles;
          zoomRequested = Boolean(post.zoomRequested);
        }
        return { outputs, inputs: inp, brickTraces: traces, hasWarning, execSource: live.source, lastPrompt, highlightHandles, zoomRequested };
      }
    }

    const res = executeCoreLocal(node, inp, ctx, bricks);
    return {
      outputs: res.outputs,
      inputs: inp,
      brickTraces: res.traces,
      hasWarning: res.hasWarning,
      execSource: res.isPureCore ? 'local-core' : 'demo',
      lastPrompt,
      highlightHandles: res.highlightHandles,
      zoomRequested: res.zoomRequested,
    };
  } catch (err) {
    const wrapped = new Error(def.code + ' : ' + (err instanceof Error ? err.message : 'erreur d’exécution')) as Error & { brickTraces?: BrickTrace[] };
    if (err && typeof err === 'object' && 'brickTraces' in err) {
      wrapped.brickTraces = (err as { brickTraces?: BrickTrace[] }).brickTraces;
    }
    throw wrapped;
  }
}

import { BLOCK_ROWS, CadEnt, DOCUMENT, LayerRow } from '../catalog';
import { ACAD_RELEASES, BridgeSettings, DEFAULT_AUTH_HEADER } from './acadMatrix';

export interface BridgeEndpointSpec {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  label: string;
  desc: string;
  sampleBody?: string;
}

export const BRIDGE_ENDPOINTS: BridgeEndpointSpec[] = [
  { id: 'health', method: 'GET', path: '/health', label: 'Health Check', desc: 'État réel du serveur loopback (PID, version, TFM, simulated=false, file).' },
  { id: 'ping', method: 'GET', path: '/api/v1/ping?nonce=kjl_probe_1', label: 'Ping Nonce', desc: 'Écho de nonce dynamique (preuve serveur vivant, anti-cache / anti-mock).' },
  { id: 'caps', method: 'GET', path: '/api/v1/capabilities', label: 'Capabilities v1.2', desc: 'Contrat v1.2, endpoints exposés, support briques & pipeline atomique.' },
  { id: 'selftest', method: 'POST', path: '/api/v1/selftest', label: 'Self-Test natif', desc: 'Thread principal + LockDocument + Handle roundtrip + écriture/rollback tr.Abort().', sampleBody: '{}' },
  { id: 'doc', method: 'GET', path: '/api/v1/document/active', label: 'Document actif', desc: 'Nom, chemin, FingerprintGuid, unités, layout et limites EXTMIN/EXTMAX.' },
  { id: 'layers', method: 'GET', path: '/api/v1/layers', label: 'Lister les calques', desc: 'Table des calques (Handle hex, nom, état On/Lock/Freeze/Plot).' },
  {
    id: 'layerState', method: 'POST', path: '/api/v1/layers/state', label: 'État d’un calque',
    desc: 'Modifie On/Off, Lock, Freeze, couleur ACI ou CLAYER (-LAYER).',
    sampleBody: JSON.stringify({ name: 'STRUCTURE', on: true, locked: false, setCurrent: true, simulation: true }, null, 2),
  },
  { id: 'blocks', method: 'GET', path: '/api/v1/blocks', label: 'Lister les blocs', desc: 'Définitions de blocs, occurrences (incl. dynamiques anonymes), XREF et inutilisés.' },
  {
    id: 'select', method: 'POST', path: '/api/v1/selection/query', label: 'Sélection + Briques',
    desc: 'Sélection filtrée avec options AutoCAD (space, skipLocked, excludeLayers, deduplicate, sortBy, highlight).',
    sampleBody: JSON.stringify({
      logic: 'AND', space: 'Model', layer: 'STRUCTURE', etype: 'INSERT',
      blockPrefix: 'PT-', markContains: 'PT', xMin: 100, xMax: 500,
      skipLocked: true, skipFrozen: true, excludeLayers: 'DEFPOINTS',
      deduplicate: true, tolerance: 0.01, sortBy: 'X', sortDir: 'ASC', limit: 100,
    }, null, 2),
  },
  {
    id: 'create', method: 'POST', path: '/api/v1/entities/create', label: 'Créer une entité',
    desc: 'LINE, CIRCLE, ARC, RECTANGLE, LWPOLYLINE, TEXT, MTEXT, INSERT + options (simulation: true par défaut).',
    sampleBody: JSON.stringify({ kind: 'CIRCLE', layer: 'STRUCTURE', autoCreateLayer: true, x: 250, y: 180, elevation: 0, radius: 75, colorIndex: 4, osnapGrid: 5, simulation: true }, null, 2),
  },
  {
    id: 'modify', method: 'POST', path: '/api/v1/entities/modify', label: 'Modifier + Options',
    desc: 'MOVE, COPY (réseau), ROTATE (réf/copie), SCALE, MIRROR, CHANGE_LAYER, CLOSE_POLY, ERASE.',
    sampleBody: JSON.stringify({ op: 'COPY', handles: ['2A1F'], dx: 120, dy: 0, copies: 3, keepSource: true, skipLocked: true, simulation: true }, null, 2),
  },
  {
    id: 'audit', method: 'POST', path: '/api/v1/qa/audit', label: 'Audit QA/QC + Règles',
    desc: 'DEFPOINTS, calque 0, longueur nulle, texte vide, hauteur min, MARK, polylignes ouvertes, OVERKILL.',
    sampleBody: JSON.stringify({ checkDefpoints: true, checkLayer0: true, checkZeroLength: true, checkEmptyText: true, checkDuplicates: true, tolerance: 0.01, autoFix: false, simulation: true }, null, 2),
  },
  {
    id: 'pipeline', method: 'POST', path: '/api/v1/pipeline/execute', label: 'Pipeline atomique',
    desc: 'Exécute une chaîne de briques/sous-tâches sous un unique LockDocument + Transaction englobante.',
    sampleBody: JSON.stringify({
      name: 'Pipeline-PT-Controle',
      simulation: true,
      atomic: true,
      stopOnError: true,
      rollbackOnError: true,
      steps: [
        { id: 's1', op: 'select', label: 'Sélectionner ModelSpace', params: { space: 'Model', limit: 200 } },
        { id: 's2', op: 'skip_locked', label: '[V] Ignorer verrouillés', params: { skipFrozen: true } },
        { id: 's3', op: 'filter_exclude', label: '[Re] Exclure DEFPOINTS', params: { excludeLayers: 'DEFPOINTS' } },
        { id: 's4', op: 'overkill', label: '[Ok] Dédupliquer', params: { tolerance: 0.01 } },
        { id: 's5', op: 'sort', label: '[Tr] Trier par X', params: { by: 'X', dir: 'ASC' } },
        { id: 's6', op: 'guard', label: '[Gd] Garde min 0', params: { min: 0 } },
      ],
    }, null, 2),
  },
  {
    id: 'cmd', method: 'POST', path: '/api/v1/command/execute', label: 'Exécuter commande',
    desc: 'Envoie une commande AutoCAD via SendStringToExecute (protégé par simulation).',
    sampleBody: JSON.stringify({ command: 'KJLASTUDIO_STATUS', simulation: true }, null, 2),
  },
];

export interface BridgeCallResult {
  ok: boolean;
  status: number;
  elapsedMs: number;
  source: 'live-direct' | 'live-flask' | 'offline-demo';
  url: string;
  data: unknown;
}

export function buildBridgeUrl(settings: BridgeSettings, path: string, viaFlask: boolean): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (!viaFlask) return `http://127.0.0.1:${settings.port}${cleanPath}`;
  const [pathname, qs] = cleanPath.split('?', 2);
  const expected = `port=${settings.port}&expectedAppId=${encodeURIComponent(settings.appId)}&expectedService=${encodeURIComponent(settings.bundleName)}`;
  const suffix = qs ? `${expected}&${qs}` : expected;
  return `http://127.0.0.1:${settings.flaskPort}/api/bridge/proxy${pathname}?${suffix}`;
}

/**
 * Appel HTTP REEL vers KJLAutomationStudioBridge (127.0.0.1:5280) ou via le proxy Flask.
 * Ne bascule JAMAIS silencieusement sur un mock.
 */
export async function callLiveEndpoint(
  settings: BridgeSettings,
  method: 'GET' | 'POST',
  path: string,
  body: string | undefined,
  viaFlask: boolean,
  tokenOverride?: string,
  timeoutMs = 6000,
): Promise<BridgeCallResult> {
  const url = buildBridgeUrl(settings, path, viaFlask);
  const headers: Record<string, string> = {};
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  const tok = tokenOverride !== undefined ? tokenOverride : (settings.requireToken ? settings.authToken : '');
  const authHdr = settings.authHeader || DEFAULT_AUTH_HEADER;
  // Flask exige toujours le jeton API, y compris pour les sondes publiques du bridge C#.
  if (viaFlask && settings.authToken) headers[DEFAULT_AUTH_HEADER] = settings.authToken;
  if (tok) headers[authHdr] = tok;

  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? (body ?? '{}') : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const text = await resp.text();
    let data: unknown = text;
    if (text.trim()) {
      try { data = JSON.parse(text); } catch { /* plain text */ }
    }
    return {
      ok: resp.ok,
      status: resp.status,
      elapsedMs: Math.max(1, Math.round((performance.now() - t0) * 10) / 10),
      source: viaFlask ? 'live-flask' : 'live-direct',
      url,
      data,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      elapsedMs: Math.max(1, Math.round((performance.now() - t0) * 10) / 10),
      source: viaFlask ? 'live-flask' : 'live-direct',
      url,
      data: {
        ok: false,
        error: {
          code: isAbort ? 'TIMEOUT' : 'UNREACHABLE',
          message: isAbort ? `Délai dépassé (${timeoutMs} ms) sur ${url}` : (err instanceof Error ? err.message : 'Connexion refusée'),
          hint: viaFlask
            ? `Démarrez le backend local : python backend/bridge_deployer.py (port ${settings.flaskPort}).`
            : `Vérifiez qu'AutoCAD est ouvert avec ${settings.bundleName}.bundle chargé et tapez ${settings.commandPrefix || 'KJLASTUDIO_'}START (port ${settings.port}). Depuis un aperçu HTTPS distant, le navigateur bloque http://127.0.0.1 : lancez l'app en local (npm run dev / Electron).`,
        },
      },
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export interface AutoCadSdkInfo { version: string; major: number; path?: string }
export interface AutoCadBundleEntry {
  seriesMin: string; seriesMax: string; seriesMinNum: number | null; seriesMaxNum: number | null;
  module: string; exists: boolean; moduleFile?: string;
}
export interface AutoCadBundleInfo {
  root: string; appVersion: string | null; manifestPresent: boolean; entries: AutoCadBundleEntry[]; error: string | null;
}
export interface AutoCadInstallation {
  year: number | null; series: string | null; seriesNum: number | null; supported: boolean; reason: string | null;
  isLt: boolean; name: string; source: string; releaseKey: string; productKey: string;
  installDir: string; exePath: string; exeExists: boolean;
  sdkDllsPresent: string[]; sdkDllsMissing: string[]; sdkComplete: boolean;
  tfm: string | null; requiredRuntime: string | null; requiredSdkMajor: number | null;
  sdkAvailable: boolean; pluginForThisVersion: boolean; runningInstances: number;
}
export interface AutoCadOtherPlugin {
  folder: string; path: string; scope: string; name: string | null; appVersion: string | null;
  productCode: string | null; upgradeCode: string | null; commands: string[]; isLegacyKjl?: boolean;
}
export interface AutoCadPluginConflict { kind: 'productCode' | 'upgradeCode' | 'name' | 'command'; plugin: string; value: string; detail: string }
export interface AutoCadPrerequisite { id: string; label: string; ok: boolean; detail: string; why: string; neededFor: number[] }
export interface AutoCadRunningProcess { pid: number; name?: string; path?: string; title?: string }
export interface AutoCadInventory {
  ok: boolean; windows: boolean; message?: string | null; bundleName?: string; error?: string | null;
  installations: AutoCadInstallation[]; supportedInstallations?: number; detectedYears: number[];
  supportedYears: number[]; running: AutoCadRunningProcess[]; runningCount: number;
  dotnetSdks: AutoCadSdkInfo[]; dotnetMessage?: string | null; prerequisites: AutoCadPrerequisite[];
  bundles?: AutoCadBundleInfo[]; bundle: AutoCadBundleInfo | null;
  otherPlugins?: AutoCadOtherPlugin[]; conflicts?: AutoCadPluginConflict[];
  warnings?: string[]; scannedAt: string;
}

export type FlaskBridgeEndpoint =
  | '/api/bridge/inventory'
  | '/api/bridge/environment'
  | '/api/bridge/pipeline'
  | '/api/bridge/rollback'
  | '/api/bridge/uninstall'
  | '/api/bridge/verify-live'
  | '/api/bridge/verify-bundle'
  | '/api/bridge/run-tests'
  | '/api/bridge/python/execute';

export async function callFlaskDeployer(
  settings: BridgeSettings,
  endpoint: FlaskBridgeEndpoint | `/api/bridge/inventory?${string}`,
  method: 'GET' | 'POST',
  payload?: Record<string, unknown>,
  timeoutMs = 120000,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  const url = `http://127.0.0.1:${settings.flaskPort}${endpoint}`;
  const headers: Record<string, string> = { [DEFAULT_AUTH_HEADER]: settings.authToken };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(payload || {}) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
    });
    const data = (await resp.json()) as Record<string, unknown>;
    return { ok: resp.ok && Boolean(data.ok), status: resp.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: {
        ok: false,
        error: `Backend Flask injoignable sur ${url} (${err instanceof Error ? err.message : 'réseau'}). Lancez « python backend\\bridge_deployer.py » sur Windows.`,
      },
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export interface XlsxSheetPayload {
  name: string;
  rows: Record<string, string | number>[];
}

/** Génère un vrai classeur via OpenPyXL puis déclenche son téléchargement dans le navigateur. */
export async function downloadXlsxFromBackend(
  settings: BridgeSettings,
  sheets: XlsxSheetPayload[],
  filename: string,
): Promise<{ ok: boolean; error?: string; rows?: number }> {
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), 30000);
  try {
    const resp = await fetch(`http://127.0.0.1:${settings.flaskPort}/api/bridge/export/xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEFAULT_AUTH_HEADER]: settings.authToken },
      body: JSON.stringify({ sheets, filename }),
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!resp.ok) {
      const data = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` })) as { error?: string };
      return { ok: false, error: String(data.error || `HTTP ${resp.status}`) };
    }
    const blob = await resp.blob();
    if (!blob.size) return { ok: false, error: 'Le classeur généré est vide.' };
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename.toLowerCase().endsWith('.xlsx') ? filename : `${filename}.xlsx`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, rows: Number(resp.headers.get('X-KJL-Rows-Exported') || 0) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Export XLSX impossible.' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

const ACI_HEX: Record<number, string> = {
  1: '#f87171', 2: '#fde047', 3: '#4ade80', 4: '#22d3ee', 5: '#60a5fa', 6: '#f472b6', 7: '#e2e8f0',
  30: '#fb923c', 40: '#fbbf24', 80: '#a3e635',
};

export function mapDtoToCadEnt(raw: Record<string, unknown>): CadEnt {
  const ci = Number(raw.colorIndex ?? 7);
  const type = String(raw.type || 'LINE').toUpperCase();
  return {
    handle: String(raw.handle || '0'),
    type,
    layer: String(raw.layer || '0'),
    block: raw.block ? String(raw.block) : undefined,
    text: raw.text !== undefined && raw.text !== '' ? String(raw.text) : (type === 'TEXT' ? '' : undefined),
    mark: raw.mark ? String(raw.mark) : undefined,
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    z: Number(raw.z ?? 0),
    length: Number(raw.length ?? 0),
    area: Number(raw.area ?? 0),
    rot: Number(raw.rot ?? 0),
    hText: raw.hText ? Number(raw.hText) : undefined,
    color: typeof raw.color === 'string' && raw.color.startsWith('#') ? raw.color : (ACI_HEX[ci] || '#38bdf8'),
    lt: String(raw.lt || 'Continuous'),
  };
}

export interface LiveDwgSnapshot {
  document: { name: string; path: string; identity: string; units: string; layout: string; modelSpaceCount: number };
  layers: LayerRow[];
  entities: CadEnt[];
}

/** Synchronise le vrai DWG actif depuis AutoCAD via le bridge HTTP (aucun fallback mock). */
export async function syncDocumentFromLiveBridge(
  settings: BridgeSettings,
  viaFlask = false,
): Promise<{ ok: true; snapshot: LiveDwgSnapshot } | { ok: false; error: string }> {
  const [docRes, layRes, selRes] = await Promise.all([
    callLiveEndpoint(settings, 'GET', '/api/v1/document/active', undefined, viaFlask),
    callLiveEndpoint(settings, 'GET', '/api/v1/layers', undefined, viaFlask),
    callLiveEndpoint(settings, 'POST', '/api/v1/selection/query', JSON.stringify({ space: 'Model', limit: 1000 }), viaFlask),
  ]);
  if (!docRes.ok || !layRes.ok || !selRes.ok) {
    const failed = [docRes, layRes, selRes].find(r => !r.ok)!;
    const msg = (failed.data as { error?: { message?: string } })?.error?.message || `HTTP ${failed.status}`;
    return { ok: false, error: `Sync DWG impossible (${failed.url}) : ${msg}` };
  }
  const dObj = (docRes.data as { simulated?: boolean; document?: Record<string, unknown> });
  if (dObj.simulated === true) return { ok: false, error: 'Réponse simulée rejetée (simulated=true).' };
  const doc = dObj.document || {};
  const rawEnts = ((selRes.data as { entities?: Record<string, unknown>[] }).entities || []);
  const entities = rawEnts.map(mapDtoToCadEnt);
  const rawLayers = ((layRes.data as { layers?: Record<string, unknown>[] }).layers || []);
  const layers: LayerRow[] = rawLayers.map(l => {
    const name = String(l.name || '0');
    return {
      name,
      color: ACI_HEX[Number(l.colorIndex ?? 7)] || '#94a3b8',
      on: l.on !== false,
      locked: Boolean(l.locked),
      frozen: Boolean(l.frozen),
      count: entities.filter(e => e.layer === name).length,
    };
  });
  return {
    ok: true,
    snapshot: {
      document: {
        name: String(doc.name || 'Drawing.dwg'),
        path: String(doc.path || ''),
        identity: String(doc.identity || ''),
        units: String(doc.units || 'Millimeters'),
        layout: String(doc.layout || 'Model'),
        modelSpaceCount: Number(doc.modelSpaceCount ?? entities.length),
      },
      layers,
      entities,
    },
  };
}

/**
 * Apercu hors-ligne de contrat UNIQUEMENT (clairement marque simulated: true / source: 'offline-demo').
 * N'est JAMAIS appele par la suite de verification reelle ni par le mode Live du workflow.
 */
export function simulateBridgeCall(
  settings: BridgeSettings,
  method: 'GET' | 'POST',
  rawPath: string,
  body: string | undefined,
  ctx: { entities: CadEnt[]; layers: LayerRow[]; connected: boolean; viaFlask: boolean; token?: string; totalRequests: number },
): BridgeCallResult {
  const [path, qs] = rawPath.split('?', 2);
  const rel = ACAD_RELEASES.find(r => r.year === settings.activeAcadYear) || ACAD_RELEASES[11];
  const target = `${rel.series} (${rel.year} / ${rel.tfm})`;
  const url = buildBridgeUrl(settings, rawPath, ctx.viaFlask);

  if (!ctx.connected) {
    return { ok: false, status: 503, elapsedMs: 4, source: 'offline-demo', url, data: { ok: false, simulated: true, error: { code: 'BRIDGE_STOPPED', message: 'Démo hors-ligne arrêtée.' } } };
  }
  if (settings.requireToken && path !== '/health' && path !== '/api/v1/ping' && (ctx.token ?? '') !== settings.authToken) {
    return { ok: false, status: 401, elapsedMs: 2, source: 'offline-demo', url, data: { ok: false, simulated: true, error: { code: 'UNAUTHORIZED', message: `En-tête ${settings.authHeader || 'X-KJL-Studio-Token'} invalide ou manquant.` } } };
  }

  let req: Record<string, unknown> = {};
  if (method === 'POST' && body && body.trim()) {
    try { req = JSON.parse(body) as Record<string, unknown>; }
    catch (e) { return { ok: false, status: 400, elapsedMs: 1, source: 'offline-demo', url, data: { ok: false, simulated: true, error: { code: 'INVALID_JSON', message: e instanceof Error ? e.message : 'JSON invalide' } } }; }
  }

  const elapsedMs = 2;
  let data: unknown;
  switch (path) {
    case '/health':
      data = { ok: true, simulated: true, note: 'APERCU HORS-LIGNE (pas une instance AutoCAD réelle)', appId: settings.appId, service: settings.bundleName, bundleName: settings.bundleName, commandPrefix: settings.commandPrefix, authHeader: settings.authHeader, version: settings.appVersion, contractVersion: '1.3', target, host: '127.0.0.1', port: settings.port, pid: 0, pendingQueue: 0, totalRequests: ctx.totalRequests, requireToken: settings.requireToken, elapsedMs };
      break;
    case '/api/v1/ping': {
      const nonce = new URLSearchParams(qs || '').get('nonce') || '';
      data = { ok: true, pong: true, simulated: true, nonce, requestSeq: ctx.totalRequests, elapsedMs };
      break;
    }
    case '/api/v1/capabilities':
      data = { ok: true, simulated: true, contractVersion: '1.2', pluginVersion: settings.appVersion, target, supportsBricks: true, supportsAtomicPipeline: true, endpoints: BRIDGE_ENDPOINTS.map(e => `${e.method} ${e.path.split('?')[0]}`), persistentId: 'Handle + DocumentFingerprintGuid (jamais ObjectId)', elapsedMs };
      break;
    case '/api/v1/selftest':
      data = { ok: true, simulated: true, passed: true, note: 'Aperçu de contrat uniquement — utilisez « Vérifier le vrai Bridge » pour tester AutoCAD.', target, version: settings.appVersion, checks: [{ id: 'demo_preview', ok: true, detail: 'Non exécuté dans acad.exe' }], elapsedMs };
      break;
    case '/api/v1/document/active':
      data = { ok: true, simulated: true, document: { name: DOCUMENT.name, path: DOCUMENT.path, identity: 'DEMO-9F3C-AUTO' + rel.year, units: 'Millimeters', layout: DOCUMENT.layout, isReadOnly: false, modelSpaceCount: ctx.entities.length, extentsMin: DOCUMENT.extentsMin, extentsMax: DOCUMENT.extentsMax }, elapsedMs };
      break;
    case '/api/v1/layers':
      data = { ok: true, simulated: true, count: ctx.layers.length, layers: ctx.layers.map((l, i) => ({ handle: (0x10 + i).toString(16).toUpperCase(), name: l.name, on: l.on, locked: l.locked, frozen: l.frozen, isCurrent: l.name === 'STRUCTURE' })), elapsedMs };
      break;
    case '/api/v1/layers/state':
      data = { ok: true, simulated: true, simulation: true, name: String(req.name || 'STRUCTURE'), elapsedMs };
      break;
    case '/api/v1/blocks':
      data = { ok: true, simulated: true, count: BLOCK_ROWS.length, blocks: BLOCK_ROWS.map((b, i) => ({ handle: (0x40 + i).toString(16).toUpperCase(), name: b.name, count: ctx.entities.filter(e => e.block === b.name).length, isDynamic: b.dyn, unused: b.unused })), elapsedMs };
      break;
    case '/api/v1/selection/query': {
      const logic = String(req.logic || 'AND').toUpperCase();
      const lockedSet = new Set(ctx.layers.filter(l => (req.skipLocked && l.locked) || (req.skipFrozen && l.frozen)).map(l => l.name));
      const matched = ctx.entities.filter(e => {
        if (lockedSet.has(e.layer)) return false;
        const c: boolean[] = [];
        if (req.layer) c.push(e.layer === String(req.layer));
        if (req.etype) c.push(e.type === String(req.etype).toUpperCase());
        if (req.blockPrefix) c.push((e.block || '').startsWith(String(req.blockPrefix)));
        if (req.markContains) c.push((e.mark || '').includes(String(req.markContains)));
        if (req.xMin !== undefined && req.xMin !== '') c.push(e.x >= Number(req.xMin));
        if (req.xMax !== undefined && req.xMax !== '') c.push(e.x <= Number(req.xMax));
        return !c.length ? true : logic === 'OR' ? c.some(Boolean) : c.every(Boolean);
      });
      data = { ok: true, simulated: true, documentIdentity: 'DEMO-9F3C', totalMatched: matched.length, returned: matched.length, entities: matched.slice(0, 25).map(e => ({ handle: e.handle, type: e.type, layer: e.layer, block: e.block || '', mark: e.mark || '', x: Math.round(e.x), y: Math.round(e.y), z: e.z })), elapsedMs };
      break;
    }
    case '/api/v1/entities/create':
      data = { ok: true, simulated: true, simulation: true, created: false, kind: String(req.kind || 'LINE'), layer: String(req.layer || '0'), elapsedMs };
      break;
    case '/api/v1/entities/modify':
      data = { ok: true, simulated: true, simulation: true, op: String(req.op || 'MOVE'), modified: Array.isArray(req.handles) ? req.handles.length : 0, elapsedMs };
      break;
    case '/api/v1/qa/audit':
      data = { ok: true, simulated: true, score: 73, count: 3, issues: [], elapsedMs };
      break;
    case '/api/v1/pipeline/execute': {
      const steps = Array.isArray(req.steps) ? req.steps : [];
      data = { ok: true, simulated: true, simulation: true, atomic: Boolean(req.atomic ?? true), committed: false, rolledBack: false, steps: steps.map((s, i) => ({ id: (s as { id?: string }).id || `s${i + 1}`, op: (s as { op?: string }).op || 'snapshot', status: 'ok', summary: 'Aperçu hors-ligne' })), elapsedMs };
      break;
    }
    case '/api/v1/command/execute':
      data = { ok: true, simulated: true, simulation: true, queued: String(req.command || `${settings.commandPrefix || 'KJLASTUDIO_'}STATUS`), elapsedMs };
      break;
    default:
      return { ok: false, status: 404, elapsedMs: 1, source: 'offline-demo', url, data: { ok: false, simulated: true, error: { code: 'NOT_FOUND', message: `Endpoint inconnu : ${method} ${path}` } } };
  }
  return { ok: true, status: 200, elapsedMs, source: 'offline-demo', url, data };
}

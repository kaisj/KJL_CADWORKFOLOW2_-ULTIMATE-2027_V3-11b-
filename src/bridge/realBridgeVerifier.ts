/**
 * Suite de verification REELLE du Bridge AutoCAD (12 sondes — ZERO MOCK, ZERO FALLBACK).
 * Utilise exclusivement de vraies requetes HTTP (fetch) vers 127.0.0.1.
 * - Rejette explicitement toute reponse portant `simulated: true`.
 * - Prouve que le serveur est vivant et non-cache via un nonce aleatoire et l'incrementation de `totalRequests`.
 * - Verifie le contrat v1.2, le self-test natif (LockDocument + Transaction + Rollback),
 *   les Handles hex (zero ObjectId), les briques de selection, le pipeline atomique dry-run,
 *   les erreurs 400/404, l'identite unique (appId/service), la securite authHeader (401) et la concurrence.
 */
import { BridgeSettings } from './acadMatrix';
import { callFlaskDeployer, callLiveEndpoint } from './bridgeClient';

export type RealProbeStatus = 'pass' | 'warn' | 'fail' | 'skip';

export interface RealProbeResult {
  id: string;
  name: string;
  category: 'Transport' | 'Anti-Mock' | 'AutoCAD DB' | 'Pipeline' | 'Protocole' | 'Sécurité' | 'Performance';
  status: RealProbeStatus;
  httpStatus: number;
  elapsedMs: number;
  detail: string;
  evidence?: string;
}

export interface RealBridgeReport {
  ok: boolean;
  reachable: boolean;
  realProbe: true;
  viaFlask: boolean;
  endpoint: string;
  ranAt: string;
  passed: number;
  warnings: number;
  failed: number;
  skipped: number;
  total: number;
  serverInfo?: {
    appId?: string;
    service: string;
    version: string;
    contractVersion: string;
    target: string;
    pid: number;
    realAutoCadHost: boolean;
    totalRequests: number;
  };
  latency?: { minMs: number; avgMs: number; maxMs: number };
  tests: RealProbeResult[];
}

const HEX_RE = /^[0-9A-Fa-f]+$/;
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));

function randomNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `kjl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export async function runRealBridgeTestSuite(
  settings: BridgeSettings,
  opts: {
    viaFlask?: boolean;
    token?: string;
    timeoutMs?: number;
    checkFlask?: boolean;
    onProgress?: (partial: RealProbeResult[]) => void;
  } = {},
): Promise<RealBridgeReport> {
  const viaFlask = Boolean(opts.viaFlask);
  const timeoutMs = opts.timeoutMs ?? 4500;
  const token = opts.token !== undefined ? opts.token : (settings.requireToken ? settings.authToken : '');
  const endpoint = viaFlask
    ? `http://127.0.0.1:${settings.flaskPort}/api/bridge/proxy (→ :${settings.port})`
    : `http://127.0.0.1:${settings.port}`;

  const tests: RealProbeResult[] = [];
  const push = (r: RealProbeResult) => {
    tests.push(r);
    opts.onProgress?.([...tests]);
  };

  // T01 — Backend Flask Deployer (optionnel en direct, requis si viaFlask)
  if (opts.checkFlask !== false) {
    const t0 = performance.now();
    const fk = await callFlaskDeployer(settings.flaskPort, '/api/bridge/environment', 'GET', undefined, Math.min(timeoutMs, 2500));
    const ms = Math.max(1, Math.round(performance.now() - t0));
    if (fk.ok) {
      push({ id: 'T01', name: 'Backend Flask /api/bridge', category: 'Transport', status: 'pass', httpStatus: fk.status, elapsedMs: ms, detail: `Flask actif sur 127.0.0.1:${settings.flaskPort} · dotnet=${Boolean(fk.data.dotnetAvailable)}` });
    } else if (viaFlask) {
      push({ id: 'T01', name: 'Backend Flask /api/bridge', category: 'Transport', status: 'fail', httpStatus: fk.status, elapsedMs: ms, detail: String(fk.data.error || 'Flask injoignable') });
    } else {
      push({ id: 'T01', name: 'Backend Flask /api/bridge', category: 'Transport', status: 'warn', httpStatus: fk.status, elapsedMs: ms, detail: `Flask :${settings.flaskPort} non démarré (optionnel en mode Direct C# :${settings.port})` });
    }
  } else {
    push({ id: 'T01', name: 'Backend Flask /api/bridge', category: 'Transport', status: 'skip', httpStatus: 0, elapsedMs: 0, detail: 'Ignoré (test direct C# demandé)' });
  }

  // T02 — GET /health (anti-mock strict)
  const h = await callLiveEndpoint(settings, 'GET', '/health', undefined, viaFlask, '', timeoutMs);
  const hd = isObj(h.data) ? h.data : {};
  let serverInfo: RealBridgeReport['serverInfo'];
  let reachable = false;

  if (!h.ok || hd.ok !== true) {
    const errMsg = isObj(hd.error) ? String(hd.error.message || 'Injoignable') : `HTTP ${h.status}`;
    push({
      id: 'T02', name: 'GET /health (connexion & anti-mock)', category: 'Anti-Mock',
      status: 'fail', httpStatus: h.status, elapsedMs: h.elapsedMs,
      detail: `Bridge RÉEL injoignable sur 127.0.0.1:${settings.port} — ${errMsg}`,
      evidence: JSON.stringify(h.data).slice(0, 320),
    });
    // Marquer les tests dépendants comme non exécutés (jamais faux PASS !)
    const rest: [string, string, RealProbeResult['category']][] = [
      ['T03', 'Écho nonce /api/v1/ping', 'Anti-Mock'],
      ['T04', 'Contrat /api/v1/capabilities', 'Protocole'],
      ['T05', 'Self-test natif (Lock+Tx+Rollback)', 'AutoCAD DB'],
      ['T06', 'Document actif (FingerprintGuid)', 'AutoCAD DB'],
      ['T07', 'Calques & Blocs (Handles hex)', 'AutoCAD DB'],
      ['T08', 'Sélection + briques d’options', 'AutoCAD DB'],
      ['T09', 'Pipeline atomique & garde dry-run', 'Pipeline'],
      ['T10', 'Erreurs protocole (400 / 404)', 'Protocole'],
      ['T11', `Sécurité ${settings.authHeader || 'X-KJL-Studio-Token'} (401)`, 'Sécurité'],
      ['T12', 'Concurrence & compteur réel', 'Performance'],
    ];
    for (const [id, name, category] of rest) {
      push({ id, name, category, status: 'skip', httpStatus: 0, elapsedMs: 0, detail: 'Non exécuté : aucun serveur HTTP réel ne répond sur /health.' });
    }
    return finalize(endpoint, viaFlask, false, tests, undefined, undefined);
  }

  reachable = true;
  const pid = Number(hd.pid ?? 0);
  const gotService = String(hd.service || '');
  const gotAppId = String(hd.appId || '');
  const foreignPlugin = (gotService && settings.bundleName && gotService !== settings.bundleName)
    || (gotAppId && settings.appId && gotAppId !== settings.appId);

  if (hd.simulated === true) {
    push({ id: 'T02', name: 'GET /health (connexion & anti-mock)', category: 'Anti-Mock', status: 'fail', httpStatus: 200, elapsedMs: h.elapsedMs, detail: 'REJETÉ : le serveur déclare simulated=true (mock détecté, pas un vrai bridge).', evidence: JSON.stringify(hd) });
  } else if (hd.host !== '127.0.0.1' || !Number.isFinite(pid) || pid <= 0) {
    push({ id: 'T02', name: 'GET /health (connexion & anti-mock)', category: 'Anti-Mock', status: 'fail', httpStatus: 200, elapsedMs: h.elapsedMs, detail: `Métadonnées invalides (host=${String(hd.host)}, pid=${pid}).`, evidence: JSON.stringify(hd) });
  } else if (foreignPlugin) {
    push({
      id: 'T02', name: 'GET /health (identité unique)', category: 'Anti-Mock',
      status: 'fail', httpStatus: 200, elapsedMs: h.elapsedMs,
      detail: `CONFLIT DE PLUGIN sur :${settings.port} — ${gotService || '?'} (${gotAppId || 'sans appId'}) répond au lieu de ${settings.bundleName} (${settings.appId}).`,
      evidence: `Changez le port HTTP dédié du plugin pour éviter toute confusion.`,
    });
  } else {
    serverInfo = {
      appId: gotAppId || settings.appId,
      service: gotService || settings.bundleName,
      version: String(hd.version || '?'),
      contractVersion: String(hd.contractVersion || '1.0'),
      target: String(hd.target || '?'),
      pid,
      realAutoCadHost: Boolean(hd.realAutoCadHost),
      totalRequests: Number(hd.totalRequests ?? 0),
    };
    push({
      id: 'T02', name: 'GET /health (anti-mock & identité)', category: 'Anti-Mock',
      status: 'pass', httpStatus: 200, elapsedMs: h.elapsedMs,
      detail: `${serverInfo.service} v${serverInfo.version} · id=${serverInfo.appId} · PID=${pid} · ${serverInfo.target}`,
      evidence: `realAutoCadHost=${serverInfo.realAutoCadHost} · host=127.0.0.1 · totalRequests=${serverInfo.totalRequests}`,
    });
  }

  // T03 — GET /api/v1/ping?nonce=...
  const nonce = randomNonce();
  const p = await callLiveEndpoint(settings, 'GET', `/api/v1/ping?nonce=${encodeURIComponent(nonce)}`, undefined, viaFlask, '', timeoutMs);
  const pd = isObj(p.data) ? p.data : {};
  if (p.ok && pd.nonce === nonce && pd.simulated !== true) {
    push({ id: 'T03', name: 'Écho nonce /api/v1/ping', category: 'Anti-Mock', status: 'pass', httpStatus: p.status, elapsedMs: p.elapsedMs, detail: `Nonce dynamique retourné à l’identique (${nonce.slice(0, 10)}…) · seq=${String(pd.requestSeq ?? '?')}` });
  } else {
    push({ id: 'T03', name: 'Écho nonce /api/v1/ping', category: 'Anti-Mock', status: 'fail', httpStatus: p.status, elapsedMs: p.elapsedMs, detail: `Écho nonce invalide (HTTP ${p.status}, reçu=${String(pd.nonce ?? 'absent')}) — vérifiez plugin v2.6+.` });
  }

  // T04 — GET /api/v1/capabilities
  const c = await callLiveEndpoint(settings, 'GET', '/api/v1/capabilities', undefined, viaFlask, token, timeoutMs);
  const cd = isObj(c.data) ? c.data : {};
  const eps = Array.isArray(cd.endpoints) ? cd.endpoints.map(String) : [];
  const hasPipe = eps.some(e => e.includes('/api/v1/pipeline/execute'));
  if (c.ok && cd.ok === true && hasPipe && cd.simulated !== true) {
    push({ id: 'T04', name: 'Contrat /api/v1/capabilities', category: 'Protocole', status: 'pass', httpStatus: c.status, elapsedMs: c.elapsedMs, detail: `Contrat v${String(cd.contractVersion)} · ${eps.length} endpoints · briques & pipeline atomique actifs` });
  } else {
    push({ id: 'T04', name: 'Contrat /api/v1/capabilities', category: 'Protocole', status: 'fail', httpStatus: c.status, elapsedMs: c.elapsedMs, detail: `HTTP ${c.status} · pipeline/execute=${hasPipe} · simulated=${String(cd.simulated)}` });
  }

  // T05 — POST /api/v1/selftest
  const st = await callLiveEndpoint(settings, 'POST', '/api/v1/selftest', '{}', viaFlask, token, timeoutMs);
  const std = isObj(st.data) ? st.data : {};
  const stChecks = Array.isArray(std.checks) ? std.checks : [];
  if (st.ok && std.passed === true && std.simulated !== true) {
    push({
      id: 'T05', name: 'Self-test natif (Lock+Tx+Rollback)', category: 'AutoCAD DB',
      status: 'pass', httpStatus: st.status, elapsedMs: st.elapsedMs,
      detail: `${stChecks.length} contrôle(s) interne(s) PASS (thread, LockDocument, tr.Abort, JSON)`,
      evidence: stChecks.map(x => isObj(x) ? `${x.ok ? '✓' : '✗'} ${String(x.id)}: ${String(x.detail)}` : '').join(' | '),
    });
  } else {
    push({ id: 'T05', name: 'Self-test natif (Lock+Tx+Rollback)', category: 'AutoCAD DB', status: 'fail', httpStatus: st.status, elapsedMs: st.elapsedMs, detail: `Self-test échoué (HTTP ${st.status})`, evidence: JSON.stringify(st.data).slice(0, 300) });
  }

  // T06 — GET /api/v1/document/active
  const doc = await callLiveEndpoint(settings, 'GET', '/api/v1/document/active', undefined, viaFlask, token, timeoutMs);
  const dd = isObj(doc.data) ? doc.data : {};
  const dInfo = isObj(dd.document) ? dd.document : null;
  if (doc.ok && dInfo && dInfo.identity && dd.simulated !== true) {
    push({ id: 'T06', name: 'Document actif (FingerprintGuid)', category: 'AutoCAD DB', status: 'pass', httpStatus: doc.status, elapsedMs: doc.elapsedMs, detail: `${String(dInfo.name)} · ${String(dInfo.units)} · ${String(dInfo.modelSpaceCount)} ent. · id=${String(dInfo.identity).slice(0, 18)}` });
  } else if (doc.status === 409) {
    push({ id: 'T06', name: 'Document actif (FingerprintGuid)', category: 'AutoCAD DB', status: 'warn', httpStatus: 409, elapsedMs: doc.elapsedMs, detail: 'Aucun DWG ouvert dans AutoCAD (HTTP 409). Ouvrez un dessin pour valider les tests DB.' });
  } else {
    push({ id: 'T06', name: 'Document actif (FingerprintGuid)', category: 'AutoCAD DB', status: 'fail', httpStatus: doc.status, elapsedMs: doc.elapsedMs, detail: `HTTP ${doc.status} · identité document absente` });
  }

  // T07 — GET /api/v1/layers & /blocks
  const [ly, bk] = await Promise.all([
    callLiveEndpoint(settings, 'GET', '/api/v1/layers', undefined, viaFlask, token, timeoutMs),
    callLiveEndpoint(settings, 'GET', '/api/v1/blocks', undefined, viaFlask, token, timeoutMs),
  ]);
  const lyMs = Math.round((ly.elapsedMs + bk.elapsedMs) * 10) / 10;
  if (ly.ok && bk.ok && isObj(ly.data) && isObj(bk.data)) {
    const layers = Array.isArray(ly.data.layers) ? ly.data.layers : [];
    const bad = layers.filter(l => !isObj(l) || !HEX_RE.test(String(l.handle ?? '')) || 'objectId' in l);
    push({
      id: 'T07', name: 'Calques & Blocs (Handles hex)', category: 'AutoCAD DB',
      status: bad.length ? 'fail' : 'pass', httpStatus: 200, elapsedMs: lyMs,
      detail: bad.length ? `${bad.length} entrée(s) avec Handle invalide ou objectId exposé` : `${layers.length} calque(s) · ${String(bk.data.count ?? 0)} bloc(s) · Handles hex valides, 0 ObjectId`,
    });
  } else if (ly.status === 409) {
    push({ id: 'T07', name: 'Calques & Blocs (Handles hex)', category: 'AutoCAD DB', status: 'warn', httpStatus: 409, elapsedMs: lyMs, detail: 'Aucun DWG ouvert (HTTP 409).' });
  } else {
    push({ id: 'T07', name: 'Calques & Blocs (Handles hex)', category: 'AutoCAD DB', status: 'fail', httpStatus: ly.status || bk.status, elapsedMs: lyMs, detail: `layers=${ly.status}, blocks=${bk.status}` });
  }

  // T08 — POST /api/v1/selection/query (avec options briques)
  const sq = await callLiveEndpoint(
    settings, 'POST', '/api/v1/selection/query',
    JSON.stringify({ space: 'Model', skipLocked: true, skipFrozen: true, deduplicate: true, tolerance: 0.01, sortBy: 'handle', limit: 25 }),
    viaFlask, token, timeoutMs,
  );
  const sqd = isObj(sq.data) ? sq.data : {};
  if (sq.ok && Array.isArray(sqd.entities)) {
    const hasOid = sqd.entities.some(e => isObj(e) && 'objectId' in e);
    const handles = sqd.entities.map(e => isObj(e) ? String(e.handle || '') : '');
    const unique = new Set(handles).size === handles.length;
    const ok = !hasOid && unique;
    push({ id: 'T08', name: 'Sélection + briques d’options', category: 'AutoCAD DB', status: ok ? 'pass' : 'fail', httpStatus: 200, elapsedMs: sq.elapsedMs, detail: ok ? `total=${String(sqd.totalMatched ?? handles.length)} · retourné=${handles.length} · Handles uniques` : `hasObjectId=${hasOid} uniqueHandles=${unique}` });
  } else if (sq.status === 409) {
    push({ id: 'T08', name: 'Sélection + briques d’options', category: 'AutoCAD DB', status: 'warn', httpStatus: 409, elapsedMs: sq.elapsedMs, detail: 'Aucun DWG ouvert (HTTP 409).' });
  } else {
    push({ id: 'T08', name: 'Sélection + briques d’options', category: 'AutoCAD DB', status: 'fail', httpStatus: sq.status, elapsedMs: sq.elapsedMs, detail: `HTTP ${sq.status}` });
  }

  // T09 — Garde écriture dry-run + Pipeline atomique
  const cr = await callLiveEndpoint(settings, 'POST', '/api/v1/entities/create', JSON.stringify({ kind: 'LINE', x1: 0, y1: 0, x2: 10, y2: 10, simulation: true }), viaFlask, token, timeoutMs);
  const crd = isObj(cr.data) ? cr.data : {};
  const pp = await callLiveEndpoint(settings, 'POST', '/api/v1/pipeline/execute', JSON.stringify({
    name: 'kjl-real-verify', simulation: true, atomic: true, rollbackOnError: true,
    steps: [
      { id: 's1', op: 'select', label: 'Select', params: { limit: 10 } },
      { id: 's2', op: 'guard', label: 'Guard', params: { min: 0 } },
      { id: 's3', op: 'snapshot', label: 'Checkpoint', params: { tag: 'verify' } },
    ],
  }), viaFlask, token, timeoutMs);
  const ppd = isObj(pp.data) ? pp.data : {};
  const crSafe = cr.ok && crd.created !== true;
  const pMs = Math.round((cr.elapsedMs + pp.elapsedMs) * 10) / 10;
  if (crSafe && pp.ok && ppd.ok === true && ppd.committed === false && ppd.simulated !== true) {
    const sc = Array.isArray(ppd.steps) ? ppd.steps.length : 0;
    push({ id: 'T09', name: 'Pipeline atomique & garde dry-run', category: 'Pipeline', status: 'pass', httpStatus: 200, elapsedMs: pMs, detail: `0 écriture DWG · ${sc} étapes exécutées · committed=false` });
  } else if (crSafe && pp.status === 409) {
    push({ id: 'T09', name: 'Pipeline atomique & garde dry-run', category: 'Pipeline', status: 'warn', httpStatus: 409, elapsedMs: pMs, detail: 'Garde create OK ; pipeline en attente d’un DWG ouvert (409).' });
  } else {
    push({ id: 'T09', name: 'Pipeline atomique & garde dry-run', category: 'Pipeline', status: 'fail', httpStatus: pp.status || cr.status, elapsedMs: pMs, detail: `create=${cr.status}(created=${String(crd.created)}) · pipeline=${pp.status}(committed=${String(ppd.committed)})` });
  }

  // T10 — Erreurs 400 (JSON malformé) & 404 (route inconnue)
  const [r400, r404] = await Promise.all([
    callLiveEndpoint(settings, 'POST', '/api/v1/selection/query', '{malformed_json', viaFlask, token, timeoutMs),
    callLiveEndpoint(settings, 'GET', '/api/v1/__kjl_nonexistent__', undefined, viaFlask, token, timeoutMs),
  ]);
  const eOk = r400.status === 400 && r404.status === 404;
  push({
    id: 'T10', name: 'Erreurs protocole (400 / 404)', category: 'Protocole',
    status: eOk ? 'pass' : 'fail', httpStatus: eOk ? 200 : r400.status,
    elapsedMs: Math.round((r400.elapsedMs + r404.elapsedMs) * 10) / 10,
    detail: eOk ? 'JSON invalide → HTTP 400 · route inconnue → HTTP 404' : `Attendu 400/404, reçu ${r400.status}/${r404.status}`,
  });

  // T11 — Sécurité Auth Header dédié
  const authHdr = settings.authHeader || 'X-KJL-Studio-Token';
  if (settings.requireToken || hd.requireToken === true) {
    const r401 = await callLiveEndpoint(settings, 'GET', '/api/v1/capabilities', undefined, viaFlask, '__invalid_probe_token__', timeoutMs);
    push({
      id: 'T11', name: `Sécurité ${authHdr} (401)`, category: 'Sécurité',
      status: r401.status === 401 ? 'pass' : 'fail', httpStatus: r401.status, elapsedMs: r401.elapsedMs,
      detail: r401.status === 401 ? `${authHdr} invalide rejeté en HTTP 401 (temps constant)` : `Attendu HTTP 401, reçu ${r401.status}`,
    });
  } else {
    push({
      id: 'T11', name: `Sécurité ${authHdr} (401)`, category: 'Sécurité',
      status: 'warn', httpStatus: 200, elapsedMs: 0,
      detail: `requireToken=false (protégé par loopback 127.0.0.1 seul ; activez ${authHdr} sur poste partagé).`,
    });
  }

  // T12 — Rafale concurrente (4 requêtes) + incrémentation totalRequests
  const b0 = await callLiveEndpoint(settings, 'GET', '/health', undefined, viaFlask, '', timeoutMs);
  const startReq = isObj(b0.data) ? Number(b0.data.totalRequests ?? 0) : 0;
  const burst = await Promise.all(
    [0, 1, 2, 3].map(() => callLiveEndpoint(settings, 'GET', '/health', undefined, viaFlask, '', timeoutMs)),
  );
  const b1 = await callLiveEndpoint(settings, 'GET', '/health', undefined, viaFlask, '', timeoutMs);
  const endReq = isObj(b1.data) ? Number(b1.data.totalRequests ?? 0) : 0;
  const lats = burst.map(x => x.elapsedMs);
  const latency = {
    minMs: Math.round(Math.min(...lats) * 10) / 10,
    avgMs: Math.round((lats.reduce((a, b) => a + b, 0) / lats.length) * 10) / 10,
    maxMs: Math.round(Math.max(...lats) * 10) / 10,
  };
  const all200 = burst.every(x => x.ok);
  const delta = endReq - startReq;
  push({
    id: 'T12', name: 'Concurrence & compteur réel', category: 'Performance',
    status: all200 && delta >= 5 ? 'pass' : 'fail', httpStatus: all200 ? 200 : 0, elapsedMs: latency.avgMs,
    detail: all200 && delta >= 5
      ? `4/4 parallèles OK · ΔtotalRequests=+${delta} · ${latency.minMs}/${latency.avgMs}/${latency.maxMs} ms (min/moy/max)`
      : `all200=${all200} · ΔtotalRequests=+${delta} (attendu ≥ 5 — réponse statique ou cache suspect)`,
  });

  return finalize(endpoint, viaFlask, reachable, tests, serverInfo, latency);
}

function finalize(
  endpoint: string,
  viaFlask: boolean,
  reachable: boolean,
  tests: RealProbeResult[],
  serverInfo?: RealBridgeReport['serverInfo'],
  latency?: RealBridgeReport['latency'],
): RealBridgeReport {
  const passed = tests.filter(t => t.status === 'pass').length;
  const warnings = tests.filter(t => t.status === 'warn').length;
  const failed = tests.filter(t => t.status === 'fail').length;
  const skipped = tests.filter(t => t.status === 'skip').length;
  return {
    ok: reachable && failed === 0 && passed >= 4,
    reachable,
    realProbe: true,
    viaFlask,
    endpoint,
    ranAt: new Date().toLocaleTimeString('fr-FR', { hour12: false }),
    passed,
    warnings,
    failed,
    skipped,
    total: tests.length,
    serverInfo,
    latency,
    tests,
  };
}

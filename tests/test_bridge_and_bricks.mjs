/**
 * Suite de tests automatisés Node 20 — Bridge réel (TCP/HTTP 127.0.0.1), PE32+ Inspector,
 * Analyseur statique C#, Gates QA, 40 Briques AutoCAD & Pipelines, et moteur async Live.
 * Exécution : node tests/test_bridge_and_bricks.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';

const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjl-tests-'));

await esbuild.build({
  entryPoints: [
    'src/catalog.ts',
    'src/bricks.ts',
    'src/engine.ts',
    'src/bridge/acadMatrix.ts',
    'src/bridge/bridgeClient.ts',
    'src/bridge/peInspector.ts',
    'src/bridge/realBridgeVerifier.ts',
    'src/bridge/verifier.ts',
    'src/bridge/zipBuilder.ts',
  ],
  outdir,
  bundle: true,
  format: 'esm',
  platform: 'node',
});

const { NODE_CATALOG, INITIAL_ENTITIES, INITIAL_LAYERS } = await import(path.join(outdir, 'catalog.js'));
const { BRICK_CATALOG, makeBrick, applyBricksToEntities, compileBricksToBridgeOptions, compileBricksToPipelinePayload, formatAcadPrompt, getRecommendedBricks } = await import(path.join(outdir, 'bricks.js'));
const { executeNodeAsync, topoSort } = await import(path.join(outdir, 'engine.js'));
const { ACAD_RELEASES, DEFAULT_BRIDGE_SETTINGS, DEFAULT_APP_ID, DEFAULT_BUNDLE_NAME, DEFAULT_AUTH_HEADER, migrateLegacyBridgeSettings, resolveBuildUnits, generatePackageContentsXml, generateBridgeConfigJson, DEFAULT_COMMANDS } = await import(path.join(outdir, 'bridge/acadMatrix.js'));
const { syncDocumentFromLiveBridge } = await import(path.join(outdir, 'bridge/bridgeClient.js'));
const { inspectPeBinary } = await import(path.join(outdir, 'bridge/peInspector.js'));
const { runRealBridgeTestSuite } = await import(path.join(outdir, 'bridge/realBridgeVerifier.js'));
const { analyzeSources, runVerificationGates, EMPTY_FAULTS, sha256Hex } = await import(path.join(outdir, 'bridge/verifier.js'));

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function makePe({ machine = 0x8664, pe32Plus = true, clrRva = 0x2008, clrSize = 72, tfm = '.NETCoreApp,Version=v10.0' } = {}) {
  const buf = new Uint8Array(1024);
  const dv = new DataView(buf.buffer);
  buf[0] = 0x4D; buf[1] = 0x5A;
  const pe = 0x80;
  dv.setUint32(0x3C, pe, true);
  buf.set([0x50, 0x45, 0, 0], pe);
  dv.setUint16(pe + 4, machine, true);
  dv.setUint16(pe + 20, pe32Plus ? 240 : 224, true);
  dv.setUint16(pe + 24, pe32Plus ? 0x020B : 0x010B, true);
  const clrOff = pe + 24 + (pe32Plus ? 224 : 208);
  dv.setUint32(clrOff, clrRva, true);
  dv.setUint32(clrOff + 4, clrSize, true);
  const meta = new TextEncoder().encode(`${tfm}\0IExtensionApplication\0ExtensionApplicationAttribute\0CommandClassAttribute\0KJLASTUDIO_SELFTEST\0ExecutePipeline\0`);
  buf.set(meta, 512);
  return buf;
}

function startServer({ simulated = false, requireToken = true, token = 'kjl_test_secret_123', service = DEFAULT_BUNDLE_NAME, appId = DEFAULT_APP_ID, authHeader = DEFAULT_AUTH_HEADER } = {}) {
  let count = 0;
  const received = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname.replace(/\/+$/, '') || '/';
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const send = (code, obj) => {
        const b = JSON.stringify(obj);
        res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(b), Connection: 'close' });
        res.end(b);
      };
      count++;
      received.push({ method: req.method, path: p, body: raw });
      if (requireToken && p !== '/health' && p !== '/api/v1/ping' && req.headers[authHeader.toLowerCase()] !== token) {
        return send(401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'bad token' } });
      }
      if (req.method === 'GET' && p === '/health') {
        return send(200, { ok: true, simulated, realAutoCadHost: true, appId, service, version: '3.0.0', contractVersion: '1.3', target: 'R25.1 (2026 / net8.0-windows)', host: '127.0.0.1', port: srv.address().port, pid: process.pid, totalRequests: count, requireToken });
      }
      if (req.method === 'GET' && p === '/api/v1/ping') {
        return send(200, { ok: true, pong: true, simulated, nonce: u.searchParams.get('nonce') || '', requestSeq: count });
      }
      if (req.method === 'GET' && p === '/api/v1/capabilities') {
        return send(200, { ok: true, simulated, contractVersion: '1.2', supportsBricks: true, supportsAtomicPipeline: true, endpoints: ['GET /health', 'POST /api/v1/pipeline/execute'] });
      }
      if (req.method === 'GET' && p === '/api/v1/document/active') {
        return send(200, { ok: true, simulated, document: { name: 'REAL_SITE.dwg', path: 'C:\\CAD\\REAL_SITE.dwg', identity: '{AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE}', units: 'Millimeters', layout: 'Model', modelSpaceCount: 2 } });
      }
      if (req.method === 'GET' && p === '/api/v1/layers') {
        return send(200, { ok: true, simulated, count: 2, layers: [{ handle: '10', name: '0', colorIndex: 7, on: true, locked: false, frozen: false }, { handle: '1A', name: 'STRUCTURE', colorIndex: 30, on: true, locked: false, frozen: false }] });
      }
      if (req.method === 'GET' && p === '/api/v1/blocks') {
        return send(200, { ok: true, simulated, count: 1, blocks: [{ handle: '3C', name: 'PT-A1', count: 2, isDynamic: true, unused: false }] });
      }
      if (req.method === 'POST') {
        let body = {};
        try { body = raw.trim() ? JSON.parse(raw) : {}; }
        catch { return send(400, { ok: false, error: { code: 'INVALID_JSON', message: 'malformed' } }); }
        if (p === '/api/v1/selftest') return send(200, { ok: true, simulated, passed: true, checks: [{ id: 'main_thread', ok: true, detail: 'ok' }, { id: 'tx_rollback_integrity', ok: true, detail: '0 residuel' }] });
        if (p === '/api/v1/selection/query') return send(200, { ok: true, simulated, documentIdentity: '{AAAAAAAA}', totalMatched: 2, entities: [{ handle: '5B1', type: 'INSERT', layer: 'STRUCTURE', block: 'PT-A1', mark: 'PT-01', x: 150, y: 120, z: 0, length: 0, area: 0 }, { handle: '5B2', type: 'LINE', layer: 'STRUCTURE', x: 200, y: 120, z: 0, length: 2500, area: 0 }] });
        if (p === '/api/v1/entities/create') return send(200, { ok: true, simulated, simulation: Boolean(body.simulation), created: !body.simulation, handle: body.simulation ? undefined : '9F01', layer: body.layer });
        if (p === '/api/v1/entities/modify') return send(200, { ok: true, simulated, simulation: Boolean(body.simulation), op: body.op, modified: (body.handles || []).length, createdHandles: [] });
        if (p === '/api/v1/pipeline/execute') {
          const steps = body.steps || [];
          return send(200, { ok: true, simulated, simulation: Boolean(body.simulation), atomic: Boolean(body.atomic), committed: !body.simulation, rolledBack: false, entities: [{ handle: '5B1', type: 'INSERT', layer: 'STRUCTURE', block: 'PT-A1', x: 150, y: 120, z: 0 }], steps: steps.map(s => ({ id: s.id, op: s.op, label: s.label, status: 'ok', inCount: 2, outCount: 1, elapsedMs: 1.2, summary: 'OK' })) });
        }
        if (p === '/api/v1/command/execute') return send(200, { ok: true, simulated, queued: body.command });
      }
      return send(404, { ok: false, error: { code: 'NOT_FOUND', message: p } });
    });
  });
  return new Promise(resolve => {
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, received, close: () => new Promise(r => srv.close(r)) }));
  });
}

try {
  console.log('=== Tests KJL Bridge Réel & Briques/Pipelines ===');

  await test('Analyse statique C# (7 fichiers + csproj, 2015 net45 → 2027 net10)', () => {
    const sources = {
      csproj: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/KJLAutomationStudioBridge.csproj', 'utf8'),
      plugin: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/BridgePlugin.cs', 'utf8'),
      contracts: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/BridgeContracts.cs', 'utf8'),
      commands: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Commands/BridgeCommands.cs', 'utf8'),
      dispatcher: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/MainThreadDispatcher.cs', 'utf8'),
      server: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/LoopbackHttpServer.cs', 'utf8'),
      service: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Services/CadBridgeService.cs', 'utf8'),
      json: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/BridgeJson.cs', 'utf8'),
    };
    const diags = analyzeSources(sources, ACAD_RELEASES.map(r => r.year));
    assert.deepEqual(diags, [], `Diagnostics inattendus: ${JSON.stringify(diags)}`);
    assert.ok(!sources.server.includes('origin.StartsWith("http://localhost"'), 'CORS ne doit plus valider localhost par préfixe');
    assert.ok(!sources.server.includes('origin.StartsWith("http://127.0.0.1"'), 'CORS ne doit plus valider 127.0.0.1 par préfixe');
    assert.ok(sources.server.includes('_config.AllowedOrigins'), 'CORS doit utiliser une liste exacte configurée');
    assert.ok(sources.contracts.includes('RequireToken { get; set; } = true'), 'Le jeton doit être actif par défaut');
    assert.ok(sources.plugin.includes('System.Threading.SynchronizationContext.Current'), 'SynchronizationContext doit être qualifié pour éviter CS0104');
    assert.ok(sources.csproj.includes('<DefaultItemExcludes>$(DefaultItemExcludes);obj/**</DefaultItemExcludes>'), 'Les artefacts obj doivent être exclus de la compilation');
    assert.ok(sources.server.includes('remaining <= 65536'), 'HTTP 413 doit drainer le surplus borné avant de fermer');
    const psDeploy = fs.readFileSync('scripts/Build-Verify-Deploy-Bridge.ps1', 'utf8');
    assert.ok(!psDeploy.includes('AppendLine("'), 'XML PowerShell : utiliser des chaînes single-quoted compatibles PS5.1');
    assert.ok(psDeploy.includes("$unitXml = @'"), 'La génération XML doit utiliser un here-string littéral');
    assert.ok(psDeploy.includes("'__COMMANDS__'"), 'Les valeurs variables doivent être injectées par remplacement de jetons');
    assert.ok(psDeploy.includes('ConvertTo-NativeQuotedArg'), 'Les chemins avec espaces doivent être protégés pour MSBuild');
    assert.ok(psDeploy.includes('BaseIntermediateOutputPath=$quotedObjDir'), 'Le dossier obj doit être protégé par guillemets');
    assert.ok(psDeploy.includes("+ '/'"), 'BaseIntermediateOutputPath doit conserver sa barre oblique finale');
    assert.ok(psDeploy.includes("Where-Object { $_ -match '\\[FAIL\\]' }"), 'La gate G09 doit remonter les tests C# en échec');
    assert.ok(psDeploy.includes('CustomOutDir=$quotedOutDir'), 'Le dossier de sortie doit être protégé par guillemets');
    assert.ok(psDeploy.includes('run --project $quotedTestProj'), 'Le projet de tests doit être protégé par guillemets');
    const viteConfig = fs.readFileSync('vite.config.ts', 'utf8');
    assert.ok(viteConfig.includes('"**/obj/**"'), 'Vite doit ignorer les artefacts .NET obj');
    assert.ok(viteConfig.includes('"**/*.assets.cache"'), 'Vite doit ignorer les caches MSBuild verrouillés');
  });

  await test('Inspecteur binaire PE32+ / CLR / SHA-256 réel', async () => {
    const ok = await inspectPeBinary(makePe(), 'KJLAutomationStudioBridge.dll');
    assert.equal(ok.ok, true);
    assert.equal(ok.machine, '0x8664');
    assert.equal(ok.matchedAcadFamily, 'AutoCAD 2027 (R26 / net10.0-windows)');
    assert.equal(ok.warnings.length, 0);
    assert.equal(ok.sha256.length, 64);

    const x86 = await inspectPeBinary(makePe({ machine: 0x014C, pe32Plus: false }), 'KJLAutomationStudioBridge.dll');
    assert.equal(x86.ok, false);
    const leak = await inspectPeBinary(makePe(), 'acdbmgd.dll');
    assert.equal(leak.ok, false);
    assert.equal(leak.isForbiddenAutodeskDll, true);
    const bad = await inspectPeBinary(new Uint8Array([1, 2, 3, 4]), 'fake.dll');
    assert.equal(bad.ok, false);
  });

  await test('Suite 12 tests HTTP réels : PASS sur vrai serveur TCP, REJET mock, ÉCHEC port fermé', async () => {
    const real = await startServer({ simulated: false, requireToken: true, token: 'kjl_test_secret_123' });
    let closedPort;
    try {
      closedPort = real.port;
      const cfg = { ...DEFAULT_BRIDGE_SETTINGS, runMode: 'live', port: real.port, requireToken: true, authToken: 'kjl_test_secret_123' };
      const rep = await runRealBridgeTestSuite(cfg, { checkFlask: false });
      assert.equal(rep.ok, true, JSON.stringify(rep.tests.filter(t => t.status === 'fail')));
      assert.equal(rep.passed, 11); // T01 skipped (checkFlask: false), T02..T12 = 11 PASS
      assert.equal(rep.failed, 0);
      assert.equal(rep.serverInfo.pid, process.pid);

      // Sync DWG réel
      const sync = await syncDocumentFromLiveBridge(cfg, false);
      assert.equal(sync.ok, true);
      assert.equal(sync.snapshot.document.name, 'REAL_SITE.dwg');
      assert.equal(sync.snapshot.entities.length, 2);

      // executeNodeAsync en mode LIVE envoie les briques d'options et le pipeline au vrai serveur TCP
      const selNode = {
        id: 's1', defId: 'sel.advanced', x: 0, y: 0,
        params: { layer: 'STRUCTURE', logic: 'AND' },
        bricks: [makeBrick('sel.skipLocked'), makeBrick('aux.overkill', { tolerance: 0.05 }), makeBrick('aux.units', { from: 'mm', to: 'm' })],
        state: 'idle', outputs: {}, inputs: {},
      };
      const selRes = await executeNodeAsync(selNode, [], new Map(), { entities: [], layers: INITIAL_LAYERS, simulation: true, bridgeSettings: cfg });
      assert.equal(selRes.execSource, 'live-direct');
      const lineEnt = selRes.outputs.selection.entities.find(e => e.handle === '5B2');
      assert.equal(lineEnt.length, 2.5); // 2500 mm -> 2.5 m via brique post [Un] !
      const lastSelReq = JSON.parse(real.received.filter(r => r.path === '/api/v1/selection/query').pop().body);
      assert.equal(lastSelReq.skipLocked, true);
      assert.equal(lastSelReq.deduplicate, true);
      assert.equal(lastSelReq.tolerance, 0.05);

      // Pipeline.Chain en mode LIVE -> POST /api/v1/pipeline/execute
      const pipeNode = {
        id: 'p1', defId: 'pipe.chain', x: 0, y: 0,
        params: { name: 'LivePipe', atomic: true, stopOnError: true, rollbackOnError: true },
        bricks: [makeBrick('sel.skipLocked'), makeBrick('aux.overkill'), makeBrick('mod.flatten')],
        state: 'idle', outputs: {}, inputs: {},
      };
      const pRes = await executeNodeAsync(pipeNode, [], new Map(), { entities: [], layers: INITIAL_LAYERS, simulation: true, bridgeSettings: cfg });
      assert.equal(pRes.execSource, 'live-direct');
      assert.equal(pRes.brickTraces.length, 3);
      assert.equal(pRes.outputs.ok, true);

      // Gate G09 en mode Live : PASS avec liveReport réel, FAIL sans liveReport
      const years = [2026];
      const units = resolveBuildUnits(years, 'Family', DEFAULT_BUNDLE_NAME);
      const arts = { [units[0].id]: { unitId: units[0].id, status: 'success', sdkUsed: 'NuGet', dllSizeKb: 52, sha256: await sha256Hex('x'), durationMs: 100, warnings: 0 } };
      const sources = {
        csproj: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/KJLAutomationStudioBridge.csproj', 'utf8'),
        plugin: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/BridgePlugin.cs', 'utf8'),
        contracts: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/BridgeContracts.cs', 'utf8'),
        commands: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Commands/BridgeCommands.cs', 'utf8'),
        dispatcher: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/MainThreadDispatcher.cs', 'utf8'),
        server: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/LoopbackHttpServer.cs', 'utf8'),
        service: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Services/CadBridgeService.cs', 'utf8'),
        json: fs.readFileSync('autocad_plugin/KJLAutomationStudioBridge/Core/BridgeJson.cs', 'utf8'),
      };
      const gNoProof = await runVerificationGates({ settings: cfg, selectedYears: years, units, artifacts: arts, sources, packageXml: generatePackageContentsXml(cfg, units, DEFAULT_COMMANDS), bridgeConfigJson: generateBridgeConfigJson(cfg), commands: DEFAULT_COMMANDS, faults: EMPTY_FAULTS, liveReport: null });
      assert.equal(gNoProof.passed, false, 'G09 doit bloquer en Live sans preuve HTTP réelle');
      const gWithProof = await runVerificationGates({ settings: cfg, selectedYears: years, units, artifacts: arts, sources, packageXml: generatePackageContentsXml(cfg, units, DEFAULT_COMMANDS), bridgeConfigJson: generateBridgeConfigJson(cfg), commands: DEFAULT_COMMANDS, faults: EMPTY_FAULTS, liveReport: rep });
      assert.equal(gWithProof.passed, true, 'G09 doit passer avec preuve HTTP réelle');

      // Vérifie la migration automatique d'une ancienne identité générique
      const migrated = migrateLegacyBridgeSettings({ bundleName: 'KJLCadBridge', port: 5180, commandPrefix: 'KJLBRIDGE_', authHeader: 'X-KJL-Token', productCode: '{7E4A9B12-6C3D-4F81-9A20-5B1D8E3C2026}', upgradeCode: '{3C8F1A04-2D9E-4B70-8E11-9F4C6A2B2015}' });
      assert.equal(migrated.bundleName, DEFAULT_BUNDLE_NAME);
      assert.equal(migrated.port, 5280);
      assert.equal(migrated.commandPrefix, 'KJLASTUDIO_');
      assert.equal(migrated.authHeader, 'X-KJL-Studio-Token');
      assert.equal(migrated.requireToken, true);
      assert.ok(migrated.authToken.length >= 32);
      assert.notEqual(migrated.authToken, 'kjl_autostudio_4d7a9c2e8f1b');
      const secureConfig = JSON.parse(generateBridgeConfigJson(migrated));
      assert.equal(secureConfig.requireToken, true);
      assert.equal(secureConfig.authToken, migrated.authToken);
      assert.deepEqual(secureConfig.allowedOrigins, ['http://localhost:5173', 'http://127.0.0.1:5173']);
      assert.notEqual(migrated.productCode, '{7E4A9B12-6C3D-4F81-9A20-5B1D8E3C2026}');
    } finally {
      await real.close();
    }

    // Serveur arrêté -> ZÉRO fallback mock !
    const downCfg = { ...DEFAULT_BRIDGE_SETTINGS, runMode: 'live', port: closedPort };
    const downRep = await runRealBridgeTestSuite(downCfg, { checkFlask: false, timeoutMs: 800 });
    assert.equal(downRep.ok, false);
    assert.equal(downRep.reachable, false);
    await assert.rejects(
      () => executeNodeAsync({ id: 'd1', defId: 'doc.active', x: 0, y: 0, params: {}, state: 'idle', outputs: {}, inputs: {} }, [], new Map(), { entities: INITIAL_ENTITIES, simulation: true, bridgeSettings: downCfg }),
      /BRIDGE RÉEL/,
    );

    // Serveur mock (simulated: true) -> REJETÉ !
    const fake = await startServer({ simulated: true, requireToken: false });
    try {
      const fakeCfg = { ...DEFAULT_BRIDGE_SETTINGS, runMode: 'live', port: fake.port };
      const fakeRep = await runRealBridgeTestSuite(fakeCfg, { checkFlask: false });
      assert.equal(fakeRep.ok, false);
      assert.equal(fakeRep.tests.find(t => t.id === 'T02').status, 'fail');
      await assert.rejects(
        () => executeNodeAsync({ id: 'h1', defId: 'cs.bridgeHealth', x: 0, y: 0, params: {}, state: 'idle', outputs: {}, inputs: {} }, [], new Map(), { entities: [], simulation: true, bridgeSettings: fakeCfg }),
        /mock rejetée/i,
      );
    } finally {
      await fake.close();
    }

    // Autre plugin KJL (KJLProToolsBridge) sur le même port -> REJETÉ (anti-confusion) !
    const foreign = await startServer({ simulated: false, requireToken: false, service: 'KJLProToolsBridge', appId: 'kjl-pro-tools' });
    try {
      const fCfg = { ...DEFAULT_BRIDGE_SETTINGS, runMode: 'live', port: foreign.port };
      const fRep = await runRealBridgeTestSuite(fCfg, { checkFlask: false });
      assert.equal(fRep.ok, false);
      assert.match(fRep.tests.find(t => t.id === 'T02').detail, /CONFLIT DE PLUGIN/);
      await assert.rejects(
        () => executeNodeAsync({ id: 'h2', defId: 'cs.bridgeHealth', x: 0, y: 0, params: {}, state: 'idle', outputs: {}, inputs: {} }, [], new Map(), { entities: [], simulation: true, bridgeSettings: fCfg }),
        /CONFLIT PLUGIN/,
      );
    } finally {
      await foreign.close();
    }
  });

  await test('Python réel via Flask authentifié & aperçu XLSX sans faux téléchargement', async () => {
    const received = [];
    const srv = http.createServer((req, res) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; });
      req.on('end', () => {
        received.push({ url: req.url, token: req.headers['x-kjl-studio-token'], body: raw });
        const body = JSON.stringify({ ok: true, result: 42, stdout: '', simulated: false });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close' });
        res.end(body);
      });
    });
    await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    try {
      const cfg = { ...DEFAULT_BRIDGE_SETTINGS, runMode: 'live', flaskPort: port, authToken: 'kjl_test_secret_123' };
      const pyNode = { id: 'py1', defId: 'py.script', x: 0, y: 0, params: { code: 'result = 42' }, state: 'idle', outputs: {}, inputs: {} };
      const pyRes = await executeNodeAsync(pyNode, [], new Map(), { entities: [], simulation: true, bridgeSettings: cfg });
      assert.equal(pyRes.execSource, 'live-flask');
      assert.equal(pyRes.outputs.result, 42);
      assert.equal(received[0].url, '/api/bridge/python/execute');
      assert.equal(received[0].token, 'kjl_test_secret_123');

      const xlNode = { id: 'xl1', defId: 'xl.export', x: 0, y: 0, params: {}, state: 'idle', outputs: {}, inputs: {} };
      const xlRes = await executeNodeAsync(xlNode, [], new Map(), { entities: INITIAL_ENTITIES, simulation: true, bridgeSettings: cfg });
      assert.equal(xlRes.execSource, 'live-flask');
      assert.equal(xlRes.outputs.simulation, true);
      assert.match(String(xlRes.outputs.workbook), /aucun fichier téléchargé/);
      assert.equal(received.length, 1, 'Le dry-run XLSX ne doit pas appeler le backend de téléchargement');
    } finally {
      await new Promise(resolve => srv.close(resolve));
    }
  });

  await test(`Catalogue : ${NODE_CATALOG.length} nœuds & ${BRICK_CATALOG.length} briques AutoCAD + invite commande`, () => {
    assert.ok(NODE_CATALOG.length >= 100);
    assert.equal(BRICK_CATALOG.length, 40);
    const copyDef = NODE_CATALOG.find(n => n.id === 'mod.copy');
    const rec = getRecommendedBricks(copyDef);
    assert.ok(rec.some(b => b.id === 'mod.array'));
    const prompt = formatAcadPrompt(copyDef, [makeBrick('mod.basePoint', { baseX: 10, baseY: 20, baseZ: 0 }), makeBrick('mod.array', { copies: 4, stepX: 100, stepY: 0 })]);
    assert.ok(prompt.startsWith('Commande: _COPY [Pb=(10,20) / Ré=×4 (100,0)]'), prompt);
  });

  await test('Exécution des briques (skipLocked, exclude, overkill, flatten, osnap, ucs, renumber, guard, onError)', () => {
    const dup = { ...INITIAL_ENTITIES[0], handle: 'DUP1' };
    const sample = [...INITIAL_ENTITIES, dup];
    const r = applyBricksToEntities(sample, [
      makeBrick('sel.skipLocked', { skipLocked: true, skipFrozen: true }),
      makeBrick('sel.exclude', { excludeLayers: '0', excludeTypes: '' }),
      makeBrick('aux.overkill', { tolerance: 0.01 }),
      makeBrick('mod.flatten', { targetZ: 0 }),
      makeBrick('aux.osnap', { grid: 10 }),
      makeBrick('aux.sort', { by: 'X', dir: 'ASC' }),
      makeBrick('aux.renumber', { prefix: 'K-', start: 1, step: 1 }),
      makeBrick('pipe.guard', { min: 10, max: 100 }),
    ], { layers: INITIAL_LAYERS });
    assert.ok(r.entities.every(e => e.layer !== 'ELECTRICITE' && e.layer !== 'DEFPOINTS' && e.layer !== '0'));
    assert.ok(r.entities.every(e => e.z === 0 && e.x % 10 === 0));
    assert.ok(!r.entities.some(e => e.handle === 'DUP1'));
    assert.equal(r.entities[0].mark, 'K-1');
    assert.equal(r.traces.length, 8);

    // Guard stop vs warn
    assert.throws(() => applyBricksToEntities([], [makeBrick('pipe.guard', { min: 1 }, 'stop')], { layers: INITIAL_LAYERS, rollbackOnError: true }));
    const warned = applyBricksToEntities([], [makeBrick('pipe.guard', { min: 1 }, 'warn')], { layers: INITIAL_LAYERS });
    assert.equal(warned.hasWarning, true);
    assert.equal(warned.traces[0].status, 'warn');

    // Compilation DTO
    const opts = compileBricksToBridgeOptions([makeBrick('mod.array', { copies: 3, stepX: 50, stepY: 0 }), makeBrick('prop.layer', { layer: 'AXES', autoCreateLayer: true })]);
    assert.equal(opts.copies, 3); assert.equal(opts.layer, 'AXES'); assert.equal(opts.autoCreateLayer, true);
    const payload = compileBricksToPipelinePayload('P1', [makeBrick('sel.skipLocked'), makeBrick('mod.flatten')], { simulation: true });
    assert.equal(payload.steps.length, 2);
    assert.equal(payload.steps[1].op, 'modify');
  });

  await test('Nœuds Pipeline & Modification avec briques (copy array, mirror erase, branch, merge, foreach, topoSort)', async () => {
    const base = [{ handle: 'A1', type: 'INSERT', layer: 'STRUCTURE', block: 'PT-A1', x: 100, y: 50, z: 3, length: 0, area: 0, color: '#fff', lt: 'Continuous', rot: 0 }];
    const srcNode = { id: 'src', defId: 'sel.all', x: 0, y: 0, params: {}, state: 'success', outputs: { selection: { __type: 'SelectionSet', entities: base, count: 1 } }, inputs: {} };
    const byId = new Map([['src', srcNode]]);

    const cpNode = { id: 'cp', defId: 'mod.copy', x: 0, y: 0, params: {}, bricks: [makeBrick('mod.array', { copies: 3, stepX: 40, stepY: 0 })], state: 'idle', outputs: {}, inputs: {} };
    const cpRes = await executeNodeAsync(cpNode, [{ id: 'e1', from: 'src', fromPort: 'selection', to: 'cp', toPort: 'entities' }], byId, { entities: base, simulation: true });
    assert.equal(cpRes.outputs.entities.count, 4); // original + 3 copies

    const mirNode = { id: 'mr', defId: 'mod.mirror', x: 0, y: 0, params: { axis: 'Vertical (X)' }, bricks: [makeBrick('mod.basePoint', { baseX: 200, baseY: 0, baseZ: 0 }), makeBrick('mod.eraseSource', { eraseSource: true })], state: 'idle', outputs: {}, inputs: {} };
    const mirRes = await executeNodeAsync(mirNode, [{ id: 'e2', from: 'src', fromPort: 'selection', to: 'mr', toPort: 'entities' }], byId, { entities: base, simulation: true });
    assert.equal(mirRes.outputs.entities.count, 1);
    assert.equal(mirRes.outputs.entities.entities[0].x, 300);

    const brNode = { id: 'br', defId: 'pipe.branch', x: 0, y: 0, params: { field: 'layer', op: 'equals', value: 'STRUCTURE' }, state: 'idle', outputs: {}, inputs: {} };
    const allSrc = { ...srcNode, outputs: { selection: { __type: 'SelectionSet', entities: INITIAL_ENTITIES, count: INITIAL_ENTITIES.length } } };
    const brRes = await executeNodeAsync(brNode, [{ id: 'e3', from: 'src', fromPort: 'selection', to: 'br', toPort: 'entities' }], new Map([['src', allSrc]]), { entities: INITIAL_ENTITIES, simulation: true });
    assert.equal(brRes.outputs.matched.count + brRes.outputs.rejected.count, INITIAL_ENTITIES.length);

    assert.equal(topoSort([srcNode, cpNode], [{ id: 'c1', from: 'src', fromPort: 'a', to: 'cp', toPort: 'b' }, { id: 'c2', from: 'cp', fromPort: 'a', to: 'src', toPort: 'b' }]), null);
  });

  console.log(`\nTOUS LES TESTS PASSENT : ${passed}/${passed}`);
} finally {
  fs.rmSync(outdir, { recursive: true, force: true });
}

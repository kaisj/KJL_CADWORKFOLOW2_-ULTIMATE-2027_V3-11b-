/**
 * Tests de l'assistant NLP, de la palette ACI, du catalogue d'entités et des nouveaux nœuds.
 * Chaque workflow généré est RÉELLEMENT construit puis exécuté nœud par nœud (moteur local, dry-run) sur le DWG de démonstration.
 * Exécution : node tests/test_nlp_assistant.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjl-nlp-'));
await esbuild.build({
  entryPoints: ['src/nlp/nlpEngine.ts', 'src/nlp/nlpMemory.ts', 'src/cadEntities.ts', 'src/utils/cadColors.ts', 'src/engine.ts', 'src/catalog.ts', 'src/bricks.ts'],
  outdir, bundle: true, format: 'esm', platform: 'node',
});
const imp = (f) => import(pathToFileURL(path.join(outdir, f)).href);
const { INITIAL_ENTITIES, INITIAL_LAYERS, NODE_CATALOG, nodeDef } = await imp('catalog.js');
const { interpretPrompt, buildWorkflow, evaluateNlp, validateSteps, extractEntities, NLP_EVAL_CASES, NLP_EXAMPLES } = await imp('nlp/nlpEngine.js');
const mem = await imp('nlp/nlpMemory.js');
const { detectEntityType, PRIMARY_DXF_TYPES, CAD_ENTITY_CATALOG } = await imp('cadEntities.js');
const { ACI_HEX, ACI_PALETTE_255, aciToHex, aciLabel } = await imp('utils/cadColors.js');
const { executeNodeAsync, topoSort } = await imp('engine.js');
const { applyBricksToEntities, makeBrick, BRICK_CATALOG } = await imp('bricks.js');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`  ✓ ${name}`); }

/** Construit puis exécute un workflow généré, dans l'ordre topologique. */
async function run(steps) {
  const wf = buildWorkflow(steps);
  const order = topoSort(wf.nodes, wf.edges);
  assert.ok(order, 'le graphe généré doit être acyclique');
  const byId = new Map(wf.nodes.map(n => [n.id, n]));
  const errors = [];
  for (const id of order) {
    const n = byId.get(id);
    try {
      const r = await executeNodeAsync(n, wf.edges, byId, { entities: INITIAL_ENTITIES, layers: INITIAL_LAYERS, simulation: true });
      n.outputs = r.outputs; n.inputs = r.inputs; n.state = 'success';
    } catch (e) { errors.push(`${n.defId}: ${e.message}`); n.state = 'error'; }
  }
  return { ...wf, errors, byId, order };
}
const first = (r, defId) => r.nodes.find(n => n.defId === defId);
const plan = (u, o) => interpretPrompt(u, o);

try {
  console.log('=== Assistant NLP · palette ACI · catalogue d’entités ===');

  await test('Palette ACI : valeurs standard AutoCAD et 255 couleurs distinctes plausibles', () => {
    assert.equal(ACI_PALETTE_255.length, 255);
    const exp = { 1: '#FF0000', 2: '#FFFF00', 3: '#00FF00', 4: '#00FFFF', 5: '#0000FF', 6: '#FF00FF', 7: '#FFFFFF', 8: '#808080', 9: '#C0C0C0',
      10: '#FF0000', 30: '#FF7F00', 50: '#FFFF00', 90: '#00FF00', 130: '#00FFFF', 170: '#0000FF', 210: '#FF00FF', 250: '#333333', 255: '#FFFFFF' };
    for (const [k, v] of Object.entries(exp)) assert.equal(ACI_HEX[k], v, `ACI ${k}`);
    assert.ok(ACI_PALETTE_255.every(h => /^#[0-9A-F]{6}$/.test(h)), 'format #RRGGBB');
    assert.ok(new Set(ACI_PALETTE_255).size > 200, 'palette suffisamment variée');
    assert.equal(aciToHex(256), '#94A3B8'); assert.equal(aciToHex(0), '#94A3B8'); assert.equal(aciToHex(9999), '#94A3B8'); assert.equal(aciToHex(NaN), '#94A3B8');
    assert.equal(aciLabel(1), '1 · Rouge');
    const r = applyBricksToEntities([INITIAL_ENTITIES[0]], [makeBrick('prop.style', { colorIndex: 100, linetype: 'ByLayer' })], { layers: INITIAL_LAYERS });
    assert.equal(r.entities[0].color, aciToHex(100));
  });

  await test('Catalogue d’entités : alias FR/EN, accents ignorés, pas de faux positif « tableau Excel »', () => {
    assert.equal(detectEntityType('sélectionner les polylignes').dxf, 'LWPOLYLINE');
    assert.equal(detectEntityType('Count the blocks').dxf, 'INSERT');
    assert.equal(detectEntityType('tous les cercles').dxf, 'CIRCLE');
    assert.equal(detectEntityType('cotations du plan').dxf, 'DIMENSION');
    assert.equal(detectEntityType('exporter dans un tableau excel'), null, '« tableau excel » ne désigne pas une entité TABLE');
    assert.equal(detectEntityType('les tableaux AutoCAD').dxf, 'ACAD_TABLE');
    assert.equal(detectEntityType('calculer les surfaces'), null, '« surfaces » (métré) ≠ SURFACE 3D');
    assert.equal(detectEntityType('toutes les entités').value, 'ALL');
    assert.ok(PRIMARY_DXF_TYPES.includes('INSERT') && PRIMARY_DXF_TYPES.includes('MULTILEADER') && !PRIMARY_DXF_TYPES.includes('*'));
    assert.ok(CAD_ENTITY_CATALOG.length >= 25);
    const opts = nodeDef('sel.byType').params[0].options;
    assert.deepEqual(opts, PRIMARY_DXF_TYPES, 'sel.byType expose tous les types DXF');
  });

  await test('Extraction d’entités : calques, blocs, plages, pas, copies, déplacement, couleurs, points', () => {
    const e = extractEntities('Copier les blocs PT- du calque STRUCTURE 4 fois de 100 vers la droite, X entre 100 et 500, z positif, couleur rouge, pas de 2.5 m (1,2) et (3;4.5;6)');
    assert.deepEqual(e.layers, ['STRUCTURE']); assert.equal(e.blockName, 'PT-'); assert.equal(e.copies, 4); assert.equal(e.dx, 100);
    assert.equal(e.xMin, 100); assert.equal(e.xMax, 500); assert.equal(e.zMin, 0); assert.equal(e.colorIndex, 1); assert.equal(e.step, 2.5);
    assert.deepEqual(e.points, [{ x: 1, y: 2, z: 0 }, { x: 3, y: 4.5, z: 6 }]);
    assert.equal(extractEntities('déplacer de 250 vers le bas').dy, -250);
    assert.equal(extractEntities('vers la gauche de 40').dx, -40);
    assert.deepEqual(extractEntities('auditer les calques verrouillés').layers, [], 'adjectif ≠ nom de calque');
  });

  await test(`Corpus d’évaluation : ${NLP_EVAL_CASES.length}/${NLP_EVAL_CASES.length} cas (nœuds, paramètres, câblage valides)`, () => {
    const rep = evaluateNlp();
    const bad = rep.cases.filter(c => !c.passed);
    assert.equal(bad.length, 0, JSON.stringify(bad.map(b => [b.utterance, b.problems]), null, 1));
    assert.equal(rep.total, NLP_EVAL_CASES.length);
    assert.ok(rep.cases.every(c => c.confidence >= 0.5), 'confiance ≥ 50 % sur le corpus');
  });

  await test('Toutes les demandes du corpus produisent un graphe valide ET s’exécutent sans erreur', async () => {
    const all = [...new Set([...NLP_EVAL_CASES.map(c => c.utterance), ...NLP_EXAMPLES])];
    assert.ok(all.length >= 20);
    for (const u of all) {
      const p = plan(u, { insertSafetyPause: true });
      assert.deepEqual(p.validationErrors, [], u);
      const r = await run(p.steps);
      assert.deepEqual(r.errors, [], `${u} → ${r.errors.join(' | ')}`);
      assert.deepEqual(r.warnings, [], u);
      const ids = new Set(r.nodes.map(n => n.id)); assert.equal(ids.size, r.nodes.length);
      const seen = new Set();
      for (const ed of r.edges) {
        const a = r.byId.get(ed.from), b = r.byId.get(ed.to);
        assert.ok(nodeDef(a.defId).outs.some(o => o.name === ed.fromPort), `${u}: port de sortie ${ed.fromPort}`);
        assert.ok(nodeDef(b.defId).ins.some(i => i.name === ed.toPort), `${u}: port d’entrée ${ed.toPort}`);
        const key = `${ed.to}:${ed.toPort}`; assert.ok(!seen.has(key), `${u}: entrée ${key} câblée deux fois`); seen.add(key);
      }
    }
  });

  await test('Résultats réels : comptage, distance, calepinage, copie en réseau', async () => {
    const pt = INITIAL_ENTITIES.filter(e => (e.block || '').startsWith('PT-')).length;
    assert.ok(pt > 0);
    let r = await run(plan('Compter les blocs PT-').steps);
    assert.equal(first(r, 'core.count').outputs.count, pt);
    assert.equal(first(r, 'core.watch').outputs.value, pt);

    r = await run(plan('Calculer la distance entre (0,0) et (3,4)').steps);
    assert.equal(first(r, 'geo.distance').outputs.distance, 5);

    r = await run(plan('Calepiner tous les 5 m entre (0,0) et (23,0)').steps);
    const d = first(r, 'geo.divide').outputs;
    assert.equal(d.count, 6); assert.deepEqual(d.points.map(p => p.x), [0, 5, 10, 15, 20, 23]); assert.equal(d.labels[0], 'PT-1');
    r = await run(plan('Calepiner tous les 5 m entre (0,0) et (20,0)').steps);
    assert.equal(first(r, 'geo.divide').outputs.count, 5, 'pas de point final dupliqué quand la longueur est un multiple du pas');

    r = await run(plan('Copier les blocs PT- 4 fois de 100 vers la droite').steps);
    assert.equal(first(r, 'mod.copy').outputs.entities.count, pt * 5, 'originaux + 4 copies');
    const copy = plan('Copier les blocs PT- 4 fois de 100 vers la droite').steps.find(s => s.defId === 'mod.copy');
    assert.equal(copy.bricks.find(b => b.brickId === 'mod.array').params.copies, 4);
  });

  await test('Export Excel d’un rapport d’audit (liste d’anomalies) et de points calculés', async () => {
    let r = await run(plan('Auditer le dessin et exporter vers Excel').steps);
    const issues = first(r, 'qa.audit').outputs.issues;
    assert.ok(issues.length > 0);
    const xl = first(r, 'xl.export').outputs;
    assert.equal(xl.rows, issues.length);
    assert.equal(Object.keys(xl.table.rows[0]).includes('rule'), true, 'les colonnes du rapport QA sont conservées');
    r = await run(plan('Calepiner tous les 5 m entre (0,0) et (23,0) et exporter en Excel').steps);
    assert.equal(first(r, 'xl.export').outputs.rows, 6);
    assert.deepEqual(Object.keys(first(r, 'xl.export').outputs.table.rows[0]), ['x', 'y', 'z']);
  });

  await test('Sécurité : pause avant toute action destructive, désactivable, avec câblage correct', () => {
    for (const u of ['Remplacer les blocs OLD- par PT-A2', 'Supprimer les entités du calque DEFPOINTS', 'Auditer le dessin et corriger les anomalies', 'Nettoyer le dessin : purger et aplatir en 2D']) {
      const on = plan(u, { insertSafetyPause: true }).steps.map(s => s.defId);
      const off = plan(u, { insertSafetyPause: false }).steps.map(s => s.defId);
      assert.ok(on.includes('pipe.confirm'), `${u} : pause attendue`);
      assert.ok(!off.includes('pipe.confirm'), `${u} : pas de pause quand désactivée`);
      assert.deepEqual(validateSteps(plan(u, { insertSafetyPause: false }).steps), [], `${u} : graphe valide sans pause`);
    }
    const rep = plan('Remplacer les blocs OLD- par PT-A2').steps;
    const iConfirm = rep.findIndex(s => s.defId === 'pipe.confirm'), iReplace = rep.findIndex(s => s.defId === 'block.replace');
    assert.ok(iConfirm >= 0 && iConfirm < iReplace);
    assert.equal(rep[iReplace].links[0].from, rep[iConfirm].key, 'block.replace est alimenté par la pause');
    assert.ok(!plan('Compter les blocs PT-').steps.some(s => s.defId === 'pipe.confirm'), 'aucune pause pour une lecture seule');
    assert.ok(plan('Copier les blocs PT- 2 fois').steps.find(s => s.defId === 'mod.copy').bricks.some(b => b.brickId === 'pipe.txAtomic'), 'copie en transaction atomique');
    assert.ok(plan('Copier les blocs PT-').steps.find(s => s.defId === 'sel.byBlock').bricks.some(b => b.brickId === 'sel.skipLocked'), 'les calques verrouillés sont ignorés');
  });

  await test('Anglais, accents facultatifs, sélection avancée et calque cible', async () => {
    let p = plan('Count the blocks PT- and export to Excel').steps.map(s => s.defId);
    assert.ok(p.includes('sel.byBlock') && p.includes('core.count') && p.includes('xl.export'), p.join());
    p = plan('Copy the blocks PT- 3 times').steps; assert.equal(p.find(s => s.defId === 'mod.copy').bricks.find(b => b.brickId === 'mod.array').params.copies, 3);
    p = plan('Selectionner les blocs PT- du calque STRUCTURE avec X entre 100 et 500 et Z positif').steps;
    const adv = p.find(s => s.defId === 'sel.advanced');
    assert.deepEqual([adv.params.xMin, adv.params.xMax, adv.params.zMin, adv.params.blockPrefix, adv.params.layer], [100, 500, 0, 'PT-', 'STRUCTURE']);
    assert.equal(adv.params.etype, '', 'pas de critère de type parasite');
    const r = await run(p); assert.deepEqual(r.errors, []);
    for (const e of first(r, 'sel.advanced').outputs.selection.entities) assert.ok(e.x >= 100 && e.x <= 500 && e.z > 0 && e.block.startsWith('PT-') && e.layer === 'STRUCTURE');
    p = plan('Copier les blocs PT- vers le calque ARCHI').steps;
    assert.ok(p.find(s => s.defId === 'mod.copy').bricks.some(b => b.brickId === 'prop.layer' && b.params.layer === 'ARCHI'), 'calque cible via brique [Ca]');
    assert.equal(p.find(s => s.defId === 'sel.byBlock').params.prefix, 'PT-');
    p = plan('Changer les entités du calque inconnu_xyz vers le calque NOUVEAU').steps;
    assert.ok(p.some(s => s.defId === 'mod.changeLayer'), 'calque cible personnalisé accepté');
  });

  await test('Robustesse : vide, charabia, injection de balises, très long, majuscules/minuscules', async () => {
    const e = plan('   '); assert.equal(e.steps.length, 0); assert.equal(e.confidence, 0); assert.ok(e.warnings.length);
    for (const u of ['asdf qwer zxcv', '<script>alert(1)</script> compter les blocs PT-', 'x'.repeat(5000), 'COMPTER LES BLOCS PT-', 'compter les blocs pt-', '((((', '"', 'calque', 'distance entre (1,2)']) {
      const p = plan(u);
      assert.deepEqual(p.validationErrors, [], u.slice(0, 30));
      const r = await run(p.steps);
      assert.deepEqual(r.errors, [], u.slice(0, 30));
      assert.ok(p.confidence >= 0 && p.confidence <= 1);
    }
    const g = plan('asdf qwer zxcv'); assert.ok(g.confidence <= 0.5 && g.warnings.length > 0, 'charabia : faible confiance et avertissement');
    assert.ok(plan('compter les blocs pt-').steps.some(s => s.defId === 'sel.byBlock'), 'bloc en minuscules reconnu');
    assert.equal(plan('distance entre (1,2)').warnings.length > 0, true, 'points manquants signalés');
    assert.ok(plan('compter les blocs PT-').confidence > plan('asdf').confidence);
  });

  await test('Mémoire : règle apprise prioritaire, règle invalide ignorée, stockage corrompu toléré', async () => {
    const store = {}; const fake = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
    let m = mem.loadMemory(fake); assert.deepEqual(m.rules, []);
    const base = plan('Compter les blocs PT-');
    m = mem.addRule(m, 'ma revue du lundi', 'Revue lundi', base.steps);
    assert.equal(m.rules.length, 1);
    assert.equal(mem.addRule(m, 'ab', 'x', base.steps), m, 'motif trop court refusé');
    assert.equal(mem.addRule(m, 'valide', 'x', []), m, 'workflow vide refusé');
    m = mem.addRule(m, 'MA REVUE DU LUNDI', 'Revue v2', base.steps); assert.equal(m.rules.length, 1, 'dédoublonnage insensible à la casse');
    m = mem.addFeedback(m, { utterance: 'u', rating: 'positive', intentName: 'i', engine: 'e' });
    m = mem.pushHistory(m, 'a'); m = mem.pushHistory(m, 'b'); m = mem.pushHistory(m, 'a'); assert.deepEqual(m.history, ['a', 'b']);
    mem.saveMemory(m, fake);
    const back = mem.loadMemory(fake); assert.equal(back.rules.length, 1); assert.equal(back.feedback.length, 1);
    const hit = plan('Fais ma revue du lundi s’il te plaît', { learnedRules: back.rules });
    assert.equal(hit.engine, 'learned_rule'); assert.equal(hit.confidence, 0.99); assert.deepEqual(hit.steps.map(s => s.defId), base.steps.map(s => s.defId));
    hit.steps[0].params = { mutated: true }; assert.equal(back.rules[0].steps[0].params?.mutated, undefined, 'les étapes sont clonées');
    const bad = { ...back.rules[0], id: 'bad', pattern: 'regle cassee', steps: [{ key: 's1', defId: 'noeud.inexistant', links: [] }] };
    assert.notEqual(plan('regle cassee', { learnedRules: [bad] }).engine, 'learned_rule', 'règle invalide ignorée');
    store['kjl-nlp-memory-v1'] = '{corrompu'; assert.deepEqual(mem.loadMemory(fake), { rules: [], feedback: [], history: [] });
    store['kjl-nlp-memory-v1'] = JSON.stringify({ rules: [1, null, { id: 1 }], feedback: 'x', history: [3, 'ok'] });
    const sane = mem.loadMemory(fake); assert.deepEqual([sane.rules.length, sane.feedback.length, sane.history], [0, 0, ['ok']]);
    let big = mem.emptyMemory(); for (let i = 0; i < 80; i++) big = mem.addRule(big, `motif numéro ${i}`, 'r', base.steps); assert.equal(big.rules.length, 50);
  });

  await test('Nœuds ajoutés : geo.divide (bornes, erreurs) et pipe.confirm (passage des entités)', async () => {
    const mk = (defId, params) => ({ id: defId + Math.random(), defId, x: 0, y: 0, params, state: 'idle', outputs: {}, inputs: {} });
    const call = (n, edges = [], byId = new Map()) => executeNodeAsync(n, edges, byId, { entities: INITIAL_ENTITIES, layers: INITIAL_LAYERS, simulation: true });
    const dv = (step, a, b, extra = {}) => call(mk('geo.divide', { 'in:step': step, 'in:start': a, 'in:end': b, prefix: 'K', firstNumber: 7, includeEnd: true, ...extra }));
    // les ports Point3D se câblent ; ici on injecte via un nœud source pour tester le vrai chemin de données
    const src = (id, p) => ({ id, defId: 'geo.point', x: 0, y: 0, params: { 'in:x': p.x, 'in:y': p.y, 'in:z': p.z }, state: 'idle', outputs: {}, inputs: {} });
    const wire = async (step, a, b, extra) => {
      const A = src('A', a), B = src('B', b), D = mk('geo.divide', { 'in:step': step, prefix: 'K', firstNumber: 7, includeEnd: true, ...extra });
      const byId = new Map([[A.id, A], [B.id, B], [D.id, D]]);
      for (const n of [A, B]) n.outputs = (await call(n)).outputs;
      const edges = [{ id: 'e1', from: 'A', fromPort: 'point', to: D.id, toPort: 'start' }, { id: 'e2', from: 'B', fromPort: 'point', to: D.id, toPort: 'end' }];
      return (await call(D, edges, byId)).outputs;
    };
    void dv;
    let o = await wire(10, { x: 0, y: 0, z: 0 }, { x: 0, y: 30, z: 40 }); // 3-4-5 ⇒ longueur 50 en 3D
    assert.equal(o.count, 6); assert.equal(o.points[5].z, 40); assert.equal(o.labels[0], 'K7'); assert.equal(o.labels[5], 'K12');
    o = await wire(5, { x: 1, y: 1, z: 0 }, { x: 1, y: 1, z: 0 }); assert.equal(o.count, 1, 'segment nul : un seul point');
    o = await wire(30, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }); assert.equal(o.count, 2, 'pas > longueur : départ + arrivée');
    o = await wire(30, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { includeEnd: false }); assert.equal(o.count, 1);
    await assert.rejects(() => wire(0, { x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }), /pas doit être strictement positif/);
    await assert.rejects(() => wire(0.001, { x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }), /Trop de points/);
    const sel = { id: 'S', defId: 'sel.all', x: 0, y: 0, params: {}, state: 'success', outputs: { selection: { __type: 'SelectionSet', entities: INITIAL_ENTITIES.slice(0, 3), count: 3 } }, inputs: {} };
    const c = mk('pipe.confirm', { message: 'ok' });
    const res = await call(c, [{ id: 'e', from: 'S', fromPort: 'selection', to: c.id, toPort: 'entities' }], new Map([['S', sel]]));
    assert.equal(res.outputs.entities.count, 3); assert.equal(res.outputs.confirmed, true);
    assert.ok(NODE_CATALOG.some(n => n.id === 'pipe.confirm') && NODE_CATALOG.length >= 103);
    assert.equal(BRICK_CATALOG.length, 40, 'catalogue de briques inchangé');
  });

  console.log(`\nTOUS LES TESTS PASSENT : ${passed}/${passed}`);
} finally {
  fs.rmSync(outdir, { recursive: true, force: true });
}

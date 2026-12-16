/**
 * Tests automatisés du système de design OOP (src/design/*).
 * Exécution : node tests/test_design_system.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const outdir = fs.mkdtempSync(path.join(os.tmpdir(), 'kjl-design-'));
await esbuild.build({
  entryPoints: [
    'src/design/ThemeRegistry.ts',
    'src/design/WorkspacePrefs.ts',
    'src/design/EdgeRouter.ts',
    'src/design/DialogService.ts',
    'src/design/ToastService.ts',
  ],
  outdir,
  bundle: true,
  format: 'esm',
  platform: 'node',
});

const imp = (f) => import(pathToFileURL(path.join(outdir, f)).href);
const { BUILTIN_THEMES, DEFAULT_THEME_ID, ThemeRegistry, ThemeEngine } = await imp('ThemeRegistry.js');
const { WorkspacePrefsManager, DEFAULT_WORKSPACE_PREFS } = await imp('WorkspacePrefs.js');
const { EdgeRouter } = await imp('EdgeRouter.js');
const { DialogService } = await imp('DialogService.js');
const { ToastService } = await imp('ToastService.js');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`  ✓ ${name}`); }

try {
  console.log('=== Système de design OOP (thèmes, préférences, routage, dialogues, toasts) ===');

  await test('ThemeRegistry : 6 thèmes intégrés, sombre + clair, registre extensible', () => {
    const reg = new ThemeRegistry(BUILTIN_THEMES);
    assert.equal(reg.list().length, 6);
    assert.ok(reg.has(DEFAULT_THEME_ID));
    assert.ok(reg.list().some(t => t.mode === 'light'), 'au moins un thème clair');
    assert.ok(reg.list().some(t => t.mode === 'dark'), 'au moins un thème sombre');
    for (const t of reg.list()) {
      assert.equal(t.swatches.length, 4);
      assert.equal(Object.keys(t.palette.slate).length, 11, `${t.id}: 11 nuances slate`);
      assert.equal(Object.keys(t.palette.cyan).length, 5, `${t.id}: 5 nuances cyan`);
    }
    assert.equal(reg.getOrDefault('inexistant').id, DEFAULT_THEME_ID);
    assert.throws(() => reg.register({ id: '', name: '' }));
  });

  await test('ThemeEngine : changement, toggle mode, cycle, Observer, application DOM', () => {
    const reg = new ThemeRegistry(BUILTIN_THEMES);
    const eng = new ThemeEngine(reg, 'test-theme-key');
    let calls = 0;
    const unsub = eng.subscribe(() => { calls++; });
    assert.equal(eng.getActive().id, DEFAULT_THEME_ID);
    assert.equal(eng.getActive().mode, 'dark');

    eng.toggleMode();
    assert.equal(eng.getActive().mode, 'light');
    assert.equal(calls, 1);

    const styleMap = new Map();
    const fakeRoot = {
      dataset: {},
      style: { colorScheme: '', setProperty: (k, v) => styleMap.set(k, v) },
    };
    eng.applyToDom(fakeRoot);
    assert.equal(fakeRoot.dataset.themeMode, 'light');
    assert.equal(fakeRoot.style.colorScheme, 'light');
    assert.ok(styleMap.has('--kjl-bg-surface'));
    assert.ok(styleMap.has('--color-slate-950'));
    assert.ok(styleMap.has('--color-cyan-500'));

    const before = eng.getActive().id;
    eng.cycleTheme();
    assert.notEqual(eng.getActive().id, before);
    unsub();
    const countAfterUnsub = calls;
    eng.setTheme('obsidian-cad');
    assert.equal(calls, countAfterUnsub);
  });

  await test('WorkspacePrefsManager : bornes, aimantation, cycles grille/fils, reset, inspecteur fermé par défaut', () => {
    const mgr = new WorkspacePrefsManager('test-prefs-key');
    assert.deepEqual(mgr.get(), DEFAULT_WORKSPACE_PREFS);
    assert.equal(DEFAULT_WORKSPACE_PREFS.rightCollapsed, true, 'inspecteur droit fermé par défaut');
    assert.equal(mgr.get().rightCollapsed, true);
    mgr.update({ leftWidth: 9999, rightWidth: 10, bottomHeight: -50, gridStyle: 'invalid' });
    assert.equal(mgr.get().leftWidth, 390);
    assert.equal(mgr.get().rightWidth, 268);
    assert.equal(mgr.get().bottomHeight, 112);
    assert.equal(mgr.get().gridStyle, 'dots');

    assert.equal(mgr.snap(23), 16);
    assert.equal(mgr.snap(25), 32);
    mgr.update({ snapToGrid: false });
    assert.equal(mgr.snap(23.4), 23);

    mgr.cycleGrid(); assert.equal(mgr.get().gridStyle, 'blueprint');
    mgr.cycleGrid(); assert.equal(mgr.get().gridStyle, 'crosshair');
    mgr.cycleEdgeStyle(); assert.equal(mgr.get().edgeStyle, 'smoothstep');
    mgr.cycleEdgeStyle(); assert.equal(mgr.get().edgeStyle, 'straight');

    mgr.resetLayout();
    assert.equal(mgr.get().leftWidth, DEFAULT_WORKSPACE_PREFS.leftWidth);
    assert.equal(mgr.get().leftCollapsed, false);
  });

  await test('EdgeRouter : stratégies Bézier, SmoothStep (avant & arrière), Straight', () => {
    const router = new EdgeRouter();
    for (const style of ['bezier', 'smoothstep', 'straight']) {
      const fwd = router.route(style, 0, 0, 200, 100);
      assert.ok(fwd.d.startsWith('M 0 0'), `${style} fwd`);
      assert.equal(Math.round(fwd.midX), 100, `${style} midX`);
      assert.equal(Math.round(fwd.midY), 50, `${style} midY`);
      const back = router.route(style, 300, 100, 100, 200);
      assert.ok(back.d.startsWith('M 300 100'), `${style} back`);
      assert.ok(Number.isFinite(back.midX) && Number.isFinite(back.midY));
    }
  });

  await test('DialogService : file FIFO, résolution Promise, notifications', async () => {
    const dlg = new DialogService();
    const unsub = dlg.subscribe(() => {});
    const p1 = dlg.confirm({ title: 'T1', message: 'M1', tone: 'danger' });
    const p2 = dlg.confirm({ title: 'T2', message: 'M2' });
    assert.equal(dlg.getCurrent().title, 'T1');
    dlg.settle(false);
    assert.equal(await p1, false);
    assert.equal(dlg.getCurrent().title, 'T2');
    dlg.settle(true);
    assert.equal(await p2, true);
    assert.equal(dlg.getCurrent(), null);
    unsub();
  });

  await test('ToastService : empilement borné (max 4), déduplication, suppression', () => {
    const ts = new ToastService();
    ts.push('Hello', 'info', 60000);
    ts.push('Hello', 'info', 60000);
    assert.equal(ts.getItems().length, 1);
    assert.equal(ts.getItems()[0].count, 2);
    for (let i = 0; i < 6; i++) ts.push(`Msg ${i}`, 'success', 60000);
    assert.equal(ts.getItems().length, 4);
    const id = ts.getItems()[0].id;
    ts.dismiss(id);
    assert.equal(ts.getItems().length, 3);
    ts.clear();
    assert.equal(ts.getItems().length, 0);
  });

  console.log(`\nTOUS LES TESTS PASSENT : ${passed}/${passed}`);
} finally {
  fs.rmSync(outdir, { recursive: true, force: true });
}

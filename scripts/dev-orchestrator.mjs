#!/usr/bin/env node
/**
 * KJL AutoCAD Automation Studio — Orchestrateur de développement.
 * `npm run dev` lance SIMULTANÉMENT :
 *   1. le backend Flask (backend/bridge_deployer.py → http://127.0.0.1:5000, /api/bridge/*)
 *      — installe Flask automatiquement s'il manque (pip, sans étape manuelle) ;
 *   2. le frontend Vite (http://localhost:5173) avec ouverture du navigateur.
 * Contrôle-C arrête proprement les deux processus. Rien n'est écrit dans %APPDATA% :
 * le déploiement du plugin reste la commande dédiée `npm run deploy:plugin`.
 *
 * Options :
 *   --backend-only     ne lance que Flask
 *   --frontend-only    ne lance que Vite
 *   --exit-on-ready    quitte dès que tout est prêt (smoke test CI)
 *   --no-open          n'ouvre pas le navigateur
 *   --flask-port N     port Flask (défaut 5000, env FLASK_PORT)
 *   --vite-port N      port Vite (défaut 5173, env VITE_PORT)
 *   --no-auto-install  ne tente jamais pip install
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const IS_WIN = process.platform === 'win32';

const argv = process.argv.slice(2);
const flag = f => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const FLASK_PORT = Number(process.env.FLASK_PORT || opt('--flask-port', 5000));
const VITE_PORT = Number(process.env.VITE_PORT || opt('--vite-port', 5173));
const BACKEND_ONLY = flag('--backend-only');
const FRONTEND_ONLY = flag('--frontend-only');
const EXIT_ON_READY = flag('--exit-on-ready');
const NO_OPEN = flag('--no-open') || process.env.KJL_NO_OPEN === '1';
const AUTO_INSTALL = !flag('--no-auto-install');
const PING_PATH = '/api/bridge/ping';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const dim = s => c('2', s);
const bold = s => c('1', s);
const cyan = s => c('36', s);
const green = s => c('32', s);
const yellow = s => c('33', s);
const red = s => c('31', s);
const magenta = s => c('35', s);
const stamp = () => dim(new Date().toLocaleTimeString('fr-FR', { hour12: false }));
const line = (tag, color, msg) => console.log(`${stamp()} ${color(`[${tag}]`)} ${msg}`);

const box = lines => {
  const w = Math.max(...lines.map(l => l.replace(/\x1b\[[0-9;]*m/g, '').length)) + 2;
  const h = '─'.repeat(w);
  console.log(cyan(`┌${h}┐`));
  for (const l of lines) {
    const raw = l.replace(/\x1b\[[0-9;]*m/g, '').length;
    console.log(cyan('│') + ' ' + l + ' '.repeat(w - raw - 1) + cyan('│'));
  }
  console.log(cyan(`└${h}┘`));
};

/* ------------------------------------------------------------------ utils */
const children = new Set();
let exiting = false;

function killChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (IS_WIN) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
    }
  } catch { /* déjà mort */ }
}

function shutdown(code = 0, why = 'Ctrl+C') {
  if (exiting) return;
  exiting = true;
  line('dev', yellow, `Arrêt (${why}) — fermeture des processus…`);
  for (const ch of children) killChild(ch);
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0, 'Ctrl+C'));
process.on('SIGTERM', () => shutdown(0, 'SIGTERM'));
process.on('exit', () => { for (const ch of children) killChild(ch); });

function track(child) {
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

function pipePrefixed(child, tag, color, onLine) {
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        if (l.trim()) {
          line(tag, color, l);
          onLine?.(l);
        }
      }
    });
  }
}

function portFree(port) {
  return new Promise(resolve => {
    const srv = createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

function httpProbe(port, path = PING_PATH, timeoutMs = 1200) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: timeoutMs }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(res.statusCode === 200 && j.ok === true);
        } catch { resolve(false); }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitFor(name, fn, timeoutMs = 45000, intervalMs = 350) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return false;
}

/* ------------------------------------------------------------------ python */
function candidatePythons() {
  return IS_WIN
    ? [{ bin: 'python', pre: [] }, { bin: 'py', pre: ['-3'] }]
    : [{ bin: 'python3', pre: [] }, { bin: 'python', pre: [] }];
}

function pythonVersion(bin, pre) {
  const r = spawnSync(bin, [...pre, '--version'], { encoding: 'utf8', timeout: 8000 });
  return r.status === 0 ? (r.stdout + r.stderr).trim() : null;
}

function hasFlask(bin, pre) {
  const r = spawnSync(bin, [...pre, '-c', 'import flask; print(flask.__name__)'], { encoding: 'utf8', timeout: 15000 });
  return r.status === 0;
}

function pipInstall(bin, pre, extraArgs) {
  line('backend', magenta, `pip install flask ${extraArgs.join(' ')} (installation automatique)…`);
  const r = spawnSync(bin, [...pre, '-m', 'pip', 'install', 'flask', ...extraArgs], {
    encoding: 'utf8', timeout: 240000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status === 0) return { ok: true, output: r.stdout };
  return { ok: false, output: `${r.stdout}\n${r.stderr}` };
}

function resolvePython() {
  for (const cand of candidatePythons()) {
    const ver = pythonVersion(cand.bin, cand.pre);
    if (!ver) continue;
    return { ...cand, ver };
  }
  return null;
}

async function ensureBackendReady() {
  const py = resolvePython();
  if (!py) {
    line('backend', red, 'Python introuvable. Installez Python 3.10+ (python.org) puis relancez npm run dev.');
    return null;
  }
  line('backend', magenta, `Python détecté : ${py.bin} (${py.ver})`);
  if (!hasFlask(py.bin, py.pre)) {
    if (!AUTO_INSTALL) {
      line('backend', red, 'Flask manquant et --no-auto-install actif. Lancez : python -m pip install flask');
      return null;
    }
    let attempt = pipInstall(py.bin, py.pre, []);
    if (!attempt.ok && /externally-managed|PEP 668/i.test(attempt.output)) {
      line('backend', yellow, 'Environnement Python géré (PEP 668) — nouvel essai avec --break-system-packages (poste de dev local).');
      attempt = pipInstall(py.bin, py.pre, ['--break-system-packages']);
    }
    if (!attempt.ok && !/already satisfied/i.test(attempt.output)) {
      line('backend', red, `Échec de l'installation automatique de Flask : ${attempt.output.split('\n').slice(-4).join(' | ')}`);
      line('backend', red, 'Créez un venv puis relancez : python -m venv .venv && .venv\\Scripts\\activate (ou source .venv/bin/activate)');
      return null;
    }
    if (!hasFlask(py.bin, py.pre)) {
      line('backend', red, 'Flask installé mais non importable — vérifiez votre environnement Python.');
      return null;
    }
    line('backend', green, 'Flask installé automatiquement ✓');
  }

  const free = await portFree(FLASK_PORT);
  if (!free) {
    if (await httpProbe(FLASK_PORT)) {
      line('backend', green, `Backend Flask déjà actif sur 127.0.0.1:${FLASK_PORT} — réutilisation (aucun doublon lancé).`);
      return { reused: true, py };
    }
    line('backend', red, `Le port ${FLASK_PORT} est occupé par un autre processus. Libérez-le ou utilisez : npm run dev -- --flask-port 5001`);
    return null;
  }
  return { reused: false, py };
}

function startBackend(py) {
  const env = { ...process.env, PYTHONUNBUFFERED: '1', KJL_FLASK_PORT: String(FLASK_PORT) };
  const child = spawn(py.bin, [...py.pre, path.join('backend', 'bridge_deployer.py')], {
    cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
    detached: !IS_WIN, windowsHide: true,
  });
  track(child);
  pipePrefixed(child, 'backend', magenta);
  child.on('exit', (code, sig) => {
    if (!exiting) line('backend', red, `Processus Flask terminé (code=${code ?? sig}).`);
  });
  return child;
}

/* ------------------------------------------------------------------ vite */
function startVite() {
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    line('vite', red, 'Vite introuvable — lancez d\'abord : npm install');
    return null;
  }
  const child = spawn(process.execPath, [viteBin, '--port', String(VITE_PORT)], {
    cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
    detached: !IS_WIN, windowsHide: true,
  });
  track(child);
  let viteUrl = null;
  pipePrefixed(child, 'vite', cyan, l => {
    const m = l.match(/Local:\s+(https?:\/\/[^\s]+)/);
    if (m && !viteUrl) {
      viteUrl = m[1];
      onViteReady(viteUrl);
    }
  });
  child.on('exit', (code, sig) => {
    if (!exiting) line('vite', red, `Vite terminé (code=${code ?? sig}).`);
  });
  return child;
}

function openBrowser(url) {
  if (NO_OPEN) return;
  const cmd = IS_WIN ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = IS_WIN ? ['/c', 'start', '', url] : [url];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* sans navigateur */ }
}

/* ------------------------------------------------------------------ main */
const ready = { backend: false, vite: false };
let viteUrlSeen = null;

function maybeFinish() {
  const backendDone = BACKEND_ONLY || ready.backend;
  const viteDone = FRONTEND_ONLY || ready.vite;
  if (!backendDone || !viteDone) return;
  if (EXIT_ON_READY) {
    line('dev', green, 'Smoke test : tous les services sont prêts — arrêt propre.');
    shutdown(0, 'exit-on-ready');
    return;
  }
  box([
    bold('KJL AutoCAD Automation Studio — prêt'),
    `${green('●')} Frontend  ${bold(viteUrlSeen || `http://localhost:${VITE_PORT}`)}`,
    `${green('●')} Backend   ${bold(`http://127.0.0.1:${FLASK_PORT}/api/bridge`)} (Flask)`,
    `${dim('○')} Bridge C# ${bold(`http://127.0.0.1:5280`)} — démarre dans AutoCAD via ${yellow('KJLASTUDIO_START')}`,
    dim(`Déploiement plugin : npm run deploy:plugin    ·    Arrêt : Ctrl+C`),
  ]);
  if (viteUrlSeen) openBrowser(viteUrlSeen);
}

function onViteReady(url) {
  viteUrlSeen = url;
  ready.vite = true;
  line('vite', green, `Frontend prêt → ${bold(url)}`);
  maybeFinish();
}

async function main() {
  box([
    bold('KJL AutoCAD Automation Studio — orchestrateur de dev'),
    dim('npm run dev : backend Flask + frontend Vite, sans étape manuelle.'),
  ]);

  if (!FRONTEND_ONLY) {
    const prep = await ensureBackendReady();
    if (!prep) return shutdown(1, 'prérequis backend manquants');
    if (!prep.reused) {
      startBackend(prep.py);
      const ok = await waitFor('backend', () => httpProbe(FLASK_PORT), 40000);
      if (!ok) return shutdown(1, `backend Flask n'a pas répondu sur 127.0.0.1:${FLASK_PORT}${PING_PATH}`);
      line('backend', green, `Backend Flask prêt → http://127.0.0.1:${FLASK_PORT}/api/bridge${dim(' (ping ✓)')}`);
    }
    ready.backend = true;
  } else {
    ready.backend = true;
  }

  if (!BACKEND_ONLY) {
    const vite = startVite();
    if (!vite) return shutdown(1, 'Vite non démarré');
  } else {
    ready.vite = true;
  }

  maybeFinish();
}

main().catch(err => {
  line('dev', red, `Erreur inattendue : ${err?.stack || err}`);
  shutdown(1, 'erreur interne');
});

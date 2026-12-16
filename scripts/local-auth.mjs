import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Retourne un jeton local fort et stable, sans jamais l'afficher dans les journaux. */
export function loadOrCreateLocalApiToken(root) {
  const injected = String(process.env.KJL_API_TOKEN || '').trim();
  if (injected) return injected;

  const file = process.env.KJL_API_TOKEN_FILE || path.join(root, '.kjl_cache', 'local-api-token');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch { /* création ci-dessous */ }

  const token = `kjl_${randomBytes(32).toString('base64url')}`;
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, `${token}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return token;
  } catch (err) {
    // Un second processus a pu créer le fichier entre la lecture et l'écriture.
    if (err?.code === 'EEXIST') return fs.readFileSync(file, 'utf8').trim();
    throw err;
  }
}

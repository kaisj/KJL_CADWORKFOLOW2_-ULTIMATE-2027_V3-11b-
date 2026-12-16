/**
 * Table AutoCAD Color Index (ACI 1-255).
 * - 1-9 et 250-255 : valeurs standard AutoCAD.
 * - 10-249 : 24 teintes x 10 variantes (5 luminosités x pleine / teintée), calculées selon la structure de la palette AutoCAD.
 *   Les teintes primaires (10, 30, 50, 90, 130, 170, 210...) correspondent aux valeurs AutoCAD ; les teintes intermédiaires
 *   sont une approximation fidèle, pas une copie de la table officielle.
 * - 0 = ByBlock, 256 = ByLayer (couleurs héritées, non représentables : renvoient un gris neutre).
 */
const STANDARD = ['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FFFFFF', '#808080', '#C0C0C0'];
const GRAYS = ['#333333', '#505050', '#696969', '#828282', '#BEBEBE', '#FFFFFF'];
const LEVELS = [255, 189, 129, 104, 79];
const STEP = [0, 63, 127, 191];
const FALL = [255, 191, 127, 63];

function hue(h: number): [number, number, number] {
  const sector = Math.floor(h / 4);
  const f = h % 4;
  switch (sector) {
    case 0: return [255, STEP[f], 0];
    case 1: return [FALL[f], 255, 0];
    case 2: return [0, 255, STEP[f]];
    case 3: return [0, FALL[f], 255];
    case 4: return [STEP[f], 0, 255];
    default: return [255, 0, FALL[f]];
  }
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();

function build(): Record<number, string> {
  const t: Record<number, string> = {};
  STANDARD.forEach((c, i) => { t[i + 1] = c; });
  for (let h = 0; h < 24; h++) {
    const [r0, g0, b0] = hue(h);
    for (let off = 0; off < 10; off++) {
      const level = LEVELS[Math.floor(off / 2)];
      const tinted = off % 2 === 1;
      const min = tinted ? Math.round(level * 2 / 3) : 0;
      const ch = (c: number) => (tinted ? min + Math.floor(c * (level - min) / 255) : Math.floor(c * level / 255));
      t[(h + 1) * 10 + off] = `#${hex2(ch(r0))}${hex2(ch(g0))}${hex2(ch(b0))}`;
    }
  }
  GRAYS.forEach((c, i) => { t[250 + i] = c; });
  return t;
}

export const ACI_HEX: Record<number, string> = build();
export const ACI_PALETTE_255: string[] = Array.from({ length: 255 }, (_, i) => ACI_HEX[i + 1]);

const INHERIT = '#94A3B8';
export const isAciInherited = (n: number) => n === 0 || n === 256;

export function aciToHex(n: number): string {
  const i = Math.round(Number(n));
  if (!Number.isFinite(i) || isAciInherited(i)) return INHERIT;
  return ACI_HEX[i] ?? INHERIT;
}

const NAMES: Record<number, string> = { 1: 'Rouge', 2: 'Jaune', 3: 'Vert', 4: 'Cyan', 5: 'Bleu', 6: 'Magenta', 7: 'Blanc/Noir', 8: 'Gris foncé', 9: 'Gris clair', 0: 'ByBlock', 256: 'ByLayer' };
export const aciLabel = (n: number): string => (NAMES[n] ? `${n} · ${NAMES[n]}` : `${n}`);

/** Noms de couleurs français -> ACI (utilisé par l'assistant NLP). */
export const COLOR_WORDS: Record<string, number> = { rouge: 1, jaune: 2, vert: 3, cyan: 4, bleu: 5, magenta: 6, blanc: 7 };

/**
 * Moteur NLP local « prompt -> workflow » (français / anglais, hors-ligne, déterministe).
 *
 * Inspiré du parseur du dépôt KJL_CAD_WORKFOLOW_ULTIMATE_2027 (sélection -> filtre -> actions -> sorties, pause de sécurité,
 * règles apprises), réécrit pour le catalogue de ce studio : nœuds réels (catalog.ts), briques d'options AutoCAD (bricks.ts)
 * et ports typés. Aucun appel réseau : l'analyse est synchrone et reproductible (donc testable).
 *
 * Sortie : une liste d'étapes (NlpStep) indépendante de l'UI, convertie en nœuds/liens par buildWorkflow().
 */
import { NODE_CATALOG, nodeDef } from '../catalog';
import type { NodeDef, PortDef } from '../catalog';
import { brickDef, makeBrick } from '../bricks';
import type { BrickErrorPolicy } from '../bricks';
import type { WEdge, WNode } from '../engine';
import { detectEntityType, fold } from '../cadEntities';
import { COLOR_WORDS } from '../utils/cadColors';

export type NlpParamValue = string | number | boolean;
export interface NlpBrickSpec { brickId: string; params?: Record<string, NlpParamValue>; onError?: BrickErrorPolicy }
export interface NlpLink { from: string; fromPort?: string; toPort?: string }
export interface NlpStep {
  key: string;
  defId: string;
  label?: string;
  params?: Record<string, NlpParamValue>;
  bricks?: NlpBrickSpec[];
  links?: NlpLink[];
}
export interface LearnedRule { id: string; name: string; pattern: string; steps: NlpStep[]; createdAt: string; hits: number }
export interface NlpOptions { learnedRules?: LearnedRule[]; insertSafetyPause?: boolean }

export interface NlpProposal {
  id: string;
  rawUtterance: string;
  normalized: string;
  engine: 'local_deterministic' | 'learned_rule';
  intentName: string;
  confidence: number;
  entities: Record<string, string | number | boolean>;
  steps: NlpStep[];
  workflowName: string;
  summary: string;
  warnings: string[];
  validationErrors: string[];
}

const uid = () => Math.random().toString(36).slice(2, 10);
const num = (s: string) => Number(s.replace(',', '.'));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const LAYER_OPTIONS: string[] = nodeDef('sel.byLayer').params?.[0]?.options ?? [];

const STOP = new Set([
  'de', 'du', 'des', 'le', 'la', 'les', 'l', 'un', 'une', 'par', 'sur', 'en', 'vers', 'dans', 'a', 'au', 'aux', 'et', 'ou',
  'puis', 'qui', 'que', 'pour', 'avec', 'sans', 'tout', 'tous', 'toute', 'toutes', 'existant', 'existants', 'actif', 'courant',
  'cible', 'source', 'nomme', 'nommes', 'contenant', 'contient', 'commence', 'commencant', 'commencent', 'inutilises', 'inutiles',
  'dynamiques', 'selectionnes', 'selection', 'dessin', 'plan', 'fichier', 'situes', 'sont', 'font', 'ont', 'est', 'pas', 'ce',
  'cet', 'cette', 'ces', 'sa', 'son', 'ses', 'verrouilles', 'verrouillees', 'gele', 'geles', 'gelees', 'vides', 'vide', 'visibles',
  'masques', 'utilises', 'differents', 'multiples', 'standard', 'standards', 'normalises', 'hors', 'charte', 'x', 'y', 'z',
]);

/* ------------------------------------------------------------------------------------------------------------------ */
/* Extraction d'entités                                                                                                */
/* ------------------------------------------------------------------------------------------------------------------ */
export interface ExtractedEntities {
  layers: string[];
  blockName?: string;
  entityValue?: string;
  entityDxf?: string;
  points: { x: number; y: number; z: number }[];
  quoted: string[];
  step?: number; stepUnit?: string;
  copies?: number; dx?: number; dy?: number; angle?: number; factor?: number;
  xMin?: number; xMax?: number; zMin?: number;
  markContains?: string;
  format?: 'xlsx' | 'csv';
  tolerance?: number; radius?: number; height?: number; colorIndex?: number;
  replaceFrom?: string; replaceTo?: string; replaceKind?: 'block' | 'text';
  prefix?: string; start?: number;
  unitTo?: 'mm' | 'cm' | 'm';
}

const NUM = String.raw`-?\d+(?:[.,]\d+)?`;
const NAMETOK = String.raw`(["'«])?([A-Za-z0-9_*.\-]+)(["'»])?`;

function pickNames(f: string, re: RegExp, known: string[], quoteGroup: number, tokGroup: number): string[] {
  const out: string[] = [];
  for (const m of f.matchAll(re)) {
    const tok = (m[tokGroup] || '').replace(/\.+$/, '');
    if (!tok) continue;
    const quoted = !!m[quoteGroup];
    const low = tok.toLowerCase();
    if (!quoted && STOP.has(low)) continue;
    const isKnown = known.some(k => k.toLowerCase() === low);
    const ok = quoted || isKnown || /[A-Z0-9_*-]/.test(tok) || (known.length === 0 && tok.length <= 4);
    if (ok) out.push(tok);
  }
  return out;
}

export function extractEntities(prompt: string): ExtractedEntities {
  const f = fold(prompt);
  const e: ExtractedEntities = { layers: [], points: [], quoted: [] };

  for (const m of f.matchAll(new RegExp(String.raw`\(\s*(${NUM})\s*[,;]\s*(${NUM})(?:\s*[,;]\s*(${NUM}))?\s*\)`, 'g'))) {
    e.points.push({ x: num(m[1]), y: num(m[2]), z: m[3] ? num(m[3]) : 0 });
  }
  for (const m of f.matchAll(/(?:"([^"]{1,60})"|«\s*([^»]{1,60}?)\s*»|“([^”]{1,60})”|(?:^|[\s(])'([^']{1,60})'(?=[\s.,;:)]|$))/g)) {
    e.quoted.push(m[1] || m[2] || m[3] || m[4]);
  }

  e.layers = pickNames(f, new RegExp(String.raw`\b(calques?|layers?)\s+(?:nomm\w*\s+)?${NAMETOK}`, 'gi'), LAYER_OPTIONS, 2, 3);
  const blocks = pickNames(
    f,
    new RegExp(String.raw`\b(?:blocs?|blocks?)\s+(?:nomm\w*\s+|dont\s+le\s+nom\s+(?:commence|contient)\s+(?:par\s+)?|qui\s+commen\w+\s+par\s+|commen\w+\s+par\s+)?${NAMETOK}`, 'gi'),
    [], 1, 2,
  );
  if (blocks.length) e.blockName = blocks[0];

  const ent = detectEntityType(prompt);
  if (ent) { e.entityValue = ent.value; e.entityDxf = ent.dxf; }

  let m = new RegExp(String.raw`\bx\s*(?:entre|between)\s*(${NUM})\s*(?:et|and|a)\s*(${NUM})`, 'i').exec(f);
  if (m) { const a = num(m[1]), b = num(m[2]); e.xMin = Math.min(a, b); e.xMax = Math.max(a, b); }
  m = new RegExp(String.raw`\bx\s*(?:>=|>|≥|superieur\w*\s+a|plus grand que)\s*(${NUM})`, 'i').exec(f);
  if (m) e.xMin = num(m[1]);
  m = new RegExp(String.raw`\bx\s*(?:<=|<|≤|inferieur\w*\s+a)\s*(${NUM})`, 'i').exec(f);
  if (m) e.xMax = num(m[1]);
  m = new RegExp(String.raw`\bz\s*(?:>=|>|≥|superieur\w*\s+a)\s*(${NUM})`, 'i').exec(f);
  if (m) e.zMin = num(m[1]);
  else if (/\bz\s*positif/i.test(f)) e.zMin = 0;

  m = new RegExp(String.raw`(?:\bmark\b|repere|attribut)\s+(?:contient|contenant|commence\w*\s+par|=)\s*${NAMETOK}`, 'i').exec(f);
  if (m && m[2]) e.markContains = m[2].replace(/\.+$/, '');

  m = new RegExp(String.raw`(?:tous\s+les|toutes\s+les|chaque|pas\s*(?:de|=|:)?|espac\w+\s*(?:de)?|every)\s*(${NUM})\s*(mm|cm|metres?|m)\b`, 'i').exec(f);
  if (m) { e.step = num(m[1]); e.stepUnit = m[2].toLowerCase().startsWith('metre') ? 'm' : m[2].toLowerCase(); }

  m = /(\d+)\s*(?:copies|copie|exemplaires?|fois|times)\b/i.exec(f);
  if (m) e.copies = Number(m[1]);

  const dirSign = (w: string): [string, number] => {
    const k = w.toLowerCase();
    return k === 'droite' ? ['dx', 1] : k === 'gauche' ? ['dx', -1] : k === 'haut' ? ['dy', 1] : ['dy', -1];
  };
  m = new RegExp(String.raw`(${NUM})\s*(?:mm|cm|m|unites?)?\s*(?:vers\s+(?:la\s+|le\s+)?|a\s+)?(droite|gauche|haut|bas)\b`, 'i').exec(f)
    || new RegExp(String.raw`vers\s+(?:la\s+|le\s+)?(droite|gauche|haut|bas)\s*(?:de\s+)?(${NUM})`, 'i').exec(f);
  if (m) {
    const dirFirst = /^(droite|gauche|haut|bas)$/i.test(m[1]);
    const [axis, sign] = dirSign(dirFirst ? m[1] : m[2]);
    const val = num(dirFirst ? m[2] : m[1]) * sign;
    if (axis === 'dx') e.dx = val; else e.dy = val;
  }
  m = new RegExp(String.raw`\bdx\s*=?\s*(${NUM})`, 'i').exec(f); if (m) e.dx = num(m[1]);
  m = new RegExp(String.raw`\bdy\s*=?\s*(${NUM})`, 'i').exec(f); if (m) e.dy = num(m[1]);

  m = new RegExp(String.raw`(${NUM})\s*(?:°|deg\w*)`, 'i').exec(f)
    || new RegExp(String.raw`(?:rotation|pivot\w*|tourn\w*)\s*(?:de|d')?\s*(${NUM})`, 'i').exec(f);
  if (m) e.angle = num(m[1]);
  m = new RegExp(String.raw`(?:echelle|facteur|scale|agrand\w*|reduir\w*)\s*(?:de|d'|=|x)?\s*(${NUM})`, 'i').exec(f);
  if (m) e.factor = num(m[1]);

  m = /\b(csv|xlsx|excel)\b/i.exec(f);
  if (m) e.format = m[1].toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  m = new RegExp(String.raw`rayon\s*(?:de|=|:)?\s*(${NUM})`, 'i').exec(f); if (m) e.radius = num(m[1]);
  m = new RegExp(String.raw`hauteur\s*(?:de|=|:)?\s*(${NUM})`, 'i').exec(f); if (m) e.height = num(m[1]);
  m = new RegExp(String.raw`toleran\w*\s*(?:de|=|:)?\s*(${NUM})`, 'i').exec(f); if (m) e.tolerance = num(m[1]);

  m = /\b(?:couleur|aci)\s*(?:aci\s*)?(\d{1,3})\b/i.exec(f);
  if (m) e.colorIndex = Math.min(256, Number(m[1]));
  else {
    const cw = /\bcouleur\s+(rouge|jaune|vert|cyan|bleu|magenta|blanc)\b/i.exec(f);
    if (cw) e.colorIndex = COLOR_WORDS[cw[1].toLowerCase()];
  }

  m = new RegExp(String.raw`remplac\w*\s+(?:tous\s+|toutes\s+)?(?:les\s+|le\s+|la\s+|l')?(?:blocs?\s+|textes?\s+)?(?:nomm\w+\s+)?${NAMETOK}\s+par\s+(?:le\s+|un\s+)?(?:bloc\s+)?${NAMETOK}`, 'i').exec(f);
  if (m && m[2] && m[5] && !STOP.has(m[2].toLowerCase())) { e.replaceFrom = m[2].replace(/\.+$/, ''); e.replaceTo = m[5].replace(/\.+$/, ''); }
  else {
    m = new RegExp(String.raw`rechercher\s+(?:les?\s+)?${NAMETOK}\s+(?:et\s+)?remplac\w*\s+(?:le\s+|la\s+)?(?:par|avec)\s+${NAMETOK}`, 'i').exec(f);
    if (m && m[2] && m[5]) { e.replaceFrom = m[2].replace(/\.+$/, ''); e.replaceTo = m[5].replace(/\.+$/, ''); }
    else if (e.quoted.length >= 2 && /remplac|rechercher/i.test(f)) { e.replaceFrom = e.quoted[0]; e.replaceTo = e.quoted[1]; }
  }
  if (e.replaceFrom) {
    const textWords = /\b(textes?|text|mtext|attributs?|mark|repere)\b/i.test(f) || /rechercher/i.test(f);
    e.replaceKind = textWords ? 'text' : 'block';
  }

  m = new RegExp(String.raw`prefixe\s*${NAMETOK}`, 'i').exec(f);
  if (m && m[2]) e.prefix = m[2].replace(/\.+$/, '');
  m = /(?:a partir de|depart|debut)\s*(\d+)/i.exec(f); if (m) e.start = Number(m[1]);

  m = /\ben\s+(metres?|centimetres?|millimetres?|mm|cm|m)\b/i.exec(f);
  if (m) { const u = m[1].toLowerCase(); e.unitTo = u.startsWith('metre') || u === 'm' ? 'm' : u.startsWith('centi') || u === 'cm' ? 'cm' : 'mm'; }
  return e;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Constructeur de flux                                                                                                */
/* ------------------------------------------------------------------------------------------------------------------ */
class Flow {
  steps: NlpStep[] = [];
  last: string | null = null;
  private n = 0;
  add(defId: string, o: { params?: Record<string, NlpParamValue>; bricks?: NlpBrickSpec[]; label?: string; from?: string | null; fromPort?: string; toPort?: string; chain?: boolean } = {}): string {
    const key = `s${++this.n}`;
    const from = o.from === undefined ? this.last : o.from;
    const links: NlpLink[] = from ? [{ from, fromPort: o.fromPort, toPort: o.toPort }] : [];
    this.steps.push({ key, defId, label: o.label, params: o.params, bricks: o.bricks, links });
    if (o.chain !== false) this.last = key;
    return key;
  }
  link(key: string, from: string, fromPort?: string, toPort?: string) {
    const s = this.steps.find(x => x.key === key);
    if (!s) return;
    if (!s.links) s.links = [];
    s.links.push({ from, fromPort, toPort });
  }
}

const FLOW_TYPES = new Set(['SelectionSet', 'CadEntityCollection']);
const outRank = (p: PortDef) => (p.type === 'CadDocument' ? 0 : p.type === 'SelectionSet' ? 1 : p.type === 'CadEntityCollection' ? 2 : p.type === 'DataTable' ? 3 : 9);
const compatible = (o: PortDef, i: PortDef, nextId: string) =>
  o.type === i.type
  || (FLOW_TYPES.has(o.type) && FLOW_TYPES.has(i.type))
  || (o.type === 'DataTable' && FLOW_TYPES.has(i.type))
  || ((FLOW_TYPES.has(o.type) || o.type === 'DataTable' || o.type === 'List') && (i.type === 'List' || i.type === 'Any'))
  || (nextId.startsWith('xl.') && o.type === 'List' && FLOW_TYPES.has(i.type))
  || i.type === 'Any' || o.type === 'Any';

function resolvePorts(prev: NodeDef, next: NodeDef, link: NlpLink, used: Set<string>): { fromPort: string; toPort: string } | null {
  const outs = [...prev.outs].sort((a, b) => outRank(a) - outRank(b));
  const fixedOut = link.fromPort ? prev.outs.find(p => p.name === link.fromPort) : undefined;
  const fixedIn = link.toPort ? next.ins.find(p => p.name === link.toPort) : undefined;
  if ((link.fromPort && !fixedOut) || (link.toPort && !fixedIn)) return null;
  for (const o of fixedOut ? [fixedOut] : outs) {
    for (const i of fixedIn ? [fixedIn] : next.ins) {
      if (used.has(i.name) && !fixedIn) continue;
      if (fixedOut && fixedIn) return { fromPort: o.name, toPort: i.name };
      if (compatible(o, i, next.id)) return { fromPort: o.name, toPort: i.name };
    }
  }
  return null;
}

export function validateSteps(steps: NlpStep[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const s of steps) {
    if (!NODE_CATALOG.some(n => n.id === s.defId)) errs.push(`Nœud inconnu : ${s.defId}`);
    if (seen.has(s.key)) errs.push(`Clé d’étape dupliquée : ${s.key}`);
    for (const l of s.links ?? []) if (!seen.has(l.from)) errs.push(`Lien invalide : ${s.key} dépend de « ${l.from} » qui n’existe pas avant lui`);
    for (const b of s.bricks ?? []) if (!brickDef(b.brickId)) errs.push(`Brique inconnue : ${b.brickId}`);
    seen.add(s.key);
  }
  return errs;
}

export interface BuiltWorkflow { nodes: WNode[]; edges: WEdge[]; warnings: string[] }
const COL_W = 290;
const ROW_H = 260;

export function buildWorkflow(steps: NlpStep[], opts: { origin?: { x: number; y: number } } = {}): BuiltWorkflow {
  const origin = opts.origin ?? { x: 40, y: 60 };
  const warnings: string[] = [];
  const depth = new Map<string, number>();
  const rows = new Map<number, number>();
  const idByKey = new Map<string, string>();
  const stepByKey = new Map<string, NlpStep>();
  const nodes: WNode[] = [];
  const edges: WEdge[] = [];
  const used = new Map<string, Set<string>>();

  for (const s of steps) {
    stepByKey.set(s.key, s);
    const d = Math.max(-1, ...(s.links ?? []).map(l => depth.get(l.from) ?? -1)) + 1;
    depth.set(s.key, d);
    const def = nodeDef(s.defId);
    if (!def) { warnings.push(`Nœud ignoré (inconnu) : ${s.defId}`); continue; }
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    const params: Record<string, NlpParamValue> = {};
    (def.params ?? []).forEach(p => { params[p.key] = p.def; });
    Object.assign(params, s.params ?? {});
    const bricks = (s.bricks ?? []).filter(b => brickDef(b.brickId)).map(b => makeBrick(b.brickId, b.params ?? {}, b.onError ?? 'stop'));
    const id = uid();
    idByKey.set(s.key, id);
    nodes.push({ id, defId: s.defId, x: origin.x + d * COL_W, y: origin.y + row * ROW_H, params, bricks, state: 'idle', outputs: {}, inputs: {} });
  }
  for (const s of steps) {
    const toId = idByKey.get(s.key);
    if (!toId) continue;
    for (const l of s.links ?? []) {
      const fromId = idByKey.get(l.from);
      const prevStep = stepByKey.get(l.from);
      if (!fromId || !prevStep) continue;
      if (!used.has(s.key)) used.set(s.key, new Set());
      const ports = resolvePorts(nodeDef(prevStep.defId), nodeDef(s.defId), l, used.get(s.key)!);
      if (!ports) { warnings.push(`Liaison ignorée : ${nodeDef(prevStep.defId).code} → ${nodeDef(s.defId).code} (aucun port compatible)`); continue; }
      used.get(s.key)!.add(ports.toPort);
      edges.push({ id: uid(), from: fromId, fromPort: ports.fromPort, to: toId, toPort: ports.toPort });
    }
  }
  return { nodes, edges, warnings };
}

export function describeStep(s: NlpStep) {
  const def = NODE_CATALOG.find(n => n.id === s.defId);
  return {
    name: s.label || def?.name || s.defId,
    code: def?.code || '',
    cat: def?.cat || 'core',
    params: Object.entries(s.params ?? {}).filter(([, v]) => v !== '').map(([k, v]) => `${k.replace('in:', '')}=${String(v)}`),
    bricks: (s.bricks ?? []).map(b => { const bd = brickDef(b.brickId); return bd ? `[${bd.key}] ${bd.name}` : b.brickId; }),
  };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Interprétation                                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */
const canonLayer = (name: string) => LAYER_OPTIONS.find(o => o.toLowerCase() === name.toLowerCase());

export function interpretPrompt(prompt: string, opts: NlpOptions = {}): NlpProposal {
  const raw = (prompt || '').trim();
  const L = fold(raw).toLowerCase();
  const safety = opts.insertSafetyPause !== false;
  const shell = { id: 'nlp_' + uid(), rawUtterance: raw, normalized: L };

  if (!raw) {
    return { ...shell, engine: 'local_deterministic', intentName: 'Demande vide', confidence: 0, entities: {}, steps: [], workflowName: 'Workflow NLP', summary: 'Saisissez une demande en français ou en anglais.', warnings: ['Aucun texte à interpréter.'], validationErrors: [] };
  }

  for (const rule of opts.learnedRules ?? []) {
    const pat = fold(rule.pattern).toLowerCase().trim();
    if (pat.length >= 3 && L.includes(pat) && validateSteps(rule.steps).length === 0) {
      return { ...shell, engine: 'learned_rule', intentName: `Règle mémorisée : ${rule.name}`, confidence: 0.99, entities: {}, steps: clone(rule.steps), workflowName: rule.name, summary: `Règle « ${rule.pattern} » appliquée (${rule.steps.length} étapes).`, warnings: [], validationErrors: [] };
    }
  }

  const e = extractEntities(raw);
  const has = (re: RegExp) => re.test(L);
  const flow = new Flow();
  const warnings: string[] = [];
  const stages: string[] = [];
  let recognized = 0;
  const entityCount = Object.entries(e).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0)).length;

  /* ---- intentions détectées ---- */
  const wantExcel = has(/\b(excel|xlsx|csv|tableur)\b/);
  const wantCount = has(/\b(compt\w*|combien|nombre\s+de|denombr\w*|effectif\w*|count|how\s+many)\b/);
  const wantLength = has(/\b(longueurs?|lineaires?)\b/);
  const wantArea = has(/\b(surfaces?|aires?)\b/);
  const wantTakeoff = /\bm[ée]tr[é]s?\b/i.test(raw) || has(/\b(metrage|quantit\w+|bordereau|nomenclature|takeoff|quantity)\b/) || has(/\bcalcul\w*\s+(?:le\s+|du\s+)?metre\b/);
  const wantAudit = has(/\b(audit\w*|controle\w*|qa|qc|anomali\w*|conformit\w*|charte|non-?conform\w*|inspect\w*|quality)\b/);
  const wantFix = has(/\b(corrig\w*|repar\w*|normalis\w*|fixer|auto-?fix|fix|repair)\b/);
  const wantPurge = has(/\bpurg\w*/);
  const wantFlatten = has(/\b(aplat\w*|flatten|mettre a plat)\b/) || has(/\ben\s*2d\b/);
  const wantCleanup = has(/\b(nettoy\w*|purg\w*|overkill|doublons?|superpos\w*|clean\w*|duplicates|dedup\w*)\b/) || wantFlatten;
  const wantReplace = has(/\b(remplac\w*|substitu\w*|rechercher)\b/) && !!e.replaceFrom;
  const wantReplaceText = wantReplace && e.replaceKind === 'text';
  const wantReplaceBlock = wantReplace && e.replaceKind === 'block';
  const wantCopy = has(/\b(copi\w*|dupliqu\w*|reseau|array|multipli\w*|copy|duplicate)\b/);
  const wantMove = has(/\b(deplac\w*|translat\w*|move|translate)\b/) && (e.dx !== undefined || e.dy !== undefined || !has(/\bcalque\b/));
  const wantRotate = has(/\b(pivot\w*|rotation|tourn\w*|rotate)\b/);
  const wantScale = has(/\b(echelle|agrand\w*|reduir\w*|redimension\w*|scale)\b/);
  const wantMirror = has(/\b(miroir|symetri\w*|mirror)\b/);
  const wantErase = has(/\b(supprim\w*|effac\w*|delete|erase|enlever|remove)\b/) && !has(/\b(doublons?|superpos\w*|inutilis\w*|orphelin\w*|duplicates|unused)\b/);
  const wantRenumber = has(/\b(renumer\w*|numerot\w*|tcount|incrementer|renumber)\b/);
  const wantGroupLayer = has(/\b(group\w*|repart\w*)\b/) && has(/\b(calques?|layers?)\b/);
  const wantGroupBlock = has(/\b(group\w*|repart\w*)\b/) && has(/\b(blocs?|blocks?)\b/);
  const wantHighlight = has(/\b(surlign\w*|highlight|mettre en evidence|zoom\w*)\b/);
  const wantPython = has(/\b(python|pyautocad)\b/);
  const wantStats = has(/\b(statist\w*|moyenne|mediane)\b/);

  /* ---- calque source / cible ---- */
  const modVerb = has(/\b(chang\w*|bascul\w*|affect\w*|reaffect\w*|migr\w*|ranger|deplac\w*|copi\w*|dupliqu\w*|transf\w*|mettre|mets|passer|move|copy|switch|reassign)\b/);
  const fold0 = fold(raw);
  const tgtM = new RegExp(String.raw`\b(vers|sur|dans|en|au)\s+(?:le\s+|la\s+|un\s+|nouveau\s+)*calque\s+${NAMETOK}`, 'i').exec(fold0);
  const tgtName = tgtM ? tgtM[3].replace(/\.+$/, '') : undefined;
  const tgtIsVers = !!tgtM && tgtM[1].toLowerCase() === 'vers';
  const tgtOk = !!tgtName && (tgtIsVers || (modVerb && e.layers.length === 1 && !/\b(du|des|de)\s+(?:le\s+|la\s+)?calque/.test(L)));
  let sourceLayer: string | undefined;
  let targetLayer: string | undefined;
  if (e.layers.length >= 2) { sourceLayer = e.layers[0]; targetLayer = e.layers[e.layers.length - 1]; }
  else if (e.layers.length === 1) { if (tgtOk && tgtName && tgtName.toLowerCase() === e.layers[0].toLowerCase()) targetLayer = e.layers[0]; else sourceLayer = e.layers[0]; }
  const wantChangeLayer = !!targetLayer && has(/\b(chang\w*|bascul\w*|affect\w*|reaffect\w*|migr\w*|ranger|deplac\w*|transf\w*|mettre|mets|passer|move|switch|reassign)\b/) && !wantCopy && !wantCreateVerb();
  function wantCreateVerb() { return has(/\b(creer|cree|creez|dessiner|dessine|tracer|trace|ajouter|ajoute|inserer|insere|placer|place|poser|create|draw|insert)\b/); }

  const finishFlowProposal = (intentName: string): NlpProposal => {
    const steps = flow.steps;
    const validationErrors = validateSteps(steps);
    const conf = Math.max(0.3, Math.min(0.97, 0.42 + 0.12 * recognized + 0.03 * Math.min(entityCount, 5)));
    return {
      ...shell, engine: 'local_deterministic', intentName, confidence: Number(conf.toFixed(2)),
      entities: flatEntities(e), steps, workflowName: raw.length > 52 ? `${raw.slice(0, 52)}…` : raw,
      summary: `${steps.length} nœud(s) · ${steps.reduce((n, s) => n + (s.bricks?.length ?? 0), 0)} brique(s) · ${steps.filter(s => s.defId === 'pipe.confirm').length} pause(s) de confirmation.`,
      warnings, validationErrors,
    };
  };
  const pointDefaults = (n: number) => {
    const dflt = [{ x: 0, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }];
    if (e.points.length < n) warnings.push(`Points manquants : valeurs par défaut utilisées — éditez-les dans les nœuds « Point 3D » (${e.points.length}/${n} fournis).`);
    return Array.from({ length: n }, (_, i) => e.points[i] ?? dflt[i] ?? { x: 0, y: 0, z: 0 });
  };
  const pointNode = (p: { x: number; y: number; z: number }, label: string) =>
    flow.add('geo.point', { from: null, chain: false, label, params: { 'in:x': p.x, 'in:y': p.y, 'in:z': p.z } });
  const watch = (from: string, fromPort?: string) => flow.add('core.watch', { from, fromPort, chain: false });
  const layerBrick = (name: string | undefined): NlpBrickSpec[] => (name ? [{ brickId: 'prop.layer', params: { layer: name, autoCreateLayer: true } }] : []);

  /* ===================== Flux autonomes (sans sélection) ===================== */
  if (has(/\b(bridge|netload|plugin|self-?test|auto-?test|health)\b/) || has(/\bsante du\b/)) {
    const h = flow.add('cs.bridgeHealth', { from: null, chain: false });
    watch(h, 'status');
    if (has(/self-?test|auto-?test|test natif/)) { const t = flow.add('cs.bridgeSelfTest', { from: null, chain: false }); watch(t, 'report'); }
    if (has(/(12|douze)\s*(tests|sondes)|suite de tests|verification complete|verif\w*\s+reelle/)) { const v = flow.add('cs.bridgeVerify', { from: null, chain: false }); watch(v, 'report'); }
    recognized += 2; stages.push('Santé du Bridge');
    warnings.push('En mode démo, ces nœuds renvoient un état « non exécuté dans AutoCAD » ; passez en Bridge Réel (Live) pour interroger 127.0.0.1.');
    return finishFlowProposal(stages.join(' → '));
  }

  const wantDistance = has(/\bdistance\b/);
  const wantAngleCalc = has(/\bangle\b/) && !wantRotate;
  if ((wantDistance || wantAngleCalc) && (e.points.length >= 2 || !wantCleanup)) {
    const [p0, p1] = pointDefaults(2);
    const a = pointNode(p0, 'Point A');
    const b = pointNode(p1, 'Point B');
    if (wantDistance) { const d = flow.add('geo.distance', { from: a, fromPort: 'point', toPort: 'a', chain: false }); flow.link(d, b, 'point', 'b'); watch(d); }
    if (wantAngleCalc) { const g = flow.add('geo.angle', { from: a, fromPort: 'point', toPort: 'a', chain: false }); flow.link(g, b, 'point', 'b'); watch(g); }
    recognized += 2; stages.push(wantDistance && wantAngleCalc ? 'Distance + angle' : wantDistance ? 'Distance entre deux points' : 'Angle entre deux points');
    return finishFlowProposal(stages.join(' → '));
  }

  if (has(/\b(calepin\w*|diviser|divide|implant\w*|jalonn\w*|repartir)\b/) && (e.points.length >= 2 || e.step !== undefined)) {
    const [p0, p1] = pointDefaults(2);
    const a = pointNode(p0, 'Départ');
    const b = pointNode(p1, 'Arrivée');
    if (e.step === undefined) warnings.push('Pas non détecté : 5 unités par défaut (modifiez « step » dans l’inspecteur).');
    if (e.stepUnit && e.stepUnit !== 'mm') warnings.push(`Le pas est interprété dans l’unité du dessin (« ${e.stepUnit} » non converti).`);
    const d = flow.add('geo.divide', { from: a, fromPort: 'point', toPort: 'start', chain: false, params: { 'in:step': e.step ?? 5, prefix: e.prefix ?? 'PT-', firstNumber: e.start ?? 1, includeEnd: true } });
    flow.link(d, b, 'point', 'end');
    watch(d, 'points');
    if (wantExcel) { const x = flow.add('xl.export', { from: d, fromPort: 'points', toPort: 'entities', chain: false, bricks: [{ brickId: 'io.noOverwrite', params: { suffix: 'horodatage' } }] }); watch(x, 'workbook'); stages.push('Export Excel'); recognized += 1; }
    recognized += 3; stages.unshift('Division d’un segment (calepinage)');
    return finishFlowProposal(stages.join(' → '));
  }

  const createKind = wantCreateVerb()
    ? (has(/\bcercles?\b|\bcircle\b/) ? 'circle' : has(/\brectangles?\b/) ? 'rectangle' : has(/\b(lignes?|lines?|segments?)\b/) ? 'line' : has(/\b(blocs?|blocks?|insert)\b/) ? 'block' : has(/\b(textes?|text|mtext)\b/) ? 'text' : null)
    : null;
  if (createKind) {
    const lay = e.layers[0];
    const bricks: NlpBrickSpec[] = [...layerBrick(lay)];
    if (has(/\b(accrobj|osnap|grille|snap)\b/)) bricks.push({ brickId: 'aux.osnap', params: { grid: 5, snapZ: false } });
    if (e.colorIndex !== undefined) bricks.push({ brickId: 'prop.style', params: { colorIndex: e.colorIndex, linetype: 'ByLayer' } });
    if (createKind === 'line' || createKind === 'rectangle') {
      const [p0, p1] = pointDefaults(2);
      const a = pointNode(p0, createKind === 'line' ? 'Début' : 'Coin 1');
      const b = pointNode(p1, createKind === 'line' ? 'Fin' : 'Coin 2');
      const c = flow.add(createKind === 'line' ? 'create.line' : 'create.rectangle', { from: a, fromPort: 'point', toPort: createKind === 'line' ? 'start' : 'corner1', chain: false, bricks, params: lay ? { 'in:layer': lay } : undefined });
      flow.link(c, b, 'point', createKind === 'line' ? 'end' : 'corner2'); watch(c);
    } else {
      const [p0] = pointDefaults(1);
      const a = pointNode(p0, 'Position');
      const params: Record<string, NlpParamValue> = {};
      let def = 'create.circle'; let port = 'center';
      if (createKind === 'circle') params['in:radius'] = e.radius ?? 75;
      if (createKind === 'text') { def = 'create.text'; port = 'position'; params['in:text'] = e.quoted[0] ?? 'TEXTE'; params['in:height'] = e.height ?? 25; }
      if (createKind === 'block') { def = 'create.blockref'; port = 'position'; params['in:block'] = e.blockName ?? 'PT-A1'; }
      const c = flow.add(def, { from: a, fromPort: 'point', toPort: port, chain: false, bricks, params }); watch(c);
    }
    recognized += 3; stages.push(`Création : ${createKind}`);
    warnings.push('Création d’entité : exécutez en mode Dry-run d’abord ; l’écriture DWG exige le mode ÉCRITURE.');
    return finishFlowProposal(stages.join(' → '));
  }

  const hasCriteria = !!(sourceLayer || e.blockName || (e.entityDxf && e.entityDxf !== '*') || e.markContains || e.xMin !== undefined || e.xMax !== undefined || e.zMin !== undefined);
  const anyAction = wantAudit || wantFix || wantCleanup || wantReplace || wantCopy || wantMove || wantRotate || wantScale || wantMirror || wantErase || wantRenumber || wantGroupLayer || wantGroupBlock || wantTakeoff || wantPython || wantCount || wantLength || wantArea || wantChangeLayer;

  if (!hasCriteria && !anyAction) {
    if (has(/\b(list\w*|affich\w*|montr\w*|donn\w*|quels?)\b/) && has(/\b(calques|layers)\b/)) {
      const d = flow.add('doc.active', { from: null }); const l = flow.add('layer.list', { from: d });
      watch(l, 'layers'); recognized += 2; stages.push('Lister les calques');
      return finishFlowProposal(stages.join(' → '));
    }
    if (has(/\b(list\w*|inventaire|affich\w*|montr\w*)\b/) && has(/\b(blocs|blocks)\b/)) {
      const d = flow.add('doc.active', { from: null });
      const unused = has(/\b(inutilis\w*|orphelin\w*)\b/);
      const l = flow.add(unused ? 'block.unused' : 'block.list', { from: d });
      watch(l, 'blocks'); recognized += 2; stages.push(unused ? 'Blocs inutilisés' : 'Lister les blocs');
      return finishFlowProposal(stages.join(' → '));
    }
    if (has(/\bpdf\b/) || has(/\bdxf\b/)) {
      const d = flow.add('doc.active', { from: null });
      const x = flow.add(has(/\bpdf\b/) ? 'file.exportPdf' : 'file.exportDxf', { from: d, bricks: [{ brickId: 'io.noOverwrite', params: { suffix: 'horodatage' } }] });
      watch(x, 'path'); recognized += 2; stages.push(has(/\bpdf\b/) ? 'Export PDF' : 'Export DXF');
      return finishFlowProposal(stages.join(' → '));
    }
    if (has(/(infos?|information\w*|proprietes|unites?|limites|extents?)/) && has(/\b(dessin|document|dwg|plan|fichier)\b/) || has(/\b(dessin|document)\s+actif\b/)) {
      const d = flow.add('doc.active', { from: null });
      const n = flow.add(has(/\bunites?\b/) ? 'doc.units' : has(/\b(limites|extents?)\b/) ? 'doc.extents' : 'doc.info', { from: d });
      watch(n); recognized += 2; stages.push('Informations du document');
      return finishFlowProposal(stages.join(' → '));
    }
  }

  /* ===================== Pipeline : document -> sélection -> actions -> sorties ===================== */
  if (e.replaceKind === 'block' && e.replaceFrom) e.blockName = e.replaceFrom;
  const modifies = wantCopy || wantMove || wantRotate || wantScale || wantMirror || wantChangeLayer || wantErase || wantReplaceBlock || wantCleanup || wantFix;
  const docKey = flow.add('doc.active', { from: null });

  const selBricks: NlpBrickSpec[] = [];
  if (modifies) selBricks.push({ brickId: 'sel.skipLocked', params: { skipLocked: true, skipFrozen: true } });
  if (wantHighlight) selBricks.push({ brickId: 'sel.highlight', params: { highlight: true, zoomTo: has(/zoom/) } });
  const renumberCustom = wantRenumber && (e.start !== undefined || e.prefix !== undefined);
  if (renumberCustom) selBricks.push({ brickId: 'aux.renumber', params: { prefix: e.prefix ?? 'PT-', start: e.start ?? 101, step: 1 } });

  const dxf = e.entityDxf && e.entityDxf !== '*' ? e.entityDxf : undefined;
  const prefix = e.blockName;
  const knownLayer = sourceLayer ? canonLayer(sourceLayer) : undefined;
  const numericRange = e.xMin !== undefined || e.xMax !== undefined || e.zMin !== undefined || !!e.markContains;
  const crit = (sourceLayer ? 1 : 0) + (prefix ? 1 : 0) + (dxf && !(prefix && dxf === 'INSERT') ? 1 : 0);
  let entKey: string;
  let selLabel: string;
  if (crit >= 2 || numericRange || (sourceLayer && !knownLayer)) {
    entKey = flow.add('sel.advanced', {
      bricks: selBricks,
      params: { logic: 'AND', layer: sourceLayer ?? '', etype: dxf && !(prefix && dxf === 'INSERT') ? dxf : '', blockPrefix: prefix ?? '', markContains: e.markContains ?? '', xMin: e.xMin ?? '', xMax: e.xMax ?? '', zMin: e.zMin ?? '' },
    });
    selLabel = 'Sélection avancée';
  } else if (prefix) { entKey = flow.add('sel.byBlock', { bricks: selBricks, params: { prefix } }); selLabel = `Blocs « ${prefix} »`; }
  else if (knownLayer) { entKey = flow.add('sel.byLayer', { bricks: selBricks, params: { layer: knownLayer } }); selLabel = `Calque ${knownLayer}`; }
  else if (dxf) { entKey = flow.add('sel.byType', { bricks: selBricks, params: { etype: dxf } }); selLabel = `Type ${dxf}`; }
  else { entKey = flow.add('sel.all', { bricks: selBricks }); selLabel = 'Tout le dessin'; }
  stages.push(selLabel);
  if (hasCriteria) recognized += 1;
  if (!hasCriteria && anyAction) warnings.push('Aucun critère de sélection détecté : tout l’espace objet est ciblé.');
  if (wantHighlight) recognized += 1;

  const results: string[] = [];
  let tableKey: string | undefined;
  const side = (defId: string, o: Parameters<Flow['add']>[1] = {}) => flow.add(defId, { from: entKey, ...o, chain: false });
  const act = (defId: string, o: Parameters<Flow['add']>[1] = {}) => { entKey = flow.add(defId, { from: entKey, ...o }); return entKey; };
  const tx: NlpBrickSpec = { brickId: 'pipe.txAtomic', params: { atomic: true, rollbackOnError: true, stopOnError: true } };

  if (wantAudit || wantFix) {
    const rules: NlpBrickSpec = { brickId: 'qa.rules', params: { checkDefpoints: true, checkLayer0: true, checkZeroLength: true, checkEmptyText: true, checkMissingMark: true, checkDuplicates: has(/doublons?|superpos\w*/), minTextHeight: 15 } };
    const bricks: NlpBrickSpec[] = [rules];
    if (wantFix) {
      if (safety) act('pipe.confirm', { params: { message: 'Appliquer les corrections automatiques (DEFPOINTS / calque 0 → calque de repli) ?' } });
      bricks.push({ brickId: 'qa.autoFix', params: { autoFix: true, fallbackLayer: targetLayer ?? 'STRUCTURE' } });
    }
    const a = side('qa.audit', { bricks }); tableKey = a; results.push(a);
    stages.push(wantFix ? 'Audit QA/QC + correction' : 'Audit QA/QC'); recognized += wantFix ? 2 : 1;
    warnings.push('L’audit QA/QC analyse tout le dessin (règles configurables par la brique [Qa]).');
  }
  if (wantCleanup) {
    if ((wantPurge || wantFlatten) && safety) act('pipe.confirm', { params: { message: 'Nettoyer le dessin (purge / aplatissement 2D) ?' } });
    const bricks: NlpBrickSpec[] = [
      { brickId: 'sel.skipLocked', params: { skipLocked: true, skipFrozen: true } },
      { brickId: 'sel.exclude', params: { excludeLayers: 'DEFPOINTS', excludeTypes: '' } },
      { brickId: 'aux.overkill', params: { tolerance: e.tolerance ?? 0.01, ignoreLayer: false } },
    ];
    if (wantFlatten) bricks.push({ brickId: 'mod.flatten', params: { targetZ: 0 } });
    bricks.push({ brickId: 'pipe.guard', params: { min: 1, max: 0, message: 'Aucune entité restante après nettoyage' } }, { brickId: 'pipe.snapshot', params: { tag: 'nettoye' } }, tx);
    act('pipe.chain', { params: { name: 'Nettoyage-NLP', atomic: true, stopOnError: true, rollbackOnError: true }, bricks });
    if (wantPurge) { const p = flow.add('qa.purgeReport', { from: docKey, chain: false }); results.push(p); }
    stages.push('Nettoyage (OVERKILL' + (wantFlatten ? ' + 2D' : '') + (wantPurge ? ' + purge' : '') + ')'); recognized += 2;
  }
  if (wantReplaceBlock) {
    if (safety) act('pipe.confirm', { params: { message: `Remplacer les blocs « ${e.replaceFrom} » par « ${e.replaceTo} » ?` } });
    const r = side('block.replace', { params: { 'in:newBlock': e.replaceTo ?? 'PT-A2' }, bricks: [tx] }); results.push(r);
    stages.push(`Remplacer ${e.replaceFrom} → ${e.replaceTo}`); recognized += 2;
  }
  if (wantReplaceText) {
    const r = side('anno.findReplace', { params: { 'in:find': e.replaceFrom ?? '', 'in:replace': e.replaceTo ?? '' } }); results.push(r);
    stages.push(`Rechercher / remplacer « ${e.replaceFrom} »`); recognized += 2;
  }
  if (wantChangeLayer && targetLayer) {
    const cl = canonLayer(targetLayer);
    act('mod.changeLayer', { params: { layer: cl ?? targetLayer }, bricks: [...layerBrick(targetLayer), tx] });
    stages.push(`Changer de calque → ${targetLayer}`); recognized += 2;
  } else if (wantChangeLayer) warnings.push('Calque cible non détecté.');

  if (wantCopy) {
    const copies = e.copies ?? 1;
    const bricks: NlpBrickSpec[] = [];
    const dx = e.dx ?? (e.dy === undefined ? (copies > 1 ? 100 : 0) : 0);
    const dy = e.dy ?? (e.dx === undefined && copies <= 1 ? 200 : 0);
    if (copies > 1) bricks.push({ brickId: 'mod.basePoint', params: { baseX: 0, baseY: 0, baseZ: 0 } }, { brickId: 'mod.copyMode', params: { keepSource: true } }, { brickId: 'mod.array', params: { copies, stepX: dx, stepY: dy } });
    if (has(/\b(accrobj|osnap|grille|snap)\b/)) bricks.push({ brickId: 'aux.osnap', params: { grid: 5, snapZ: false } });
    if (targetLayer) bricks.push(...layerBrick(targetLayer));
    bricks.push(tx);
    act('mod.copy', { params: { 'in:dx': dx, 'in:dy': dy }, bricks });
    stages.push(copies > 1 ? `Copier ×${copies}` : 'Copier'); recognized += 2;
  } else if (wantMove) {
    act('mod.move', { params: { 'in:dx': e.dx ?? 100, 'in:dy': e.dy ?? 0 }, bricks: [...(targetLayer ? layerBrick(targetLayer) : []), tx] });
    if (e.dx === undefined && e.dy === undefined) warnings.push('Déplacement non détecté : dX=100 par défaut (modifiez-le dans l’inspecteur).');
    stages.push('Déplacer'); recognized += 2;
  }
  if (wantRotate) { act('mod.rotate', { params: { 'in:angle': e.angle ?? 90 }, bricks: [tx] }); stages.push('Pivoter'); recognized += 2; }
  if (wantScale) { act('mod.scale', { params: { 'in:factor': e.factor ?? 2 }, bricks: [tx] }); stages.push('Mettre à l’échelle'); recognized += 2; }
  if (wantMirror) {
    const horizontal = has(/\bhorizontal\w*\b/);
    const bricks: NlpBrickSpec[] = [];
    if (has(/\b(efface\w*|supprim\w*)\b.*\b(source|original)\b/)) bricks.push({ brickId: 'mod.eraseSource', params: { eraseSource: true } });
    act('mod.mirror', { params: { axis: horizontal ? 'Horizontal (Y)' : 'Vertical (X)', 'in:mirrorX': e.points[0]?.x ?? 300, 'in:mirrorY': e.points[0]?.y ?? 200 }, bricks: [...bricks, tx] });
    stages.push('Miroir'); recognized += 2;
  }
  if (wantErase) {
    if (safety) act('pipe.confirm', { params: { message: 'Supprimer définitivement les entités sélectionnées ?' } });
    const x = side('mod.erase'); results.push(x);
    stages.push('Supprimer'); recognized += 2;
  }
  if (wantRenumber) {
    if (renumberCustom) { const t = side('block.attributes'); tableKey = t; results.push(t); }
    else { const t = side('anno.numbering', { params: { 'in:prefix': e.prefix ?? 'PT-' } }); tableKey = t; results.push(t); }
    stages.push('Renumérotation'); recognized += 2;
  }
  if (wantGroupLayer) { const g = side('layer.groupBy'); results.push(g); stages.push('Grouper par calque'); recognized += 1; }
  else if (wantGroupBlock) { const g = side('block.groupBy'); results.push(g); stages.push('Grouper par bloc'); recognized += 1; }
  if (wantTakeoff) {
    const bricks: NlpBrickSpec[] = [];
    if (e.unitTo && e.unitTo !== 'mm') bricks.push({ brickId: 'aux.units', params: { from: 'mm', to: e.unitTo, scaleCoords: false } });
    bricks.push({ brickId: 'aux.round', params: { decimals: 2 } });
    const q = side('file.quantity', { bricks }); tableKey = q; if (!wantExcel) results.push(q);
    stages.push('Métré / quantités'); recognized += 2;
  }
  if (wantPython) {
    const code = wantLength ? "total = sum(e['length'] for e in entities)\nresult = total" : undefined;
    const p = wantStats ? side('py.stats') : side('py.script', code ? { params: { code } } : {});
    results.push(p); stages.push(wantStats ? 'Statistiques Python' : 'Script Python'); recognized += 1;
  }
  if (wantCount) { const c = side('core.count'); results.push(c); stages.push('Compter'); recognized += 1; }
  if (wantLength && !(wantPython && !wantStats)) { const l = side('geo.length'); results.push(l); stages.push('Longueur totale'); recognized += 1; }
  if (wantArea && !wantTakeoff) { const a = side('geo.area'); results.push(a); stages.push('Surface totale'); recognized += 1; }
  if (wantExcel) {
    const src = tableKey ?? entKey;
    const path = e.format === 'csv' ? 'C:\\Rapports\\export.csv' : 'C:\\Rapports\\export.xlsx';
    const x = flow.add('xl.export', { from: src, chain: false, params: { 'in:path': path }, bricks: [{ brickId: 'io.noOverwrite', params: { suffix: 'horodatage' } }] });
    results.push(x); stages.push(e.format === 'csv' ? 'Export CSV' : 'Export Excel'); recognized += 1;
  }
  if (!results.length) results.push(entKey);
  for (const r of results) watch(r);

  if (recognized === 0) {
    warnings.push('Aucune action reconnue : aperçu de la sélection généré. Précisez le verbe (compter, exporter, copier, auditer, nettoyer…).');
    const c = side('core.count'); watch(c);
  }
  return finishFlowProposal(stages.join(' → '));
}

function flatEntities(e: ExtractedEntities): Record<string, string | number | boolean> {
  const o: Record<string, string | number | boolean> = {};
  if (e.layers.length) o.calques = e.layers.join(', ');
  if (e.blockName) o.bloc = e.blockName;
  if (e.entityDxf && e.entityDxf !== '*') o.type = e.entityDxf;
  if (e.points.length) o.points = e.points.map(p => `(${p.x},${p.y})`).join(' ');
  if (e.step !== undefined) o.pas = `${e.step}${e.stepUnit ?? ''}`;
  if (e.copies !== undefined) o.copies = e.copies;
  if (e.dx !== undefined) o.dX = e.dx;
  if (e.dy !== undefined) o.dY = e.dy;
  if (e.angle !== undefined) o.angle = e.angle;
  if (e.factor !== undefined) o.facteur = e.factor;
  if (e.xMin !== undefined) o['X ≥'] = e.xMin;
  if (e.xMax !== undefined) o['X ≤'] = e.xMax;
  if (e.zMin !== undefined) o['Z >'] = e.zMin;
  if (e.markContains) o.MARK = e.markContains;
  if (e.format) o.format = e.format;
  if (e.radius !== undefined) o.rayon = e.radius;
  if (e.replaceFrom) o.remplacer = `${e.replaceFrom} → ${e.replaceTo ?? '?'}`;
  if (e.prefix) o.préfixe = e.prefix;
  if (e.start !== undefined) o.départ = e.start;
  if (e.unitTo) o.unité = e.unitTo;
  if (e.colorIndex !== undefined) o.ACI = e.colorIndex;
  return o;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Exemples et évaluation de non-régression                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */
export const NLP_EXAMPLES: string[] = [
  'Sélectionner tous les blocs PT- du calque STRUCTURE et exporter les coordonnées vers Excel',
  'Compter les blocs PT-',
  'Auditer le dessin et corriger les anomalies',
  'Nettoyer le dessin : purger, supprimer les doublons et aplatir en 2D',
  'Remplacer les blocs OLD- par PT-A2',
  'Copier les blocs PT- 4 fois de 100 vers la droite',
  'Changer les entités du calque DEFPOINTS vers le calque STRUCTURE',
  'Calculer le métré en mètres et exporter en Excel',
  'Calepiner tous les 5 m entre (0,0) et (23,0)',
  'Vérifier la santé du bridge et lancer l’auto-test',
];

export interface EvalCase { utterance: string; expect: string[]; absent?: string[]; params?: { defId: string; key: string; value: NlpParamValue }[] }
export const NLP_EVAL_CASES: EvalCase[] = [
  { utterance: NLP_EXAMPLES[0], expect: ['doc.active', 'sel.advanced', 'xl.export', 'core.watch'], params: [{ defId: 'sel.advanced', key: 'blockPrefix', value: 'PT-' }, { defId: 'sel.advanced', key: 'layer', value: 'STRUCTURE' }] },
  { utterance: NLP_EXAMPLES[1], expect: ['sel.byBlock', 'core.count', 'core.watch'], params: [{ defId: 'sel.byBlock', key: 'prefix', value: 'PT-' }] },
  { utterance: NLP_EXAMPLES[2], expect: ['qa.audit', 'pipe.confirm'] },
  { utterance: NLP_EXAMPLES[3], expect: ['pipe.chain', 'qa.purgeReport', 'pipe.confirm'] },
  { utterance: NLP_EXAMPLES[4], expect: ['sel.byBlock', 'pipe.confirm', 'block.replace'], params: [{ defId: 'sel.byBlock', key: 'prefix', value: 'OLD-' }, { defId: 'block.replace', key: 'in:newBlock', value: 'PT-A2' }] },
  { utterance: NLP_EXAMPLES[5], expect: ['sel.byBlock', 'mod.copy'], params: [{ defId: 'mod.copy', key: 'in:dx', value: 100 }] },
  { utterance: NLP_EXAMPLES[6], expect: ['sel.byLayer', 'mod.changeLayer'], params: [{ defId: 'sel.byLayer', key: 'layer', value: 'DEFPOINTS' }, { defId: 'mod.changeLayer', key: 'layer', value: 'STRUCTURE' }] },
  { utterance: NLP_EXAMPLES[7], expect: ['file.quantity', 'xl.export'] },
  { utterance: NLP_EXAMPLES[8], expect: ['geo.point', 'geo.divide'], params: [{ defId: 'geo.divide', key: 'in:step', value: 5 }] },
  { utterance: NLP_EXAMPLES[9], expect: ['cs.bridgeHealth', 'cs.bridgeSelfTest'] },
  { utterance: 'Calculer la distance entre (0,0) et (3,4)', expect: ['geo.point', 'geo.distance', 'core.watch'] },
  { utterance: 'Créer un cercle de rayon 120 en (250,180) sur le calque AXES', expect: ['geo.point', 'create.circle'], params: [{ defId: 'create.circle', key: 'in:radius', value: 120 }] },
  { utterance: 'Lister les calques', expect: ['doc.active', 'layer.list'] },
  { utterance: 'Renuméroter les blocs PT- avec le préfixe K- à partir de 10', expect: ['sel.byBlock', 'block.attributes'] },
  { utterance: 'Statistiques python des longueurs des lignes du calque ARCHI', expect: ['sel.advanced', 'py.stats'], params: [{ defId: 'sel.advanced', key: 'etype', value: 'LINE' }] },
  { utterance: 'Supprimer les entités du calque DEFPOINTS', expect: ['sel.byLayer', 'pipe.confirm', 'mod.erase'] },
  { utterance: 'Surligner les polylignes du calque ELECTRICITE', expect: ['sel.advanced'], params: [{ defId: 'sel.advanced', key: 'etype', value: 'LWPOLYLINE' }] },
  { utterance: 'Rechercher PT- et remplacer par PTX- dans les textes', expect: ['sel.byType', 'anno.findReplace'], params: [{ defId: 'anno.findReplace', key: 'in:find', value: 'PT-' }] },
  { utterance: 'Exporter le dessin en PDF', expect: ['file.exportPdf'] },
  { utterance: 'Déplacer les entités du calque ARCHI de 250 vers le haut', expect: ['sel.byLayer', 'mod.move'], absent: ['mod.changeLayer'], params: [{ defId: 'mod.move', key: 'in:dy', value: 250 }] },
];

export interface EvalCaseResult { utterance: string; passed: boolean; problems: string[]; confidence: number; intent: string }
export interface EvalReport { total: number; passed: number; accuracy: number; latencyMs: number; cases: EvalCaseResult[] }

export function evaluateNlp(cases: EvalCase[] = NLP_EVAL_CASES): EvalReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const results: EvalCaseResult[] = cases.map(c => {
    const p = interpretPrompt(c.utterance, { insertSafetyPause: true });
    const ids = p.steps.map(s => s.defId);
    const problems: string[] = [];
    for (const want of c.expect) if (!ids.includes(want)) problems.push(`manque ${want}`);
    for (const no of c.absent ?? []) if (ids.includes(no)) problems.push(`ne devrait pas contenir ${no}`);
    for (const pr of c.params ?? []) {
      const s = p.steps.find(x => x.defId === pr.defId);
      const got = s?.params?.[pr.key];
      if (got !== pr.value) problems.push(`${pr.defId}.${pr.key} = ${String(got)} (attendu ${String(pr.value)})`);
    }
    for (const v of p.validationErrors) problems.push(v);
    const built = buildWorkflow(p.steps);
    for (const w of built.warnings) problems.push(w);
    return { utterance: c.utterance, passed: problems.length === 0, problems, confidence: p.confidence, intent: p.intentName };
  });
  const passed = results.filter(r => r.passed).length;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { total: results.length, passed, accuracy: results.length ? passed / results.length : 0, latencyMs: Math.round((t1 - t0) * 10) / 10, cases: results };
}

import type { CadEnt, LayerRow, NodeDef, ParamDef } from './catalog';
import { aciToHex } from './utils/cadColors';

export type BrickPhase = 'pre' | 'option' | 'post';
export type BrickKind = 'option' | 'subtask' | 'aux' | 'pipeline';
export type BrickErrorPolicy = 'stop' | 'warn' | 'skip';

export interface BrickDef {
  id: string;
  key: string;          // Raccourci façon ligne de commande AutoCAD, ex. "Ca", "Ré", "Ok"
  code: string;         // Identifiant stable, ex. "OPT.LAYER"
  name: string;
  acadRef: string;      // Référence commande AutoCAD, ex. "COPY [Réseau]"
  kind: BrickKind;
  phase: BrickPhase;
  color: string;
  desc: string;
  appliesTo: string[];  // Catégories de nœuds ou IDs exacts, ou ['*']
  params: ParamDef[];
  summary: (p: Record<string, string | number | boolean>) => string;
}

export interface NodeBrick {
  id: string;
  brickId: string;
  enabled: boolean;
  phase?: BrickPhase;
  onError?: BrickErrorPolicy;
  params: Record<string, string | number | boolean>;
}

export interface BrickTrace {
  id: string;
  brickId: string;
  key: string;
  name: string;
  phase: BrickPhase;
  status: 'ok' | 'warn' | 'error' | 'skipped';
  inCount: number;
  outCount: number;
  summary: string;
  ms: number;
}

export interface BrickPreset {
  id: string;
  name: string;
  desc: string;
  forCats: string[];
  bricks: { brickId: string; params?: Record<string, string | number | boolean>; onError?: BrickErrorPolicy }[];
}

export const BRICK_KIND_META: Record<BrickKind, { label: string; color: string }> = {
  option: { label: 'Options AutoCAD', color: '#22d3ee' },
  subtask: { label: 'Sous-tâches', color: '#fb923c' },
  aux: { label: 'Fonctions auxiliaires', color: '#c084fc' },
  pipeline: { label: 'Contrôle Pipeline', color: '#34d399' },
};

export const BRICK_PHASE_META: Record<BrickPhase, { label: string; short: string; color: string }> = {
  pre: { label: 'Pré-traitement', short: 'PRÉ', color: '#38bdf8' },
  option: { label: 'Option commande', short: 'OPT', color: '#fbbf24' },
  post: { label: 'Post / Sous-tâche', short: 'POST', color: '#34d399' },
};

const par = (key: string, label: string, type: ParamDef['type'], def: string | number | boolean, options?: string[]): ParamDef =>
  ({ key, label, type, def, options });

const num = (v: unknown, d = 0): number =>
  typeof v === 'number' && isFinite(v) ? v : (v != null && String(v).trim() !== '' && !isNaN(Number(v)) ? Number(v) : d);

const ACI_TO_HEX: Record<number, string> = {
  1: '#f87171', 2: '#fde047', 3: '#4ade80', 4: '#22d3ee', 5: '#60a5fa', 6: '#f472b6', 7: '#e2e8f0',
  30: '#fb923c', 40: '#fbbf24', 80: '#a3e635',
};

export const UNIT_TO_MM: Record<string, number> = {
  mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8,
};

export const BRICK_CATALOG: BrickDef[] = [
  // ==================== SÉLECTION & FILTRAGE ====================
  {
    id: 'sel.space', key: 'Es', code: 'OPT.SPACE', name: 'Espace de dessin', acadRef: 'SELECT [Espace]',
    kind: 'option', phase: 'option', color: '#22d3ee',
    desc: 'Cible l’espace Objet (Model), Papier (Paper) ou les deux lors de la requête AutoCAD.',
    appliesTo: ['selection', 'pipeline', 'qaqc', 'document'],
    params: [par('space', 'Espace', 'select', 'Model', ['Model', 'Paper', 'All'])],
    summary: p => String(p.space || 'Model'),
  },
  {
    id: 'sel.skipLocked', key: 'V', code: 'OPT.SKIP_LOCKED', name: 'Ignorer verrouillés/gelés', acadRef: 'SELECT [Calques actifs]',
    kind: 'option', phase: 'pre', color: '#22d3ee',
    desc: 'Exclut automatiquement les entités sur calques verrouillés et/ou gelés (évite eOnLockedLayer).',
    appliesTo: ['selection', 'modification', 'pipeline', 'qaqc', 'annotation', 'block'],
    params: [par('skipLocked', 'Ignorer verrouillés', 'bool', true), par('skipFrozen', 'Ignorer gelés', 'bool', true)],
    summary: p => [p.skipLocked !== false ? 'Verr.' : '', p.skipFrozen !== false ? 'Gelés' : ''].filter(Boolean).join('+') || 'Off',
  },
  {
    id: 'sel.exclude', key: 'Re', code: 'SUB.EXCLUDE', name: 'Retirer / Exclure', acadRef: 'SELECT [Retirer]',
    kind: 'subtask', phase: 'pre', color: '#38bdf8',
    desc: 'Retire des calques, types DXF ou handles (séparés par virgule), comme l’option [Retirer] d’AutoCAD.',
    appliesTo: ['selection', 'modification', 'pipeline', 'qaqc', 'reader', 'excel', 'geometry'],
    params: [
      par('excludeLayers', 'Calques exclus', 'text', 'DEFPOINTS, 0'),
      par('excludeTypes', 'Types DXF exclus', 'text', ''),
      par('excludeHandles', 'Handles exclus', 'text', ''),
    ],
    summary: p => [p.excludeLayers, p.excludeTypes].filter(Boolean).join(' · ') || 'aucun',
  },
  {
    id: 'sel.filterSub', key: 'Fi', code: 'SUB.FILTER', name: 'Sous-filtre QSELECT', acadRef: 'QSELECT [Ajouter/Exclure]',
    kind: 'subtask', phase: 'post', color: '#38bdf8',
    desc: 'Affine la sélection courante par calque, type DXF, préfixe de bloc ou motif MARK.',
    appliesTo: ['*'],
    params: [
      par('mode', 'Mode', 'select', 'Garder', ['Garder', 'Retirer']),
      par('field', 'Champ', 'select', 'layer', ['layer', 'type', 'block', 'mark', 'text']),
      par('op', 'Opérateur', 'select', 'equals', ['equals', 'startsWith', 'contains', 'regex']),
      par('value', 'Valeur', 'text', 'STRUCTURE'),
    ],
    summary: p => `${p.mode === 'Retirer' ? '−' : '+'}${p.field} ${p.op} ${p.value}`,
  },
  {
    id: 'sel.geomRange', key: 'Dm', code: 'OPT.GEOM_RANGE', name: 'Plage longueur / surface', acadRef: 'FILTER [Dimensions]',
    kind: 'option', phase: 'post', color: '#22d3ee',
    desc: 'Filtre les entités selon leur longueur min/max, surface min ou fermeture.',
    appliesTo: ['selection', 'geometry', 'pipeline', 'qaqc'],
    params: [
      par('minLength', 'Longueur min', 'number', 0),
      par('maxLength', 'Longueur max (0=∞)', 'number', 0),
      par('minArea', 'Surface min', 'number', 0),
      par('closedOnly', 'Fermées uniquement', 'bool', false),
    ],
    summary: p => `L≥${p.minLength || 0}${num(p.maxLength) > 0 ? `..${p.maxLength}` : ''}${num(p.minArea) > 0 ? ` A≥${p.minArea}` : ''}`,
  },
  {
    id: 'sel.caseRegex', key: 'Rx', code: 'OPT.REGEX', name: 'Casse & Motif Regex', acadRef: 'FILTER [WCMATCH]',
    kind: 'option', phase: 'option', color: '#22d3ee',
    desc: 'Active la sensibilité à la casse ou un motif d’expression régulière sur bloc/MARK/texte.',
    appliesTo: ['selection', 'annotation', 'block', 'pipeline'],
    params: [par('regex', 'Motif Regex', 'text', '^PT-'), par('caseSensitive', 'Respecter la casse', 'bool', false)],
    summary: p => `${p.regex || '*'}${p.caseSensitive ? ' (Aa)' : ''}`,
  },
  {
    id: 'sel.highlight', key: 'Z', code: 'SUB.HIGHLIGHT', name: 'Surligner & Zoomer', acadRef: 'ZOOM [Objet]',
    kind: 'subtask', phase: 'post', color: '#22d3ee',
    desc: 'Sélectionne visuellement les entités dans AutoCAD (SetImpliedSelection) et cadre l’aperçu DWG.',
    appliesTo: ['*'],
    params: [par('highlight', 'Surligner (grips)', 'bool', true), par('zoomTo', 'Zoomer sur l’objet', 'bool', true)],
    summary: p => p.zoomTo ? 'Grips + Zoom' : 'Grips',
  },

  // ==================== CRÉATION & PROPRIÉTÉS ====================
  {
    id: 'prop.layer', key: 'Ca', code: 'OPT.LAYER', name: 'Calque cible', acadRef: 'OFFSET/CHPROP [Calque]',
    kind: 'option', phase: 'option', color: '#a3e635',
    desc: 'Force le calque de destination et peut le créer automatiquement s’il n’existe pas (-LAYER _M).',
    appliesTo: ['creation', 'modification', 'layer', 'geometry', 'pipeline', 'annotation'],
    params: [par('layer', 'Calque', 'text', 'PT-STRUCT'), par('autoCreateLayer', 'Créer si absent', 'bool', true)],
    summary: p => `${p.layer}${p.autoCreateLayer ? ' (+auto)' : ''}`,
  },
  {
    id: 'prop.style', key: 'Co', code: 'OPT.STYLE', name: 'Couleur & Type de ligne', acadRef: 'CHPROP [Couleur/TLigne]',
    kind: 'option', phase: 'option', color: '#a3e635',
    desc: 'Définit la couleur ACI (256=DuCalque, 1=Rouge, 3=Vert, 4=Cyan) et le type de ligne.',
    appliesTo: ['creation', 'modification', 'layer', 'pipeline'],
    params: [
      par('colorIndex', 'Couleur ACI (256=ByLayer)', 'number', 4),
      par('linetype', 'Type de ligne', 'select', 'ByLayer', ['ByLayer', 'Continuous', 'DASHED', 'CENTER', 'HIDDEN']),
    ],
    summary: p => `ACI ${p.colorIndex} · ${p.linetype}`,
  },
  {
    id: 'prop.elevation', key: 'El', code: 'OPT.ELEVATION', name: 'Élévation Z', acadRef: 'ELEV / PLINE [Élévation]',
    kind: 'option', phase: 'option', color: '#a3e635',
    desc: 'Impose l’altitude Z des entités créées ou modifiées.',
    appliesTo: ['creation', 'modification', 'geometry', 'pipeline'],
    params: [par('elevation', 'Altitude Z', 'number', 0)],
    summary: p => `Z=${p.elevation}`,
  },
  {
    id: 'geom.close', key: 'Cl', code: 'OPT.CLOSE', name: 'Clore la polyligne', acadRef: 'PLINE [Clore]',
    kind: 'option', phase: 'option', color: '#c084fc',
    desc: 'Ferme automatiquement le contour (segment de retour au premier sommet).',
    appliesTo: ['creation', 'modification', 'geometry', 'pipeline'],
    params: [par('closed', 'Fermée', 'bool', true)],
    summary: p => p.closed ? 'Fermée' : 'Ouverte',
  },
  {
    id: 'geom.width', key: 'La', code: 'OPT.WIDTH', name: 'Largeur constante', acadRef: 'PLINE [Largeur]',
    kind: 'option', phase: 'option', color: '#c084fc',
    desc: 'Applique une largeur globale (ConstantWidth) aux polylignes et rectangles.',
    appliesTo: ['creation', 'geometry'],
    params: [par('width', 'Largeur (mm)', 'number', 2.5)],
    summary: p => `W=${p.width}`,
  },
  {
    id: 'geom.fillet', key: 'Ra', code: 'OPT.FILLET', name: 'Raccord / Rayon', acadRef: 'FILLET/RECTANG [Raccord]',
    kind: 'option', phase: 'option', color: '#c084fc',
    desc: 'Définit le rayon de raccord des coins (option [Raccord] de RECTANG / FILLET).',
    appliesTo: ['creation', 'geometry', 'modification'],
    params: [par('radius', 'Rayon (mm)', 'number', 15), par('trim', 'Ajuster (Trim)', 'bool', true)],
    summary: p => `R=${p.radius}${p.trim ? '' : ' noTrim'}`,
  },
  {
    id: 'geom.tolerance', key: 'To', code: 'OPT.TOLERANCE', name: 'Tolérance géométrique', acadRef: 'PEDIT/OVERKILL [Tolérance]',
    kind: 'option', phase: 'option', color: '#c084fc',
    desc: 'Précision utilisée pour les comparaisons de points, doublons, longueurs nulles et décalages.',
    appliesTo: ['geometry', 'qaqc', 'selection', 'modification', 'pipeline'],
    params: [par('tolerance', 'Tolérance (unités DWG)', 'number', 0.01)],
    summary: p => `±${p.tolerance}`,
  },
  {
    id: 'blk.insertOpts', key: 'In', code: 'OPT.INSERT', name: 'Échelle / Rotation / MARK', acadRef: 'INSERT [Échelle/Rotation]',
    kind: 'option', phase: 'option', color: '#f472b6',
    desc: 'Options d’insertion de bloc ou de texte : facteur d’échelle, rotation en degrés et attribut MARK.',
    appliesTo: ['creation', 'block', 'annotation'],
    params: [par('scale', 'Échelle', 'number', 1), par('rotation', 'Rotation (°)', 'number', 0), par('mark', 'Attribut MARK', 'text', 'PT-301')],
    summary: p => `×${p.scale} · ${p.rotation}°`,
  },
  {
    id: 'blk.dynamic', key: 'Dy', code: 'OPT.DYN_BLOCK', name: 'Blocs dynamiques & XREF', acadRef: 'BCOUNT [Effectif]',
    kind: 'option', phase: 'option', color: '#f472b6',
    desc: 'Résout le nom effectif des blocs dynamiques (*Uxxx) et exclut les XREF/anonymes.',
    appliesTo: ['block', 'selection', 'reader', 'qaqc'],
    params: [par('resolveEffective', 'Nom effectif dynamique', 'bool', true), par('excludeXref', 'Exclure XREF', 'bool', true)],
    summary: p => p.resolveEffective ? 'Effectif' : 'Brut',
  },

  // ==================== OPTIONS & SOUS-TÂCHES DE MODIFICATION ====================
  {
    id: 'mod.basePoint', key: 'Pb', code: 'OPT.BASE_POINT', name: 'Point de base', acadRef: 'MOVE/ROTATE/SCALE [Base]',
    kind: 'option', phase: 'option', color: '#fbbf24',
    desc: 'Définit le point de base (pivot) pour les déplacements, rotations, échelles et miroirs.',
    appliesTo: ['modification', 'geometry', 'pipeline'],
    params: [par('baseX', 'X', 'number', 0), par('baseY', 'Y', 'number', 0), par('baseZ', 'Z', 'number', 0)],
    summary: p => `(${p.baseX},${p.baseY})`,
  },
  {
    id: 'mod.copyMode', key: 'Cp', code: 'OPT.COPY_MODE', name: 'Mode Copier (garder source)', acadRef: 'ROTATE/SCALE [Copier]',
    kind: 'option', phase: 'option', color: '#fbbf24',
    desc: 'Conserve les entités d’origine et crée des copies transformées (comme [Copier] dans ROTATE/SCALE).',
    appliesTo: ['modification', 'geometry'],
    params: [par('keepSource', 'Conserver l’original', 'bool', true)],
    summary: p => p.keepSource ? 'Garder orig.' : 'Sur place',
  },
  {
    id: 'mod.array', key: 'Ré', code: 'OPT.ARRAY', name: 'Multiple / Réseau', acadRef: 'COPY [Réseau]',
    kind: 'option', phase: 'option', color: '#fbbf24',
    desc: 'Répète la copie N fois avec un pas constant (équivalent COPY → [Réseau]).',
    appliesTo: ['modification', 'creation', 'pipeline'],
    params: [par('copies', 'Nombre de copies', 'number', 3), par('stepX', 'Pas dX (optionnel)', 'number', 80), par('stepY', 'Pas dY (optionnel)', 'number', 0)],
    summary: p => `×${p.copies} (${p.stepX},${p.stepY})`,
  },
  {
    id: 'mod.refAngle', key: 'Rf', code: 'OPT.REFERENCE', name: 'Angle de référence', acadRef: 'ROTATE [Référence]',
    kind: 'option', phase: 'option', color: '#fbbf24',
    desc: 'Soustrait un angle de référence existant pour aligner sur le nouvel angle cible.',
    appliesTo: ['modification', 'geometry'],
    params: [par('refAngle', 'Angle actuel (°)', 'number', 0)],
    summary: p => `réf ${p.refAngle}°`,
  },
  {
    id: 'mod.eraseSource', key: 'Ef', code: 'OPT.ERASE_SRC', name: 'Effacer l’objet source', acadRef: 'MIRROR/OFFSET [Effacer]',
    kind: 'option', phase: 'option', color: '#fb7185',
    desc: 'Supprime l’entité source après miroir ou décalage (protégé par le mode Simulation).',
    appliesTo: ['modification', 'geometry'],
    params: [par('eraseSource', 'Effacer source (O/N)', 'bool', false)],
    summary: p => p.eraseSource ? 'Oui' : 'Non',
  },
  {
    id: 'mod.translate', key: 'Dp', code: 'SUB.MOVE', name: 'Déplacer (sous-tâche)', acadRef: '_MOVE [Déplacement]',
    kind: 'subtask', phase: 'post', color: '#fb923c',
    desc: 'Sous-tâche de translation (dX, dY, dZ) enchaînable dans un nœud ou un pipeline atomique.',
    appliesTo: ['pipeline', 'modification', 'creation', 'selection', 'geometry'],
    params: [par('dx', 'dX', 'number', 50), par('dy', 'dY', 'number', 0), par('dz', 'dZ', 'number', 0)],
    summary: p => `Δ(${p.dx},${p.dy},${p.dz})`,
  },
  {
    id: 'mod.rotateStep', key: 'Rt', code: 'SUB.ROTATE', name: 'Pivoter (sous-tâche)', acadRef: '_ROTATE',
    kind: 'subtask', phase: 'post', color: '#fb923c',
    desc: 'Pivote les entités du flux autour d’un pivot (X, Y) en degrés.',
    appliesTo: ['pipeline', 'modification', 'creation', 'geometry'],
    params: [par('angle', 'Angle (°)', 'number', 90), par('baseX', 'Pivot X', 'number', 0), par('baseY', 'Pivot Y', 'number', 0)],
    summary: p => `${p.angle}°`,
  },
  {
    id: 'mod.changeLayerStep', key: 'Mc', code: 'SUB.CHLAYER', name: 'Basculer de calque', acadRef: '_CHPROP [Calque]',
    kind: 'subtask', phase: 'post', color: '#fb923c',
    desc: 'Réaffecte toutes les entités du flux vers un calque cible (création auto optionnelle).',
    appliesTo: ['pipeline', 'modification', 'selection', 'creation', 'layer', 'qaqc'],
    params: [par('layer', 'Nouveau calque', 'text', 'PT-STRUCT'), par('autoCreateLayer', 'Créer si absent', 'bool', true)],
    summary: p => `→ ${p.layer}`,
  },
  {
    id: 'mod.flatten', key: 'Fl', code: 'SUB.FLATTEN', name: 'Aplatir en 2D (Z=0)', acadRef: 'FLATTEN',
    kind: 'subtask', phase: 'post', color: '#fb923c',
    desc: 'Ramène toutes les coordonnées Z à l’élévation cible (0 par défaut) comme la commande FLATTEN.',
    appliesTo: ['pipeline', 'modification', 'geometry', 'qaqc', 'selection'],
    params: [par('targetZ', 'Z cible', 'number', 0)],
    summary: p => `Z→${p.targetZ}`,
  },

  // ==================== FONCTIONS AUXILIAIRES AUTOCAD ====================
  {
    id: 'aux.osnap', key: 'Ac', code: 'AUX.OSNAP', name: 'Accrobj / Grille (SNAP)', acadRef: 'OSNAP / SNAP',
    kind: 'aux', phase: 'pre', color: '#c084fc',
    desc: 'Aimante les coordonnées X/Y (et Z optionnel) sur un pas de grille exact.',
    appliesTo: ['*'],
    params: [par('grid', 'Pas de grille', 'number', 5), par('snapZ', 'Aimanter Z', 'bool', false)],
    summary: p => `pas ${p.grid}`,
  },
  {
    id: 'aux.ucs', key: 'U', code: 'AUX.UCS', name: 'Repère SCU / UCS', acadRef: '_UCS [Origine/Z]',
    kind: 'aux', phase: 'pre', color: '#c084fc',
    desc: 'Convertit les coordonnées entre SCG (WCS) et un SCU local (origine + rotation Z).',
    appliesTo: ['*'],
    params: [
      par('dir', 'Sens', 'select', 'WCS→UCS', ['WCS→UCS', 'UCS→WCS']),
      par('ox', 'Origine X', 'number', 0),
      par('oy', 'Origine Y', 'number', 0),
      par('angle', 'Rotation Z (°)', 'number', 0),
    ],
    summary: p => `${p.dir} (${p.ox},${p.oy}) ${p.angle}°`,
  },
  {
    id: 'aux.units', key: 'Un', code: 'AUX.UNITS', name: 'Conversion d’unités', acadRef: '-DWGUNITS',
    kind: 'aux', phase: 'post', color: '#c084fc',
    desc: 'Convertit longueurs, coordonnées et surfaces (facteur² pour les surfaces) entre mm, cm, m, in, ft.',
    appliesTo: ['*'],
    params: [
      par('from', 'De', 'select', 'mm', ['mm', 'cm', 'm', 'in', 'ft']),
      par('to', 'Vers', 'select', 'm', ['mm', 'cm', 'm', 'in', 'ft']),
      par('scaleCoords', 'Convertir aussi X/Y/Z', 'bool', false),
    ],
    summary: p => `${p.from}→${p.to}`,
  },
  {
    id: 'aux.overkill', key: 'Ok', code: 'AUX.OVERKILL', name: 'Dédupliquer (OVERKILL)', acadRef: '_OVERKILL',
    kind: 'aux', phase: 'post', color: '#c084fc',
    desc: 'Supprime les entités en double/superposées selon une tolérance géométrique (et option ignorer calque).',
    appliesTo: ['*'],
    params: [par('tolerance', 'Tolérance', 'number', 0.01), par('ignoreLayer', 'Ignorer le calque', 'bool', false)],
    summary: p => `tol ${p.tolerance}${p.ignoreLayer ? ' *calq' : ''}`,
  },
  {
    id: 'aux.sort', key: 'Tr', code: 'AUX.SORT', name: 'Trier le résultat', acadRef: 'SORT / DATAEXTRACTION',
    kind: 'aux', phase: 'post', color: '#c084fc',
    desc: 'Trie les entités ou lignes de DataTable par champ croissant ou décroissant.',
    appliesTo: ['*'],
    params: [
      par('by', 'Champ', 'select', 'X', ['X', 'Y', 'Z', 'Length', 'Area', 'Handle', 'Layer', 'Mark']),
      par('dir', 'Ordre', 'select', 'ASC', ['ASC', 'DESC']),
    ],
    summary: p => `${p.by} ${p.dir}`,
  },
  {
    id: 'aux.limit', key: 'Lm', code: 'AUX.LIMIT', name: 'Limiter / Paginer', acadRef: 'QUERY [Top N]',
    kind: 'aux', phase: 'post', color: '#c084fc',
    desc: 'Limite le nombre d’éléments transmis (évite de saturer HTTP sur les très gros DWG).',
    appliesTo: ['*'],
    params: [par('offset', 'Décalage (offset)', 'number', 0), par('max', 'Maximum', 'number', 50)],
    summary: p => `max ${p.max}${num(p.offset) > 0 ? ` @${p.offset}` : ''}`,
  },
  {
    id: 'aux.round', key: 'Ar', code: 'AUX.ROUND', name: 'Précision / Arrondi', acadRef: 'LUPREC',
    kind: 'aux', phase: 'post', color: '#c084fc',
    desc: 'Arrondit les valeurs numériques (coordonnées, longueurs, surfaces, tableaux, flottants).',
    appliesTo: ['*'],
    params: [par('decimals', 'Décimales (LUPREC)', 'number', 2)],
    summary: p => `${p.decimals} déc.`,
  },
  {
    id: 'aux.renumber', key: 'Nu', code: 'AUX.TCOUNT', name: 'Renuméroter (TCOUNT)', acadRef: 'TCOUNT [Préfixe]',
    kind: 'aux', phase: 'post', color: '#fde047',
    desc: 'Renumérote séquentiellement l’attribut MARK des entités (préfixe, départ, pas, padding).',
    appliesTo: ['annotation', 'block', 'pipeline', 'selection', 'modification'],
    params: [par('prefix', 'Préfixe', 'text', 'PT-'), par('start', 'Départ', 'number', 101), par('step', 'Pas', 'number', 1)],
    summary: p => `${p.prefix}${p.start} (+${p.step})`,
  },

  // ==================== QA/QC, EXPORT & CONTRÔLE PIPELINE ====================
  {
    id: 'qa.rules', key: 'Qa', code: 'OPT.AUDIT_RULES', name: 'Règles d’audit QA/QC', acadRef: '_AUDIT [Profil]',
    kind: 'option', phase: 'option', color: '#fb7185',
    desc: 'Choisit précisément quelles règles QA/QC exécuter (localement et sur le plugin C#).',
    appliesTo: ['qaqc', 'pipeline', 'layer', 'annotation'],
    params: [
      par('checkDefpoints', 'DEFPOINTS interdit', 'bool', true),
      par('checkLayer0', 'Polyligne sur calque 0', 'bool', true),
      par('checkZeroLength', 'Longueur nulle', 'bool', true),
      par('checkEmptyText', 'Texte vide', 'bool', true),
      par('checkMissingMark', 'MARK manquant', 'bool', true),
      par('checkDuplicates', 'Doublons (OVERKILL)', 'bool', true),
      par('minTextHeight', 'Hauteur texte min', 'number', 15),
    ],
    summary: p => `h≥${p.minTextHeight}${p.checkDuplicates ? ' +dup' : ''}`,
  },
  {
    id: 'qa.autoFix', key: 'Fx', code: 'OPT.AUTO_FIX', name: 'Corriger erreurs (O/N)', acadRef: '_AUDIT [Oui]',
    kind: 'option', phase: 'option', color: '#fb7185',
    desc: 'Active la correction automatique des règles sûres (DEFPOINTS / calque 0 → calque de repli).',
    appliesTo: ['qaqc', 'pipeline'],
    params: [par('autoFix', 'Corriger auto', 'bool', true), par('fallbackLayer', 'Calque de repli', 'text', 'STRUCTURE')],
    summary: p => p.autoFix ? `Oui → ${p.fallbackLayer}` : 'Non',
  },
  {
    id: 'io.noOverwrite', key: 'Sv', code: 'OPT.NO_OVERWRITE', name: 'Ne pas écraser (version)', acadRef: 'SAVEAS [Suffixe]',
    kind: 'option', phase: 'option', color: '#4ade80',
    desc: 'Ajoute un suffixe horodaté ou de version pour ne jamais écraser un fichier source.',
    appliesTo: ['excel', 'file', 'document'],
    params: [par('suffix', 'Suffixe', 'select', 'horodatage', ['horodatage', '_v2', '_KJL'])],
    summary: p => `+${p.suffix}`,
  },
  {
    id: 'pipe.txAtomic', key: 'Tx', code: 'PIPE.TRANSACTION', name: 'Transaction atomique', acadRef: 'UNDO [Début/Fin]',
    kind: 'pipeline', phase: 'option', color: '#34d399',
    desc: 'Enveloppe l’exécution dans une Transaction AutoCAD unique : rollback intégral si une étape échoue.',
    appliesTo: ['*'],
    params: [par('atomic', 'Atomique', 'bool', true), par('rollbackOnError', 'Rollback sur erreur', 'bool', true), par('stopOnError', 'Arrêter sur erreur', 'bool', true)],
    summary: p => p.rollbackOnError ? 'Atomique + RB' : 'Atomique',
  },
  {
    id: 'pipe.guard', key: 'Gd', code: 'PIPE.GUARD', name: 'Garde / Assertion', acadRef: 'PIPELINE [Assert]',
    kind: 'pipeline', phase: 'post', color: '#34d399',
    desc: 'Vérifie le nombre d’éléments (min/max) et stoppe (ou avertit) le pipeline si la condition échoue.',
    appliesTo: ['*'],
    params: [par('min', 'Minimum requis', 'number', 1), par('max', 'Maximum (0=∞)', 'number', 0), par('message', 'Message si échec', 'text', 'Sélection hors bornes')],
    summary: p => `min ${p.min}${num(p.max) > 0 ? ` max ${p.max}` : ''}`,
  },
  {
    id: 'pipe.retry', key: 'Ry', code: 'PIPE.RETRY', name: 'Réessai & Timeout HTTP', acadRef: 'BRIDGE [Retry]',
    kind: 'pipeline', phase: 'option', color: '#34d399',
    desc: 'En mode Bridge Réel (Live), réessaie automatiquement en cas de timeout/occupation AutoCAD.',
    appliesTo: ['*'],
    params: [par('attempts', 'Tentatives max', 'number', 3), par('delayMs', 'Délai (ms)', 'number', 250), par('timeoutMs', 'Timeout (ms)', 'number', 8000)],
    summary: p => `×${p.attempts} · ${p.timeoutMs}ms`,
  },
  {
    id: 'pipe.snapshot', key: 'Pt', code: 'PIPE.CHECKPOINT', name: 'Point de contrôle (Trace)', acadRef: 'UNDO [Marque]',
    kind: 'pipeline', phase: 'post', color: '#34d399',
    desc: 'Enregistre un jalon horodaté avec le décompte exact dans la trace du pipeline.',
    appliesTo: ['*'],
    params: [par('tag', 'Étiquette', 'text', 'étape-validée')],
    summary: p => `«${p.tag}»`,
  },
];

export const brickDef = (id: string): BrickDef | undefined => BRICK_CATALOG.find(b => b.id === id);

export function makeBrick(
  brickId: string,
  overrides: Record<string, string | number | boolean> = {},
  onError: BrickErrorPolicy = 'stop',
): NodeBrick {
  const def = brickDef(brickId);
  const params: Record<string, string | number | boolean> = {};
  (def?.params || []).forEach(p => { params[p.key] = p.def; });
  Object.assign(params, overrides);
  return {
    id: 'brk_' + Math.random().toString(36).slice(2, 9),
    brickId,
    enabled: true,
    phase: def?.phase || 'post',
    onError,
    params,
  };
}

export const BRICK_PRESETS: BrickPreset[] = [
  {
    id: 'clean-select', name: 'Sélection propre CAO', desc: 'Model + ignorer verrouillés + exclure DEFPOINTS + OVERKILL + tri X',
    forCats: ['selection', 'pipeline', 'csharp'],
    bricks: [
      { brickId: 'sel.space', params: { space: 'Model' } },
      { brickId: 'sel.skipLocked', params: { skipLocked: true, skipFrozen: true } },
      { brickId: 'sel.exclude', params: { excludeLayers: 'DEFPOINTS', excludeTypes: '' } },
      { brickId: 'aux.overkill', params: { tolerance: 0.01, ignoreLayer: false } },
      { brickId: 'aux.sort', params: { by: 'X', dir: 'ASC' } },
    ],
  },
  {
    id: 'norm-create', name: 'Création normalisée KJL', desc: 'OSNAP grille 5 + calque auto + couleur ACI + élévation Z=0 + Tx',
    forCats: ['creation', 'geometry'],
    bricks: [
      { brickId: 'aux.osnap', params: { grid: 5, snapZ: false } },
      { brickId: 'prop.layer', params: { layer: 'STRUCTURE', autoCreateLayer: true } },
      { brickId: 'prop.style', params: { colorIndex: 256, linetype: 'ByLayer' } },
      { brickId: 'prop.elevation', params: { elevation: 0 } },
      { brickId: 'pipe.txAtomic', params: { atomic: true, rollbackOnError: true, stopOnError: true } },
    ],
  },
  {
    id: 'copy-array', name: 'Copie en réseau (ARRAY)', desc: 'Point de base + garder source + 4 copies + ignorer verrouillés',
    forCats: ['modification', 'pipeline'],
    bricks: [
      { brickId: 'sel.skipLocked', params: { skipLocked: true, skipFrozen: true } },
      { brickId: 'mod.basePoint', params: { baseX: 0, baseY: 0, baseZ: 0 } },
      { brickId: 'mod.copyMode', params: { keepSource: true } },
      { brickId: 'mod.array', params: { copies: 4, stepX: 100, stepY: 0 } },
      { brickId: 'pipe.txAtomic', params: { atomic: true, rollbackOnError: true, stopOnError: true } },
    ],
  },
  {
    id: 'overkill-flatten', name: 'Nettoyage OVERKILL + 2D', desc: 'Exclure DEFPOINTS + OVERKILL + FLATTEN Z=0 + Garde + Trace',
    forCats: ['pipeline', 'qaqc', 'modification'],
    bricks: [
      { brickId: 'sel.skipLocked', params: { skipLocked: true, skipFrozen: true } },
      { brickId: 'sel.exclude', params: { excludeLayers: 'DEFPOINTS', excludeTypes: '' } },
      { brickId: 'aux.overkill', params: { tolerance: 0.01, ignoreLayer: false } },
      { brickId: 'mod.flatten', params: { targetZ: 0 } },
      { brickId: 'pipe.guard', params: { min: 1, max: 0, message: 'Aucune entité restante après nettoyage' } },
      { brickId: 'pipe.snapshot', params: { tag: 'propre-2D' } },
    ],
  },
  {
    id: 'metric-export', name: 'Métré en mètres (LUPREC 2)', desc: 'Conversion mm→m + arrondi 2 décimales + ne pas écraser',
    forCats: ['excel', 'geometry', 'qaqc', 'file'],
    bricks: [
      { brickId: 'aux.units', params: { from: 'mm', to: 'm', scaleCoords: false } },
      { brickId: 'aux.round', params: { decimals: 2 } },
      { brickId: 'io.noOverwrite', params: { suffix: 'horodatage' } },
    ],
  },
  {
    id: 'safe-live', name: 'Pipeline Live résilient', desc: 'Transaction atomique + Réessai HTTP ×3 + Garde + Surligner',
    forCats: ['*'],
    bricks: [
      { brickId: 'pipe.txAtomic', params: { atomic: true, rollbackOnError: true, stopOnError: true } },
      { brickId: 'pipe.retry', params: { attempts: 3, delayMs: 250, timeoutMs: 8000 } },
      { brickId: 'pipe.guard', params: { min: 1, max: 0, message: 'Résultat vide' }, onError: 'warn' },
      { brickId: 'sel.highlight', params: { highlight: true, zoomTo: true } },
    ],
  },
];

const ACAD_CMD_MAP: Record<string, string> = {
  'doc.active': '_DWGPROPS', 'doc.regen': '_REGEN', 'doc.open': '_OPEN', 'doc.units': '-DWGUNITS',
  'sel.all': '_SELECT _ALL', 'sel.window': '_SELECT _W', 'sel.crossing': '_SELECT _C',
  'sel.byLayer': '_QSELECT', 'sel.byType': '_QSELECT', 'sel.byBlock': '_QSELECT',
  'sel.byHandle': '_SELECT', 'sel.advanced': '_FILTER', 'sel.previous': '_SELECT _P',
  'create.line': '_LINE', 'create.polyline': '_PLINE', 'create.circle': '_CIRCLE',
  'create.text': '_TEXT', 'create.blockref': '_INSERT', 'create.rectangle': '_RECTANG',
  'mod.move': '_MOVE', 'mod.copy': '_COPY', 'mod.rotate': '_ROTATE', 'mod.scale': '_SCALE',
  'mod.mirror': '_MIRROR', 'mod.erase': '_ERASE', 'mod.changeLayer': '_CHPROP',
  'geo.offset': '_OFFSET', 'layer.create': '-LAYER _M', 'layer.current': '-LAYER _S',
  'block.count': '_BCOUNT', 'block.attributes': '_ATTEXT', 'anno.numbering': '_TCOUNT',
  'anno.findReplace': '_FIND', 'qa.audit': '_AUDIT', 'qa.duplicates': '_OVERKILL',
  'qa.purgeReport': '-PURGE', 'xl.export': '_DATAEXTRACTION', 'pipe.chain': '_KJLPIPELINE',
  'pipe.transaction': '_UNDO _BE', 'aux.osnap': '_OSNAP', 'aux.ucs': '_UCS',
  'aux.units': '-DWGUNITS', 'aux.overkill': '_OVERKILL', 'aux.flatten': '_FLATTEN',
};

export function getAcadCommandName(def: NodeDef): string {
  return ACAD_CMD_MAP[def.id] || `_${def.code.split('.').pop()?.toUpperCase() || 'CMD'}`;
}

export function getRecommendedBricks(def: NodeDef): BrickDef[] {
  const specific: Record<string, string[]> = {
    'mod.copy': ['mod.basePoint', 'mod.array', 'sel.skipLocked', 'prop.layer', 'aux.osnap', 'pipe.txAtomic'],
    'mod.move': ['mod.basePoint', 'mod.copyMode', 'sel.skipLocked', 'aux.osnap', 'aux.ucs', 'pipe.txAtomic'],
    'mod.rotate': ['mod.basePoint', 'mod.copyMode', 'mod.refAngle', 'sel.skipLocked', 'pipe.txAtomic'],
    'mod.scale': ['mod.basePoint', 'mod.copyMode', 'sel.skipLocked', 'pipe.txAtomic'],
    'mod.mirror': ['mod.basePoint', 'mod.eraseSource', 'sel.skipLocked', 'prop.layer', 'pipe.txAtomic'],
    'create.polyline': ['geom.close', 'geom.width', 'geom.fillet', 'prop.layer', 'prop.style', 'prop.elevation', 'aux.osnap'],
    'create.rectangle': ['geom.fillet', 'geom.width', 'prop.layer', 'prop.style', 'prop.elevation', 'aux.osnap'],
    'create.blockref': ['blk.insertOpts', 'prop.layer', 'prop.elevation', 'aux.osnap', 'pipe.txAtomic'],
    'qa.audit': ['qa.rules', 'qa.autoFix', 'geom.tolerance', 'sel.exclude', 'sel.skipLocked', 'pipe.guard'],
    'xl.export': ['aux.units', 'aux.round', 'aux.sort', 'aux.limit', 'io.noOverwrite'],
  };
  const ids = specific[def.id];
  if (ids) return ids.map(brickDef).filter((b): b is BrickDef => Boolean(b));
  const byCat = BRICK_CATALOG.filter(b => b.appliesTo.includes(def.id) || b.appliesTo.includes(def.cat));
  if (byCat.length >= 4) return byCat.slice(0, 8);
  const extras = ['sel.filterSub', 'aux.sort', 'aux.round', 'pipe.guard', 'pipe.retry', 'sel.highlight']
    .map(brickDef).filter((b): b is BrickDef => Boolean(b) && !byCat.some(x => x.id === b!.id));
  return [...byCat, ...extras].slice(0, 8);
}

export function formatAcadPrompt(def: NodeDef, bricks: NodeBrick[] = []): string {
  const cmd = getAcadCommandName(def);
  const active = bricks.filter(b => b.enabled);
  if (!active.length) return `Commande: ${cmd} [aucune option — ajoutez une brique]`;
  const parts = active.map(b => {
    const bd = brickDef(b.brickId);
    return bd ? `${bd.key}=${bd.summary(b.params)}` : b.brickId;
  });
  return `Commande: ${cmd} [${parts.join(' / ')}]`;
}

/** Compile les briques actives en options JSON consommées par le vrai plugin C# KJLAutomationStudioBridge. */
export function compileBricksToBridgeOptions(bricks: NodeBrick[] = []): Record<string, unknown> {
  const opts: Record<string, unknown> = {};
  for (const b of bricks) {
    if (!b.enabled) continue;
    const p = b.params;
    switch (b.brickId) {
      case 'sel.space': opts.space = String(p.space || 'Model'); break;
      case 'sel.skipLocked': opts.skipLocked = p.skipLocked !== false; opts.skipFrozen = p.skipFrozen !== false; break;
      case 'sel.exclude':
        if (p.excludeLayers) opts.excludeLayers = String(p.excludeLayers);
        if (p.excludeTypes) opts.excludeTypes = String(p.excludeTypes);
        break;
      case 'sel.geomRange':
        if (num(p.minLength) > 0) opts.minLength = num(p.minLength);
        if (num(p.maxLength) > 0) opts.maxLength = num(p.maxLength);
        if (num(p.minArea) > 0) opts.minArea = num(p.minArea);
        if (p.closedOnly) opts.closedOnly = true;
        break;
      case 'sel.caseRegex':
        if (p.regex) opts.regex = String(p.regex);
        opts.caseSensitive = Boolean(p.caseSensitive);
        break;
      case 'sel.highlight':
        opts.highlight = p.highlight !== false;
        opts.zoomTo = Boolean(p.zoomTo);
        break;
      case 'prop.layer':
        if (p.layer) opts.layer = String(p.layer);
        opts.autoCreateLayer = Boolean(p.autoCreateLayer);
        break;
      case 'prop.style':
        opts.colorIndex = num(p.colorIndex, 256);
        if (p.linetype && p.linetype !== 'ByLayer') opts.linetype = String(p.linetype);
        break;
      case 'prop.elevation': opts.elevation = num(p.elevation, 0); break;
      case 'geom.close': opts.closed = Boolean(p.closed); break;
      case 'geom.width': opts.width = num(p.width, 0); break;
      case 'geom.fillet': opts.filletRadius = num(p.radius, 0); break;
      case 'geom.tolerance': opts.tolerance = Math.max(1e-6, num(p.tolerance, 0.01)); break;
      case 'blk.insertOpts':
        opts.scale = num(p.scale, 1); opts.rotation = num(p.rotation, 0);
        if (p.mark) opts.mark = String(p.mark);
        break;
      case 'mod.basePoint':
        opts.baseX = num(p.baseX); opts.baseY = num(p.baseY); opts.baseZ = num(p.baseZ);
        break;
      case 'mod.copyMode': opts.keepSource = Boolean(p.keepSource); break;
      case 'mod.array':
        opts.copies = Math.max(1, Math.round(num(p.copies, 1)));
        opts.keepSource = true;
        if (num(p.stepX) !== 0) opts.dx = num(p.stepX);
        if (num(p.stepY) !== 0) opts.dy = num(p.stepY);
        break;
      case 'mod.refAngle': opts.refAngle = num(p.refAngle, 0); break;
      case 'mod.eraseSource': opts.eraseSource = Boolean(p.eraseSource); break;
      case 'aux.osnap': opts.osnapGrid = Math.max(0, num(p.grid, 0)); break;
      case 'aux.overkill':
        opts.deduplicate = true;
        opts.tolerance = Math.max(1e-6, num(p.tolerance, 0.01));
        break;
      case 'aux.sort': opts.sortBy = String(p.by || 'X'); opts.sortDir = String(p.dir || 'ASC'); break;
      case 'aux.limit': opts.offset = Math.max(0, num(p.offset, 0)); opts.limit = Math.max(1, num(p.max, 50)); break;
      case 'qa.rules':
        opts.checkDefpoints = Boolean(p.checkDefpoints);
        opts.checkLayer0 = Boolean(p.checkLayer0);
        opts.checkZeroLength = Boolean(p.checkZeroLength);
        opts.checkEmptyText = Boolean(p.checkEmptyText);
        opts.checkMissingMark = Boolean(p.checkMissingMark);
        opts.checkDuplicates = Boolean(p.checkDuplicates);
        opts.minTextHeight = num(p.minTextHeight, 0);
        break;
      case 'qa.autoFix':
        opts.autoFix = Boolean(p.autoFix);
        opts.fallbackLayer = String(p.fallbackLayer || 'STRUCTURE');
        break;
      case 'pipe.txAtomic':
        opts.atomic = p.atomic !== false;
        opts.rollbackOnError = p.rollbackOnError !== false;
        opts.stopOnError = p.stopOnError !== false;
        break;
      default: break;
    }
  }
  return opts;
}

/** Compile une pile de briques en payload réel pour POST /api/v1/pipeline/execute. */
export function compileBricksToPipelinePayload(
  name: string,
  bricks: NodeBrick[],
  opts: { simulation: boolean; handles?: string[]; atomic?: boolean; stopOnError?: boolean; rollbackOnError?: boolean },
): Record<string, unknown> {
  const tx = bricks.find(b => b.enabled && b.brickId === 'pipe.txAtomic');
  const steps = bricks.map((b, i) => {
    const bd = brickDef(b.brickId);
    const p = b.params;
    let op = 'snapshot';
    let params: Record<string, unknown> = { ...p };
    switch (b.brickId) {
      case 'sel.space': op = 'select'; params = { space: p.space || 'Model', limit: 1000 }; break;
      case 'sel.skipLocked': op = 'skip_locked'; break;
      case 'sel.exclude': op = 'filter_exclude'; break;
      case 'aux.overkill': op = 'overkill'; break;
      case 'aux.sort': op = 'sort'; break;
      case 'aux.limit': op = 'limit'; break;
      case 'pipe.guard': op = 'guard'; break;
      case 'mod.translate': op = 'modify'; params = { op: 'MOVE', dx: num(p.dx), dy: num(p.dy), dz: num(p.dz) }; break;
      case 'mod.rotateStep': op = 'modify'; params = { op: 'ROTATE', angle: num(p.angle), baseX: num(p.baseX), baseY: num(p.baseY) }; break;
      case 'mod.changeLayerStep': op = 'modify'; params = { op: 'CHANGE_LAYER', layer: String(p.layer || 'STRUCTURE'), autoCreateLayer: Boolean(p.autoCreateLayer) }; break;
      case 'mod.flatten': op = 'modify'; params = { op: 'CHANGE_PROPS', elevation: num(p.targetZ, 0) }; break;
      case 'prop.layer': op = 'modify'; params = { op: 'CHANGE_LAYER', layer: String(p.layer || 'STRUCTURE'), autoCreateLayer: Boolean(p.autoCreateLayer) }; break;
      case 'prop.style': op = 'modify'; params = { op: 'CHANGE_PROPS', colorIndex: num(p.colorIndex, 256), linetype: String(p.linetype || 'ByLayer') }; break;
      case 'qa.rules': op = 'audit'; break;
      case 'qa.autoFix': op = 'audit'; break;
      case 'sel.highlight': op = 'highlight'; break;
      default: op = 'snapshot'; params = { tag: bd ? `${bd.key}:${bd.summary(p)}` : b.brickId }; break;
    }
    return {
      id: b.id || `s${i + 1}`,
      op,
      label: bd ? `[${bd.key}] ${bd.name}` : b.brickId,
      enabled: b.enabled,
      onError: b.onError || 'stop',
      params,
    };
  });

  return {
    name,
    simulation: opts.simulation,
    atomic: tx ? tx.params.atomic !== false : (opts.atomic ?? true),
    stopOnError: tx ? tx.params.stopOnError !== false : (opts.stopOnError ?? true),
    rollbackOnError: tx ? tx.params.rollbackOnError !== false : (opts.rollbackOnError ?? true),
    ...(opts.handles && opts.handles.length ? { handles: opts.handles } : {}),
    steps,
  };
}

export function getRetryConfig(bricks: NodeBrick[] = []): { attempts: number; delayMs: number; timeoutMs: number } {
  const rb = bricks.find(b => b.enabled && b.brickId === 'pipe.retry');
  if (!rb) return { attempts: 1, delayMs: 0, timeoutMs: 8000 };
  return {
    attempts: Math.max(1, Math.min(5, Math.round(num(rb.params.attempts, 3)))),
    delayMs: Math.max(0, Math.min(5000, Math.round(num(rb.params.delayMs, 250)))),
    timeoutMs: Math.max(1000, Math.min(60000, Math.round(num(rb.params.timeoutMs, 8000)))),
  };
}

const csvSet = (v: unknown): Set<string> =>
  new Set(String(v || '').split(/[,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean));

const roundN = (v: number, d: number) => {
  const f = 10 ** Math.max(0, Math.min(8, Math.round(d)));
  return Math.round(v * f) / f;
};

export interface BrickRunResult {
  entities: CadEnt[];
  traces: BrickTrace[];
  hasWarning: boolean;
  highlightHandles?: string[];
  zoomRequested?: boolean;
  rolledBack?: boolean;
}

/** Applique une liste ordonnée de briques sur un flux d'entités (avec trace & politique d'erreur). */
export function applyBricksToEntities(
  initial: CadEnt[],
  bricks: NodeBrick[],
  ctx: { layers: LayerRow[]; stopOnError?: boolean; rollbackOnError?: boolean },
): BrickRunResult {
  const snapshot0 = initial.map(e => ({ ...e }));
  let list = initial.map(e => ({ ...e }));
  const traces: BrickTrace[] = [];
  let hasWarning = false;
  let highlightHandles: string[] | undefined;
  let zoomRequested = false;

  for (const b of bricks) {
    const def = brickDef(b.brickId);
    if (!def) continue;
    const phase = b.phase || def.phase;
    const inCount = list.length;
    if (!b.enabled) {
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase, status: 'skipped', inCount, outCount: inCount, summary: 'Désactivée', ms: 0 });
      continue;
    }
    const t0 = performance.now();
    const p = b.params;
    try {
      let summary = def.summary(p);
      switch (b.brickId) {
        case 'sel.skipLocked': {
          const sl = p.skipLocked !== false;
          const sf = p.skipFrozen !== false;
          const blocked = new Set(ctx.layers.filter(l => (sl && l.locked) || (sf && l.frozen)).map(l => l.name.toUpperCase()));
          list = list.filter(e => !blocked.has(e.layer.toUpperCase()));
          summary = `${inCount - list.length} ignorée(s) (${list.length} restantes)`;
          break;
        }
        case 'sel.exclude': {
          const exL = csvSet(p.excludeLayers);
          const exT = csvSet(p.excludeTypes);
          const exH = csvSet(p.excludeHandles);
          list = list.filter(e => !exL.has(e.layer.toUpperCase()) && !exT.has(e.type.toUpperCase()) && !exH.has(e.handle.toUpperCase()));
          summary = `${inCount - list.length} retirée(s) → ${list.length}`;
          break;
        }
        case 'sel.filterSub': {
          const field = String(p.field || 'layer');
          const op = String(p.op || 'equals');
          const val = String(p.value || '');
          const remove = String(p.mode || 'Garder') === 'Retirer';
          const rx = op === 'regex' && val ? new RegExp(val, 'i') : null;
          const match = (e: CadEnt) => {
            const raw = String(field === 'layer' ? e.layer : field === 'type' ? e.type : field === 'block' ? (e.block || '') : field === 'mark' ? (e.mark || '') : (e.text || ''));
            if (op === 'equals') return raw.toLowerCase() === val.toLowerCase();
            if (op === 'startsWith') return raw.toLowerCase().startsWith(val.toLowerCase());
            if (op === 'contains') return raw.toLowerCase().includes(val.toLowerCase());
            return rx ? rx.test(raw) : true;
          };
          list = list.filter(e => remove ? !match(e) : match(e));
          summary = `${inCount} → ${list.length} (${def.summary(p)})`;
          break;
        }
        case 'sel.geomRange': {
          const mnL = num(p.minLength, 0);
          const mxL = num(p.maxLength, 0);
          const mnA = num(p.minArea, 0);
          const closed = Boolean(p.closedOnly);
          list = list.filter(e =>
            e.length >= mnL &&
            (mxL <= 0 || e.length <= mxL) &&
            e.area >= mnA &&
            (!closed || e.area > 0 || e.type === 'CIRCLE'));
          summary = `${inCount} → ${list.length}`;
          break;
        }
        case 'sel.highlight': {
          if (p.highlight !== false) highlightHandles = list.map(e => e.handle);
          if (p.zoomTo) zoomRequested = true;
          summary = `${list.length} surlignée(s)${p.zoomTo ? ' + zoom' : ''}`;
          break;
        }
        case 'aux.osnap': {
          const g = num(p.grid, 5);
          if (g > 0) {
            const sz = Boolean(p.snapZ);
            list = list.map(e => ({ ...e, x: Math.round(e.x / g) * g, y: Math.round(e.y / g) * g, z: sz ? Math.round(e.z / g) * g : e.z }));
          }
          summary = `Aimanté pas ${g} (${list.length} ent.)`;
          break;
        }
        case 'aux.ucs': {
          const ox = num(p.ox), oy = num(p.oy);
          const rad = num(p.angle) * Math.PI / 180;
          const cos = Math.cos(rad), sin = Math.sin(rad);
          const toUcs = String(p.dir || 'WCS→UCS') === 'WCS→UCS';
          list = list.map(e => {
            if (toUcs) {
              const dx = e.x - ox, dy = e.y - oy;
              return { ...e, x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
            }
            return { ...e, x: ox + e.x * cos - e.y * sin, y: oy + e.x * sin + e.y * cos };
          });
          summary = `${p.dir} appliqué (${list.length} ent.)`;
          break;
        }
        case 'aux.units': {
          const f = (UNIT_TO_MM[String(p.from || 'mm')] || 1) / (UNIT_TO_MM[String(p.to || 'm')] || 1);
          const sc = Boolean(p.scaleCoords);
          list = list.map(e => ({
            ...e,
            x: sc ? e.x * f : e.x, y: sc ? e.y * f : e.y, z: sc ? e.z * f : e.z,
            length: e.length * f, area: e.area * f * f,
          }));
          summary = `${p.from}→${p.to} (×${Number(f.toPrecision(4))})`;
          break;
        }
        case 'aux.overkill': {
          const tol = Math.max(1e-6, num(p.tolerance, 0.01));
          const ign = Boolean(p.ignoreLayer);
          const seen = new Set<string>();
          const kept: CadEnt[] = [];
          for (const e of list) {
            const k = `${e.type}|${ign ? '*' : e.layer}|${e.block || ''}|${Math.round(e.x / tol)}|${Math.round(e.y / tol)}|${Math.round(e.length / tol)}`;
            if (!seen.has(k)) { seen.add(k); kept.push(e); }
          }
          const removed = list.length - kept.length;
          list = kept;
          summary = `${removed} doublon(s) retiré(s) (tol=${tol})`;
          break;
        }
        case 'aux.sort': {
          const by = String(p.by || 'X');
          const dir = String(p.dir || 'ASC') === 'DESC' ? -1 : 1;
          list = [...list].sort((a, b2) => {
            if (by === 'X') return (a.x - b2.x) * dir;
            if (by === 'Y') return (a.y - b2.y) * dir;
            if (by === 'Z') return (a.z - b2.z) * dir;
            if (by === 'Length') return (a.length - b2.length) * dir;
            if (by === 'Area') return (a.area - b2.area) * dir;
            if (by === 'Layer') return a.layer.localeCompare(b2.layer) * dir;
            if (by === 'Mark') return (a.mark || '').localeCompare(b2.mark || '') * dir;
            return a.handle.localeCompare(b2.handle) * dir;
          });
          summary = `Trié par ${by} ${p.dir || 'ASC'}`;
          break;
        }
        case 'aux.limit': {
          const off = Math.max(0, Math.round(num(p.offset, 0)));
          const mx = Math.max(1, Math.round(num(p.max, 50)));
          list = list.slice(off, off + mx);
          summary = `${list.length}/${inCount} conservée(s)`;
          break;
        }
        case 'aux.round': {
          const d = Math.max(0, Math.min(6, Math.round(num(p.decimals, 2))));
          list = list.map(e => ({ ...e, x: roundN(e.x, d), y: roundN(e.y, d), z: roundN(e.z, d), length: roundN(e.length, d), area: roundN(e.area, d) }));
          summary = `Arrondi ${d} déc. (LUPREC)`;
          break;
        }
        case 'aux.renumber': {
          const pfx = String(p.prefix ?? 'PT-');
          const start = Math.round(num(p.start, 101));
          const step = Math.round(num(p.step, 1)) || 1;
          list = list.map((e, i) => ({ ...e, mark: `${pfx}${start + i * step}` }));
          summary = `${list.length} renumérotée(s) (${pfx}${start}…)`;
          break;
        }
        case 'mod.translate': {
          const dx = num(p.dx), dy = num(p.dy), dz = num(p.dz);
          list = list.map(e => ({ ...e, x: e.x + dx, y: e.y + dy, z: e.z + dz }));
          summary = `Déplacé Δ(${dx},${dy},${dz})`;
          break;
        }
        case 'mod.rotateStep': {
          const ang = num(p.angle), bx = num(p.baseX), by = num(p.baseY);
          const rad = ang * Math.PI / 180;
          const cos = Math.cos(rad), sin = Math.sin(rad);
          list = list.map(e => ({
            ...e,
            x: bx + (e.x - bx) * cos - (e.y - by) * sin,
            y: by + (e.x - bx) * sin + (e.y - by) * cos,
            rot: ((e.rot + ang) % 360 + 360) % 360,
          }));
          summary = `Pivoté ${ang}° autour de (${bx},${by})`;
          break;
        }
        case 'mod.changeLayerStep':
        case 'prop.layer': {
          const lay = String(p.layer || 'STRUCTURE');
          list = list.map(e => ({ ...e, layer: lay }));
          summary = `Calque → ${lay} (${list.length} ent.)`;
          break;
        }
        case 'prop.style': {
          const ci = Math.round(num(p.colorIndex, 256));
          const lt = String(p.linetype || 'ByLayer');
          list = list.map(e => ({
            ...e,
            color: ci === 256 ? e.color : (ACI_TO_HEX[ci] || aciToHex(ci)),
            lt: lt === 'ByLayer' ? e.lt : lt,
          }));
          summary = `Style ACI ${ci} · ${lt}`;
          break;
        }
        case 'mod.flatten': {
          const tz = num(p.targetZ, 0);
          list = list.map(e => ({ ...e, z: tz }));
          summary = `Aplati Z=${tz} (${list.length} ent.)`;
          break;
        }
        case 'prop.elevation': {
          const tz = num(p.elevation, 0);
          list = list.map(e => ({ ...e, z: tz }));
          summary = `Élévation Z=${tz}`;
          break;
        }
        case 'pipe.guard': {
          const mn = Math.round(num(p.min, 1));
          const mx = Math.round(num(p.max, 0));
          const msg = String(p.message || 'Garde non satisfaite');
          if (list.length < mn) throw new Error(`${msg} (${list.length} < min ${mn})`);
          if (mx > 0 && list.length > mx) throw new Error(`${msg} (${list.length} > max ${mx})`);
          summary = `OK (${list.length} ∈ [${mn}, ${mx > 0 ? mx : '∞'}])`;
          break;
        }
        case 'pipe.snapshot':
          summary = `Jalon « ${p.tag || 'ok'} » · ${list.length} ent.`;
          break;
        default:
          summary = `Option active : ${def.summary(p)}`;
          break;
      }
      traces.push({
        id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase,
        status: 'ok', inCount, outCount: list.length, summary,
        ms: Math.round((performance.now() - t0) * 100) / 100,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur brique';
      const policy = b.onError || (ctx.stopOnError === false ? 'warn' : 'stop');
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      if (policy === 'skip') {
        traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase, status: 'skipped', inCount, outCount: list.length, summary: `Ignorée : ${msg}`, ms });
      } else if (policy === 'warn') {
        hasWarning = true;
        traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase, status: 'warn', inCount, outCount: list.length, summary: `⚠ ${msg}`, ms });
      } else {
        traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase, status: 'error', inCount, outCount: list.length, summary: `✗ ${msg}`, ms });
        if (ctx.rollbackOnError) {
          list = snapshot0;
        }
        const e = new Error(`[${def.key}] ${def.name} : ${msg}`) as Error & { brickTraces?: BrickTrace[]; rolledBack?: boolean };
        e.brickTraces = traces;
        e.rolledBack = Boolean(ctx.rollbackOnError);
        throw e;
      }
    }
  }

  return { entities: list, traces, hasWarning, highlightHandles, zoomRequested };
}

/** Applique les briques post numériques/tableaux (aux.units, aux.round, aux.sort, aux.limit) sur un dictionnaire de sorties. */
export function applyPostBricksToOutputs(
  outputs: Record<string, unknown>,
  bricks: NodeBrick[],
  layers: LayerRow[],
): { outputs: Record<string, unknown>; traces: BrickTrace[]; hasWarning: boolean; highlightHandles?: string[]; zoomRequested?: boolean } {
  const postBricks = bricks.filter(b => (b.phase || brickDef(b.brickId)?.phase) === 'post');
  if (!postBricks.length) return { outputs, traces: [], hasWarning: false };

  const out: Record<string, unknown> = { ...outputs };
  // Cherche une sortie de type SelectionSet / entité(s)
  const entKey = Object.keys(out).find(k => {
    const v = out[k];
    return v && typeof v === 'object' && Array.isArray((v as { entities?: unknown }).entities);
  });

  if (entKey) {
    const cur = (out[entKey] as { entities: CadEnt[] }).entities;
    const res = applyBricksToEntities(cur, postBricks, { layers });
    out[entKey] = { __type: 'SelectionSet', entities: res.entities, count: res.entities.length };
    return { outputs: out, traces: res.traces, hasWarning: res.hasWarning, highlightHandles: res.highlightHandles, zoomRequested: res.zoomRequested };
  }

  // Sortie DataTable ou scalaire (length, area, distance, sum, etc.)
  const traces: BrickTrace[] = [];
  let hasWarning = false;
  for (const b of postBricks) {
    const def = brickDef(b.brickId);
    if (!def) continue;
    if (!b.enabled) {
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'skipped', inCount: 0, outCount: 0, summary: 'Désactivée', ms: 0 });
      continue;
    }
    const p = b.params;
    const tblKey = Object.keys(out).find(k => out[k] && typeof out[k] === 'object' && Array.isArray((out[k] as { rows?: unknown }).rows));
    if (b.brickId === 'aux.units') {
      const f = (UNIT_TO_MM[String(p.from || 'mm')] || 1) / (UNIT_TO_MM[String(p.to || 'm')] || 1);
      for (const k of ['length', 'distance', 'sum', 'perimeter']) {
        if (typeof out[k] === 'number') out[k] = (out[k] as number) * f;
      }
      if (typeof out.area === 'number') out.area = (out.area as number) * f * f;
      if (tblKey) {
        const rows = (out[tblKey] as { rows: Record<string, string | number>[] }).rows.map(r => {
          const nr = { ...r };
          for (const col of Object.keys(nr)) {
            if (typeof nr[col] === 'number') {
              if (/area/i.test(col)) nr[col] = (nr[col] as number) * f * f;
              else if (/length|dist/i.test(col)) nr[col] = (nr[col] as number) * f;
            }
          }
          return nr;
        });
        out[tblKey] = { __type: 'DataTable', rows };
      }
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'ok', inCount: 1, outCount: 1, summary: `${p.from}→${p.to}`, ms: 0.1 });
    } else if (b.brickId === 'aux.round') {
      const d = Math.max(0, Math.min(6, Math.round(num(p.decimals, 2))));
      for (const k of Object.keys(out)) {
        if (typeof out[k] === 'number') out[k] = roundN(out[k] as number, d);
      }
      if (tblKey) {
        const rows = (out[tblKey] as { rows: Record<string, string | number>[] }).rows.map(r => {
          const nr = { ...r };
          for (const col of Object.keys(nr)) if (typeof nr[col] === 'number') nr[col] = roundN(nr[col] as number, d);
          return nr;
        });
        out[tblKey] = { __type: 'DataTable', rows };
      }
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'ok', inCount: 1, outCount: 1, summary: `Arrondi ${d} déc.`, ms: 0.1 });
    } else if (b.brickId === 'aux.limit' && tblKey) {
      const rows = (out[tblKey] as { rows: Record<string, string | number>[] }).rows;
      const off = Math.max(0, Math.round(num(p.offset, 0)));
      const mx = Math.max(1, Math.round(num(p.max, 50)));
      const sliced = rows.slice(off, off + mx);
      out[tblKey] = { __type: 'DataTable', rows: sliced };
      if (typeof out.rows === 'number') out.rows = sliced.length;
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'ok', inCount: rows.length, outCount: sliced.length, summary: `${sliced.length}/${rows.length} lignes`, ms: 0.1 });
    } else if (b.brickId === 'pipe.guard') {
      const count = tblKey ? (out[tblKey] as { rows: unknown[] }).rows.length
        : typeof out.count === 'number' ? out.count
        : Array.isArray(out.issues) ? out.issues.length : 1;
      const mn = Math.round(num(p.min, 1));
      const mx = Math.round(num(p.max, 0));
      if (count < mn || (mx > 0 && count > mx)) {
        const msg = `${p.message || 'Garde'} (${count})`;
        if (b.onError === 'warn') { hasWarning = true; traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'warn', inCount: count, outCount: count, summary: `⚠ ${msg}`, ms: 0.1 }); }
        else if (b.onError === 'skip') { traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'skipped', inCount: count, outCount: count, summary: msg, ms: 0.1 }); }
        else { throw new Error(`[${def.key}] ${def.name} : ${msg}`); }
      } else {
        traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'ok', inCount: count, outCount: count, summary: `OK (${count})`, ms: 0.1 });
      }
    } else {
      traces.push({ id: b.id, brickId: b.brickId, key: def.key, name: def.name, phase: 'post', status: 'ok', inCount: 0, outCount: 0, summary: def.summary(p), ms: 0.1 });
    }
  }
  return { outputs: out, traces, hasWarning };
}

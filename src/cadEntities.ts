/**
 * Catalogue des types d'entités AutoCAD (noms DXF réels, alias FR/EN, catégories).
 * Inspiré du catalogue du dépôt KJL_CAD_WORKFOLOW_ULTIMATE_2027, adapté aux noms DXF que le bridge C#
 * compare (ent.GetRXClass().DxfName). Aucune dépendance : utilisable par l'UI, l'assistant NLP et les tests.
 */
export interface CadEntityMeta {
  value: string;
  label: string;
  dxf: string[];
  category: string;
  aliases: string[];
}

const E = (value: string, label: string, dxf: string[], category: string, aliases: string[]): CadEntityMeta =>
  ({ value, label, dxf, category, aliases });

export const CAD_ENTITY_CATALOG: CadEntityMeta[] = [
  E('BLOCK', 'Bloc / Référence (INSERT)', ['INSERT'], 'Blocs & Références',
    ['bloc', 'blocs', 'block', 'blocks', 'insert', 'symbole', 'symboles']),
  E('LINE', 'Ligne (LINE)', ['LINE'], 'Courbes & 2D',
    ['ligne', 'lignes', 'line', 'lines', 'segment', 'segments']),
  E('POLYLINE', 'Polyligne (LWPOLYLINE / POLYLINE)', ['LWPOLYLINE', 'POLYLINE'], 'Courbes & 2D',
    ['polyligne', 'polylignes', 'polyline', 'polylines', 'lwpolyline', 'lwpolylines', 'pline']),
  E('TEXT', 'Texte simple (TEXT)', ['TEXT'], 'Annotations & Tableaux',
    ['texte', 'textes', 'text', 'texts', 'dbtext', 'dtext']),
  E('MTEXT', 'Texte multiligne (MTEXT)', ['MTEXT'], 'Annotations & Tableaux',
    ['mtext', 'mtexte', 'mtextes', 'texte multiligne', 'textes multilignes']),
  E('CIRCLE', 'Cercle (CIRCLE)', ['CIRCLE'], 'Courbes & 2D',
    ['cercle', 'cercles', 'circle', 'circles']),
  E('ARC', 'Arc (ARC)', ['ARC'], 'Courbes & 2D', ['arc', 'arcs', 'arc de cercle']),
  E('ELLIPSE', 'Ellipse (ELLIPSE)', ['ELLIPSE'], 'Courbes & 2D', ['ellipse', 'ellipses']),
  E('SPLINE', 'Spline / NURBS (SPLINE)', ['SPLINE'], 'Courbes & 2D', ['spline', 'splines', 'nurbs']),
  E('POINT', 'Point (POINT)', ['POINT'], 'Points & Construction',
    ['point', 'points', 'dbpoint', 'point topo', 'points topo']),
  E('XLINE', 'Droite de construction (XLINE)', ['XLINE', 'RAY'], 'Points & Construction',
    ['xline', 'xlines', 'droite infinie', 'droites infinies']),
  E('DIMENSION', 'Cotation (DIMENSION)', ['DIMENSION'], 'Annotations & Tableaux',
    ['cotation', 'cotations', 'cote', 'cotes', 'dimension', 'dimensions']),
  E('MLEADER', 'Repère multiple (MULTILEADER)', ['MULTILEADER'], 'Annotations & Tableaux',
    ['mleader', 'mleaders', 'multileader', 'repere multiple', 'reperes multiples']),
  E('LEADER', 'Ligne de repère (LEADER)', ['LEADER'], 'Annotations & Tableaux',
    ['leader', 'leaders', 'ligne de repere', 'qleader']),
  E('TABLE', 'Tableau AutoCAD (ACAD_TABLE)', ['ACAD_TABLE'], 'Annotations & Tableaux',
    ['tableau autocad', 'tableaux autocad', 'acad_table', 'acdbtable']),
  E('ATTDEF', 'Définition d’attribut (ATTDEF)', ['ATTDEF'], 'Blocs & Références',
    ['attdef', 'definition d attribut', 'definitions d attribut']),
  E('HATCH', 'Hachure (HATCH)', ['HATCH', 'MPOLYGON'], 'Hachures & Masques',
    ['hachure', 'hachures', 'hatch', 'hatches', 'remplissage', 'remplissages']),
  E('WIPEOUT', 'Masque (WIPEOUT)', ['WIPEOUT'], 'Hachures & Masques', ['wipeout', 'wipeouts', 'masque', 'masques']),
  E('SOLID', 'Solide 2D (SOLID)', ['SOLID', 'TRACE'], 'Hachures & Masques', ['solide 2d', 'solides 2d']),
  E('REGION', 'Région (REGION)', ['REGION'], '3D & Maillages', ['region', 'regions']),
  E('3DSOLID', 'Solide 3D (3DSOLID)', ['3DSOLID'], '3D & Maillages',
    ['3dsolid', '3dsolids', 'solide 3d', 'solides 3d', 'volume 3d']),
  E('SURFACE', 'Surface 3D (SURFACE)', ['SURFACE', 'PLANESURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE'], '3D & Maillages',
    ['surface 3d', 'surfaces 3d', 'surface nurbs']),
  E('3DFACE', 'Face 3D / Maillage (3DFACE)', ['3DFACE', 'MESH', 'POLYFACE'], '3D & Maillages',
    ['3dface', '3dfaces', 'maillage', 'maillages', 'mesh']),
  E('VIEWPORT', 'Fenêtre de présentation (VIEWPORT)', ['VIEWPORT'], 'Présentation & Raster',
    ['viewport', 'viewports', 'fenetre de presentation', 'fenetres de presentation']),
  E('IMAGE', 'Image raster (IMAGE)', ['IMAGE'], 'Présentation & Raster', ['image', 'images', 'raster']),
  E('ALL', 'Toutes les entités (*)', ['*'], 'Tous', ['tout', 'toutes les entites', 'toutes entites', 'entites', 'entite', 'objets', 'objet']),
];

/** Noms DXF sélectionnables (hors joker), les plus courants d'abord. */
export const PRIMARY_DXF_TYPES: string[] = Array.from(
  new Set(CAD_ENTITY_CATALOG.flatMap(e => e.dxf).filter(d => d !== '*')),
);

export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface DetectedEntity { value: string; dxf: string; meta: CadEntityMeta; alias: string }

/**
 * Détecte le type d'entité mentionné dans un texte libre (FR/EN, accents ignorés, mots entiers).
 * L'alias le plus long gagne ; « ALL » n'est retenu que si rien de plus précis n'apparaît.
 */
export function detectEntityType(text: string): DetectedEntity | null {
  const t = fold(text).toLowerCase();
  let best: DetectedEntity | null = null;
  for (const meta of CAD_ENTITY_CATALOG) {
    for (const alias of meta.aliases) {
      const re = new RegExp(`(^|[^a-z0-9_])${escapeRe(alias)}(?![a-z0-9_])`);
      if (!re.test(t)) continue;
      const specific = meta.value !== 'ALL';
      const cur = best;
      const better = !cur
        || (specific && cur.value === 'ALL')
        || (specific === (cur.value !== 'ALL') && alias.length > cur.alias.length);
      if (better) best = { value: meta.value, dxf: meta.dxf[0], meta, alias };
    }
  }
  return best;
}

export const entityDxf = (value: string): string => CAD_ENTITY_CATALOG.find(e => e.value === value)?.dxf[0] ?? value;

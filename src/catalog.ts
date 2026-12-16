import { PRIMARY_DXF_TYPES } from './cadEntities';

export type DataType =
  | 'Boolean' | 'Integer' | 'Float' | 'String' | 'List' | 'Dictionary' | 'Point3D' | 'Point2D' | 'Vector'
  | 'Geometry' | 'CadEntity' | 'CadEntityCollection' | 'SelectionSet' | 'CadHandle' | 'CadLayer'
  | 'CadBlock' | 'CadDocument' | 'DataTable' | 'ExcelWorkbook' | 'FilePath' | 'JSON' | 'Null' | 'Any';

export const TYPE_COLORS: Record<string, string> = {
  Boolean: '#f472b6', Integer: '#fbbf24', Float: '#fbbf24', String: '#34d399', List: '#a78bfa',
  Dictionary: '#818cf8', Point3D: '#38bdf8', Point2D: '#38bdf8', Vector: '#38bdf8', Geometry: '#c084fc',
  CadEntity: '#fb923c', CadEntityCollection: '#fb923c', SelectionSet: '#22d3ee', CadHandle: '#f87171',
  CadLayer: '#a3e635', CadBlock: '#f472b6', CadDocument: '#f87171', DataTable: '#4ade80',
  ExcelWorkbook: '#4ade80', FilePath: '#94a3b8', JSON: '#94a3b8', Null: '#64748b', Any: '#e2e8f0',
};

export interface PortDef { name: string; type: DataType; def?: string | number | boolean; required?: boolean }
export interface ParamDef { key: string; label: string; type: 'text' | 'number' | 'select' | 'bool' | 'textarea'; def: string | number | boolean; options?: string[] }
export interface NodeDef {
  id: string; code: string; name: string; cat: string; desc: string;
  ins: PortDef[]; outs: PortDef[]; params?: ParamDef[]; destructive?: boolean; engine: 'AutoCAD' | 'Python' | 'C#' | 'Excel' | 'Core';
}

export const CATEGORIES: { id: string; label: string; color: string }[] = [
  { id: 'document', label: 'Document & Session', color: '#f87171' },
  { id: 'selection', label: 'Selection Studio', color: '#22d3ee' },
  { id: 'reader', label: 'Lecteur d’entités', color: '#38bdf8' },
  { id: 'geometry', label: 'Géométrie', color: '#c084fc' },
  { id: 'creation', label: 'Création', color: '#34d399' },
  { id: 'modification', label: 'Modification', color: '#fbbf24' },
  { id: 'layer', label: 'Layer Manager', color: '#a3e635' },
  { id: 'block', label: 'Block Manager', color: '#f472b6' },
  { id: 'annotation', label: 'Annotation', color: '#fde047' },
  { id: 'pipeline', label: 'Pipelines & Auxiliaires', color: '#2dd4bf' },
  { id: 'core', label: 'Core · Listes & Maths', color: '#94a3b8' },
  { id: 'python', label: 'Python Studio', color: '#60a5fa' },
  { id: 'csharp', label: 'C# / .NET Studio', color: '#a78bfa' },
  { id: 'excel', label: 'Excel Studio', color: '#4ade80' },
  { id: 'qaqc', label: 'QA/QC & Nettoyage', color: '#fb7185' },
  { id: 'file', label: 'Fichiers & Batch', color: '#94a3b8' },
];
export const catColor = (id: string) => CATEGORIES.find(c => c.id === id)?.color || '#94a3b8';
export const catLabel = (id: string) => CATEGORIES.find(c => c.id === id)?.label || id;

const P = (name: string, type: DataType, def?: string | number | boolean, required?: boolean): PortDef => ({ name, type, def, required });
const par = (key: string, label: string, type: ParamDef['type'], def: string | number | boolean, options?: string[]): ParamDef => ({ key, label, type, def, options });

export const NODE_CATALOG: NodeDef[] = [
  // DOCUMENT
  { id: 'doc.active', code: 'Document.Active', name: 'Document actif', cat: 'document', engine: 'AutoCAD', desc: 'Récupère le DWG actif via le connecteur AutoCAD (handle + identité document, jamais d’ObjectId persistant).', ins: [], outs: [P('document', 'CadDocument')] },
  { id: 'doc.list', code: 'Document.OpenDocuments', name: 'Documents ouverts', cat: 'document', engine: 'AutoCAD', desc: 'Liste tous les DWG ouverts dans la session AutoCAD.', ins: [], outs: [P('documents', 'List')] },
  { id: 'doc.info', code: 'Document.Information', name: 'Informations DWG', cat: 'document', engine: 'AutoCAD', desc: 'Nom, chemin, unités, limites, espace actif, variables système.', ins: [P('document', 'CadDocument')], outs: [P('info', 'Dictionary')] },
  { id: 'doc.units', code: 'Document.Units', name: 'Unités du dessin', cat: 'document', engine: 'AutoCAD', desc: 'Unité INSUNITS du document actif (mm, m, inch…).', ins: [P('document', 'CadDocument')], outs: [P('units', 'String')] },
  { id: 'doc.extents', code: 'Document.Extents', name: 'Limites du dessin', cat: 'document', engine: 'AutoCAD', desc: 'EXTMIN / EXTMAX du document.', ins: [P('document', 'CadDocument')], outs: [P('min', 'Point3D'), P('max', 'Point3D')] },
  { id: 'doc.layout', code: 'Document.ActiveLayout', name: 'Layout actif', cat: 'document', engine: 'AutoCAD', desc: 'Layout courant (Model / Présentation).', ins: [P('document', 'CadDocument')], outs: [P('layout', 'String')] },
  { id: 'doc.switch', code: 'Document.SwitchActive', name: 'Rendre actif', cat: 'document', engine: 'AutoCAD', desc: 'Bascule le document actif vers la référence fournie.', ins: [P('document', 'CadDocument')], outs: [P('document', 'CadDocument')] },
  { id: 'doc.open', code: 'File.OpenDWG', name: 'Ouvrir un DWG', cat: 'file', engine: 'AutoCAD', desc: 'Ouvre un fichier DWG (jamais d’écrasement silencieux).', ins: [P('path', 'FilePath', 'C:\\Plans\\PLAN_R+2.dwg')], outs: [P('document', 'CadDocument')] },
  { id: 'doc.regen', code: 'Document.Regenerate', name: 'Régénérer', cat: 'document', engine: 'AutoCAD', desc: 'REGEN du document actif.', ins: [P('document', 'CadDocument')], outs: [P('status', 'String')] },
  // SELECTION
  { id: 'sel.all', code: 'Selection.All', name: 'Tout sélectionner', cat: 'selection', engine: 'AutoCAD', desc: 'Toutes les entités de l’espace modèle.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')] },
  { id: 'sel.interactive', code: 'Selection.Interactive', name: 'Sélection interactive', cat: 'selection', engine: 'AutoCAD', desc: 'Demande non-bloquante : l’utilisateur clique dans AutoCAD pendant que l’UI reste responsive.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet'), P('status', 'String')] },
  { id: 'sel.window', code: 'Selection.Window', name: 'Sélection fenêtre', cat: 'selection', engine: 'AutoCAD', desc: 'Entités entièrement dans la fenêtre X/Y définie.', ins: [P('document', 'CadDocument'), P('xMin', 'Float', 0), P('xMax', 'Float', 600), P('yMin', 'Float', 0), P('yMax', 'Float', 400)], outs: [P('selection', 'SelectionSet')] },
  { id: 'sel.crossing', code: 'Selection.Crossing', name: 'Sélection crossing', cat: 'selection', engine: 'AutoCAD', desc: 'Entités traversant la boîte de sélection.', ins: [P('document', 'CadDocument'), P('xMin', 'Float', 100), P('xMax', 'Float', 500), P('yMin', 'Float', 50), P('yMax', 'Float', 350)], outs: [P('selection', 'SelectionSet')] },
  { id: 'sel.byLayer', code: 'Selection.ByLayer', name: 'Par calque', cat: 'selection', engine: 'AutoCAD', desc: 'Filtre les entités d’un calque donné.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')], params: [par('layer', 'Calque', 'select', 'STRUCTURE', ['STRUCTURE', 'ARCHI', 'PLOMBERIE', 'ELECTRICITE', 'PT-STRUCT', '0', 'DEFPOINTS'])] },
  { id: 'sel.byType', code: 'Selection.ByType', name: 'Par type d’entité', cat: 'selection', engine: 'AutoCAD', desc: 'LINE, INSERT, TEXT, LWPOLYLINE, CIRCLE, DIMENSION…', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')], params: [par('etype', 'Type DXF', 'select', 'INSERT', PRIMARY_DXF_TYPES)] },
  { id: 'sel.byBlock', code: 'Selection.ByBlockName', name: 'Par nom de bloc', cat: 'selection', engine: 'AutoCAD', desc: 'Blocs dont le nom commence par le préfixe (ex. PT).', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')], params: [par('prefix', 'Préfixe du bloc', 'text', 'PT-')] },
  { id: 'sel.byHandle', code: 'Selection.ByHandle', name: 'Par Handle', cat: 'selection', engine: 'AutoCAD', desc: 'Référence persistante inter-sessions (pas d’ObjectId).', ins: [P('handle', 'CadHandle', '2A1F')], outs: [P('selection', 'SelectionSet')] },
  { id: 'sel.advanced', code: 'Selection.FilterBuilder', name: 'Filtre avancé (AND/OR)', cat: 'selection', engine: 'AutoCAD', desc: 'Constructeur visuel : calque, type, bloc, attribut MARK, coordonnées X/Y/Z combinés en AND/OR.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet'), P('explanation', 'String')], params: [
    par('logic', 'Logique', 'select', 'AND', ['AND', 'OR']),
    par('layer', 'Calque =', 'text', ''), par('etype', 'Type =', 'text', ''), par('blockPrefix', 'Bloc commence par', 'text', 'PT-'),
    par('markContains', 'Attribut MARK contient', 'text', 'PT'), par('xMin', 'X ≥', 'number', 100), par('xMax', 'X ≤', 'number', 500), par('zMin', 'Z >', 'number', 0)] },
  { id: 'sel.previous', code: 'Selection.Previous', name: 'Sélection précédente', cat: 'selection', engine: 'AutoCAD', desc: 'Ensemble PPrevious de la session.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')] },
  // READER
  { id: 'read.property', code: 'Entity.GetProperty', name: 'Lire une propriété', cat: 'reader', engine: 'AutoCAD', desc: 'Handle, calque, centre, longueur, surface, texte, bloc… depuis des DTO sérialisables.', ins: [P('entities', 'CadEntityCollection')], outs: [P('values', 'List')], params: [par('property', 'Propriété', 'select', 'Center', ['Handle', 'Layer', 'Type', 'Center', 'Length', 'Area', 'Text', 'BlockName', 'Mark', 'Color', 'LineType'])] },
  { id: 'read.handle', code: 'Entity.Handle', name: 'Handles', cat: 'reader', engine: 'AutoCAD', desc: 'Handle hexadécimal de chaque entité.', ins: [P('entities', 'CadEntityCollection')], outs: [P('handles', 'List')] },
  { id: 'read.bbox', code: 'Entity.BoundingBox', name: 'Boîte englobante', cat: 'reader', engine: 'AutoCAD', desc: 'Min/Max de la boîte englobante.', ins: [P('entities', 'CadEntityCollection')], outs: [P('min', 'Point3D'), P('max', 'Point3D')] },
  { id: 'read.geometry', code: 'Entity.Geometry', name: 'Géométrie (DTO)', cat: 'reader', engine: 'AutoCAD', desc: 'Géométrie convertie en DTO — jamais d’objet live AutoCAD vers Python.', ins: [P('entity', 'CadEntity')], outs: [P('geometry', 'Geometry')] },
  { id: 'read.attributes', code: 'Block.GetAttributes', name: 'Attributs de bloc', cat: 'reader', engine: 'AutoCAD', desc: 'MARK, TYPE, NIVEAU… (clé/valeur).', ins: [P('entities', 'CadEntityCollection')], outs: [P('attributes', 'List')] },
  { id: 'read.text', code: 'Annotation.GetText', name: 'Contenu texte', cat: 'reader', engine: 'AutoCAD', desc: 'TEXT / MTEXT / attributs texte.', ins: [P('entities', 'CadEntityCollection')], outs: [P('texts', 'List')] },
  // GEOMETRY
  { id: 'geo.point', code: 'Geometry.Point3D', name: 'Point 3D', cat: 'geometry', engine: 'Core', desc: 'Crée un Point3D (X, Y, Z).', ins: [P('x', 'Float', 250), P('y', 'Float', 180), P('z', 'Float', 0)], outs: [P('point', 'Point3D')] },
  { id: 'geo.distance', code: 'Geometry.Distance', name: 'Distance', cat: 'geometry', engine: 'Core', desc: 'Distance euclidienne entre deux points.', ins: [P('a', 'Point3D'), P('b', 'Point3D')], outs: [P('distance', 'Float')] },
  { id: 'geo.angle', code: 'Geometry.Angle', name: 'Angle', cat: 'geometry', engine: 'Core', desc: 'Angle entre deux points (degrés).', ins: [P('a', 'Point3D'), P('b', 'Point3D')], outs: [P('angle', 'Float')] },
  { id: 'geo.centroid', code: 'Geometry.Centroid', name: 'Centroïde', cat: 'geometry', engine: 'Core', desc: 'Centre de masse d’un ensemble.', ins: [P('entities', 'CadEntityCollection')], outs: [P('centroid', 'Point3D')] },
  { id: 'geo.area', code: 'Geometry.Area', name: 'Surface totale', cat: 'geometry', engine: 'Core', desc: 'Somme des surfaces des entités fermées.', ins: [P('entities', 'CadEntityCollection')], outs: [P('area', 'Float')] },
  { id: 'geo.length', code: 'Geometry.Length', name: 'Longueur totale', cat: 'geometry', engine: 'Core', desc: 'Somme des longueurs (linéique).', ins: [P('entities', 'CadEntityCollection')], outs: [P('length', 'Float')] },
  { id: 'geo.offset', code: 'Geometry.Offset', name: 'Offset', cat: 'geometry', engine: 'Core', desc: 'Décalage géométrique avec tolérance.', ins: [P('entities', 'CadEntityCollection'), P('distance', 'Float', 50)], outs: [P('geometry', 'List')] },
  { id: 'geo.transform', code: 'Geometry.Transform', name: 'Transformer', cat: 'geometry', engine: 'Core', desc: 'Translation / rotation / échelle sur géométrie DTO.', ins: [P('entities', 'CadEntityCollection'), P('dx', 'Float', 100), P('dy', 'Float', 0)], outs: [P('geometry', 'List')] },
  { id: 'geo.closest', code: 'Geometry.ClosestPoint', name: 'Point le plus proche', cat: 'geometry', engine: 'Core', desc: 'Projette un point sur l’ensemble.', ins: [P('point', 'Point3D'), P('entities', 'CadEntityCollection')], outs: [P('point', 'Point3D')] },
  { id: 'geo.divide', code: 'Geometry.DivideSegment', name: 'Diviser un segment (pas fixe)', cat: 'geometry', engine: 'Core', desc: 'Calepinage / implantation : un point tous les N unités entre deux points (le point final est ajouté si un reste existe). Unité = unité du dessin. Les polylignes multi-sommets ne sont pas encore exposées par le bridge.', ins: [P('start', 'Point3D'), P('end', 'Point3D'), P('step', 'Float', 5)], outs: [P('points', 'List'), P('count', 'Integer'), P('labels', 'List')], params: [par('prefix', 'Préfixe des repères', 'text', 'PT-'), par('firstNumber', 'Numéro de départ', 'number', 1), par('includeEnd', 'Inclure le point final', 'bool', true)] },
  // CREATION
  { id: 'create.line', code: 'Entity.CreateLine', name: 'Créer une ligne', cat: 'creation', engine: 'AutoCAD', desc: 'Transaction C# — création dans le DWG actif.', ins: [P('start', 'Point3D'), P('end', 'Point3D'), P('layer', 'CadLayer', 'STRUCTURE')], outs: [P('entity', 'CadEntity')] },
  { id: 'create.polyline', code: 'Entity.CreatePolyline', name: 'Créer une polyligne', cat: 'creation', engine: 'AutoCAD', desc: 'Polyligne 2D fermée ou ouverte.', ins: [P('points', 'List'), P('closed', 'Boolean', true), P('layer', 'CadLayer', 'STRUCTURE')], outs: [P('entity', 'CadEntity')] },
  { id: 'create.circle', code: 'Entity.CreateCircle', name: 'Créer un cercle', cat: 'creation', engine: 'AutoCAD', desc: 'Cercle par centre et rayon.', ins: [P('center', 'Point3D'), P('radius', 'Float', 75)], outs: [P('entity', 'CadEntity')] },
  { id: 'create.text', code: 'Entity.CreateText', name: 'Créer un texte', cat: 'creation', engine: 'AutoCAD', desc: 'TEXT / MTEXT avec style et hauteur.', ins: [P('position', 'Point3D'), P('text', 'String', 'PT-201'), P('height', 'Float', 25)], outs: [P('entity', 'CadEntity')] },
  { id: 'create.blockref', code: 'Entity.InsertBlock', name: 'Insérer un bloc', cat: 'creation', engine: 'AutoCAD', desc: 'INSERT avec attributs initiaux.', ins: [P('block', 'CadBlock', 'PT-A1'), P('position', 'Point3D')], outs: [P('entity', 'CadEntity')] },
  { id: 'create.rectangle', code: 'Entity.CreateRectangle', name: 'Créer un rectangle', cat: 'creation', engine: 'AutoCAD', desc: 'Rectangle par coin opposé.', ins: [P('corner1', 'Point3D'), P('corner2', 'Point3D')], outs: [P('entity', 'CadEntity')] },
  // MODIFICATION
  { id: 'mod.move', code: 'Entity.Move', name: 'Déplacer', cat: 'modification', engine: 'AutoCAD', desc: 'Translation vectorielle (transaction).', ins: [P('entities', 'CadEntityCollection'), P('dx', 'Float', 100), P('dy', 'Float', 0)], outs: [P('entities', 'CadEntityCollection')] },
  { id: 'mod.changeLayer', code: 'Entity.ChangeLayer', name: 'Changer de calque', cat: 'modification', engine: 'AutoCAD', desc: 'Affecte un nouveau calque aux entités.', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'CadEntityCollection')], params: [par('layer', 'Nouveau calque', 'select', 'STRUCTURE', ['STRUCTURE', 'ARCHI', 'PLOMBERIE', 'ELECTRICITE', 'PT-STRUCT', '0'])] },
  { id: 'mod.rotate', code: 'Entity.Rotate', name: 'Pivoter', cat: 'modification', engine: 'AutoCAD', desc: 'Rotation autour d’un point de base.', ins: [P('entities', 'CadEntityCollection'), P('angle', 'Float', 15)], outs: [P('entities', 'CadEntityCollection')] },
  { id: 'mod.scale', code: 'Entity.Scale', name: 'Mettre à l’échelle', cat: 'modification', engine: 'AutoCAD', desc: 'Facteur d’échelle uniforme.', ins: [P('entities', 'CadEntityCollection'), P('factor', 'Float', 1.5)], outs: [P('entities', 'CadEntityCollection')] },
  { id: 'mod.erase', code: 'Entity.Erase', name: 'Supprimer', cat: 'modification', engine: 'AutoCAD', desc: '⚠ Opération destructive — confirmation explicite requise.', ins: [P('entities', 'CadEntityCollection')], outs: [P('status', 'String')], destructive: true },
  { id: 'mod.copy', code: 'Entity.Copy', name: 'Copier', cat: 'modification', engine: 'AutoCAD', desc: 'Duplique les entités translatées (ajoutez la brique [Ré] Réseau pour copies multiples).', ins: [P('entities', 'CadEntityCollection'), P('dx', 'Float', 0), P('dy', 'Float', 200)], outs: [P('entities', 'CadEntityCollection')] },
  { id: 'mod.mirror', code: 'Entity.Mirror', name: 'Miroir (MIRROR)', cat: 'modification', engine: 'AutoCAD', desc: 'Symétrie par rapport à un axe (ajoutez [Pb] Point de base et [Ef] Effacer source).', ins: [P('entities', 'CadEntityCollection'), P('mirrorX', 'Float', 300), P('mirrorY', 'Float', 200)], outs: [P('entities', 'CadEntityCollection')], params: [par('axis', 'Axe', 'select', 'Vertical (X)', ['Vertical (X)', 'Horizontal (Y)'])] },
  // LAYER
  { id: 'layer.list', code: 'Layer.GetLayers', name: 'Lister les calques', cat: 'layer', engine: 'AutoCAD', desc: 'Tous les calques du document + états.', ins: [P('document', 'CadDocument')], outs: [P('layers', 'List')] },
  { id: 'layer.create', code: 'Layer.Create', name: 'Créer un calque', cat: 'layer', engine: 'AutoCAD', desc: 'Crée un calque avec couleur/linetype.', ins: [P('name', 'String', 'KJL-NOUVEAU')], outs: [P('layer', 'CadLayer')] },
  { id: 'layer.current', code: 'Layer.SetCurrent', name: 'Calque courant', cat: 'layer', engine: 'AutoCAD', desc: 'Définit le calque courant CLAYER.', ins: [P('layer', 'CadLayer', 'STRUCTURE')], outs: [P('status', 'String')] },
  { id: 'layer.audit', code: 'Layer.AuditStandards', name: 'Auditer les standards', cat: 'layer', engine: 'AutoCAD', desc: 'Compare aux profils de standards configurables.', ins: [P('document', 'CadDocument')], outs: [P('issues', 'List')] },
  { id: 'layer.groupBy', code: 'Layer.GroupEntitiesByLayer', name: 'Grouper par calque', cat: 'layer', engine: 'AutoCAD', desc: 'Dictionnaire calque → entités.', ins: [P('entities', 'CadEntityCollection')], outs: [P('groups', 'Dictionary')] },
  // BLOCK
  { id: 'block.list', code: 'Block.ListBlocks', name: 'Lister les blocs', cat: 'block', engine: 'AutoCAD', desc: 'Définitions de blocs du document.', ins: [P('document', 'CadDocument')], outs: [P('blocks', 'List')] },
  { id: 'block.count', code: 'Block.CountByName', name: 'Compter un bloc', cat: 'block', engine: 'AutoCAD', desc: 'Nombre d’INSERT d’un nom donné.', ins: [P('entities', 'CadEntityCollection')], outs: [P('count', 'Integer')], params: [par('blockName', 'Nom du bloc', 'select', 'PT-A1', ['PT-A1', 'PT-B2', 'COL-300', 'BEAM-01', 'GRID-BUBBLE', 'OLD-SYM'])] },
  { id: 'block.groupBy', code: 'Block.GroupByName', name: 'Grouper par bloc', cat: 'block', engine: 'AutoCAD', desc: 'Comptage par nom de bloc.', ins: [P('entities', 'CadEntityCollection')], outs: [P('groups', 'Dictionary')] },
  { id: 'block.attributes', code: 'Block.ExtractAttributes', name: 'Extraire les attributs', cat: 'block', engine: 'AutoCAD', desc: 'Table MARK / TYPE / NIVEAU de chaque INSERT.', ins: [P('entities', 'CadEntityCollection')], outs: [P('table', 'DataTable')] },
  { id: 'block.unused', code: 'Block.FindUnused', name: 'Blocs inutilisés', cat: 'block', engine: 'AutoCAD', desc: 'Définitions sans référence dans le dessin.', ins: [P('document', 'CadDocument')], outs: [P('blocks', 'List')] },
  { id: 'block.replace', code: 'Block.Replace', name: 'Remplacer un bloc', cat: 'block', engine: 'AutoCAD', desc: '⚠ Remplacement en masse — confirmation requise.', ins: [P('entities', 'CadEntityCollection'), P('newBlock', 'CadBlock', 'PT-A2')], outs: [P('count', 'Integer')], destructive: true },
  // ANNOTATION
  { id: 'anno.findReplace', code: 'Annotation.FindReplace', name: 'Rechercher / remplacer', cat: 'annotation', engine: 'AutoCAD', desc: 'Texte dans TEXT, MTEXT et attributs.', ins: [P('entities', 'CadEntityCollection'), P('find', 'String', 'PT-'), P('replace', 'String', 'PT-NEW-')], outs: [P('count', 'Integer')] },
  { id: 'anno.numbering', code: 'Annotation.Renumber', name: 'Renumbering', cat: 'annotation', engine: 'AutoCAD', desc: 'Renumérote une série d’annotations.', ins: [P('entities', 'CadEntityCollection'), P('prefix', 'String', 'PT-')], outs: [P('table', 'DataTable')] },
  { id: 'anno.audit', code: 'Annotation.Audit', name: 'Audit annotations', cat: 'annotation', engine: 'AutoCAD', desc: 'Hauteurs de texte, styles, échelles incohérents.', ins: [P('entities', 'CadEntityCollection')], outs: [P('issues', 'List')] },
  // CORE
  { id: 'core.count', code: 'List.Count', name: 'Compter la liste', cat: 'core', engine: 'Core', desc: 'Nombre d’éléments d’une liste / sélection.', ins: [P('list', 'List')], outs: [P('count', 'Integer')] },
  { id: 'core.sum', code: 'List.Sum', name: 'Somme', cat: 'core', engine: 'Core', desc: 'Somme numérique d’une liste.', ins: [P('list', 'List')], outs: [P('sum', 'Float')] },
  { id: 'core.sort', code: 'List.SortBy', name: 'Trier', cat: 'core', engine: 'Core', desc: 'Tri par propriété (X, longueur, handle…).', ins: [P('list', 'List')], outs: [P('sorted', 'List')], params: [par('by', 'Trier par', 'select', 'X', ['X', 'Length', 'Area', 'Handle'])] },
  { id: 'core.math', code: 'Math.Operation', name: 'Opération mathématique', cat: 'core', engine: 'Core', desc: '+ − × ÷, min/max, arrondi.', ins: [P('a', 'Float', 12), P('b', 'Float', 3)], outs: [P('result', 'Float')], params: [par('op', 'Opération', 'select', '+', ['+', '−', '×', '÷', 'min', 'max'])] },
  { id: 'core.if', code: 'Logic.If', name: 'Si / Sinon', cat: 'core', engine: 'Core', desc: 'Conditionnel sur Booléen.', ins: [P('condition', 'Boolean', true), P('ifTrue', 'Any'), P('ifFalse', 'Any')], outs: [P('result', 'Any')] },
  { id: 'core.watch', code: 'Data.Watch', name: 'Regarder (Watch)', cat: 'core', engine: 'Core', desc: 'Affiche la valeur dans le nœud et la console — le classique de Dynamo.', ins: [P('value', 'Any')], outs: [P('value', 'Any')] },
  { id: 'core.string', code: 'String.Format', name: 'Formater du texte', cat: 'core', engine: 'Core', desc: 'Concaténation et formatage.', ins: [P('text', 'String', 'Sélection : '), P('value', 'Any')], outs: [P('result', 'String')] },
  // PYTHON
  { id: 'py.script', code: 'Python.Script', name: 'Script Python personnalisé', cat: 'python', engine: 'Python', desc: 'Éditeur intégré, worker isolé (timeout, imports contrôlés), IO typés et validés.', ins: [P('entities', 'CadEntityCollection')], outs: [P('result', 'Any')], params: [par('code', 'Code Python', 'textarea', "result = [e for e in entities if e['layer'] == 'STRUCTURE']\n# worker isolé · timeout 10 s · stdlib uniquement")] },
  { id: 'py.filter', code: 'Python.FilterByLayer', name: 'Filtrer (Python)', cat: 'python', engine: 'Python', desc: 'List comprehension Python sur la sélection.', ins: [P('entities', 'CadEntityCollection')], outs: [P('filtered', 'List')], params: [par('expr', 'Condition', 'select', "layer == 'STRUCTURE'", ["layer == 'STRUCTURE'", "length > 100", "x > 250", "type == 'INSERT'", "z > 0"])] },
  { id: 'py.stats', code: 'Python.Statistics', name: 'Statistiques (Python)', cat: 'python', engine: 'Python', desc: 'Moyenne, médiane, min/max via Python/NumPy.', ins: [P('values', 'List')], outs: [P('stats', 'Dictionary')] },
  { id: 'py.json', code: 'Python.ToJSON', name: 'Convertir en JSON', cat: 'python', engine: 'Python', desc: 'Sérialisation DTO → JSON (.kjlflow compatible).', ins: [P('value', 'Any')], outs: [P('json', 'JSON')] },
  // C#
  { id: 'cs.nativeSelection', code: 'CSharp.NativeSelection', name: 'Sélection native C#', cat: 'csharp', engine: 'C#', desc: 'ICadSelectionService — transaction AutoCAD native, thread principal document.', ins: [P('document', 'CadDocument')], outs: [P('selection', 'SelectionSet')], params: [par('layer', 'Calque', 'select', 'PT-STRUCT', ['PT-STRUCT', 'STRUCTURE', 'ARCHI'])] },
  { id: 'cs.transaction', code: 'CSharp.TransactionService', name: 'Écriture transactionnelle', cat: 'csharp', engine: 'C#', desc: 'ICadTransactionService — commit/rollback explicites.', ins: [P('entities', 'CadEntityCollection')], outs: [P('status', 'String')] },
  { id: 'cs.validate', code: 'CSharp.ValidateDrawing', name: 'Valider le dessin (C#)', cat: 'csharp', engine: 'C#', desc: 'Validation native rapide des références et géométries.', ins: [P('document', 'CadDocument')], outs: [P('issues', 'List')] },
  { id: 'cs.bridgeHealth', code: 'Bridge.HealthCheck', name: 'Santé du Bridge C#', cat: 'csharp', engine: 'C#', desc: 'Interroge GET /health sur KJLAutomationStudioBridge (127.0.0.1:5280) : appId unique, version, série AutoCAD et état.', ins: [], outs: [P('status', 'Dictionary'), P('ok', 'Boolean')] },
  { id: 'cs.bridgeSelfTest', code: 'Bridge.SelfTest', name: 'Auto-test Bridge (C#)', cat: 'csharp', engine: 'C#', desc: 'Exécute KJLASTUDIO_SELFTEST (LockDocument + Transaction ForRead + Handle + roundtrip JSON).', ins: [], outs: [P('report', 'Dictionary'), P('passed', 'Boolean')] },
  { id: 'cs.bridgeCommand', code: 'Bridge.SendCommand', name: 'Commande AutoCAD (Bridge)', cat: 'csharp', engine: 'C#', desc: 'Envoie une commande native via POST /api/v1/command/execute (SendStringToExecute sur le thread principal).', ins: [P('document', 'CadDocument'), P('command', 'String', 'KJLASTUDIO_STATUS')], outs: [P('status', 'String')] },
  { id: 'cs.bridgeVerify', code: 'Bridge.VerifySuite', name: 'Vérifier Bridge (12 tests)', cat: 'csharp', engine: 'C#', desc: 'Exécute les 12 vraies sondes HTTP anti-mock sur 127.0.0.1 (nonce, selftest, pipeline, 400/401/404, concurrence).', ins: [], outs: [P('report', 'Dictionary'), P('ok', 'Boolean')] },
  // PIPELINES & FONCTIONS AUXILIAIRES AUTOCAD
  { id: 'pipe.chain', code: 'Pipeline.Chain', name: 'Pipeline AutoCAD', cat: 'pipeline', engine: 'AutoCAD', desc: 'Enchaîne vos briques/sous-tâches dans l’ordre. En mode Live, exécute un seul POST /api/v1/pipeline/execute atomique.', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('trace', 'DataTable'), P('ok', 'Boolean')], params: [par('name', 'Nom du pipeline', 'text', 'Pipeline-CAO'), par('atomic', 'Transaction atomique', 'bool', true), par('stopOnError', 'Arrêter sur erreur', 'bool', true), par('rollbackOnError', 'Rollback sur erreur', 'bool', true)] },
  { id: 'pipe.transaction', code: 'Pipeline.Transaction', name: 'Bloc Transactionnel', cat: 'pipeline', engine: 'C#', desc: 'Encapsule ses briques dans LockDocument + Transaction unique (UNDO _BE/_E, rollback garanti si erreur).', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('status', 'String')], params: [par('name', 'Nom transaction', 'text', 'TX-KJL'), par('rollbackOnError', 'Rollback sur erreur', 'bool', true)] },
  { id: 'pipe.branch', code: 'Pipeline.Branch', name: 'Aiguillage (Match / Reste)', cat: 'pipeline', engine: 'Core', desc: 'Sépare un SelectionSet en deux branches : entités conformes et entités rejetées (type FilterByBoolMask).', ins: [P('entities', 'CadEntityCollection')], outs: [P('matched', 'SelectionSet'), P('rejected', 'SelectionSet')], params: [par('field', 'Champ', 'select', 'layer', ['layer', 'type', 'block', 'mark']), par('op', 'Condition', 'select', 'equals', ['equals', 'startsWith', 'contains', 'notEmpty']), par('value', 'Valeur', 'text', 'STRUCTURE')] },
  { id: 'pipe.merge', code: 'Pipeline.Merge', name: 'Fusionner sélections', cat: 'pipeline', engine: 'Core', desc: 'Combine deux sélections par Handle : Union (Ajouter), Intersection ou Différence (Retirer).', ins: [P('a', 'CadEntityCollection'), P('b', 'CadEntityCollection')], outs: [P('selection', 'SelectionSet')], params: [par('mode', 'Opération', 'select', 'Union', ['Union', 'Intersection', 'Différence (A−B)'])] },
  { id: 'pipe.guard', code: 'Pipeline.Guard', name: 'Garde / Validation', cat: 'pipeline', engine: 'Core', desc: 'Bloque ou avertit le pipeline si le nombre d’entités est hors bornes [min, max].', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('valid', 'Boolean')], params: [par('min', 'Min', 'number', 1), par('max', 'Max (0=∞)', 'number', 0), par('onFail', 'Si échec', 'select', 'Bloquer', ['Bloquer', 'Avertir'])] },
  { id: 'pipe.confirm', code: 'Pipeline.Confirm', name: 'Pause / Confirmation', cat: 'pipeline', engine: 'Core', desc: 'Met le workflow en attente (WaitingForUser) : l’utilisateur doit confirmer avant une opération destructive. En dry-run, auto-validée (désactivable). Un refus arrête le workflow à cet endroit.', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('confirmed', 'Boolean')], params: [par('message', 'Message de confirmation', 'text', 'Confirmer l’étape critique ?'), par('autoApproveDryRun', 'Auto-valider en dry-run', 'bool', true)] },
  { id: 'pipe.foreach', code: 'Pipeline.ForEachLayer', name: 'Boucle par calque', cat: 'pipeline', engine: 'Core', desc: 'Exécute les briques attachées séparément sur chaque calque et produit un tableau de synthèse.', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('summary', 'DataTable')] },
  { id: 'aux.osnap', code: 'Aux.Osnap', name: 'Accrobj / Grille (OSNAP)', cat: 'pipeline', engine: 'Core', desc: 'Fonction auxiliaire : aimante les coordonnées sur un pas de grille (SNAP/OSNAP).', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet')], params: [par('grid', 'Pas (mm)', 'number', 10), par('snapZ', 'Aimanter Z', 'bool', false)] },
  { id: 'aux.ucs', code: 'Aux.UcsTransform', name: 'Conversion SCU (UCS)', cat: 'pipeline', engine: 'Core', desc: 'Fonction auxiliaire : transforme les coordonnées entre SCG (WCS) et SCU local (UCS).', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet')], params: [par('dir', 'Sens', 'select', 'WCS→UCS', ['WCS→UCS', 'UCS→WCS']), par('ox', 'Origine X', 'number', 0), par('oy', 'Origine Y', 'number', 0), par('angle', 'Angle Z (°)', 'number', 0)] },
  { id: 'aux.units', code: 'Aux.UnitConvert', name: 'Unités (-DWGUNITS)', cat: 'pipeline', engine: 'Core', desc: 'Fonction auxiliaire : convertit longueurs et surfaces (mm, cm, m, in, ft).', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet')], params: [par('from', 'De', 'select', 'mm', ['mm', 'cm', 'm', 'in', 'ft']), par('to', 'Vers', 'select', 'm', ['mm', 'cm', 'm', 'in', 'ft'])] },
  { id: 'aux.overkill', code: 'Aux.Overkill', name: 'Dédupliquer (OVERKILL)', cat: 'pipeline', engine: 'AutoCAD', desc: 'Fonction auxiliaire : élimine les entités superposées selon une tolérance.', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet'), P('removed', 'Integer')], params: [par('tolerance', 'Tolérance', 'number', 0.01), par('ignoreLayer', 'Ignorer calque', 'bool', false)] },
  { id: 'aux.flatten', code: 'Aux.Flatten', name: 'Aplatir 2D (FLATTEN)', cat: 'pipeline', engine: 'AutoCAD', desc: 'Fonction auxiliaire : projette toutes les entités à Z=0 (ou élévation cible).', ins: [P('entities', 'CadEntityCollection')], outs: [P('entities', 'SelectionSet')], params: [par('targetZ', 'Z cible', 'number', 0)] },
  // EXCEL
  { id: 'xl.export', code: 'Excel.ExportEntities', name: 'Exporter vers Excel', cat: 'excel', engine: 'Excel', desc: 'Génère un classeur XLSX (OpenPyXL) — jamais d’écrasement silencieux.', ins: [P('entities', 'CadEntityCollection'), P('path', 'FilePath', 'C:\\Rapports\\inventaire.xlsx')], outs: [P('workbook', 'ExcelWorkbook'), P('rows', 'Integer')] },
  { id: 'xl.table', code: 'Excel.CreateTable', name: 'Créer un tableau', cat: 'excel', engine: 'Excel', desc: 'DataTable structurée prête pour XL / CSV / JSON.', ins: [P('entities', 'CadEntityCollection')], outs: [P('table', 'DataTable')] },
  { id: 'xl.readCell', code: 'Excel.ReadCell', name: 'Lire une cellule', cat: 'excel', engine: 'Excel', desc: 'Lecture cellule / plage nommée.', ins: [P('cell', 'String', 'B4')], outs: [P('value', 'Any')] },
  { id: 'xl.merge', code: 'Excel.MergeReport', name: 'Rapport consolidé', cat: 'excel', engine: 'Excel', desc: 'Fusionne plusieurs tableaux pour un rapport.', ins: [P('tables', 'List')], outs: [P('workbook', 'ExcelWorkbook')] },
  // QAQC
  { id: 'qa.audit', code: 'QAQC.AuditDrawing', name: 'Audit QA/QC complet', cat: 'qaqc', engine: 'AutoCAD', desc: 'Règles configurables : calque interdit, attribut manquant, géométrie nulle, hors limites…', ins: [P('entities', 'CadEntityCollection')], outs: [P('issues', 'List'), P('score', 'Integer')] },
  { id: 'qa.duplicates', code: 'Cleanup.FindDuplicates', name: 'Doublons géométriques', cat: 'qaqc', engine: 'AutoCAD', desc: 'Entités superposées / dupliquées.', ins: [P('entities', 'CadEntityCollection')], outs: [P('issues', 'List')] },
  { id: 'qa.purgeReport', code: 'Cleanup.Report', name: 'Rapport de nettoyage', cat: 'qaqc', engine: 'AutoCAD', desc: 'Purge, couches/blocs inutilisés, zéro-longueur — destructif confirmé séparément.', ins: [P('document', 'CadDocument')], outs: [P('report', 'Dictionary')] },
  // FILE / BATCH
  { id: 'file.batch', code: 'Batch.ProcessDWGs', name: 'Traitement batch DWG', cat: 'file', engine: 'AutoCAD', desc: 'Folder → filtre → workflow séquentiel isolé par document, reprise sur échec.', ins: [P('folder', 'FilePath', 'C:\\Plans\\R+2')], outs: [P('report', 'DataTable')] },
  { id: 'file.exportPdf', code: 'File.ExportPDF', name: 'Exporter en PDF', cat: 'file', engine: 'AutoCAD', desc: 'Export des layouts en PDF.', ins: [P('document', 'CadDocument')], outs: [P('path', 'FilePath')] },
  { id: 'file.exportDxf', code: 'File.ExportDXF', name: 'Exporter en DXF', cat: 'file', engine: 'AutoCAD', desc: 'DXF via ezdxf / plugin natif.', ins: [P('document', 'CadDocument')], outs: [P('path', 'FilePath')] },
  { id: 'file.quantity', code: 'BIM.QuantityTakeoff', name: 'Métré / Quantités', cat: 'qaqc', engine: 'AutoCAD', desc: 'Comptages blocs, linéiques, surfaces par calque — prêt pour Excel.', ins: [P('entities', 'CadEntityCollection')], outs: [P('quantities', 'DataTable')] },
];
export const nodeDef = (id: string) => NODE_CATALOG.find(n => n.id === id)!;

/* ---------- MOCK DWG ---------- */
export interface CadEnt { handle: string; type: string; layer: string; block?: string; text?: string; x: number; y: number; z: number; length: number; area: number; color: string; lt: string; mark?: string; rot: number; hText?: number }
export interface LayerRow { name: string; color: string; on: boolean; locked: boolean; frozen: boolean; count: number }

export const DOCUMENT = {
  name: 'PLAN_ETAGE_R+2.dwg', path: 'C:\\KJL\\Projets\\Tour Horizon\\PLAN_ETAGE_R+2.dwg',
  units: 'Millimètres (mm)', layout: 'Model', version: 'AutoCAD 2026', extentsMin: { x: 0, y: 0, z: 0 }, extentsMax: { x: 600, y: 400, z: 18 },
  handles: '248 entités · 6 layouts · XREF structure lié',
};

function buildEntities(): CadEnt[] {
  const out: CadEnt[] = [];
  let n = 0x2A00;
  const h = () => (n += 7).toString(16).toUpperCase();
  const blocks = ['PT-A1', 'PT-A1', 'PT-B2', 'COL-300', 'BEAM-01'];
  for (let i = 0; i < 16; i++) {
    const b = blocks[i % blocks.length];
    out.push({ handle: h(), type: 'INSERT', layer: i > 12 ? 'PT-STRUCT' : 'STRUCTURE', block: b, x: 60 + (i % 4) * 140 + (i * 13) % 40, y: 70 + Math.floor(i / 4) * 95, z: i % 3 === 0 ? 3.2 : 0, length: 0, area: 0, color: '#fb923c', lt: 'Continuous', mark: `PT-${101 + i}`, rot: (i * 15) % 90 });
  }
  for (let i = 0; i < 10; i++) out.push({ handle: h(), type: 'LINE', layer: i < 7 ? 'ARCHI' : 'STRUCTURE', x: 40 + i * 52, y: 50 + (i % 3) * 130, z: 0, length: 120 + (i * 37) % 220, area: 0, color: '#94a3b8', lt: 'Continuous', rot: 0 });
  for (let i = 0; i < 6; i++) out.push({ handle: h(), type: 'TEXT', layer: 'ARCHI', text: i === 4 ? '' : `LOCAL ${i + 1}`, x: 90 + i * 85, y: 120 + (i % 2) * 160, z: 0, length: 0, area: 0, color: '#fde047', lt: 'Continuous', hText: i === 5 ? 8 : 25, rot: 0 });
  for (let i = 0; i < 5; i++) out.push({ handle: h(), type: 'LWPOLYLINE', layer: i === 4 ? '0' : 'ELECTRICITE', x: 120 + i * 95, y: 90 + (i % 2) * 170, z: 0, length: 320 + i * 40, area: 4500 + i * 900, color: '#a3e635', lt: 'Continuous', mark: i === 4 ? undefined : `ZONE-${i + 1}`, rot: 0 });
  for (let i = 0; i < 4; i++) out.push({ handle: h(), type: 'CIRCLE', layer: 'PLOMBERIE', x: 150 + i * 120, y: 200 + (i % 2) * 90, z: 0, length: 0, area: Math.PI * 60 * 60, color: '#38bdf8', lt: 'Continuous', rot: 0 });
  out.push({ handle: h(), type: 'LINE', layer: 'DEFPOINTS', x: 590, y: 390, z: 0, length: 0, area: 0, color: '#f87171', lt: 'Continuous', rot: 0 });
  out.push({ handle: '2A1F', type: 'INSERT', layer: 'STRUCTURE', block: 'GRID-BUBBLE', x: 30, y: 30, z: 0, length: 0, area: 0, color: '#f472b6', lt: 'Continuous', mark: 'AXE-A', rot: 0 });
  out.push({ handle: h(), type: 'DIMENSION', layer: 'ARCHI', text: '4200', x: 60, y: 370, z: 0, length: 4200, area: 0, color: '#fde047', lt: 'Continuous', rot: 0 });
  return out;
}
export const INITIAL_ENTITIES: CadEnt[] = buildEntities();

export const INITIAL_LAYERS: LayerRow[] = [
  { name: 'STRUCTURE', color: '#fb923c', on: true, locked: false, frozen: false, count: 9 },
  { name: 'PT-STRUCT', color: '#f472b6', on: true, locked: false, frozen: false, count: 3 },
  { name: 'ARCHI', color: '#e2e8f0', on: true, locked: false, frozen: false, count: 14 },
  { name: 'PLOMBERIE', color: '#38bdf8', on: true, locked: false, frozen: false, count: 4 },
  { name: 'ELECTRICITE', color: '#a3e635', on: true, locked: true, frozen: false, count: 4 },
  { name: '0', color: '#94a3b8', on: true, locked: false, frozen: false, count: 1 },
  { name: 'DEFPOINTS', color: '#f87171', on: false, locked: false, frozen: true, count: 1 },
  { name: 'XREF-STRUCT', color: '#64748b', on: true, locked: true, frozen: false, count: 0 },
];

export const BLOCK_ROWS = [
  { name: 'PT-A1', count: 7, attrs: 'MARK, TYPE, NIVEAU', dyn: true, unused: false },
  { name: 'PT-B2', count: 3, attrs: 'MARK, TYPE', dyn: false, unused: false },
  { name: 'COL-300', count: 4, attrs: 'MARK, SECTION', dyn: true, unused: false },
  { name: 'BEAM-01', count: 3, attrs: 'MARK', dyn: false, unused: false },
  { name: 'GRID-BUBBLE', count: 1, attrs: 'AXE', dyn: false, unused: false },
  { name: 'OLD-SYM-2019', count: 0, attrs: '—', dyn: false, unused: true },
];

export const selSummary = (ents: CadEnt[]) => `${ents.length} entité${ents.length > 1 ? 's' : ''}`;
export const fmtVal = (v: unknown): string => {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v.length > 64 ? v.slice(0, 64) + '…' : v;
  if (Array.isArray(v)) {
    if (v.length && typeof v[0] === 'object' && v[0] && 'handle' in (v[0] as object)) return `SelectionSet · ${(v as CadEnt[]).length} entités [${(v as CadEnt[]).slice(0, 3).map(e => e.handle).join(', ')}…]`;
    return `[${v.slice(0, 3).map(fmtVal).join(', ')}${v.length > 3 ? ` … +${v.length - 3}` : ''}]`;
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.entities)) return `SelectionSet · ${(o.entities as CadEnt[]).length} entités`;
    if (Array.isArray(o.rows)) return `DataTable · ${(o.rows as unknown[]).length} lignes`;
    if ('name' in o && 'path' in o) return `${o.name}`;
    if ('x' in o && 'y' in o) return `(${Number(o.x).toFixed(1)}, ${Number(o.y).toFixed(1)}, ${Number(o.z ?? 0).toFixed(1)})`;
    return JSON.stringify(v).slice(0, 72);
  }
  return String(v);
};

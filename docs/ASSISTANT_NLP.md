# Assistant NLP — du texte au workflow (`Ctrl + K`)

L'assistant transforme une phrase en français ou en anglais en un **workflow réel** : nœuds du catalogue, briques d'options AutoCAD, câblage typé et pauses de sécurité. Il est inspiré du moteur NLP du dépôt [KJL_CAD_WORKFOLOW_ULTIMATE_2027](https://github.com/kaisj/KJL_CAD_WORKFOLOW_ULTIMATE_2027), réécrit pour le catalogue de ce studio.

## Utilisation

1. `Ctrl + K` (ou bouton **Assistant** dans la barre du haut).
2. Écrivez ou cliquez un exemple. L'aperçu se met à jour **en direct** : intention, confiance, entités extraites, étapes, briques, avertissements.
3. **Ajouter au canvas** (sous le workflow existant) ou **Remplacer le canvas** (annulable avec `Ctrl+Z`). `Ctrl + Entrée` insère directement.
4. Exécutez comme n'importe quel workflow : Dry-run par défaut, Bridge Réel (Live) si le bridge est détecté.

Les accents sont facultatifs. Les noms de calques et de blocs gardent leur casse.

## Ce qu'il comprend

| Famille | Exemples |
|---|---|
| Sélection | « les blocs PT- », « le calque STRUCTURE », « les polylignes », « X entre 100 et 500 », « Z positif », « MARK contient PT » |
| Sorties | « compter », « longueur totale », « surface », « exporter vers Excel / CSV », « surligner », « zoomer » |
| Modification | « copier 4 fois de 100 vers la droite », « déplacer de 250 vers le haut », « pivoter de 90° », « échelle 2 », « miroir », « changer vers le calque X » |
| Destructif | « supprimer », « remplacer les blocs OLD- par PT-A2 », « purger », « aplatir en 2D » |
| Qualité | « auditer », « corriger les anomalies », « nettoyer », « doublons » (tolérance configurable) |
| Données | « métré en mètres », « grouper par calque », « renuméroter avec le préfixe K- à partir de 10 », « statistiques python » |
| Géométrie | « distance entre (0,0) et (3,4) », « angle », « calepiner tous les 5 m entre (0,0) et (23,0) » |
| Création | « créer un cercle de rayon 120 en (250,180) sur le calque AXES » (cercle, ligne, rectangle, texte, bloc) |
| Document | « lister les calques », « blocs inutilisés », « exporter en PDF / DXF », « santé du bridge », « auto-test » |

## Sécurité

- Une **pause de confirmation** (`Pipeline.Confirm`) est insérée avant chaque action destructive : suppression, remplacement de blocs, purge / aplatissement, corrections automatiques. Case à décocher dans l'assistant.
- À l'exécution : en **dry-run**, la pause est auto-validée (sans aucune écriture) ; en **mode écriture**, une confirmation est demandée. **Annuler arrête le workflow à cet endroit** et marque les étapes suivantes « ignorées ».
- Les modifications reçoivent automatiquement les briques `[V]` (ignorer calques verrouillés/gelés) et `[Tx]` (transaction atomique avec rollback). Les exports reçoivent `[Sv]` (ne jamais écraser un fichier).

## Mémoire et évaluation

- **Mémoriser** : associe une phrase-clé à un workflow exact. Une règle a priorité sur le moteur. Stockage dans le navigateur (`localStorage`), 50 règles maximum, validées avant usage (une règle devenue invalide est ignorée).
- **👍 / 👎** : retours conservés localement (200 maximum).
- **Évaluation** : rejoue 20 demandes types et contrôle nœuds attendus, paramètres extraits et câblage. C'est un test de **non-régression**, pas une mesure de précision sur des phrases inconnues.

## Autres apports du même dépôt

- **Types d'entités AutoCAD** (`src/cadEntities.ts`) : 26 familles, alias FR/EN, noms DXF réels. Le nœud *Par type d'entité* propose désormais tous les types DXF.
- **Palette ACI 255 couleurs** (`src/utils/cadColors.ts`) et sélecteur dans les briques `[Co]` (ByLayer / ByBlock inclus). Valeurs exactes pour 1-9 et 250-255 ; teintes intermédiaires calculées (approximation fidèle, pas la table officielle).
- **Nœuds** `Pipeline.Confirm` et `Geometry.DivideSegment` ; l'export Excel accepte aussi un rapport d'anomalies ou une liste de points.
- **4 modèles** : Export XYZ → Excel, Substitution de blocs (pause), Audit + correction confirmée, Calepinage.
- **Surveillance du bridge** : en mode Live, sonde en lecture seule (`GET /health`, `GET /api/v1/document/active`) toutes les 5 s. Le badge affiche le DWG actif ; suspendue dans le studio Bridge.

## Limites connues

- Moteur à **mots-clés déterministe**, pas un modèle de langage : une formulation inattendue donne une confiance faible et un avertissement, jamais une action cachée.
- Noms de calques : en minuscules inconnus ou avec espaces, mettez-les en MAJUSCULES ou utilisez un nom sans espace.
- « métré » (relevé de quantités) et « mètres » (unité) ne se distinguent bien qu'avec les accents.
- Le **pas** de calepinage est interprété dans l'**unité du dessin** (aucune conversion m ↔ mm) ; seuls les **segments** sont divisés, car le bridge n'expose pas encore les sommets des polylignes.
- Le nœud d'audit QA/QC analyse **tout le dessin**, pas uniquement la sélection.
- Les workflows générés sont testés sur le DWG de démonstration. Leur exécution sur un vrai DWG exige Windows + AutoCAD + le bridge (non testable ici).

## Non repris du dépôt (volontairement)

- **Serveur Express + Gemini** : ce studio est livré en `dist/index.html` statique ; une clé d'API dans le navigateur serait une faille. Un enrichissement par modèle de langage serait possible côté Flask, en local.
- **Plan de plugin C#** : le bridge actuel est fonctionnel et validé ; il n'a pas été modifié.

## Fichiers

`src/nlp/nlpEngine.ts` (moteur) · `src/nlp/nlpMemory.ts` (mémoire) · `src/components/NlpAssistant.tsx` (interface) · `src/cadEntities.ts` · `src/utils/cadColors.ts` · `src/components/AciColorField.tsx` · `tests/test_nlp_assistant.mjs`.

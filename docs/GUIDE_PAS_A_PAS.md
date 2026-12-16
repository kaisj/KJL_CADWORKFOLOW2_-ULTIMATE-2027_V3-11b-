# Guide pas à pas — KJL AutoCAD Automation Studio

Ce guide vous accompagne de la première ouverture de l'application jusqu'à l'exécution d'un workflow sur un dessin AutoCAD.

---

## Étape 0 — Ce qu'il vous faut

| Élément | Obligatoire pour | Remarque |
|---|---|---|
| Node.js 20+ et npm | Lancer l'interface | `node -v` doit afficher v20 ou plus |
| Navigateur moderne (Edge, Chrome, Firefox) | Interface | |
| Windows 10 / 11 64 bits | Plugin, déploiement, mode Live | Non requis pour la simulation |
| AutoCAD 2015 → 2027 | Exécution réelle sur les dessins | Non requis pour la simulation |
| Python 3.12 + Flask | Mode Live | Installé localement dans `.venv` par `npm run dev` |
| .NET SDK 8 et 10 | Compiler le plugin | Voir [DEPLOIEMENT_BRIDGE.md](DEPLOIEMENT_BRIDGE.md) |

> Vous pouvez découvrir toute l'interface **sans AutoCAD**, en mode **Simulation**.

---

## Étape 1 — Lancer l'application (tout est automatique)

1. Ouvrez un terminal dans le dossier du projet.
2. Installez les dépendances (une seule fois) :
   ```bash
   npm install
   ```
3. Démarrez **backend + interface ensemble** :
   ```bash
   npm run dev
   ```
   L'orchestrateur :
   - détecte Python et **installe Flask automatiquement** s'il manque (première exécution) ;
   - démarre le backend `http://127.0.0.1:5000/api/bridge` et attend son ping de santé ;
   - démarre Vite sur `http://localhost:5173` et **ouvre le navigateur** ;
   - affiche un récapitulatif des services. `Ctrl+C` arrête tout proprement.

   Options : `npm run dev -- --no-open` (sans navigateur), `npm run dev:frontend` / `npm run dev:backend` (séparés),
   `--flask-port 5001` / `--vite-port 3000` en cas de port occupé.

Pour une version figée (un seul fichier HTML) :

```bash
npm run build
```

Le fichier `dist/index.html` s'ouvre directement dans le navigateur.

**Résultat attendu** : l'écran principal s'affiche avec la barre du haut (KJL, nom du workflow, Exécuter), le rail gauche (Workflow, Bridge C#, Sélection, Calques…), la bibliothèque de nœuds à gauche, le canvas au centre et l'inspecteur à droite (fermé par défaut, ouvert à la sélection d'un nœud).

---

## Étape 2 — Comprendre l'écran

| Zone | Rôle |
|---|---|
| **Barre supérieure** | Annuler / Rétablir, sauvegarder / importer un workflow, mode SIMULATION ou RÉEL, Debug, **Exécuter**, état du connecteur AutoCAD |
| **Barre de templates** | Charger un workflow d'exemple, auto-layout, zoom, aperçu DWG |
| **Rail gauche** | Basculer entre le canvas (Mode B) et les studios autonomes (Mode A), plus le **Bridge C#** |
| **Bibliothèque** | 88 nœuds classés par catégorie. Recherche, favoris, glisser-déposer |
| **Canvas** | Espace de travail. Molette = zoom, fond = déplacement |
| **Aperçu DWG** (bas-gauche du canvas) | Plan simulé ; les entités sélectionnées s'y surlignent |
| **Inspecteur** (droite) | Déployable : **fermé par défaut**, s'ouvre dès qu'un nœud est sélectionné, se replie par **Échap** ou **clic dans le vide**. Contient les onglets Briques, Paramètres et Ports & I/O. |
| **Panneau du bas** | Console, historique, résultats, statistiques |
| **Barre d'état** (tout en bas) | Bridge, Flask, version déployée, mode |

---

## Étape 3 — Faire votre premier workflow (5 minutes)

### 3.1 Charger un exemple

1. Dans la barre de templates, cliquez **Audit PT → Excel**.
2. Le canvas affiche 8 nœuds reliés par des fils colorés (la couleur indique le type de donnée).

### 3.2 Comprendre les ports

- **Pastille à gauche d'un nœud** = entrée. **Pastille à droite** = sortie.
- Survolez une pastille pour voir son nom et son type.
- Les couleurs correspondent au type : cyan = sélection, orange = entité, vert = texte, jaune = nombre, etc.

### 3.3 Modifier un paramètre

1. Cliquez sur le nœud **Sélection avancée** (`Selection.FilterBuilder`).
2. Dans l'inspecteur, changez par exemple **Bloc commence par** de `PT-` à `PT-A`.
3. Le nœud repasse en « prêt » : il faudra relancer l'exécution.

### 3.4 Ajouter un nœud

- **Méthode 1** : cliquez le bouton **+** à droite d'un nœud de la bibliothèque. Il apparaît au centre de la vue.
- **Méthode 2** : glissez le nœud depuis la bibliothèque et déposez-le sur le canvas.
- **Méthode 3** : double-cliquez sur un nœud de la bibliothèque.

### 3.5 Relier deux nœuds

1. Cliquez-glissez depuis la **pastille de sortie** d'un nœud.
2. Relâchez sur la **pastille d'entrée** d'un autre nœud.
3. Pour supprimer une connexion : sélectionnez le nœud cible, puis cliquez la croix à côté de la connexion dans l'inspecteur.

> Règle : un graphe ne peut pas former de boucle. Si c'est le cas, l'exécution s'arrête avec le message « Cycle détecté ».

### 3.6 Exécuter

| Action | Comment |
|---|---|
| Exécuter tout le graphe | Bouton **Exécuter** ou `Ctrl + Entrée` |
| Exécuter un seul nœud | Double-clic sur le nœud, ou bouton « Exécuter ce nœud » de l'inspecteur |
| Pas à pas (debug) | Bouton **Debug** (ralentit chaque étape) |
| Arrêter | Bouton **Arrêter** pendant l'exécution |

Les résultats apparaissent sur chaque nœud, dans la **console** (en bas), et les entités trouvées se surlignent dans l'aperçu DWG.

### 3.7 Sauvegarder et partager

- Le workflow est **sauvegardé automatiquement** dans le navigateur.
- **Exporter** (icône disquette) : crée un fichier `.kjlflow.json` partageable.
- **Importer** (icône flèche haut) : recharge un fichier `.kjlflow.json`.

### 3.8 Annuler et rétablir

- `Ctrl + Z` annule, `Ctrl + Y` rétablit.
- `Suppr` supprime le nœud sélectionné.

---

## Étape 4 — Les modes SIMULATION et RÉEL

Le bouton en haut indique le mode actif :

| Mode | Comportement |
|---|---|
| **SIMULATION** (amber, par défaut) | Aucune écriture dans le dessin. Les opérations destructives sont signalées mais jamais appliquées. |
| **MODE RÉEL** (rouge) | Les modifications sont transactionnelles. Une confirmation est demandée avant les opérations destructives. |

> Conseil : testez toujours en simulation avant de passer en réel.

---

## Étape 5 — Utiliser les studios (Mode A)

Chaque studio du rail gauche est un outil autonome. Il utilise les **mêmes services** que les nœuds du workflow.

| Studio | Usage concret |
|---|---|
| **Sélection** | Filtres AND/OR (calque, type, bloc, MARK, coordonnées). Compte en direct, surligne le plan. |
| **Calques** | Créer un calque, activer/désactiver, verrouiller, geler, auditer les standards. |
| **Blocs** | Inventaire des blocs, occurrences, blocs inutilisés, export CSV. |
| **Géométrie** | Points A/B, distance, angle, surface et périmètre d'un polygone. |
| **Python** | Éditeur de script avec modèles et test d'exécution. |
| **Excel** | Aperçu des feuilles (inventaire, métré, attributs), export CSV. |
| **QA/QC** | Contrôles qualité avec score ; correction automatique des règles supportées. |
| **Batch** | Traitement d'un dossier de DWG, avec rapport et reprise sur échec. |
| **Architecture** | Chaîne technique et feuille de route par phase. |

---

## Étape 6 — Le Bridge C# (Mode Live)

Ce studio gère le plugin AutoCAD : compilation, vérification, déploiement et test.

1. Cliquez **Bridge C#** (barre du haut ou rail gauche).
2. Vous voyez cinq onglets :

| Onglet | Contenu |
|---|---|
| **Matrice & Build** | Choix des versions AutoCAD (2015 → 2027), stratégie, compilation |
| **Gates QA** | Résultat des 10 contrôles bloquants, banc de test de pannes |
| **Code C# & Plugin** | Éditeur des fichiers du plugin, créateur de commande `[CommandMethod]` |
| **Bundle & Déploiement** | Destination, historique, rollback, commandes Windows |
| **Testeur HTTP** | Appels aux endpoints du bridge, suite Smoke 6/6 |

3. Pour un premier essai en simulation :
   - Onglet **Matrice & Build** → choisissez **Modernes .NET 8/10 (2025–2027)**.
   - Cliquez **Compiler & Vérifier**.
   - Onglet **Gates QA** → les 10 gates doivent être vertes.
   - Le bouton **Déployer** devient actif. En simulation, il ne copie rien sur votre disque.

4. Pour un déploiement réel sur Windows, suivez [INSTALLATION_PLUGIN.md](INSTALLATION_PLUGIN.md).

---

## Étape 7 — Connecter l'interface à AutoCAD

1. Déployez le plugin sur le PC Windows : `npm run deploy:plugin` (voir [INSTALLATION_PLUGIN.md](INSTALLATION_PLUGIN.md)).
2. `npm run dev` a déjà lancé Flask — rien d'autre à démarrer manuellement.
3. Dans l'interface : **Bridge C#** → **Live (127.0.0.1)** → **Scanner le poste** : l'application détecte les AutoCAD installés, les `acad.exe` actifs et les autres plugins (anti-conflit).
4. Onglet **Tests Réels & HTTP** → **Lancer les 12 tests réels** : tout vert = bridge opérationnel (identité unique `kjl-automation-studio-bridge` vérifiée, mocks rejetés).
5. Vérification terminal : `npm run plugin:verify-live`.
6. Les appels réels au plugin sont faits par le **Testeur HTTP**, le **pipeline de déploiement** et le bouton **Tester** du connecteur.

> **Mode Bridge Réel (Live)** : les nœuds AutoCAD (`Document.*`, `Selection.*`, `Layer.*`, `Block.*`, `Entity.*`, `QAQC.*`, `Bridge.*`, `Pipeline.Chain`, `Pipeline.Transaction`) appellent réellement `http://127.0.0.1:5280` (ou via le proxy Flask `:5000`) avec leurs **briques d'options AutoCAD** compilées en JSON et vérifient l'identité unique du plugin (`KJLAutomationStudioBridge` / `kjl-automation-studio-bridge`). Aucun repli silencieux sur un mock : si AutoCAD ne répond pas ou si un autre plugin répond sur le port, le nœud passe en erreur.
>
> **Briques & Pipelines** : chaque nœud dispose d'un onglet **Briques** (et d'un bouton `+ Brique` sur la carte) inspiré des options entre crochets d'AutoCAD (`[Es]` Espace, `[V]` Ignorer verrouillés, `[Re]` Retirer, `[Pb]` Point de base, `[Ré]` Réseau, `[Ok]` OVERKILL, `[Fl]` FLATTEN, `[Ac]` OSNAP, `[U]` SCU, `[Un]` Unités, `[Tx]` Transaction atomique, `[Gd]` Garde…). Glissez une brique depuis l'onglet **Briques** de la bibliothèque gauche sur un nœud, ou chargez le template **⚡ Pipeline & Briques**.

---

## Étape 8 — Votre première automatisation réelle

Objectif : compter les blocs `PT-` du plan ouvert dans AutoCAD.

Aujourd'hui, la façon fiable de le faire en réel est le **Testeur HTTP** :

1. Ouvrez votre DWG dans AutoCAD (2025, 2026 ou 2027) et vérifiez `KJLASTUDIO_STATUS`.
2. Interface → **Bridge C#** → mode **Live** → onglet **Testeur HTTP**.
3. Choisissez `GET /api/v1/blocks` puis **Envoyer** : vous obtenez la liste des blocs et leurs occurrences.
4. Pour un filtre, choisissez `POST /api/v1/selection/query` avec ce corps :
   ```json
   { "etype": "INSERT", "blockPrefix": "PT-", "limit": 500 }
   ```
5. Cliquez **Surligner dans le Workflow** : les entités trouvées s'affichent dans l'aperçu.

Le même comptage dans le canvas (`Sélection par nom de bloc` → `Compter la liste` → `Regarder`) fonctionne en simulation sur les données de démonstration. Son branchement sur le DWG réel est prévu.

---

## Étape 9 — Fin de session

- Votre workflow est sauvegardé dans le navigateur. Exportez-le en `.kjlflow.json` pour le garder.
- `Ctrl + C` dans le terminal de `npm run dev` arrête **à la fois** Vite et Flask.
- Dans AutoCAD, tapez `KJLASTUDIO_STOP` si vous voulez couper le serveur du plugin.

---

## Aide-mémoire des raccourcis

| Raccourci | Action |
|---|---|
| `Échap` | **Ferme tout** : menus déroulants, popovers, assistant NLP, éditeur de pipeline, lien sélectionné, puis désélectionne le nœud et **replie l'inspecteur droit**. Dans un champ, retire simplement le focus. |
| `Ctrl + Entrée` | Exécuter tout le graphe |
| `Ctrl + Z` / `Ctrl + Y` | Annuler / rétablir |
| `Ctrl + D` | Dupliquer le nœud sélectionné |
| `Ctrl + B` | Masquer / afficher la bibliothèque et l'inspecteur |
| `Ctrl + K` | Assistant NLP |
| `Suppr` | Supprimer le nœud ou le lien sélectionné |
| `F` / `L` | Ajuster la vue au graphe / Auto-layout |
| `Alt + glisser` | Déplacer un nœud librement (sans aimantation grille) |
| Clic droit | Menu contextuel (fond : créer / vider · nœud : exécuter / dupliquer / supprimer) |
| Double-clic nœud | Exécuter ce nœud seul |
| Molette | Zoom centré sur le curseur |
| Fond du canvas + glisser | Déplacer la vue (et replier l'inspecteur) |

### Recréer un workflow de zéro

Trois accès, tous avec confirmation et annulation `Ctrl+Z` :

- **Barre supérieure** : bouton **Nouveau** (icône page +) — efface le canvas et renomme le workflow « Nouveau workflow ».
- **Sous-barre** : **Tout effacer** (icône corbeille).
- **Clic droit sur le fond** : « Tout effacer (repartir de zéro) », ou « Repartir de zéro » dans le menu **Templates**.

Le bouton **Nettoyer la vue** (balai) ne supprime aucun nœud : il efface la sélection, ferme les menus ouverts et ajuste la vue au graphe.

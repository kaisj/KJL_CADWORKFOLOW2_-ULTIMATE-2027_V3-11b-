# KJL AutoCAD Automation Studio

Plateforme de **programmation visuelle** (type Dynamo / Grasshopper) pour automatiser AutoCAD, avec un **bridge C# natif** compatible **AutoCAD 2015 → 2027** et un système intégré de **compilation, vérification et déploiement** du plugin.

> Studio 3.0.0 · Bridge dédié `KJLAutomationStudioBridge` (id : `kjl-automation-studio-bridge`, port `5280`, commandes `KJLASTUDIO_*`, contrat v1.3) · Cible : Windows 10 / 11 (64 bits) · Interface : React + TypeScript + Vite · Backend : Python 3.12 + Flask · Plugin : C# / .NET (AutoCAD .NET API)

---

## Sommaire de la documentation

| Document | À lire quand… |
|---|---|
| [docs/GUIDE_PAS_A_PAS.md](docs/GUIDE_PAS_A_PAS.md) | Vous découvrez l'application et voulez la prendre en main |
| [docs/INSTALLATION_PLUGIN.md](docs/INSTALLATION_PLUGIN.md) | Vous installez le plugin `KJLCadBridge` dans AutoCAD |
| [docs/DEPLOIEMENT_BRIDGE.md](docs/DEPLOIEMENT_BRIDGE.md) | Vous compilez, vérifiez et déployez le bridge (10 gates, rollback) |
| [docs/ASSISTANT_NLP.md](docs/ASSISTANT_NLP.md) | Vous voulez créer un workflow en écrivant une phrase (`Ctrl+K`) |
| [docs/DEPANNAGE.md](docs/DEPANNAGE.md) | Quelque chose ne fonctionne pas |

---

## Démarrage ultra-rapide

### A. Tout lancer en une commande (backend + interface)

```bash
npm install
npm run dev          # démarre Flask (127.0.0.1:5000) ET Vite (localhost:5173), ouvre le navigateur
```

**Aucune étape manuelle** : si Flask n'est pas installé, `npm run dev` crée `.venv` et installe
`requirements.txt` dans cet environnement local (jamais avec `--break-system-packages`), démarre le backend
`backend/bridge_deployer.py`, attend son ping de santé, puis lance Vite et ouvre le navigateur.
Un jeton fort et persistant est stocké dans `.kjl_cache/local-api-token` (fichier ignoré par Git) et partagé
entre l'interface, Flask et la configuration du bridge. Les origines CORS autorisées sont limitées aux URL
exactes du frontend ; les routes sensibles et le proxy exigent `X-KJL-Studio-Token`.
`Ctrl+C` arrête proprement les deux processus. Variantes : `npm run dev:frontend`, `npm run dev:backend`,
`npm run dev -- --no-open`, `--flask-port 5001` / `--vite-port 3000`.

Pour une version figée : `npm run build` → `dist/index.html` autonome.

### B. Compiler, vérifier et déployer le plugin depuis le terminal (Windows)

```powershell
npm run deploy:plugin                                   # build + 10 gates + déploiement %APPDATA%
npm run deploy:plugin -- --targets 2025,2026,2027       # versions précises
npm run deploy:plugin -- --verify-only                  # vérifier sans toucher à ApplicationPlugins
npm run deploy:plugin -- --scope AllUsers               # déploiement machine (admin)
npm run deploy:plugin -- --rollback                     # restaurer la dernière sauvegarde
```

Le pipeline (prérequis : **.NET SDK 8.0** et **10.0** x64) compile `KJLAutomationStudioBridge`
(net45 → net10.0), exécute les **13 tests TCP/HTTP C#** et les **10 gates** (dont le scan anti-conflit
avec vos autres plugins), puis ne copie dans `%APPDATA%\Autodesk\ApplicationPlugins` que si tout est vert.
Équivalent direct : `.\scripts\deploy-bridge.bat`. Redémarrez AutoCAD, tapez `KJLASTUDIO_STATUS`.

### C. Vérifications réelles depuis le terminal (toute plateforme)

```bash
npm run deploy:plugin:tests        # 13 tests d'intégration C# (dotnet requis)
npm run plugin:verify-live         # 12 sondes HTTP réelles contre AutoCAD (port 5280)
npm run plugin:inventory           # inventaire AutoCAD du poste + détection de conflits plugins
npm test                           # suites frontend (design, NLP, bridge réel & briques)
npm run test:python                # 38 tests Python (verifier, inventaire, sécurité, worker Python, XLSX, XML PS5.1)
```

### D. Mode Live (interface ↔ AutoCAD réel)

`npm run dev` ayant déjà lancé Flask, il suffit dans l'interface, onglet **Bridge C#**,
de passer le mode sur **Live (127.0.0.1)** puis de cliquer **Scanner le poste**.

### E. Détecter les AutoCAD du poste et déployer pour eux (Windows)

1. `npm run dev` (le backend Flask est déjà lancé automatiquement) ou `npm run plugin:inventory` pour l'inventaire terminal.
2. Interface → **Bridge C#** → **Bridge Réel (Live)** : le scan du poste se lance automatiquement (bouton **Scanner le poste** pour le relancer).
3. Le panneau « Poste Windows — détection réelle des installations AutoCAD » affiche chaque installation : année, série, exécutable, DLL du SDK local, SDK .NET requis, plugin déjà compatible, AutoCAD ouvert ou non.
4. Cliquez **Compiler, vérifier & déployer (N)** : les versions détectées sont sélectionnées, les DLL sont compilées, les 10 gates sont exécutées, puis le bundle est copié dans `%APPDATA%\Autodesk\ApplicationPlugins` uniquement si tout est vert.

Ce que fait la détection (`backend/autocad_inventory.py`, lecture seule) :

- registre `HKLM\SOFTWARE\Autodesk\AutoCAD\<Série>\<Produit>` (vues 64 et 32 bits) ;
- entrées « Programmes et fonctionnalités » contenant un `InstallLocation` ;
- dossiers `%ProgramFiles%\Autodesk\AutoCAD 20XX\acad.exe` ;
- DLL locales `accoremgd.dll`, `acdbmgd.dll`, `acmgd.dll` ;
- `dotnet --list-sdks` et adéquation avec le runtime requis (net45 → net10) ;
- processus `acad.exe` / `accoreconsole.exe` en cours (PID, chemin, titre) ;
- bundle `KJLCadBridge.bundle` déjà installé (APPDATA / PROGRAMDATA / PROGRAMFILES) et compatibilité `SeriesMin`/`SeriesMax` + présence de la DLL.

AutoCAD LT et les versions hors 2015–2027 sont listés mais marqués **non supportés**. La matrice année → série/TFM est lue dans `KJLCadBridge.csproj` (source unique).

### E. Créer un workflow en écrivant une phrase (`Ctrl + K`)

```text
Sélectionner tous les blocs PT- du calque STRUCTURE et exporter les coordonnées vers Excel
Remplacer les blocs OLD- par PT-A2            → pause de confirmation insérée avant le remplacement
Copier les blocs PT- 4 fois de 100 vers la droite
Calepiner tous les 5 m entre (0,0) et (23,0)
Count the blocks PT- and export to Excel
```

L'aperçu (nœuds, briques, pauses de sécurité, confiance) s'affiche en direct avant insertion. Moteur local hors-ligne, français et anglais, règles mémorisables. Détails et limites : [docs/ASSISTANT_NLP.md](docs/ASSISTANT_NLP.md).

### F. Python Studio et export XLSX réels

- **Python Studio** exécute réellement le code dans `python_worker.py` via un processus isolé (`python -I -S`), sans shell, avec timeout de 10 s, builtins réduits et imports limités à `math`, `statistics`, `json`, `re`, `datetime`, `collections`, `itertools`, `functools`. Les accès fichiers/réseau/processus et l'introspection sont refusés.
- **Excel Studio** génère un vrai classeur `.xlsx` en mémoire avec OpenPyXL, puis le télécharge. Les chaînes susceptibles d'être interprétées comme des formules sont neutralisées.
- En mode réel, les nœuds `py.script` et `xl.export` utilisent également ces endpoints Flask authentifiés. En simulation, ils produisent uniquement un aperçu sans téléchargement.

---

## Architecture (résumé)

```
Interface React (workflow + studios + Bridge Studio)
   → Moteur de workflow async (DAG, 101 nœuds + 40 briques d'options/pipelines AutoCAD)
      → Flask (127.0.0.1:5000, /api/bridge)   ← pilotage build / déploiement
         → PowerShell (Build-Verify-Deploy-Bridge.ps1)
      → Bridge HTTP loopback (127.0.0.1:5280, en-tête X-KJL-Studio-Token)  ← runtime
         → Plugin C# KJLAutomationStudioBridge (id: kjl-automation-studio-bridge, cmd: KJLASTUDIO_*)
            → AutoCAD .NET API → Base DWG (transactions, Handles)
```

Principes non négociables :

- Le bridge n'écoute **que** sur `127.0.0.1` (jamais sur le réseau).
- L'authentification est **obligatoire** sur le bridge, le proxy et les actions Flask sensibles ; un jeton vide ou désactivé bloque le démarrage/déploiement.
- CORS utilise une **liste d'origines exactes**, jamais une comparaison par préfixe ; le proxy est limité au port et aux routes du bridge.
- Aucune écriture dans `ApplicationPlugins` sans **10/10 gates validées**.
- Les entités DWG sont référencées par **Handle** (jamais par ObjectId persistant).
- Les DLL Autodesk ne sont **jamais copiées** dans le bundle.

---

## Structure du dépôt

```
src/                      Interface React (workflow, studios, src/bridge = Bridge Studio)
backend/bridge_deployer.py  Blueprint Flask /api/bridge (build, vérif, déploiement, Python, XLSX)
backend/python_runner.py + python_worker.py  Exécution Python réelle isolée (timeout, imports contrôlés)
backend/document_exporters.py  Génération XLSX réelle en mémoire via OpenPyXL
autocad_plugin/KJLAutomationStudioBridge/  Projet C# dédié multi-cibles (net45 → net10.0-windows)
scripts/                  Pipeline Build-Verify-Deploy + lanceur .bat
docs/                     Guides (ce dossier)
```

---

## Compatibilité AutoCAD

| Versions | Série | Runtime | Dossier du bundle |
|---|---|---|---|
| 2015 – 2016 | R20.0 – R20.1 | .NET 4.5 | `R20_net45` |
| 2017 | R21.0 | .NET 4.6 | `R21_net46` |
| 2018 | R22.0 | .NET 4.6 | `R22_net46` |
| 2019 – 2020 | R23.0 – R23.1 | .NET 4.7 | `R23_net47` |
| 2021 – 2024 | R24.0 – R24.3 | .NET 4.8 | `R24_net48` |
| 2025 – 2026 | R25.0 – R25.1 | .NET 8.0 | `R25_net8` |
| 2027 | R26.0 | .NET 10.0 | `R26_net10` |

AutoCAD 2027 n'est **pas** binairement compatible avec 2025/2026 : chaque famille a sa propre DLL.

---

## État de validation (à lire)

- **Vérifié dans l'environnement de développement** : compilation TypeScript et build de production, validité des XML (`.csproj`, `PackageContents.xml`), syntaxe Python du backend, analyseur statique C#, 10 gates en exécution simulée, endpoints simulés, non-régression du moteur de workflow.
- **Tests automatisés réels inclus** :
  - `npm run test:python` — 38 tests Python (parseur PE32+/CLR, vérification `.bundle`, inventaire, sondes TCP/HTTP, CORS/auth/proxy, exécution Python réelle et sécurité du worker, vrais classeurs XLSX et validation des modèles XML PowerShell 5.1).
  - `node tests/test_bridge_and_bricks.mjs` — tests Node (analyse statique C# 2015–2027, inspecteur binaire PE32+, 12 sondes HTTP réelles, exécution `executeNodeAsync` en mode Live sans fallback mock, 40 briques AutoCAD et pipelines).
  - `dotnet run --project autocad_plugin/KJLAutomationStudioBridge.Tests -c Release` — 13 tests d'intégration C# sur le vrai `LoopbackHttpServer` (identité unique `appId`/`service`, rejet de l'ancien en-tête `X-KJL-Token`, sockets TCP `127.0.0.1`, 0 dépendance NuGet, lancé automatiquement par la gate `G09`).
  - `python backend/bridge_verifier.py --port 5280` et `.\scripts\Verify-Bridge-Live.ps1 -Port 5280 -RunCSharpTests` — sondes directes contre AutoCAD (anti-confusion `appId`/`service`, support `accoreconsole.exe` + `selftest.scr`).
  - `node tests/test_nlp_assistant.mjs` — 12 groupes : palette ACI, catalogue d'entités, extraction, corpus de 20 demandes **construites puis exécutées** nœud par nœud, pauses de sécurité, anglais, robustesse (charabia, injection, 5000 caractères), mémoire, nœuds `geo.divide` / `pipe.confirm`.
  - `node tests/test_design_system.mjs` — 6 groupes : `ThemeRegistry` / `ThemeEngine` (6 thèmes sombre + clair), `WorkspacePrefsManager` (bornes, aimantation, cycles grille/fils), `EdgeRouter` (Bézier, SmoothStep, Droit), `DialogService` (file FIFO), `ToastService` (empilement & déduplication).
- **Mode Bridge Réel (Live)** : les nœuds AutoCAD, C# et `Pipeline.Chain` appellent réellement `http://127.0.0.1:5280` (ou via Flask `:5000`) sans jamais basculer sur un mock ; toute réponse `simulated: true` ou provenant d'un autre plugin (`service`/`appId` différent) est rejetée.
- **Anti-conflit** : nom, dossier `.bundle`, GUIDs `ProductCode`/`UpgradeCode`, namespace C#, groupe de commandes (`KJLAUTOSTUDIO`), préfixe (`KJLASTUDIO_`), port (`5280`), en-tête HTTP (`X-KJL-Studio-Token`) et dossier de sauvegarde (`%LOCALAPPDATA%\KJLAutomationStudio\Backups`) sont dédiés à cette application et ne touchent aucun autre plugin (`KJLProToolsBridge`, `KJLCadBridge`, etc.).
- **Validé avec les SDK locaux dans le sandbox** : compilation des cibles **2015, 2023, 2025, 2026 et 2027** (0 erreur) et suite C# **13/13** sous .NET 8 et .NET 10, dont le test HTTP 413. **Reste à valider sur Windows** : le chargement dans de vraies instances `acad.exe` et les autres cibles 2015–2027. Le détail est dans [docs/DEPLOIEMENT_BRIDGE.md](docs/DEPLOIEMENT_BRIDGE.md#état-de-validation).
- **Détection AutoCAD** : logique testée hors Windows avec un registre simulé, de vrais fichiers temporaires et un runner simulé (`tests/test_autocad_inventory.py`, 9 tests). La lecture réelle du registre `HKLM` et des installations AutoCAD reste à exécuter sur le PC Windows cible : `python backend/autocad_inventory.py`.

---

## Licence et auteur

Projet : KJL AutoCAD Automation Studio — KJL Engineering.

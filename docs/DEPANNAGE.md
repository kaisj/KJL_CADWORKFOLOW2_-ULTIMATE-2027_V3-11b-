# Dépannage — KJL AutoCAD Automation Studio

Classez votre problème par symptôme. Pour chaque cas : la cause la plus probable et la solution.

---

## A. Interface web

### A1. `npm install` échoue
- **Cause** : Node.js absent ou ancien.
- **Solution** : installez Node.js 20 ou plus (`node -v`), fermez puis rouvrez le terminal, relancez `npm install`.

### A2. La page est blanche
- **Cause** : erreur JavaScript, ou ancienne version de `dist/index.html`.
- **Solution** : ouvrez les outils développeur (F12) → onglet **Console**. Relancez `npm run build`, puis rechargez la page avec `Ctrl + F5`.

### A3. Le workflow a disparu après un rechargement
- **Cause** : le navigateur a été vidé, ou la navigation privée est active.
- **Solution** : le workflow est sauvegardé dans le stockage local du navigateur. Importez votre fichier `.kjlflow.json` (icône flèche haut). Exportez-le régulièrement.

### A4. Un nœud reste « en attente »
- **Cause** : une entrée obligatoire n'est pas connectée, ou le graphe contient un cycle.
- **Solution** : lisez la console (panneau du bas). Un message « Cycle détecté » indique la boucle à casser.

### A5. « AutoCAD non connecté » à l'exécution
- **Cause** : le connecteur est déconnecté (bouton rouge en haut).
- **Solution** : ouvrez le connecteur (bouton AutoCAD), puis **Reconnecter** ou **Tester**. En mode Live, vérifiez que Flask et le plugin tournent (sections B et C).

### A6. Les nœuds ne modifient pas mon dessin
- **Cause** : vous êtes en mode **SIMULATION** (comportement normal, voulu).
- **Solution** : passez en MODE RÉEL seulement après avoir relu le workflow.

---

## B. Backend Flask (`backend/bridge_deployer.py`)

### B1. `ModuleNotFoundError: No module named 'flask'`
- **Solution** : relancez `npm run dev` pour créer `.venv` et installer `requirements.txt`. Pour une installation manuelle : `python -m venv .venv`, activez cet environnement, puis `python -m pip install -r requirements.txt`.

### B2. Port 5000 déjà utilisé
- **Cause** : un autre service écoute sur 5000 (souvent AirPlay sur certains systèmes, ou une autre instance Flask).
- **Solution** : identifiez le processus : `netstat -ano | findstr :5000`. Arrêtez-le, ou modifiez le port dans le script Flask et dans l'interface (paramètre « Port Flask API »).

### B3. « Backend Flask injoignable » dans l'interface
- **Cause** : Flask n'est pas lancé, ou n'écoute pas sur `127.0.0.1`.
- **Solution** : lancez `python backend\bridge_deployer.py` dans un terminal qui reste ouvert. Testez : `http://127.0.0.1:5000/api/bridge/environment` dans le navigateur.

### B4. Vite s'arrête avec `EBUSY: resource busy or locked` dans `obj/`
- **Cause** : le watcher Vite surveille les fichiers temporaires MSBuild pendant que le pipeline les supprime ou les reconstruit.
- **Solution** : utilisez la version actuelle de `vite.config.ts`, qui ignore `obj/`, `.staging/`, `.tools/`, les environnements Python et `*.assets.cache`, puis relancez `npm run dev`.

### B5. Erreur `Build-Verify-Deploy-Bridge.ps1 introuvable`
- **Cause** : Flask lancé depuis un autre dossier que la racine du projet.
- **Solution** : lancez Flask depuis la racine : `python backend\bridge_deployer.py` (le script calcule le chemin à partir de son propre emplacement).

### B6. Le pipeline Live répond « Ce pipeline requiert Windows »
- **Cause** : Flask tourne sur Linux ou macOS.
- **Solution** : la compilation et l'installation dans `ApplicationPlugins` se font uniquement sur Windows. Utilisez le mode Simulation ou le Kit ZIP.

---

## C. Compilation (`dotnet build`, gates G01–G02)

### C1. `dotnet` n'est pas reconnu
- **Solution** : installez le .NET SDK, puis ouvrez un **nouveau** terminal. Vérifiez : `dotnet --list-sdks`.

### C2. `NETSDK1045 … net10.0-windows` (AutoCAD 2027)
- **Cause** : .NET 10 SDK absent.
- **Solution** : installez le .NET 10.0 SDK, puis relancez. Ou retirez 2027 de la sélection.

### C3. `NU1101` / `Unable to find package AutoCAD.NET`
- **Cause** : pas d'accès à NuGet, ou version inexistante.
- **Solution** : vérifiez votre connexion à `api.nuget.org`. En entreprise, configurez le proxy NuGet. Ou installez AutoCAD localement et passez en `-SdkMode Hybrid`.

### C4. `error CS0104: 'Application' est ambigu`
- **Cause** : `ImplicitUsings` activé.
- **Solution** : `<ImplicitUsings>disable</ImplicitUsings>` dans `KJLAutomationStudioBridge.csproj` (la gate G01 le détecte).

### C5. `SYSLIB0011: BinaryFormatter` (2027)
- **Cause** : utilisation de `BinaryFormatter`, interdit sur .NET 10.
- **Solution** : remplacez par `System.Text.Json` ou `XmlSerializer`.

### C6. Gate G04 rouge : « fuite de DLL Autodesk »
- **Cause** : `<Private>true</Private>` sur une référence AutoCAD, ou dossier `bin` pollué.
- **Solution** : mettez `<Private>false</Private>`, supprimez les dossiers `bin` et `obj`, puis recompilez.

### C7. Gate G05 rouge : architecture
- **Cause** : `PlatformTarget` différent de `x64`.
- **Solution** : `<PlatformTarget>x64</PlatformTarget>` dans le `.csproj`.

### C8. Gate G06 rouge : chevauchement de séries
- **Cause** : `SeriesMin`/`SeriesMax` d'une entrée recouvre une autre (ex. R24.3 et R25.0).
- **Solution** : onglet **Code C# & Plugin** → **PackageContents.xml** → **Regénérer**, ou restaurez le fichier d'origine.

---

## D. Déploiement et verrouillage (gates G07–G10)

### D1. Gate G07 : « Liaison 0.0.0.0 interdite »
- **Cause** : code modifié pour écouter sur toutes les interfaces.
- **Solution** : rétablissez `IPAddress.Loopback` dans `LoopbackHttpServer.cs`. Ne jamais exposer le bridge sur le réseau.

### D2. Gate G09 : « Port occupé »
- **Cause** : le port 5280 est déjà utilisé (une autre instance du bridge, ou un autre programme).
- **Solution** :
  - Si c'est une ancienne instance du bridge : `KJLASTUDIO_STOP` dans AutoCAD, ou fermez AutoCAD.
  - Sinon : `netstat -ano | findstr :5280`, puis choisissez un autre port (`-Port 5190`).

### D3. Gate G10 : « DLL verrouillée par acad.exe »
- **Cause** : AutoCAD est ouvert et a chargé la DLL.
- **Solution** : fermez **toutes** les fenêtres AutoCAD (`acad.exe` dans le Gestionnaire des tâches), puis relancez le déploiement.

### D4. Gate G10 : « Accès en écriture refusé »
- **Cause** : portée `ProgramFiles` sans droits administrateur, ou dossier protégé.
- **Solution** : utilisez `-Scope User` (aucun droit requis), ou lancez PowerShell « en tant qu'administrateur » pour la portée machine.

### D5. Le déploiement a échoué après la copie (« MISMATCH SHA-256 »)
- **Cause** : copie interrompue, antivirus qui modifie un fichier, ou disque défaillant.
- **Solution** : le script restaure automatiquement la sauvegarde. Désactivez temporairement l'analyse en temps réel sur le dossier `%APPDATA%\Autodesk\ApplicationPlugins` si votre antivirus bloque, et relancez.

### D6. Rollback impossible : « Aucune sauvegarde trouvée »
- **Cause** : c'est la première installation, ou le dossier de sauvegardes a été supprimé.
- **Solution** : pour revenir à zéro, lancez `-Uninstall`.

---

## E. Chargement dans AutoCAD

### E1. `KJLASTUDIO_STATUS` est une commande inconnue
Vérifications dans l'ordre :

1. Le bundle existe : `%APPDATA%\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle`.
2. `PackageContents.xml` contient une entrée dont `SeriesMin` ≤ votre version ≤ `SeriesMax`. Pour connaître votre série, ouvrez `Aide → À propos` (R25.1 = 2026, R26.0 = 2027).
3. La DLL du dossier correspondant existe (`R25_net8\KJLAutomationStudioBridge.dll` pour 2025/2026).
4. Les fichiers sont débloqués : `Get-ChildItem … -Recurse | Unblock-File`.
5. AutoCAD a été **entièrement** fermé puis relancé.
6. Dernier recours : `NETLOAD` sur la DLL pour voir l'erreur exacte.

### E2. AutoCAD affiche une boîte d'erreur au démarrage
- **Cause** : DLL pour une mauvaise version (ex. DLL `net8` chargée dans AutoCAD 2024).
- **Solution** : relancez le déploiement uniquement pour votre version, ou désinstallez le bundle (`-Uninstall`) et réinstallez.

### E3. `KJLASTUDIO_SELFTEST` affiche FAIL
- **Cause** : la vérification `LockDocument` ou la transaction a échoué, souvent parce qu'aucun dessin n'est ouvert ou qu'une commande modale est en cours.
- **Solution** : ouvrez un dessin, appuyez sur `Échap`, puis relancez.

### E4. Le serveur ne répond pas sur `http://127.0.0.1:5280/health`
- **Solution** :
  1. `KJLASTUDIO_STATUS` : si l'état est ARRÊTÉ, tapez `KJLASTUDIO_START`.
  2. Si le port est occupé, changez-le dans `bridge.config.json` puis `KJLASTUDIO_RESTART`.
  3. Vérifiez que l'antivirus ou le pare-feu ne bloque pas `AutoCAD` en local (le trafic est en loopback, il ne sort pas du poste).

### E5. Erreur `504` / « AutoCAD n'a pas répondu »
- **Cause** : une boîte de dialogue modale bloque AutoCAD, ou une commande est en cours.
- **Solution** : validez ou annulez la boîte, appuyez sur `Échap`, puis renouvelez la requête. Vous pouvez augmenter `requestTimeoutMs`.

---

## F. Interface ↔ Bridge

### F1. Smoke-test 6/6 en rouge en mode Live
- Vérifiez dans l'ordre : Flask lancé (`/api/bridge/environment` répond) → plugin chargé (`KJLASTUDIO_STATUS`) → port identique dans l'interface et dans `bridge.config.json`.
- Si l'interface est servie en **HTTPS**, le navigateur bloque les appels vers `http://127.0.0.1` (contenu mixte). Lancez l'interface en local (`npm run dev`) ou via Electron.

### F2. `401 UNAUTHORIZED`
- **Cause** : le jeton envoyé ne correspond pas à celui de Flask ou du bridge.
- **Solution** : relancez `npm run dev` pour partager le jeton local, puis redéployez le bridge. Pour une configuration manuelle, utilisez le même `authToken` dans l'interface et dans `bridge.config.json`.

### F3. `403 ORIGIN_FORBIDDEN`
- **Cause** : l'interface n'est pas servie depuis une origine exacte présente dans `allowedOrigins`.
- **Solution** : utilisez `npm run dev`, ou ajoutez l'origine HTTP(S) locale complète dans `KJL_ALLOWED_ORIGINS` et dans la configuration du bridge. Les origines par préfixe ne sont pas acceptées.

### F4. `404 NOT_FOUND`
- **Cause** : endpoint inexistant, ou ancienne version du plugin.
- **Solution** : vérifiez `GET /api/v1/capabilities`. Redéployez la version courante.

---

## G. Dernier recours : diagnostic complet

Dans PowerShell, à la racine du projet :

```powershell
.\scripts\Build-Verify-Deploy-Bridge.ps1 -InspectEnv
npm run deploy:plugin -- --targets 2026 --verify-only --json-report .\diag.json
```

Joignez `diag.json`, la sortie console et la version d'AutoCAD (`Aide → À propos`) à votre demande d'assistance.

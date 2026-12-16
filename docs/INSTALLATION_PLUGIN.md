# Installation du plugin KJLAutomationStudioBridge dans AutoCAD

Ce guide explique comment installer le plugin **KJLAutomationStudioBridge** (bridge HTTP C# pour AutoCAD) sur un poste Windows. Le plugin est installé au format **Autoloader** `.bundle`, qu'AutoCAD charge automatiquement au démarrage.

---

## 1. Prérequis

| Élément | Version | Vérification |
|---|---|---|
| Windows | 10 ou 11, 64 bits | `winver` |
| AutoCAD | 2015 à 2027 (au moins une version) | Menu Démarrer → Autodesk |
| .NET SDK 8.0 | Obligatoire pour AutoCAD 2025–2026 | `dotnet --list-sdks` affiche `8.0.x` |
| .NET SDK 10.0 | Obligatoire pour AutoCAD 2027 | `dotnet --list-sdks` affiche `10.0.x` |
| PowerShell 5.1 ou 7+ | Inclus dans Windows | `$PSVersionTable.PSVersion` |
| Droits d'écriture | Dans `%APPDATA%` (utilisateur courant) | Aucun droit administrateur requis en portée « Utilisateur » |

### Installer le .NET SDK

1. Ouvrez <https://dotnet.microsoft.com/download>.
2. Téléchargez **.NET 8.0 SDK** et **.NET 10.0 SDK** (x64).
3. Installez les deux. Ils coexistent sans conflit.
4. Ouvrez un **nouveau** PowerShell et tapez :
   ```powershell
   dotnet --list-sdks
   ```
   Vous devez voir une ligne `8.0.` et une ligne `10.0.`.

> Si vous ne ciblez que AutoCAD 2015 à 2024, le SDK 8.0 suffit en pratique pour la compilation, mais le SDK 10 reste recommandé.

### Accès réseau (première compilation)

Le projet télécharge les références AutoCAD depuis NuGet (paquet `AutoCAD.NET`) si vous n'avez pas AutoCAD installé localement. Le poste doit pouvoir joindre `api.nuget.org`.

Si AutoCAD est installé localement, le mode **Hybride** utilisera ses DLL et n'a pas besoin de NuGet pour ces versions.

---

## 1 bis. Laisser l'application détecter vos AutoCAD (recommandé)

1. Sur le PC Windows équipé d'AutoCAD : lancez `npm run dev`. Le script crée `.venv`, installe `requirements.txt` et partage automatiquement un jeton local fort entre l'interface et Flask.
2. Ouvrez l'application → **Bridge C#** → **Bridge Réel (Live)**. Le scan démarre automatiquement.
3. Le panneau « Poste Windows » liste chaque AutoCAD trouvé (registre Autodesk, programmes désinstallés, dossiers Autodesk) avec :
   - le runtime requis et le SDK .NET correspondant ;
   - la présence des DLL du SDK local ;
   - l'état du plugin déjà déployé pour cette version ;
   - les processus `acad.exe` ouverts.
4. Si un SDK .NET manque, installez-le (voir prérequis ci-dessus) puis relancez **Scanner le poste**.
5. Cliquez **Compiler, vérifier & déployer (N)** : seules les versions **réellement détectées** sont compilées et déployées, après validation des 10 gates.

En ligne de commande, le même inventaire est disponible via :

```powershell
python backend\autocad_inventory.py
```

## 2. Méthode recommandée : installation automatique

### Étape 2.1 — Ouvrir le dossier du projet

```powershell
cd "C:\chemin\vers\KJL_AUTOCAD_AUTOMATION_STUDIO"
npm install
```

> L'équivalent `npm run deploy:plugin` fait exactement la même chose que le `.bat` ci-dessous
> (compilation, 10 gates, déploiement) et fonctionne aussi depuis un terminal non-PowerShell.

### Étape 2.2 — Vérifier sans rien installer

Cette commande compile et contrôle tout, mais ne touche pas à `%APPDATA%` :

```powershell
npm run deploy:plugin -- --targets 2025,2026,2027 --verify-only
```

Le résultat attendu est `10/10 gates validées`. Si une gate échoue, lisez le message et consultez [DEPANNAGE.md](DEPANNAGE.md).

### Étape 2.3 — Installer

Double-cliquez sur `scripts\deploy-bridge.bat`, ou lancez :

```powershell
.\scripts\deploy-bridge.bat -Targets 2015,2016,2017,2018,2019,2020,2021,2022,2023,2024,2025,2026,2027
```

Le script :

1. compile une DLL par famille AutoCAD dans `.staging\` ;
2. génère `PackageContents.xml` et `bridge.config.json` ;
3. exécute les 10 gates ;
4. si tout est vert, copie le bundle dans `%APPDATA%\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle` ;
5. vérifie le SHA-256 de chaque fichier après copie.

Si une gate est rouge, **rien n'est copié**. Votre installation précédente reste intacte.

### Étape 2.4 — Redémarrer AutoCAD

1. Fermez **toutes** les instances d'AutoCAD (`acad.exe` ne doit plus apparaître dans le Gestionnaire des tâches).
2. Relancez AutoCAD et ouvrez un dessin.

---

## 3. Vérifier que le plugin est chargé

Dans la ligne de commande AutoCAD, tapez :

| Commande | Résultat attendu |
|---|---|
| `KJLASTUDIO_STATUS` | Une ligne `[KJL-BRIDGE] v2.5.0 | Cible: R25.1 (2026 / net8.0-windows) | Etat: ACTIF | http://127.0.0.1:5280 …` |
| `KJLASTUDIO_SELFTEST` | `[KJL-BRIDGE][SELFTEST] PASS -> …` |

Si `KJLASTUDIO_STATUS` est reconnue, le plugin est chargé. Si AutoCAD répond « commande inconnue », passez au chapitre 6.

Pour vérifier le serveur depuis un navigateur sur le même poste :

```
http://127.0.0.1:5280/health
```

Vous devez voir une réponse JSON avec `"ok": true`.

---

## 4. Installation manuelle (sans script)

À utiliser seulement si le script ne peut pas être exécuté.

### 4.1 — Compiler une cible

```powershell
cd autocad_plugin\KJLAutomationStudioBridge
dotnet build KJLAutomationStudioBridge.csproj -c Release -p:AcadYear=2026 -p:SdkMode=NuGet
```

Remplacez `2026` par l'année ciblée. Pour 2015, utilisez `-p:AcadYear=2015` ; pour 2027, `-p:AcadYear=2027`.

Le binaire est dans `bin\Release\2026\KJLAutomationStudioBridge.dll`.

### 4.2 — Créer la structure du bundle

```
%APPDATA%\Autodesk\ApplicationPlugins\
└── KJLAutomationStudioBridge.bundle\
    ├── PackageContents.xml
    └── Contents\
        ├── bridge.config.json
        └── Win64\
            └── R25_net8\
                └── KJLAutomationStudioBridge.dll
```

- `PackageContents.xml` : copiez `autocad_plugin\KJLAutomationStudioBridge\Bundle\PackageContents.xml`.
- Le dossier de famille (`R25_net8`, `R26_net10`…) doit correspondre au `ModuleName` du manifeste.
- `bridge.config.json` : optionnel, les valeurs par défaut sont sûres (port 5280, loopback).

### 4.3 — Débloquer les fichiers

Les fichiers téléchargés ou copiés depuis un partage portent un marqueur Windows qui peut bloquer le chargement. Débloquez-les :

```powershell
Get-ChildItem "$env:APPDATA\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle" -Recurse | Unblock-File
```

### 4.4 — Charger sans redémarrer (test)

Dans AutoCAD, tapez `NETLOAD`, puis indiquez la DLL :

```
%APPDATA%\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle\Contents\Win64\R25_net8\KJLAutomationStudioBridge.dll
```

Puis `KJLASTUDIO_STATUS`. Pour un chargement permanent, utilisez le bundle et redémarrez AutoCAD.

---

## 5. Les emplacements d'installation possibles

| Portée | Dossier | Droits | Quand l'utiliser |
|---|---|---|---|
| **Utilisateur** (défaut) | `%APPDATA%\Autodesk\ApplicationPlugins` | Aucun | Poste personnel, recommandé |
| Tous utilisateurs | `%PROGRAMDATA%\Autodesk\ApplicationPlugins` | Administrateur | Poste partagé |
| Machine | `%PROGRAMFILES%\Autodesk\ApplicationPlugins` | Administrateur | Déploiement d'entreprise |
| Personnalisé | Dossier de votre choix | Selon le dossier | Tests, réseau |

Changer de portée :

```powershell
npm run deploy:plugin -- --targets 2026 --scope AllUsers
```

---

## 6. Problèmes fréquents à l'installation

| Symptôme | Cause probable | Solution |
|---|---|---|
| `KJLASTUDIO_STATUS` inconnue | Bundle non chargé | Vérifiez le chemin et le `SeriesMin`/`SeriesMax` de votre AutoCAD (`$VERSION` dans AutoCAD ou `Aide → À propos`). Redémarrez AutoCAD. |
| Message « DLL bloquée » | Marqueur Windows | Exécutez `Unblock-File` (section 4.3). |
| `BadImageFormatException` | Mauvaise DLL pour la version | Réinstallez via le script : chaque famille a sa propre DLL. |
| `FileNotFoundException` sur `Autodesk.AutoCAD.*` | Cible compilée avec une autre série | Recompilez la cible correspondant à votre AutoCAD. |
| Erreur `acad.exe` verrouille la DLL | AutoCAD ouvert pendant la copie | Fermez AutoCAD puis relancez le script. |

Pour les autres cas, voir [DEPANNAGE.md](DEPANNAGE.md).

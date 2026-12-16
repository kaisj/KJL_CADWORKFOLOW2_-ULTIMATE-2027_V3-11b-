# Déploiement du Bridge — Compilation, vérification, installation

Ce document décrit le pipeline complet : **Build → Verify (10 gates) → Deploy atomique → Vérification post-déploiement**, ainsi que le rollback et la désinstallation.

---

## 1. Principe

```
┌─────────┐   ┌──────────────────┐   ┌────────────────────┐   ┌──────────────┐
│ 1.Build │ → │ 2.Verify (G01-G10)│ → │ 3.Deploy (staging) │ → │ 4.Contrôle   │
│ dotnet  │   │ bloquant          │   │ swap NTFS atomique │   │ SHA-256      │
└─────────┘   └──────────────────┘   └────────────────────┘   └──────────────┘
                     ✗ échec → ApplicationPlugins INTACT
```

Garanties :

- Aucune copie dans `ApplicationPlugins` si une gate bloquante échoue.
- Le bundle est d'abord copié dans un dossier **de staging sur le même volume** puis basculé en une opération.
- Une **sauvegarde horodatée** de la version précédente est conservée dans `%LOCALAPPDATA%\KJLAutomationStudio\Backups\KJLAutomationStudioBridge\`.
- Si la vérification SHA-256 post-copie échoue, la sauvegarde est **restaurée automatiquement**.

---

## 2. Les trois façons de lancer le pipeline

### 2.1 Depuis l'interface (recommandé)

1. Lancez Flask : `python backend\bridge_deployer.py`.
2. Interface → **Bridge C#** → mode **Live (127.0.0.1)**.
3. Onglet **Matrice & Build** → cochez les versions.
4. Cliquez **Build → Verify → Deploy** (ou étapes séparées : Compiler, Vérifier, Déployer).

### 2.2 Depuis un terminal (npm, cross-platform)

```powershell
# Compiler + vérifier + déployer (toutes les versions 2015 → 2027)
npm run deploy:plugin

# Versions précises / vérification seule / stratégie par année
npm run deploy:plugin -- --targets 2025,2026,2027
npm run deploy:plugin -- --targets 2026 --verify-only
npm run deploy:plugin -- --targets 2025,2026 --strategy PerYear

# Tests et vérifications réels (utilisables hors Windows)
npm run deploy:plugin:tests       # 13 tests TCP/HTTP C# (dotnet requis)
npm run plugin:verify-live        # 12 sondes HTTP réelles contre AutoCAD (:5280)
npm run plugin:inventory          # inventaire AutoCAD + conflits plugins
```

`npm run deploy:plugin` appelle le vrai pipeline PowerShell sur Windows
(`scripts/Build-Verify-Deploy-Bridge.ps1`) et refuse honnêtement le déploiement
ailleurs (code 2) en exécutant les tests disponibles.

### 2.3 Depuis un terminal PowerShell (appel direct)

```powershell
# Compiler + vérifier + déployer (versions modernes)
npm run deploy:plugin -- --targets 2025,2026,2027

# Vérifier seulement (n'installe rien)
npm run deploy:plugin -- --targets 2026 --verify-only
```

### 2.4 Par double-clic

`scripts\deploy-bridge.bat` lance le script avec la politique d'exécution `Bypass` et affiche le code de sortie.

| Code de sortie | Signification |
|---|---|
| `0` | Succès (ou vérification réussie) |
| `2` | Gate(s) bloquante(s) en échec, rien n'a été copié |
| autre | Erreur d'exécution (voir la sortie) |

### 2.4 Déploiement sur les versions détectées (flux recommandé)

1. **Bridge C#** → onglet **Matrice & Build** → mode **Bridge Réel (Live)**.
2. Le panneau **Poste Windows** affiche les installations réelles. Le scan remonte : année, série, TFM, SDK .NET requis, DLL SDK locales, processus ouverts, bundle déjà installé.
3. Les versions détectées et supportées (2015–2027) sont automatiquement sélectionnées.
4. Cliquez **Compiler, vérifier & déployer (N)**. Le bouton :
   - vérifie d'abord qu'aucun `acad.exe` ne verrouille la DLL (confirmation demandée) ;
   - appelle `POST /api/bridge/pipeline`, qui exécute `dotnet build` → 10 gates → copie atomique dans `ApplicationPlugins` ;
   - n'installe rien si une gate est rouge.
5. L'inventaire est disponible en direct sur `GET /api/bridge/inventory` (lecture seule) et en CLI via `python backend/autocad_inventory.py`.

> Un AutoCAD LT ou une version hors 2015–2027 est listé mais ignoré : il ne peut pas charger le plugin .NET ou n'est pas compilé par cette version du studio.

---

## 3. Paramètres principaux

| Paramètre | Valeurs | Défaut | Rôle |
|---|---|---|---|
| `-Targets` | Années 2015–2027, séparées par des virgules | toutes | Versions AutoCAD ciblées |
| `-Strategy` | `Family` / `PerYear` | `Family` | `Family` = 7 DLL partagées par famille ; `PerYear` = 13 DLL |
| `-SdkMode` | `Hybrid` / `NuGet` / `Local` | `Hybrid` | Source des références AutoCAD |
| `-Configuration` | `Release` / `Debug` | `Release` | Mode de compilation |
| `-Scope` | `User` / `AllUsers` / `ProgramFiles` / `Custom` | `User` | Dossier `ApplicationPlugins` cible |
| `-CustomPluginsDir` | Chemin | — | Requis si `-Scope Custom` |
| `-Port` | 1024–65535 | `5280` | Port du bridge HTTP (loopback) |
| `-RequireToken` / `-AuthToken` | 16–512 caractères | obligatoire | Authentifie chaque requête avec `X-KJL-Studio-Token` ; `npm run deploy:plugin` génère et réutilise un jeton fort |
| `-AllowedOrigins` | Origines HTTP(S) locales, séparées par des virgules | `http://localhost:5173,http://127.0.0.1:5173` | Liste CORS exacte autorisée à appeler le bridge |
| `-VerifyOnly` | — | — | Compile et vérifie sans installer |
| `-Rollback` | — | — | Restaure la dernière sauvegarde |
| `-Uninstall` | — | — | Retire le bundle (sauvegarde conservée) |
| `-InspectEnv` | — | — | Affiche l'environnement (JSON) |
| `-JsonReport` | Chemin | — | Exporte le rapport des gates en JSON |

---

## 4. Les 10 gates de vérification

| Gate | Nom | Ce qu'elle contrôle | Bloquante |
|---|---|---|---|
| G01 | Compilation & analyse statique | Build sans erreur, pas de `BinaryFormatter` sur 2027, `ImplicitUsings=disable` | Oui |
| G02 | Points d'entrée AutoCAD | `IExtensionApplication`, `ExtensionApplication`, `CommandClass`, `KJLASTUDIO_SELFTEST` | Oui |
| G03 | Thread & transactions | `MainThreadDispatcher`, `LockDocument`, `Transaction`, références par Handle | Oui |
| G04 | Isolation des DLL Autodesk | Aucune `acdbmgd.dll`, `acmgd.dll`, `accoremgd.dll` copiée dans le bundle | Oui |
| G05 | En-tête PE32+ x64 | DLL 64 bits avec le bon `TargetFrameworkAttribute` | Oui |
| G06 | `PackageContents.xml` | XML valide, GUID valides, pas de chevauchement de séries | Oui |
| G07 | Sécurité réseau | Écoute `127.0.0.1` uniquement, port valide, pas de conflit avec Flask | Oui |
| G08 | Intégrité SHA-256 | Empreinte de chaque fichier, `Unblock-File` appliqué | Oui |
| G09 | Smoke-test HTTP | Port libre ou bridge déjà actif qui répond à `/health` | Oui |
| G10 | Verrou & droits | Aucun `acad.exe` ne verrouille la DLL, écriture possible dans le dossier cible | Oui (selon politique) |

Une gate **warn** (jaune) n'empêche pas le déploiement mais doit être lue. Exemple : `Scope=ProgramFiles` demande l'élévation.

### Interpréter une gate rouge

1. Lisez la ligne **Remédiation** dans l'interface, ou le message dans la console.
2. Corrigez la cause (voir le tableau du guide [DEPANNAGE.md](DEPANNAGE.md)).
3. Relancez **Vérifier**. Les gates doivent toutes repasser au vert.

---

## 5. Déploiement pas à pas (Windows, mode Live)

1. **Fermez AutoCAD** (`acad.exe`). C'est indispensable si la DLL est déjà chargée.
2. Ouvrez PowerShell dans le dossier du projet.
3. Exécutez :
   ```powershell
   npm run deploy:plugin -- --targets 2025,2026,2027 --strategy Family --scope User
   ```
4. Attendez le bloc final `DEPLOYE` ou `BLOQUE`.
5. Vérifiez l'installation :
   ```powershell
   Get-ChildItem "$env:APPDATA\Autodesk\ApplicationPlugins\KJLAutomationStudioBridge.bundle" -Recurse
   ```
6. Ouvrez AutoCAD et tapez `KJLASTUDIO_STATUS`.

---

## 6. Rollback et désinstallation

### Revenir à la version précédente

```powershell
.\scripts\Build-Verify-Deploy-Bridge.ps1 -Rollback
```

Pour choisir une sauvegarde précise :

```powershell
.\scripts\Build-Verify-Deploy-Bridge.ps1 -Rollback -BackupName "KJLAutomationStudioBridge.bundle_20260318_142010"
```

Les sauvegardes se trouvent dans `%LOCALAPPDATA%\KJLAutomationStudio\Backups\KJLAutomationStudioBridge\`. Le rollback échoue si AutoCAD est ouvert.

### Désinstaller

```powershell
.\scripts\Build-Verify-Deploy-Bridge.ps1 -Uninstall
```

Le bundle est déplacé dans les sauvegardes (rien n'est perdu). AutoCAD ne le chargera plus au prochain démarrage.

---

## 7. Mode Simulation ou Live ?

| | Simulation vérifiée | Live (127.0.0.1) |
|---|---|---|
| Analyse C#, XML, SHA-256 | Réelle | Réelle |
| `dotnet build` | Simulé | Réel |
| Copie dans `ApplicationPlugins` | Simulée | Réelle |
| Nécessite Windows + Flask | Non | Oui |
| Usage | Démonstration, relecture | Déploiement réel |

Le mode Simulation ne modifie jamais votre disque. Il sert à valider la configuration avant le déploiement réel.

---

## 8. Kit ZIP (déploiement hors ligne)

Dans l'interface : bouton **Kit .ZIP**. Il contient :

- les sources C# du plugin ;
- `PackageContents.xml` et `bridge.config.json` ;
- les scripts PowerShell et `.bat` ;
- le backend Flask ;
- `README_DEPLOY.md` ;
- `verification-report.json` si une vérification a été faite.

Pour déployer sur un autre poste : dézippez, ouvrez PowerShell dans le dossier, puis lancez `scripts\deploy-bridge.bat`.

---

## 9. Configuration du bridge après installation

Fichier : `KJLAutomationStudioBridge.bundle\Contents\bridge.config.json`

```json
{
  "host": "127.0.0.1",
  "port": 5280,
  "autoStart": true,
  "requireToken": true,
  "authToken": "<jeton-local-unique>",
  "allowedOrigins": ["http://localhost:5173", "http://127.0.0.1:5173"],
  "requestTimeoutMs": 15000
}
```

| Clé | Effet |
|---|---|
| `host` | Toujours `127.0.0.1`. Le plugin refuse toute autre adresse. |
| `port` | Port HTTP du bridge. Doit être différent de Flask (`5000`). |
| `autoStart` | Démarrage automatique du serveur au lancement d'AutoCAD |
| `requireToken` / `authToken` | Toujours actif ; un jeton vide ou trop court empêche le démarrage du bridge |
| `allowedOrigins` | Origines exactes autorisées pour CORS ; les domaines comme `localhost.evil.com` sont refusés |
| `requestTimeoutMs` | Délai maximum d'attente d'AutoCAD (évite les blocages) |

Après modification, tapez `KJLASTUDIO_RESTART` dans AutoCAD.

---

## 10. Commandes AutoCAD du plugin

| Commande | Action |
|---|---|
| `KJLASTUDIO_STATUS` | État, version, série AutoCAD, port |
| `KJLASTUDIO_START` | Démarre le serveur |
| `KJLASTUDIO_STOP` | Arrête le serveur |
| `KJLASTUDIO_RESTART` | Redémarre (applique la configuration) |
| `KJLASTUDIO_SELFTEST` | Test natif : verrou document, transaction, Handle, JSON |

---

## État de validation

| Élément | Statut |
|---|---|
| Pipeline PowerShell, 10 gates, rollback | Écrit et relu ; **non exécuté** sur Windows dans l'environnement de développement |
| Gates (logique de contrôle) | Testées en exécution simulée : passage à 10/10 sur une configuration saine, blocage sur 7 pannes bloquantes |
| `dotnet build` 2015, 2023, 2025, 2026 et 2027 | **Validé** avec les SDK locaux : 0 erreur et aucun attribut en double ; les autres cibles restent à compiler sur Windows |
| Chargement dans AutoCAD 2015–2027 | **Non exécuté** |
| Inventaire AutoCAD (registre, dossiers, SDK, processus, bundle) | Logique testée hors Windows (9 tests) ; **lecture réelle à confirmer** sur le PC cible |
| Endpoints HTTP du bridge | Suite d'intégration C# **13/13** sous .NET 8 et .NET 10 ; reste à tester contre le plugin chargé dans AutoCAD |

Avant mise en production, exécutez sur un poste Windows de référence :

1. `-VerifyOnly` pour chaque année cible ;
2. le déploiement réel sur une seule version (ex. 2026) ;
3. `KJLASTUDIO_SELFTEST` dans AutoCAD ;
4. le rollback et la désinstallation ;
5. consignez les résultats dans `CHANGELOG.md`.

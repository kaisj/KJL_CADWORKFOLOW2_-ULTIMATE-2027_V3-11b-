import csprojRaw from '../../autocad_plugin/KJLAutomationStudioBridge/KJLAutomationStudioBridge.csproj?raw';
import pluginRaw from '../../autocad_plugin/KJLAutomationStudioBridge/BridgePlugin.cs?raw';
import contractsRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Core/BridgeContracts.cs?raw';
import commandsRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Commands/BridgeCommands.cs?raw';
import dispatcherRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Core/MainThreadDispatcher.cs?raw';
import serverRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Core/LoopbackHttpServer.cs?raw';
import jsonRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Core/BridgeJson.cs?raw';
import serviceRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Services/CadBridgeService.cs?raw';
import testCsprojRaw from '../../autocad_plugin/KJLAutomationStudioBridge.Tests/KJLAutomationStudioBridge.Tests.csproj?raw';
import testCsRaw from '../../autocad_plugin/KJLAutomationStudioBridge.Tests/BridgeIntegrationTests.cs?raw';
import selftestScrRaw from '../../autocad_plugin/KJLAutomationStudioBridge/Tests/selftest.scr?raw';
import ps1Raw from '../../scripts/Build-Verify-Deploy-Bridge.ps1?raw';
import verifyPs1Raw from '../../scripts/Verify-Bridge-Live.ps1?raw';
import batRaw from '../../scripts/deploy-bridge.bat?raw';
import flaskRaw from '../../backend/bridge_deployer.py?raw';
import pyVerifierRaw from '../../backend/bridge_verifier.py?raw';

export interface PluginSourceMeta {
  id: string;
  name: string;
  zipPath: string;
  group: 'C# Plugin' | 'Tests Réels' | 'Manifeste & Config' | 'Déploiement & Backend';
  lang: 'csharp' | 'xml' | 'json' | 'powershell' | 'batch' | 'python';
  role: string;
  generated?: boolean;
}

export const PLUGIN_FILE_META: PluginSourceMeta[] = [
  { id: 'csproj', name: 'KJLAutomationStudioBridge.csproj', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/KJLAutomationStudioBridge.csproj', group: 'C# Plugin', lang: 'xml', role: 'MSBuild SDK-style 2015–2027 (net45 → net10.0-windows)' },
  { id: 'plugin', name: 'BridgePlugin.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/BridgePlugin.cs', group: 'C# Plugin', lang: 'csharp', role: 'IExtensionApplication · Initialize / Terminate' },
  { id: 'contracts', name: 'BridgeContracts.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Core/BridgeContracts.cs', group: 'C# Plugin', lang: 'csharp', role: 'Identité unique + ICadBridgeService v1.3 + Config' },
  { id: 'commands', name: 'BridgeCommands.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Commands/BridgeCommands.cs', group: 'C# Plugin', lang: 'csharp', role: 'Commandes [CommandMethod] KJLASTUDIO_*' },
  { id: 'dispatcher', name: 'MainThreadDispatcher.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Core/MainThreadDispatcher.cs', group: 'C# Plugin', lang: 'csharp', role: 'Dispatch thread principal (Idle + WM_NULL)' },
  { id: 'server', name: 'LoopbackHttpServer.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Core/LoopbackHttpServer.cs', group: 'C# Plugin', lang: 'csharp', role: 'HTTP/1.1 TcpListener 127.0.0.1:5280 + /ping + /pipeline' },
  { id: 'service', name: 'CadBridgeService.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Services/CadBridgeService.cs', group: 'C# Plugin', lang: 'csharp', role: 'Briques AutoCAD, rollback selftest & ExecutePipeline' },
  { id: 'json', name: 'BridgeJson.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Core/BridgeJson.cs', group: 'C# Plugin', lang: 'csharp', role: 'JSON RFC 8259 zéro dépendance (anti DLL-hell)' },
  { id: 'testCsproj', name: 'KJLAutomationStudioBridge.Tests.csproj', zipPath: 'autocad_plugin/KJLAutomationStudioBridge.Tests/KJLAutomationStudioBridge.Tests.csproj', group: 'Tests Réels', lang: 'xml', role: 'Projet test C# autonome (0 NuGet, dotnet run)' },
  { id: 'testCs', name: 'BridgeIntegrationTests.cs', zipPath: 'autocad_plugin/KJLAutomationStudioBridge.Tests/BridgeIntegrationTests.cs', group: 'Tests Réels', lang: 'csharp', role: '13 tests TCP/HTTP + identité + rejet X-KJL-Token' },
  { id: 'selftestScr', name: 'selftest.scr', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Tests/selftest.scr', group: 'Tests Réels', lang: 'batch', role: 'Script NETLOAD + KJLASTUDIO_SELFTEST (accoreconsole)' },
  { id: 'verifyPs1', name: 'Verify-Bridge-Live.ps1', zipPath: 'scripts/Verify-Bridge-Live.ps1', group: 'Tests Réels', lang: 'powershell', role: 'Vérification live HTTP + anti-confusion + C#' },
  { id: 'pyVerifier', name: 'bridge_verifier.py', zipPath: 'backend/bridge_verifier.py', group: 'Tests Réels', lang: 'python', role: 'Vérificateur Python stdlib (PE32+, .bundle, 12 sondes)' },
  { id: 'packageXml', name: 'PackageContents.xml', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Bundle/PackageContents.xml', group: 'Manifeste & Config', lang: 'xml', role: 'Manifeste Autoloader GUID uniques & SeriesMin/Max', generated: true },
  { id: 'bridgeCfg', name: 'bridge.config.json', zipPath: 'autocad_plugin/KJLAutomationStudioBridge/Bundle/Contents/bridge.config.json', group: 'Manifeste & Config', lang: 'json', role: 'Config runtime (appId, port 5280, authHeader)', generated: true },
  { id: 'ps1', name: 'Build-Verify-Deploy-Bridge.ps1', zipPath: 'scripts/Build-Verify-Deploy-Bridge.ps1', group: 'Déploiement & Backend', lang: 'powershell', role: 'Pipeline Build → 10 Gates (anti-conflit) → Swap NTFS' },
  { id: 'bat', name: 'deploy-bridge.bat', zipPath: 'scripts/deploy-bridge.bat', group: 'Déploiement & Backend', lang: 'batch', role: 'Lanceur Windows 1-clic (Bypass policy)' },
  { id: 'flask', name: 'bridge_deployer.py', zipPath: 'backend/bridge_deployer.py', group: 'Déploiement & Backend', lang: 'python', role: 'Blueprint Flask /api/bridge (inventaire + deploy)' },
];

export const INITIAL_EDITABLE_SOURCES: Record<string, string> = {
  csproj: csprojRaw,
  plugin: pluginRaw,
  contracts: contractsRaw,
  commands: commandsRaw,
  dispatcher: dispatcherRaw,
  server: serverRaw,
  service: serviceRaw,
  json: jsonRaw,
  testCsproj: testCsprojRaw,
  testCs: testCsRaw,
  selftestScr: selftestScrRaw,
  verifyPs1: verifyPs1Raw,
  pyVerifier: pyVerifierRaw,
  ps1: ps1Raw,
  bat: batRaw,
  flask: flaskRaw,
};

export interface CustomCommandSpec {
  name: string;
  description: string;
  writeMode: boolean;
  flag: 'Modal' | 'Session' | 'UsePickSet';
  groupName?: string;
}

export const CUSTOM_CMD_ANCHOR = '// [KJL_AUTOSTUDIO_CUSTOM_COMMANDS_ANCHOR]';

export function buildCustomCommandSnippet(spec: CustomCommandSpec): string {
  const clean = spec.name.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const group = (spec.groupName || 'KJLAUTOSTUDIO').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_') || 'KJLAUTOSTUDIO';
  const methodName = 'Run_' + clean.split('_').filter(Boolean).map(p => p[0] + p.slice(1).toLowerCase()).join('');
  const flagExpr = spec.flag === 'Session'
    ? 'CommandFlags.Session'
    : spec.flag === 'UsePickSet'
      ? 'CommandFlags.Modal | CommandFlags.UsePickSet'
      : 'CommandFlags.Modal';
  const openMode = spec.writeMode ? 'Autodesk.AutoCAD.DatabaseServices.OpenMode.ForWrite' : 'Autodesk.AutoCAD.DatabaseServices.OpenMode.ForRead';
  const desc = (spec.description || 'Commande personnalisée KJL AutoCAD Automation Studio').replace(/\r?\n/g, ' ');

  return [
    `        /// <summary>${desc} (compatible AutoCAD 2015 net45 -> 2027 net10.0)</summary>`,
    `        [CommandMethod("${group}", "${clean}", ${flagExpr})]`,
    `        public void ${methodName}()`,
    `        {`,
    `            var doc = Autodesk.AutoCAD.ApplicationServices.Application.DocumentManager.MdiActiveDocument;`,
    `            if (doc == null) { BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Aucun document actif."); return; }`,
    `            using (doc.LockDocument())`,
    `            using (var tr = doc.Database.TransactionManager.StartTransaction())`,
    `            {`,
    `                var bt = (Autodesk.AutoCAD.DatabaseServices.BlockTable)tr.GetObject(doc.Database.BlockTableId, Autodesk.AutoCAD.DatabaseServices.OpenMode.ForRead);`,
    `                var ms = (Autodesk.AutoCAD.DatabaseServices.BlockTableRecord)tr.GetObject(bt[Autodesk.AutoCAD.DatabaseServices.BlockTableRecord.ModelSpace], ${openMode});`,
    `                int count = 0;`,
    `                foreach (Autodesk.AutoCAD.DatabaseServices.ObjectId id in ms) { if (!id.IsErased) count++; }`,
    `                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO:${clean}] ${spec.writeMode ? 'Ecriture' : 'Lecture'} OK — " + count + " entite(s) ModelSpace.");`,
    `                tr.Commit();`,
    `            }`,
    `        }`,
    ``,
  ].join('\n');
}

export function extractCommandsFromSource(commandsCs: string): string[] {
  const found: string[] = [];
  const re = /\[CommandMethod\(\s*(?:"[^"]*"\s*,\s*)?"([A-Za-z0-9_]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(commandsCs)) !== null) {
    if (!found.includes(m[1])) found.push(m[1]);
  }
  return found;
}

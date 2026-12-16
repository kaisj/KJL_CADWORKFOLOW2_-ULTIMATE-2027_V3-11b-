using System;
using System.Collections.Generic;
using Autodesk.AutoCAD.Runtime;
using KJL.AutomationStudio.Bridge.Core;

[assembly: CommandClass(typeof(KJL.AutomationStudio.Bridge.Commands.BridgeCommands))]

namespace KJL.AutomationStudio.Bridge.Commands
{
    /// <summary>
    /// Commandes AutoCAD natives propres a KJL AutoCAD Automation Studio.
    /// Prefixe unique KJLASTUDIO_ et groupe KJLAUTOSTUDIO : zero collision avec KJLProTools ou d'autres plugins KJL.
    /// </summary>
    public sealed class BridgeCommands
    {
        [CommandMethod("KJLAUTOSTUDIO", "KJLASTUDIO_START", CommandFlags.Session)]
        public void StartBridge()
        {
            var plugin = BridgePlugin.Instance;
            if (plugin == null)
            {
                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Plugin non initialise.");
                return;
            }
            if (plugin.StartServerSafe())
            {
                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Serveur actif sur http://127.0.0.1:" + plugin.Server.BoundPort + " (id=" + plugin.Config.AppId + ")");
            }
        }

        [CommandMethod("KJLAUTOSTUDIO", "KJLASTUDIO_STOP", CommandFlags.Session)]
        public void StopBridge()
        {
            var plugin = BridgePlugin.Instance;
            if (plugin == null) return;
            plugin.StopServerSafe();
            BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Serveur arrete proprement.");
        }

        [CommandMethod("KJLAUTOSTUDIO", "KJLASTUDIO_RESTART", CommandFlags.Session)]
        public void RestartBridge()
        {
            var plugin = BridgePlugin.Instance;
            if (plugin == null) return;
            plugin.StopServerSafe();
            if (plugin.StartServerSafe())
            {
                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Serveur redemarre sur http://127.0.0.1:" + plugin.Server.BoundPort);
            }
        }

        [CommandMethod("KJLAUTOSTUDIO", "KJLASTUDIO_STATUS", CommandFlags.Modal | CommandFlags.NoHistory)]
        public void ShowStatus()
        {
            var plugin = BridgePlugin.Instance;
            if (plugin == null)
            {
                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO] Etat : NON CHARGE");
                return;
            }
            bool running = plugin.Server != null && plugin.Server.IsRunning;
            BridgePlugin.WriteLine(string.Format(
                "[KJL-AUTOSTUDIO] {0} v{1} | Id: {2} | Cible: {3} | Etat: {4} | Endpoint: http://127.0.0.1:{5} | Requetes: {6} | Auth: {7}",
                plugin.Config.BundleName,
                BridgePlugin.PluginVersion,
                plugin.Config.AppId,
                BridgePlugin.TargetSeries,
                running ? "ACTIF" : "ARRETE",
                running ? plugin.Server.BoundPort : plugin.Config.Port,
                plugin.Server != null ? plugin.Server.TotalRequests : 0,
                plugin.Config.RequireToken ? plugin.Config.AuthHeader : "LOCAL-OPEN"));
        }

        [CommandMethod("KJLAUTOSTUDIO", "KJLASTUDIO_SELFTEST", CommandFlags.Modal)]
        public void RunSelfTest()
        {
            var plugin = BridgePlugin.Instance;
            if (plugin == null || plugin.CadService == null)
            {
                BridgePlugin.WriteLine("[KJL-AUTOSTUDIO][SELFTEST] ECHEC : service indisponible.");
                return;
            }
            Dictionary<string, object> report = plugin.CadService.RunSelfTest();
            bool ok = report.ContainsKey("passed") && report["passed"] is bool && (bool)report["passed"];
            BridgePlugin.WriteLine("[KJL-AUTOSTUDIO][SELFTEST] " + (ok ? "PASS" : "FAIL") + " -> " + BridgeJson.Serialize(report));
        }

        // [KJL_AUTOSTUDIO_CUSTOM_COMMANDS_ANCHOR] — Les commandes generees depuis le Bridge Studio s'inserent ici.
    }
}

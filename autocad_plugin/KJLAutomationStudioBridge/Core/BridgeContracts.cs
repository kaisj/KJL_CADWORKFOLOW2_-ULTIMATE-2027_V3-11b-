using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;

namespace KJL.AutomationStudio.Bridge.Core
{
    /// <summary>
    /// Identite unique et metadonnees runtime du plugin KJL AutoCAD Automation Studio.
    /// Evite toute confusion ou collision avec d'autres plugins KJL (ex. KJLProToolsBridge, KJLCadBridge).
    /// Zero dependance Autodesk pour permettre les tests TCP/HTTP autonomes.
    /// </summary>
    public static class BridgeRuntimeInfo
    {
        public const string ContractVersion = "1.3";
        public const string DefaultAppId = "kjl-automation-studio-bridge";
        public const string DefaultServiceName = "KJLAutomationStudioBridge";
        public const string DefaultProductCode = "{0BA4B1BA-2CCD-44DE-80E8-77161DAF637E}";
        public const string DefaultUpgradeCode = "{EDA3241E-EF22-4A2B-996F-1B42084C0171}";
        public const string DefaultCommandGroup = "KJLAUTOSTUDIO";
        public const string DefaultCommandPrefix = "KJLASTUDIO_";
        public const string DefaultAuthHeader = "X-KJL-Studio-Token";
        public const int DefaultPort = 5280;

        public static string AppId = DefaultAppId;
        public static string ServiceName = DefaultServiceName;
        public static string BundleName = DefaultServiceName;
        public static string ProductCode = DefaultProductCode;
        public static string CommandPrefix = DefaultCommandPrefix;
        public static string AuthHeader = DefaultAuthHeader;
        public static string Version = "3.0.0";
        public static string TargetSeries = "R25.1 (2026 / net8.0-windows)";
        public static DateTime StartedAtUtc = DateTime.UtcNow;
        public static bool IsRealAutoCadHost = false;
    }

    /// <summary>
    /// Configuration runtime chargee depuis Contents/bridge.config.json (ou valeurs par defaut isolees).
    /// </summary>
    public sealed class BridgeConfig
    {
        public string Host { get; set; } = "127.0.0.1";
        public int Port { get; set; } = BridgeRuntimeInfo.DefaultPort;
        public string AppId { get; set; } = BridgeRuntimeInfo.DefaultAppId;
        public string BundleName { get; set; } = BridgeRuntimeInfo.DefaultServiceName;
        public string ProductCode { get; set; } = BridgeRuntimeInfo.DefaultProductCode;
        public string CommandPrefix { get; set; } = BridgeRuntimeInfo.DefaultCommandPrefix;
        public string AuthHeader { get; set; } = BridgeRuntimeInfo.DefaultAuthHeader;
        public bool AutoStart { get; set; } = true;
        public bool RequireToken { get; set; } = true;
        public string AuthToken { get; set; } = "";
        public string[] AllowedOrigins { get; set; } = new[] { "http://localhost:5173", "http://127.0.0.1:5173" };
        public int RequestTimeoutMs { get; set; } = 15000;
        public int MaxPayloadBytes { get; set; } = 10 * 1024 * 1024;

        public static BridgeConfig LoadNearAssembly()
        {
            var cfg = new BridgeConfig();
            try
            {
                string asmDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? "";
                // Dossier utilisateur dedie a KJL AutoCAD Automation Studio (jamais partage avec d'autres plugins KJL).
                string[] candidates = new[]
                {
                    Path.Combine(asmDir, "bridge.config.json"),
                    Path.GetFullPath(Path.Combine(asmDir, "..", "..", "bridge.config.json")),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "KJLAutomationStudio", "bridge.config.json")
                };

                foreach (string path in candidates)
                {
                    if (!File.Exists(path)) continue;
                    var dict = BridgeJson.ParseObject(File.ReadAllText(path, Encoding.UTF8));
                    if (dict == null) continue;

                    int port;
                    if (dict.ContainsKey("port") && int.TryParse(Convert.ToString(dict["port"]), out port) && port >= 1024 && port <= 65535)
                        cfg.Port = port;
                    if (dict.ContainsKey("appId") && !string.IsNullOrWhiteSpace(Convert.ToString(dict["appId"])))
                        cfg.AppId = Convert.ToString(dict["appId"]).Trim();
                    if (dict.ContainsKey("bundleName") && !string.IsNullOrWhiteSpace(Convert.ToString(dict["bundleName"])))
                        cfg.BundleName = Convert.ToString(dict["bundleName"]).Trim();
                    if (dict.ContainsKey("productCode") && !string.IsNullOrWhiteSpace(Convert.ToString(dict["productCode"])))
                        cfg.ProductCode = Convert.ToString(dict["productCode"]).Trim();
                    if (dict.ContainsKey("commandPrefix") && !string.IsNullOrWhiteSpace(Convert.ToString(dict["commandPrefix"])))
                        cfg.CommandPrefix = Convert.ToString(dict["commandPrefix"]).Trim();
                    if (dict.ContainsKey("authHeader") && !string.IsNullOrWhiteSpace(Convert.ToString(dict["authHeader"])))
                        cfg.AuthHeader = Convert.ToString(dict["authHeader"]).Trim();
                    if (dict.ContainsKey("autoStart") && dict["autoStart"] is bool)
                        cfg.AutoStart = (bool)dict["autoStart"];
                    if (dict.ContainsKey("requireToken") && dict["requireToken"] is bool)
                        cfg.RequireToken = (bool)dict["requireToken"];
                    if (dict.ContainsKey("authToken") && dict["authToken"] != null)
                        cfg.AuthToken = Convert.ToString(dict["authToken"]);
                    if (dict.ContainsKey("allowedOrigins") && dict["allowedOrigins"] is List<object>)
                    {
                        var origins = new List<string>();
                        foreach (object item in (List<object>)dict["allowedOrigins"])
                        {
                            string origin = Convert.ToString(item);
                            if (!string.IsNullOrWhiteSpace(origin)) origins.Add(origin.Trim());
                        }
                        if (origins.Count > 0) cfg.AllowedOrigins = origins.ToArray();
                    }
                    int timeout;
                    if (dict.ContainsKey("requestTimeoutMs") && int.TryParse(Convert.ToString(dict["requestTimeoutMs"]), out timeout) && timeout >= 1000)
                        cfg.RequestTimeoutMs = timeout;
                    int maxBytes;
                    if (dict.ContainsKey("maxPayloadBytes") && int.TryParse(Convert.ToString(dict["maxPayloadBytes"]), out maxBytes) && maxBytes >= 1024)
                        cfg.MaxPayloadBytes = maxBytes;
                    break;
                }
            }
            catch
            {
                // Repli sur la configuration loopback isolee par defaut.
            }

            // Securite absolue : loopback et authentification ne sont pas desactivables par configuration.
            cfg.Host = "127.0.0.1";
            cfg.RequireToken = true;
            return cfg;
        }
    }

    /// <summary>
    /// Contrat de dispatch vers le thread principal AutoCAD.
    /// </summary>
    public interface IBridgeDispatcher
    {
        int PendingCount { get; }
        int MainThreadId { get; }
        bool IsOnMainThread { get; }
        Task<T> InvokeAsync<T>(Func<T> action, int timeoutMs);
    }

    /// <summary>
    /// Contrat des operations CAD exposees par le serveur HTTP loopback (v1.3).
    /// </summary>
    public interface ICadBridgeService
    {
        Dictionary<string, object> RunSelfTest();
        Dictionary<string, object> GetActiveDocument();
        Dictionary<string, object> GetLayers();
        Dictionary<string, object> CreateLayer(Dictionary<string, object> req);
        Dictionary<string, object> SetLayerState(Dictionary<string, object> req);
        Dictionary<string, object> GetBlocks();
        Dictionary<string, object> QuerySelection(Dictionary<string, object> req);
        Dictionary<string, object> CreateEntity(Dictionary<string, object> req);
        Dictionary<string, object> ModifyEntities(Dictionary<string, object> req);
        Dictionary<string, object> AuditDrawing(Dictionary<string, object> req);
        Dictionary<string, object> ExecuteCommand(Dictionary<string, object> req);
        Dictionary<string, object> ExecutePipeline(Dictionary<string, object> req);
    }
}

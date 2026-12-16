using System;
using System.Reflection;
using System.Text;
using System.Threading;
using Autodesk.AutoCAD.Runtime;
using KJL.AutomationStudio.Bridge.Core;
using KJL.AutomationStudio.Bridge.Services;
using AcadApp = Autodesk.AutoCAD.ApplicationServices.Application;
using SysException = System.Exception;

// Attribut d'entree explicite : evite a AutoCAD de scanner tous les types de l'assembly au chargement.
[assembly: ExtensionApplication(typeof(KJL.AutomationStudio.Bridge.BridgePlugin))]

namespace KJL.AutomationStudio.Bridge
{
    /// <summary>
    /// Point d'entree principal du plugin AutoCAD (2015 R20.0 -> 2027 R26.0).
    /// </summary>
    public sealed class BridgePlugin : IExtensionApplication
    {
        private static readonly object SyncRoot = new object();
        public static BridgePlugin Instance { get; private set; }

        public BridgeConfig Config { get; private set; }
        public MainThreadDispatcher Dispatcher { get; private set; }
        public ICadBridgeService CadService { get; private set; }
        public LoopbackHttpServer Server { get; private set; }
        public DateTime StartedAtUtc { get; private set; }

        public static string PluginVersion
        {
            get
            {
                Version v = Assembly.GetExecutingAssembly().GetName().Version;
                return v != null ? v.ToString(3) : "3.0.0";
            }
        }

        public static string TargetSeries
        {
            get
            {
#if ACAD2015
                return "R20.0 (2015 / net45)";
#elif ACAD2016
                return "R20.1 (2016 / net45)";
#elif ACAD2017
                return "R21.0 (2017 / net46)";
#elif ACAD2018
                return "R22.0 (2018 / net46)";
#elif ACAD2019
                return "R23.0 (2019 / net47)";
#elif ACAD2020
                return "R23.1 (2020 / net47)";
#elif ACAD2021
                return "R24.0 (2021 / net48)";
#elif ACAD2022
                return "R24.1 (2022 / net48)";
#elif ACAD2023
                return "R24.2 (2023 / net48)";
#elif ACAD2024
                return "R24.3 (2024 / net48)";
#elif ACAD2025
                return "R25.0 (2025 / net8.0-windows)";
#elif ACAD2026
                return "R25.1 (2026 / net8.0-windows)";
#elif ACAD2027
                return "R26.0 (2027 / net10.0-windows)";
#else
                return "R25.1 (generic)";
#endif
            }
        }

        public void Initialize()
        {
            lock (SyncRoot)
            {
                Instance = this;
                StartedAtUtc = DateTime.UtcNow;

                Config = BridgeConfig.LoadNearAssembly();
                BridgeRuntimeInfo.AppId = Config.AppId;
                BridgeRuntimeInfo.ServiceName = Config.BundleName;
                BridgeRuntimeInfo.BundleName = Config.BundleName;
                BridgeRuntimeInfo.ProductCode = Config.ProductCode;
                BridgeRuntimeInfo.CommandPrefix = Config.CommandPrefix;
                BridgeRuntimeInfo.AuthHeader = Config.AuthHeader;
                BridgeRuntimeInfo.Version = PluginVersion;
                BridgeRuntimeInfo.TargetSeries = TargetSeries;
                BridgeRuntimeInfo.StartedAtUtc = StartedAtUtc;
                BridgeRuntimeInfo.IsRealAutoCadHost = true;

#if NETCORE_ACAD
                // Sous .NET 8 / .NET 10, la page de codes Windows-1252 doit etre enregistree explicitement.
                Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
#endif
                Dispatcher = new MainThreadDispatcher(System.Threading.SynchronizationContext.Current);
                Dispatcher.Attach();

                CadService = new CadBridgeService(Dispatcher);
                Server = new LoopbackHttpServer(Config, Dispatcher, CadService);

                if (Config.AutoStart)
                {
                    StartServerSafe();
                }

                WriteLine(string.Format(
                    "[KJL-AUTOSTUDIO] {0} v{1} (id={2}, contrat {3}) — {4} — {5}",
                    Config.BundleName,
                    PluginVersion,
                    Config.AppId,
                    BridgeRuntimeInfo.ContractVersion,
                    TargetSeries,
                    Server.IsRunning ? "http://127.0.0.1:" + Server.BoundPort : "en attente (" + Config.CommandPrefix + "START)"));
            }
        }

        public void Terminate()
        {
            lock (SyncRoot)
            {
                try { if (Server != null) Server.Stop(); } catch { }
                try { if (Dispatcher != null) Dispatcher.Detach(); } catch { }
                Instance = null;
            }
        }

        public bool StartServerSafe()
        {
            try
            {
                if (Server == null) return false;
                if (!Server.IsRunning) Server.Start();
                return true;
            }
            catch (SysException ex)
            {
                WriteLine("[KJL-AUTOSTUDIO] ERREUR demarrage serveur (verifiez le port et AuthToken dans bridge.config.json) : " + ex.Message);
                return false;
            }
        }

        public void StopServerSafe()
        {
            try
            {
                if (Server != null && Server.IsRunning) Server.Stop();
            }
            catch (SysException ex)
            {
                WriteLine("[KJL-AUTOSTUDIO] ERREUR arret serveur : " + ex.Message);
            }
        }

        public static void WriteLine(string message)
        {
            try
            {
                var doc = AcadApp.DocumentManager.MdiActiveDocument;
                if (doc != null && doc.Editor != null)
                {
                    doc.Editor.WriteMessage("\n" + message);
                }
            }
            catch
            {
                // Aucun document actif au tout debut du chargement Autoloader.
            }
        }
    }
}

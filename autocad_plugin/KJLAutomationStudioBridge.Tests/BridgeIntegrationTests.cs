using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using KJL.AutomationStudio.Bridge.Core;

namespace KJL.AutomationStudio.Bridge.Tests
{
    /// <summary>
    /// Execute de vrais tests d'integration sur le vrai LoopbackHttpServer (sockets TCP 127.0.0.1)
    /// et le vrai BridgeJson (RFC 8259), avant tout deploiement dans ApplicationPlugins.
    /// Retourne code 0 si 100% PASS, code 1 sinon.
    /// </summary>
    internal static class Program
    {
        private sealed class InlineDispatcher : IBridgeDispatcher
        {
            private readonly int _id = Thread.CurrentThread.ManagedThreadId;
            public bool ForceTimeout { get; set; }
            public int PendingCount { get { return 0; } }
            public int MainThreadId { get { return _id; } }
            public bool IsOnMainThread { get { return Thread.CurrentThread.ManagedThreadId == _id; } }
            public Task<T> InvokeAsync<T>(Func<T> action, int timeoutMs)
            {
                if (ForceTimeout)
                {
                    var tcs = new TaskCompletionSource<T>();
                    tcs.SetException(new TimeoutException("Timeout test " + timeoutMs + " ms"));
                    return tcs.Task;
                }
                return Task.Run(action);
            }
        }

        private sealed class ProbeCadService : ICadBridgeService
        {
            public Dictionary<string, object> RunSelfTest() { return new Dictionary<string, object> { { "ok", true }, { "passed", true }, { "checks", new object[0] } }; }
            public Dictionary<string, object> GetActiveDocument() { return new Dictionary<string, object> { { "ok", true }, { "document", new Dictionary<string, object> { { "name", "PROBE.dwg" }, { "identity", "GUID-PROBE" } } } }; }
            public Dictionary<string, object> GetLayers() { return new Dictionary<string, object> { { "ok", true }, { "count", 1 }, { "layers", new object[] { new Dictionary<string, object> { { "handle", "10" }, { "name", "0" } } } } }; }
            public Dictionary<string, object> CreateLayer(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "created", false }, { "simulation", true } }; }
            public Dictionary<string, object> SetLayerState(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "name", req.ContainsKey("name") ? req["name"] : "0" } }; }
            public Dictionary<string, object> GetBlocks() { return new Dictionary<string, object> { { "ok", true }, { "count", 0 }, { "blocks", new object[0] } }; }
            public Dictionary<string, object> QuerySelection(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "totalMatched", 0 }, { "entities", new object[0] } }; }
            public Dictionary<string, object> CreateEntity(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "created", false }, { "simulation", true } }; }
            public Dictionary<string, object> ModifyEntities(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "modified", 0 } }; }
            public Dictionary<string, object> AuditDrawing(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "score", 100 }, { "issues", new object[0] } }; }
            public Dictionary<string, object> ExecuteCommand(Dictionary<string, object> req) { return new Dictionary<string, object> { { "ok", true }, { "queued", req.ContainsKey("command") ? req["command"] : "" } }; }
            public Dictionary<string, object> ExecutePipeline(Dictionary<string, object> req)
            {
                var steps = req.ContainsKey("steps") ? req["steps"] as List<object> : null;
                if (steps == null) throw new ArgumentException("steps requis");
                return new Dictionary<string, object> { { "ok", true }, { "simulation", true }, { "committed", false }, { "stepCount", steps.Count } };
            }
        }

        private static int Main(string[] args)
        {
            string jsonOut = null;
            for (int i = 0; i < args.Length - 1; i++)
                if (args[i] == "--json") jsonOut = args[i + 1];

            var results = new List<Dictionary<string, object>>();
            int passed = 0, failed = 0;

            Action<string, Action> run = (name, fn) =>
            {
                var sw = Stopwatch.StartNew();
                try
                {
                    fn();
                    passed++;
                    Console.WriteLine("[PASS] " + name + " (" + sw.ElapsedMilliseconds + " ms)");
                    results.Add(new Dictionary<string, object> { { "name", name }, { "ok", true }, { "ms", sw.ElapsedMilliseconds } });
                }
                catch (Exception ex)
                {
                    failed++;
                    Console.WriteLine("[FAIL] " + name + " -> " + ex.Message);
                    results.Add(new Dictionary<string, object> { { "name", name }, { "ok", false }, { "ms", sw.ElapsedMilliseconds }, { "error", ex.Message } });
                }
            };

            run("JSON_Roundtrip_UTF8_Escapes", () =>
            {
                var src = new Dictionary<string, object>
                {
                    { "txt", "Étage R+2 \"A\\B\"\n\tOK" },
                    { "num", -123.456 },
                    { "flag", true },
                    { "nil", null },
                    { "arr", new object[] { 1, 2, "trois" } }
                };
                var back = BridgeJson.ParseObject(BridgeJson.Serialize(src));
                Assert(Convert.ToString(back["txt"]) == "Étage R+2 \"A\\B\"\n\tOK", "UTF-8/escape mismatch");
                Assert(Math.Abs(Convert.ToDouble(back["num"]) + 123.456) < 1e-9, "float mismatch");
                Assert(back["nil"] == null, "null mismatch");
            });

            run("JSON_Rejects_Malformed", () =>
            {
                bool threw = false;
                try { BridgeJson.ParseObject("{bad json"); } catch (FormatException) { threw = true; }
                Assert(threw, "FormatException attendue");
            });

            var disp = new InlineDispatcher();
            var cfg = new BridgeConfig { Port = 0, RequireToken = true, AuthToken = "secret_kjl_12345", MaxPayloadBytes = 4096, RequestTimeoutMs = 2000 };
            var server = new LoopbackHttpServer(cfg, disp, new ProbeCadService());
            server.Start();
            int port = server.BoundPort;

            try
            {
                run("TCP_Health_Loopback_And_NotSimulated", () =>
                {
                    var r = RawHttp(port, "GET", "/health", null, null);
                    Assert(r.Item1 == 200, "HTTP " + r.Item1);
                    var d = BridgeJson.ParseObject(r.Item3);
                    Assert((bool)d["ok"] && !(bool)d["simulated"], "simulated doit etre false");
                    Assert(Convert.ToString(d["host"]) == "127.0.0.1", "host != 127.0.0.1");
                    Assert(Convert.ToString(d["appId"]) == BridgeRuntimeInfo.DefaultAppId, "appId inattendu");
                    Assert(Convert.ToString(d["service"]) == BridgeRuntimeInfo.DefaultServiceName, "service inattendu");
                    Assert(Convert.ToInt32(d["pid"]) > 0, "pid invalide");
                });

                run("TCP_Ping_Nonce_Echo", () =>
                {
                    string nonce = Guid.NewGuid().ToString("N");
                    var r = RawHttp(port, "GET", "/api/v1/ping?nonce=" + nonce, null, null);
                    Assert(r.Item1 == 200, "HTTP " + r.Item1);
                    var d = BridgeJson.ParseObject(r.Item3);
                    Assert(Convert.ToString(d["nonce"]) == nonce, "nonce non echo");
                });

                run("TCP_Auth_401_Without_Or_Wrong_Token", () =>
                {
                    var failClosed = new LoopbackHttpServer(new BridgeConfig { Port = 0, RequireToken = true, AuthToken = "" }, disp, new ProbeCadService());
                    bool refused = false;
                    try { failClosed.Start(); } catch (InvalidOperationException) { refused = true; } finally { failClosed.Stop(); }
                    Assert(refused, "Un jeton vide doit empecher le demarrage du bridge");
                    var r1 = RawHttp(port, "GET", "/api/v1/layers", null, null);
                    Assert(r1.Item1 == 401, "Attendu 401 sans token, recu " + r1.Item1);
                    var r2 = RawHttp(port, "GET", "/api/v1/layers", null, new Dictionary<string, string> { { "X-KJL-Studio-Token", "wrong" } });
                    Assert(r2.Item1 == 401, "Attendu 401 mauvais token, recu " + r2.Item1);
                    var r3 = RawHttp(port, "GET", "/api/v1/layers", null, new Dictionary<string, string> { { "X-KJL-Token", "secret_kjl_12345" } });
                    Assert(r3.Item1 == 401, "Attendu 401 avec ancien en-tete X-KJL-Token, recu " + r3.Item1);
                });

                var auth = new Dictionary<string, string> { { "X-KJL-Studio-Token", "secret_kjl_12345" } };

                run("TCP_Auth_200_With_Valid_Token", () =>
                {
                    var r = RawHttp(port, "GET", "/api/v1/capabilities", null, auth);
                    Assert(r.Item1 == 200, "HTTP " + r.Item1);
                    var d = BridgeJson.ParseObject(r.Item3);
                    Assert((bool)d["supportsAtomicPipeline"], "supportsAtomicPipeline attendu");
                });

                run("TCP_CORS_Allows_Localhost_Blocks_External", () =>
                {
                    var ok = RawHttp(port, "OPTIONS", "/health", null, new Dictionary<string, string> { { "Origin", "http://localhost:5173" } });
                    Assert(ok.Item1 == 204 && ok.Item2.IndexOf("Access-Control-Allow-Origin: http://localhost:5173", StringComparison.OrdinalIgnoreCase) >= 0, "CORS local refuse");
                    var bad = RawHttp(port, "OPTIONS", "/health", null, new Dictionary<string, string> { { "Origin", "https://evil.example.com" } });
                    Assert(bad.Item1 == 403 && bad.Item2.IndexOf("Access-Control-Allow-Origin", StringComparison.OrdinalIgnoreCase) < 0, "CORS externe autorise a tort");
                    var subdomain = RawHttp(port, "OPTIONS", "/health", null, new Dictionary<string, string> { { "Origin", "http://localhost.evil.example" } });
                    Assert(subdomain.Item1 == 403 && subdomain.Item2.IndexOf("Access-Control-Allow-Origin", StringComparison.OrdinalIgnoreCase) < 0, "Contournement localhost.evil accepte");
                    var ipSubdomain = RawHttp(port, "OPTIONS", "/health", null, new Dictionary<string, string> { { "Origin", "http://127.0.0.1.evil.example" } });
                    Assert(ipSubdomain.Item1 == 403 && ipSubdomain.Item2.IndexOf("Access-Control-Allow-Origin", StringComparison.OrdinalIgnoreCase) < 0, "Contournement 127.0.0.1.evil accepte");
                });

                run("TCP_InvalidJson_400_And_NotFound_404", () =>
                {
                    var r400 = RawHttp(port, "POST", "/api/v1/selection/query", "{invalid", auth);
                    Assert(r400.Item1 == 400, "Attendu 400, recu " + r400.Item1);
                    var r404 = RawHttp(port, "GET", "/api/v1/does-not-exist", null, auth);
                    Assert(r404.Item1 == 404, "Attendu 404, recu " + r404.Item1);
                });

                run("TCP_PayloadTooLarge_413", () =>
                {
                    string big = "{\"x\":\"" + new string('A', 6000) + "\"}";
                    var r = RawHttp(port, "POST", "/api/v1/selection/query", big, auth);
                    Assert(r.Item1 == 413, "Attendu 413, recu " + r.Item1);
                });

                run("TCP_Pipeline_Route_And_Validation", () =>
                {
                    var rOk = RawHttp(port, "POST", "/api/v1/pipeline/execute", "{\"simulation\":true,\"steps\":[{\"op\":\"select\"},{\"op\":\"guard\"}]}", auth);
                    Assert(rOk.Item1 == 200, "HTTP " + rOk.Item1);
                    Assert(Convert.ToInt32(BridgeJson.ParseObject(rOk.Item3)["stepCount"]) == 2, "stepCount != 2");
                    var rBad = RawHttp(port, "POST", "/api/v1/pipeline/execute", "{}", auth);
                    Assert(rBad.Item1 == 400, "Attendu 400 sans steps, recu " + rBad.Item1);
                });

                run("TCP_Timeout_Maps_To_504", () =>
                {
                    disp.ForceTimeout = true;
                    try
                    {
                        var r = RawHttp(port, "GET", "/api/v1/document/active", null, auth);
                        Assert(r.Item1 == 504, "Attendu 504, recu " + r.Item1);
                    }
                    finally { disp.ForceTimeout = false; }
                });

                run("TCP_Concurrent_Burst_12_Requests", () =>
                {
                    long before = server.TotalRequests;
                    var tasks = new Task[12];
                    for (int i = 0; i < tasks.Length; i++)
                    {
                        tasks[i] = Task.Run(() =>
                        {
                            var r = RawHttp(port, "GET", "/health", null, null);
                            Assert(r.Item1 == 200, "Burst HTTP " + r.Item1);
                        });
                    }
                    Task.WaitAll(tasks);
                    Assert(server.TotalRequests >= before + 12, "Compteur totalRequests non incremente");
                });
            }
            finally
            {
                server.Stop();
            }

            run("TCP_Clean_Shutdown_Releases_Port", () =>
            {
                Assert(!server.IsRunning, "Serveur encore marque actif");
                var probe = new TcpListener(IPAddress.Loopback, port);
                probe.Start();
                probe.Stop();
            });

            var summary = new Dictionary<string, object>
            {
                { "ok", failed == 0 }, { "passed", passed }, { "failed", failed },
                { "total", passed + failed }, { "tests", results }
            };
            if (!string.IsNullOrEmpty(jsonOut))
                File.WriteAllText(jsonOut, BridgeJson.Serialize(summary), new UTF8Encoding(false));

            Console.WriteLine(string.Format("RESULTAT: {0}/{1} PASS ({2} FAIL)", passed, passed + failed, failed));
            return failed == 0 ? 0 : 1;
        }

        private static Tuple<int, string, string> RawHttp(int port, string method, string path, string body, Dictionary<string, string> headers)
        {
            byte[] bodyBytes = body != null ? Encoding.UTF8.GetBytes(body) : new byte[0];
            var sb = new StringBuilder();
            sb.Append(method).Append(' ').Append(path).Append(" HTTP/1.1\r\n");
            sb.Append("Host: 127.0.0.1:").Append(port).Append("\r\n");
            sb.Append("Connection: close\r\n");
            if (body != null)
            {
                sb.Append("Content-Type: application/json\r\n");
                sb.Append("Content-Length: ").Append(bodyBytes.Length).Append("\r\n");
            }
            if (headers != null)
                foreach (var kv in headers) sb.Append(kv.Key).Append(": ").Append(kv.Value).Append("\r\n");
            sb.Append("\r\n");

            using (var client = new TcpClient())
            {
                client.Connect(IPAddress.Loopback, port);
                using (var ns = client.GetStream())
                {
                    byte[] hb = Encoding.ASCII.GetBytes(sb.ToString());
                    ns.Write(hb, 0, hb.Length);
                    if (bodyBytes.Length > 0) ns.Write(bodyBytes, 0, bodyBytes.Length);
                    ns.Flush();

                    using (var ms = new MemoryStream())
                    {
                        var buf = new byte[4096];
                        int n;
                        while ((n = ns.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
                        string raw = Encoding.UTF8.GetString(ms.ToArray());
                        int sep = raw.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                        string hdr = sep >= 0 ? raw.Substring(0, sep) : raw;
                        string bdy = sep >= 0 ? raw.Substring(sep + 4) : "";
                        string[] first = hdr.Split(new[] { ' ' }, 3);
                        int code = first.Length >= 2 ? int.Parse(first[1]) : 0;
                        return Tuple.Create(code, hdr, bdy);
                    }
                }
            }
        }

        private static void Assert(bool cond, string msg)
        {
            if (!cond) throw new InvalidOperationException(msg);
        }
    }
}

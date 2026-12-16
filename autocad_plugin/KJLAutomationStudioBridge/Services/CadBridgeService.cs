using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using Autodesk.AutoCAD.ApplicationServices;
using Autodesk.AutoCAD.Colors;
using Autodesk.AutoCAD.DatabaseServices;
using Autodesk.AutoCAD.Geometry;
using KJL.AutomationStudio.Bridge.Core;
using AcadApp = Autodesk.AutoCAD.ApplicationServices.Application;

namespace KJL.AutomationStudio.Bridge.Services
{
    /// <summary>
    /// Implementation native AutoCAD .NET (contrat v1.2 — AutoCAD 2015 R20.0 -> 2027 R26.0).
    /// Supporte les briques d'options AutoCAD (SELECT/OVERKILL/OSNAP/COPY/ARRAY/ROTATE/SCALE/MIRROR/CHPROP/AUDIT)
    /// et l'execution de pipelines atomiques (ExecutePipeline) sous un unique LockDocument + Transaction englobante.
    /// </summary>
    public sealed class CadBridgeService : ICadBridgeService
    {
        private readonly IBridgeDispatcher _dispatcher;

        public CadBridgeService() : this(null) { }

        public CadBridgeService(IBridgeDispatcher dispatcher)
        {
            _dispatcher = dispatcher;
        }

        public Dictionary<string, object> RunSelfTest()
        {
            var checks = new List<Dictionary<string, object>>();
            bool allPassed = true;

            checks.Add(Check("runtime_loaded", true, "Assembly " + BridgeRuntimeInfo.TargetSeries + " v" + BridgeRuntimeInfo.Version));

            bool onMain = _dispatcher == null || _dispatcher.IsOnMainThread;
            if (!onMain) allPassed = false;
            checks.Add(Check("main_thread", onMain,
                "Thread courant=" + Thread.CurrentThread.ManagedThreadId +
                (_dispatcher != null ? " / MainThread=" + _dispatcher.MainThreadId : " (direct)")));

            Document doc = AcadApp.DocumentManager.MdiActiveDocument;
            if (doc == null)
            {
                checks.Add(Check("active_document", true, "Aucun DWG ouvert (session AutoCAD prete, tests DB ignores)."));
            }
            else
            {
                try
                {
                    using (doc.LockDocument())
                    {
                        string msHandle = "";
                        using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
                        {
                            var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                            var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForRead);
                            msHandle = ms.Handle.Value.ToString("X", CultureInfo.InvariantCulture);

                            // Roundtrip Handle -> ObjectId (verifie l'adressage persistant sans exposer ObjectId)
                            ObjectId resolved;
                            long hv = long.Parse(msHandle, NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                            bool hOk = doc.Database.TryGetObjectId(new Handle(hv), out resolved) && resolved == ms.ObjectId;
                            if (!hOk) allPassed = false;
                            checks.Add(Check("document_lock_and_tx", true, "LockDocument + Transaction ForRead OK (ModelSpace Handle=" + msHandle + ")"));
                            checks.Add(Check("handle_roundtrip", hOk, hOk ? "Handle " + msHandle + " resolu avec succes" : "Echec TryGetObjectId"));
                            tr.Commit();
                        }

                        // Test reel d'ecriture + rollback (tr.Abort) : prouve que le DWG reste strictement intact.
                        if (doc.IsReadOnly)
                        {
                            checks.Add(Check("tx_rollback_integrity", true, "Document en lecture seule — test d'ecriture/rollback ignore."));
                        }
                        else
                        {
                            Handle tempHandle;
                            using (Transaction trWrite = doc.Database.TransactionManager.StartTransaction())
                            {
                                var bt = (BlockTable)trWrite.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                                var ms = (BlockTableRecord)trWrite.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForWrite);
                                var probe = new Line(Point3d.Origin, new Point3d(1.0, 1.0, 0.0));
                                ms.AppendEntity(probe);
                                trWrite.AddNewlyCreatedDBObject(probe, true);
                                tempHandle = probe.Handle;
                                trWrite.Abort();
                            }
                            ObjectId afterId;
                            bool stillExists = doc.Database.TryGetObjectId(tempHandle, out afterId) && !afterId.IsNull && !afterId.IsErased;
                            bool rbOk = !stillExists;
                            if (!rbOk) allPassed = false;
                            checks.Add(Check("tx_rollback_integrity", rbOk,
                                rbOk ? "Ecriture + tr.Abort() valide (0 entite residuelle dans le DWG)" : "Entite temporaire encore presente apres Abort()"));
                        }
                    }
                }
                catch (System.Exception ex)
                {
                    allPassed = false;
                    checks.Add(Check("document_lock_and_tx", false, ex.Message));
                }
            }

            // Roundtrip JSON interne (UTF-8, accents, flottants, tableaux)
            string sample = BridgeJson.Serialize(new Dictionary<string, object>
            {
                { "ping", "pong-éàç" }, { "val", 42.5 }, { "arr", new object[] { 1, true, null } }
            });
            var parsed = BridgeJson.ParseObject(sample);
            bool jsonOk = parsed.ContainsKey("ping") && Convert.ToString(parsed["ping"]) == "pong-éàç"
                && Math.Abs(GetDouble(parsed, "val", 0) - 42.5) < 1e-9;
            if (!jsonOk) allPassed = false;
            checks.Add(Check("json_roundtrip", jsonOk, jsonOk ? "BridgeJson RFC 8259 UTF-8 OK" : "Echec parse JSON"));

            return new Dictionary<string, object>
            {
                { "ok", allPassed },
                { "simulated", false },
                { "passed", allPassed },
                { "contractVersion", BridgeRuntimeInfo.ContractVersion },
                { "target", BridgeRuntimeInfo.TargetSeries },
                { "version", BridgeRuntimeInfo.Version },
                { "checks", checks }
            };
        }

        public Dictionary<string, object> GetActiveDocument()
        {
            Document doc = RequireDocument();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                Database db = doc.Database;
                var bt = (BlockTable)tr.GetObject(db.BlockTableId, OpenMode.ForRead);
                var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForRead);
                int count = 0;
                foreach (ObjectId id in ms)
                {
                    if (!id.IsErased) count++;
                }
                tr.Commit();

                return new Dictionary<string, object>
                {
                    { "ok", true },
                    { "simulated", false },
                    { "document", new Dictionary<string, object> {
                        { "name", Path.GetFileName(doc.Name) },
                        { "path", doc.Name },
                        { "identity", db.FingerprintGuid },
                        { "versionGuid", db.VersionGuid },
                        { "units", db.Insunits.ToString() },
                        { "layout", LayoutManager.Current.CurrentLayout },
                        { "isReadOnly", doc.IsReadOnly },
                        { "modelSpaceCount", count },
                        { "extentsMin", Pt(db.Extmin) },
                        { "extentsMax", Pt(db.Extmax) }
                    }}
                };
            }
        }

        public Dictionary<string, object> GetLayers()
        {
            Document doc = RequireDocument();
            var layers = new List<Dictionary<string, object>>();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                foreach (ObjectId id in lt)
                {
                    if (id.IsErased) continue;
                    var ltr = (LayerTableRecord)tr.GetObject(id, OpenMode.ForRead);
                    layers.Add(new Dictionary<string, object>
                    {
                        { "handle", ltr.Handle.Value.ToString("X", CultureInfo.InvariantCulture) },
                        { "name", ltr.Name },
                        { "colorIndex", ltr.Color.ColorIndex },
                        { "on", !ltr.IsOff },
                        { "locked", ltr.IsLocked },
                        { "frozen", ltr.IsFrozen },
                        { "isPlottable", ltr.IsPlottable },
                        { "isCurrent", id == doc.Database.Clayer }
                    });
                }
                tr.Commit();
            }
            return new Dictionary<string, object> { { "ok", true }, { "simulated", false }, { "count", layers.Count }, { "layers", layers } };
        }

        public Dictionary<string, object> CreateLayer(Dictionary<string, object> req)
        {
            string name = GetString(req, "name", "").Trim();
            if (string.IsNullOrEmpty(name)) throw new ArgumentException("Parametre 'name' requis.");
            bool simulation = GetBool(req, "simulation", false);
            bool setCurrent = GetBool(req, "setCurrent", false);
            short colorIndex = (short)Math.Max(1, Math.Min(255, (int)GetDouble(req, "colorIndex", 4)));

            Document doc = RequireDocument();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                if (lt.Has(name))
                {
                    if (setCurrent && !simulation) doc.Database.Clayer = lt[name];
                    tr.Commit();
                    return new Dictionary<string, object> { { "ok", true }, { "created", false }, { "name", name }, { "message", "Calque deja existant." } };
                }
                if (simulation)
                {
                    tr.Abort();
                    return new Dictionary<string, object> { { "ok", true }, { "simulation", true }, { "created", false }, { "name", name } };
                }
                lt.UpgradeOpen();
                var ltr = new LayerTableRecord { Name = name, Color = Color.FromColorIndex(ColorMethod.ByAci, colorIndex) };
                ObjectId newId = lt.Add(ltr);
                tr.AddNewlyCreatedDBObject(ltr, true);
                if (setCurrent) doc.Database.Clayer = newId;
                string handle = ltr.Handle.Value.ToString("X", CultureInfo.InvariantCulture);
                tr.Commit();
                return new Dictionary<string, object> { { "ok", true }, { "created", true }, { "name", name }, { "handle", handle } };
            }
        }

        public Dictionary<string, object> SetLayerState(Dictionary<string, object> req)
        {
            string name = GetString(req, "name", "").Trim();
            if (string.IsNullOrEmpty(name)) throw new ArgumentException("Parametre 'name' requis.");
            bool simulation = GetBool(req, "simulation", true);

            Document doc = RequireDocument();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                if (!lt.Has(name)) throw new ArgumentException("Calque introuvable : " + name);
                ObjectId lid = lt[name];
                var ltr = (LayerTableRecord)tr.GetObject(lid, simulation ? OpenMode.ForRead : OpenMode.ForWrite);
                if (!simulation)
                {
                    if (req.ContainsKey("on")) ltr.IsOff = !GetBool(req, "on", true);
                    if (req.ContainsKey("locked")) ltr.IsLocked = GetBool(req, "locked", false);
                    if (req.ContainsKey("frozen") && lid != doc.Database.Clayer) ltr.IsFrozen = GetBool(req, "frozen", false);
                    if (HasNumber(req, "colorIndex"))
                    {
                        short ci = (short)Math.Max(1, Math.Min(255, (int)GetDouble(req, "colorIndex", 7)));
                        ltr.Color = Color.FromColorIndex(ColorMethod.ByAci, ci);
                    }
                    if (GetBool(req, "setCurrent", false) && !ltr.IsFrozen) doc.Database.Clayer = lid;
                    tr.Commit();
                }
                else tr.Abort();

                return new Dictionary<string, object>
                {
                    { "ok", true }, { "simulation", simulation }, { "name", name },
                    { "handle", ltr.Handle.Value.ToString("X", CultureInfo.InvariantCulture) }
                };
            }
        }

        public Dictionary<string, object> GetBlocks()
        {
            Document doc = RequireDocument();
            var blocks = new List<Dictionary<string, object>>();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                foreach (ObjectId id in bt)
                {
                    if (id.IsErased) continue;
                    var btr = (BlockTableRecord)tr.GetObject(id, OpenMode.ForRead);
                    if (btr.IsLayout || btr.IsAnonymous) continue;
                    int refs = btr.GetBlockReferenceIds(true, false).Count;
                    if (btr.IsDynamicBlock)
                    {
                        foreach (ObjectId anonId in btr.GetAnonymousBlockIds())
                        {
                            if (anonId.IsErased) continue;
                            var anon = tr.GetObject(anonId, OpenMode.ForRead) as BlockTableRecord;
                            if (anon != null) refs += anon.GetBlockReferenceIds(true, false).Count;
                        }
                    }
                    blocks.Add(new Dictionary<string, object>
                    {
                        { "handle", btr.Handle.Value.ToString("X", CultureInfo.InvariantCulture) },
                        { "name", btr.Name },
                        { "count", refs },
                        { "isDynamic", btr.IsDynamicBlock },
                        { "isXref", btr.IsFromExternalReference },
                        { "unused", refs == 0 }
                    });
                }
                tr.Commit();
            }
            return new Dictionary<string, object> { { "ok", true }, { "simulated", false }, { "count", blocks.Count }, { "blocks", blocks } };
        }

        public Dictionary<string, object> QuerySelection(Dictionary<string, object> req)
        {
            string logic = GetString(req, "logic", "AND").ToUpperInvariant();
            string space = GetString(req, "space", "Model");
            string handleFilter = GetString(req, "handle", "").Trim().ToUpperInvariant();
            string layer = GetString(req, "layer", "");
            string etype = GetString(req, "etype", "").ToUpperInvariant();
            string blockPrefix = GetString(req, "blockPrefix", "");
            string markContains = GetString(req, "markContains", "");
            string regexPattern = GetString(req, "regex", "");
            bool caseSensitive = GetBool(req, "caseSensitive", false);
            bool skipLocked = GetBool(req, "skipLocked", false);
            bool skipFrozen = GetBool(req, "skipFrozen", false);
            bool closedOnly = GetBool(req, "closedOnly", false);
            bool deduplicate = GetBool(req, "deduplicate", false);
            double tol = Math.Max(1e-6, GetDouble(req, "tolerance", 0.01));
            bool highlight = GetBool(req, "highlight", false);
            bool zoomTo = GetBool(req, "zoomTo", false);
            string sortBy = GetString(req, "sortBy", "");
            bool sortDesc = string.Equals(GetString(req, "sortDir", "ASC"), "DESC", StringComparison.OrdinalIgnoreCase);

            HashSet<string> excludeLayers = ParseCsvSet(req, "excludeLayers");
            HashSet<string> excludeTypes = ParseCsvSet(req, "excludeTypes");

            bool hasXMin = HasNumber(req, "xMin"); double xMin = GetDouble(req, "xMin", 0);
            bool hasXMax = HasNumber(req, "xMax"); double xMax = GetDouble(req, "xMax", 0);
            bool hasYMin = HasNumber(req, "yMin"); double yMin = GetDouble(req, "yMin", 0);
            bool hasYMax = HasNumber(req, "yMax"); double yMax = GetDouble(req, "yMax", 0);
            bool hasZMin = HasNumber(req, "zMin"); double zMin = GetDouble(req, "zMin", 0);
            bool hasZMax = HasNumber(req, "zMax"); double zMax = GetDouble(req, "zMax", 0);
            bool hasMinLen = HasNumber(req, "minLength"); double minLen = GetDouble(req, "minLength", 0);
            bool hasMaxLen = HasNumber(req, "maxLength"); double maxLen = GetDouble(req, "maxLength", 0);
            bool hasMinArea = HasNumber(req, "minArea"); double minArea = GetDouble(req, "minArea", 0);
            bool hasColor = HasNumber(req, "colorIndex"); int colorIdx = (int)GetDouble(req, "colorIndex", -1);
            int offset = Math.Max(0, (int)GetDouble(req, "offset", 0));
            int limit = Math.Max(1, Math.Min(5000, (int)GetDouble(req, "limit", 500)));

            StringComparison cmp = caseSensitive ? StringComparison.Ordinal : StringComparison.OrdinalIgnoreCase;
            Regex rx = !string.IsNullOrEmpty(regexPattern)
                ? new Regex(regexPattern, caseSensitive ? RegexOptions.None : RegexOptions.IgnoreCase)
                : null;

            Document doc = RequireDocument();
            var matched = new List<Dictionary<string, object>>();
            var matchedIds = new List<ObjectId>();
            var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int skippedLockedCount = 0;
            int dedupRemoved = 0;

            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                var spaces = new List<ObjectId>();
                if (string.Equals(space, "Paper", StringComparison.OrdinalIgnoreCase))
                    spaces.Add(bt[BlockTableRecord.PaperSpace]);
                else if (string.Equals(space, "All", StringComparison.OrdinalIgnoreCase) || string.Equals(space, "Tous", StringComparison.OrdinalIgnoreCase))
                {
                    spaces.Add(bt[BlockTableRecord.ModelSpace]);
                    spaces.Add(bt[BlockTableRecord.PaperSpace]);
                }
                else
                    spaces.Add(bt[BlockTableRecord.ModelSpace]);

                foreach (ObjectId spId in spaces)
                {
                    var btr = (BlockTableRecord)tr.GetObject(spId, OpenMode.ForRead);
                    foreach (ObjectId id in btr)
                    {
                        if (id.IsErased) continue;
                        var ent = tr.GetObject(id, OpenMode.ForRead) as Entity;
                        if (ent == null) continue;

                        if ((skipLocked || skipFrozen) && lt.Has(ent.Layer))
                        {
                            var ltr = (LayerTableRecord)tr.GetObject(lt[ent.Layer], OpenMode.ForRead);
                            if ((skipLocked && ltr.IsLocked) || (skipFrozen && ltr.IsFrozen))
                            {
                                skippedLockedCount++;
                                continue;
                            }
                        }

                        string dxfType = ent.GetRXClass().DxfName.ToUpperInvariant();
                        if (excludeLayers.Contains(ent.Layer) || excludeTypes.Contains(dxfType)) continue;

                        string hHex = ent.Handle.Value.ToString("X", CultureInfo.InvariantCulture);
                        if (!string.IsNullOrEmpty(handleFilter) && !string.Equals(hHex, handleFilter, StringComparison.OrdinalIgnoreCase))
                            continue;

                        bool isClosed;
                        Dictionary<string, object> dto = ReadEntityDto(ent, tr, out isClosed);
                        if (closedOnly && !isClosed) continue;

                        string blockName = Convert.ToString(dto["block"]);
                        string mark = Convert.ToString(dto["mark"]);
                        string text = Convert.ToString(dto["text"]);
                        double px = Convert.ToDouble(dto["x"], CultureInfo.InvariantCulture);
                        double py = Convert.ToDouble(dto["y"], CultureInfo.InvariantCulture);
                        double pz = Convert.ToDouble(dto["z"], CultureInfo.InvariantCulture);
                        double length = Convert.ToDouble(dto["length"], CultureInfo.InvariantCulture);
                        double area = Convert.ToDouble(dto["area"], CultureInfo.InvariantCulture);

                        var checks = new List<bool>();
                        if (!string.IsNullOrEmpty(layer)) checks.Add(string.Equals(ent.Layer, layer, cmp));
                        if (!string.IsNullOrEmpty(etype)) checks.Add(string.Equals(dxfType, etype, StringComparison.OrdinalIgnoreCase));
                        if (!string.IsNullOrEmpty(blockPrefix)) checks.Add(blockName.StartsWith(blockPrefix, cmp));
                        if (!string.IsNullOrEmpty(markContains)) checks.Add(mark.IndexOf(markContains, cmp) >= 0);
                        if (rx != null) checks.Add(rx.IsMatch(blockName) || rx.IsMatch(mark) || rx.IsMatch(text) || rx.IsMatch(ent.Layer));
                        if (hasXMin) checks.Add(px >= xMin);
                        if (hasXMax) checks.Add(px <= xMax);
                        if (hasYMin) checks.Add(py >= yMin);
                        if (hasYMax) checks.Add(py <= yMax);
                        if (hasZMin) checks.Add(pz > zMin);
                        if (hasZMax) checks.Add(pz <= zMax);
                        if (hasMinLen) checks.Add(length >= minLen);
                        if (hasMaxLen) checks.Add(length <= maxLen);
                        if (hasMinArea) checks.Add(area >= minArea);
                        if (hasColor && colorIdx >= 0) checks.Add(ent.ColorIndex == colorIdx);

                        bool match = checks.Count == 0 || (logic == "OR" ? checks.Contains(true) : !checks.Contains(false));
                        if (!match) continue;

                        if (deduplicate)
                        {
                            string key = dxfType + "|" + ent.Layer + "|" + blockName + "|" +
                                Math.Round(px / tol) + "|" + Math.Round(py / tol) + "|" + Math.Round(length / tol);
                            if (!seenKeys.Add(key)) { dedupRemoved++; continue; }
                        }

                        matched.Add(dto);
                        matchedIds.Add(id);
                    }
                }
                tr.Commit();
            }

            if (!string.IsNullOrEmpty(sortBy))
            {
                SortDtos(matched, sortBy, sortDesc);
            }

            int totalMatched = matched.Count;
            var page = new List<Dictionary<string, object>>();
            for (int i = offset; i < matched.Count && page.Count < limit; i++) page.Add(matched[i]);

            if (highlight && matchedIds.Count > 0 && doc.Editor != null)
            {
                try { doc.Editor.SetImpliedSelection(matchedIds.ToArray()); } catch { }
            }
            if (zoomTo && matchedIds.Count > 0)
            {
                try { doc.SendStringToExecute("_.ZOOM _O _P  ", false, false, false); } catch { }
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "simulated", false },
                { "documentIdentity", doc.Database.FingerprintGuid },
                { "totalMatched", totalMatched },
                { "returned", page.Count },
                { "skippedLocked", skippedLockedCount },
                { "dedupRemoved", dedupRemoved },
                { "entities", page }
            };
        }

        public Dictionary<string, object> CreateEntity(Dictionary<string, object> req)
        {
            string kind = GetString(req, "kind", "LINE").ToUpperInvariant();
            string layer = GetString(req, "layer", "0");
            bool autoCreateLayer = GetBool(req, "autoCreateLayer", false);
            bool simulation = GetBool(req, "simulation", true);
            double snap = GetDouble(req, "osnapGrid", 0);
            double elev = GetDouble(req, "elevation", GetDouble(req, "z", 0));
            double rotRad = GetDouble(req, "rotation", 0) * Math.PI / 180.0;
            double scale = GetDouble(req, "scale", 1.0);
            if (Math.Abs(scale) < 1e-6) scale = 1.0;

            if (simulation)
            {
                return new Dictionary<string, object>
                {
                    { "ok", true }, { "simulation", true }, { "created", false },
                    { "kind", kind }, { "layer", layer }, { "elevation", elev },
                    { "message", "Simulation : aucune entite ecrite dans le DWG." }
                };
            }

            Document doc = RequireDocument();
            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForWrite);
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);

                if (autoCreateLayer && !string.IsNullOrEmpty(layer) && !lt.Has(layer))
                {
                    lt.UpgradeOpen();
                    var ltr = new LayerTableRecord { Name = layer };
                    lt.Add(ltr);
                    tr.AddNewlyCreatedDBObject(ltr, true);
                }

                double x = Snap(GetDouble(req, "x", GetDouble(req, "x1", 0)), snap);
                double y = Snap(GetDouble(req, "y", GetDouble(req, "y1", 0)), snap);

                Entity ent;
                if (kind == "CIRCLE")
                {
                    ent = new Circle(new Point3d(x, y, elev), Vector3d.ZAxis, Math.Max(0.001, GetDouble(req, "radius", 50)));
                }
                else if (kind == "ARC")
                {
                    double sa = GetDouble(req, "startAngle", 0) * Math.PI / 180.0;
                    double ea = GetDouble(req, "endAngle", 90) * Math.PI / 180.0;
                    ent = new Arc(new Point3d(x, y, elev), Math.Max(0.001, GetDouble(req, "radius", 50)), sa, ea);
                }
                else if (kind == "RECTANGLE" || kind == "LWPOLYLINE")
                {
                    var pl = new Polyline();
                    var pts = req.ContainsKey("points") ? req["points"] as List<object> : null;
                    if (kind == "LWPOLYLINE" && pts != null && pts.Count >= 2)
                    {
                        for (int i = 0; i < pts.Count; i++)
                        {
                            var pd = pts[i] as Dictionary<string, object>;
                            if (pd == null) continue;
                            pl.AddVertexAt(pl.NumberOfVertices, new Point2d(Snap(GetDouble(pd, "x", 0), snap), Snap(GetDouble(pd, "y", 0), snap)), 0, 0, 0);
                        }
                        pl.Closed = GetBool(req, "closed", true);
                    }
                    else
                    {
                        double x2 = Snap(GetDouble(req, "x2", x + 100), snap);
                        double y2 = Snap(GetDouble(req, "y2", y + 60), snap);
                        pl.AddVertexAt(0, new Point2d(x, y), 0, 0, 0);
                        pl.AddVertexAt(1, new Point2d(x2, y), 0, 0, 0);
                        pl.AddVertexAt(2, new Point2d(x2, y2), 0, 0, 0);
                        pl.AddVertexAt(3, new Point2d(x, y2), 0, 0, 0);
                        pl.Closed = true;
                    }
                    pl.Elevation = elev;
                    double width = GetDouble(req, "width", 0);
                    if (width > 0) pl.ConstantWidth = width;
                    ent = pl;
                }
                else if (kind == "MTEXT")
                {
                    ent = new MText
                    {
                        Location = new Point3d(x, y, elev),
                        TextHeight = Math.Max(0.1, GetDouble(req, "height", 25)),
                        Contents = GetString(req, "text", "KJL"),
                        Rotation = rotRad
                    };
                }
                else if (kind == "TEXT")
                {
                    ent = new DBText
                    {
                        Position = new Point3d(x, y, elev),
                        Height = Math.Max(0.1, GetDouble(req, "height", 25)),
                        TextString = GetString(req, "text", "KJL"),
                        Rotation = rotRad
                    };
                }
                else if (kind == "INSERT")
                {
                    string blkName = GetString(req, "block", "");
                    if (string.IsNullOrEmpty(blkName) || !bt.Has(blkName))
                        throw new ArgumentException("Definition de bloc introuvable : " + blkName);
                    var br = new BlockReference(new Point3d(x, y, elev), bt[blkName])
                    {
                        Rotation = rotRad,
                        ScaleFactors = new Scale3d(scale)
                    };
                    ent = br;
                }
                else
                {
                    double x2 = Snap(GetDouble(req, "x2", x + 100), snap);
                    double y2 = Snap(GetDouble(req, "y2", y), snap);
                    double z2 = GetDouble(req, "z2", elev);
                    ent = new Line(new Point3d(x, y, elev), new Point3d(x2, y2, z2));
                }

                if (lt.Has(layer)) ent.Layer = layer;
                if (HasNumber(req, "colorIndex"))
                {
                    int ci = (int)GetDouble(req, "colorIndex", 256);
                    if (ci >= 0 && ci <= 256) ent.ColorIndex = ci;
                }
                string linetype = GetString(req, "linetype", "");
                if (!string.IsNullOrEmpty(linetype))
                {
                    var ltt = (LinetypeTable)tr.GetObject(doc.Database.LinetypeTableId, OpenMode.ForRead);
                    if (ltt.Has(linetype)) ent.Linetype = linetype;
                }

                ms.AppendEntity(ent);
                tr.AddNewlyCreatedDBObject(ent, true);
                string handle = ent.Handle.Value.ToString("X", CultureInfo.InvariantCulture);
                tr.Commit();

                return new Dictionary<string, object>
                {
                    { "ok", true }, { "simulated", false }, { "created", true },
                    { "handle", handle }, { "kind", kind }, { "layer", ent.Layer }
                };
            }
        }

        public Dictionary<string, object> ModifyEntities(Dictionary<string, object> req)
        {
            string op = GetString(req, "op", "MOVE").ToUpperInvariant();
            bool simulation = GetBool(req, "simulation", true);
            bool skipLocked = GetBool(req, "skipLocked", true);
            bool keepSource = GetBool(req, "keepSource", false) || op == "COPY";
            bool eraseSource = GetBool(req, "eraseSource", false);
            bool confirmDestructive = GetBool(req, "confirmDestructive", false);
            int copies = Math.Max(1, Math.Min(200, (int)GetDouble(req, "copies", 1)));
            string targetLayer = GetString(req, "layer", "");
            bool autoCreateLayer = GetBool(req, "autoCreateLayer", false);
            string linetype = GetString(req, "linetype", "");
            bool hasColor = HasNumber(req, "colorIndex");
            int colorIndex = (int)GetDouble(req, "colorIndex", 256);
            bool hasElev = HasNumber(req, "elevation");
            double elevation = GetDouble(req, "elevation", 0);

            double dx = GetDouble(req, "dx", 0);
            double dy = GetDouble(req, "dy", 0);
            double dz = GetDouble(req, "dz", 0);
            var basePt = new Point3d(GetDouble(req, "baseX", 0), GetDouble(req, "baseY", 0), GetDouble(req, "baseZ", 0));
            double angleDeg = GetDouble(req, "angle", 0) - GetDouble(req, "refAngle", 0);
            double factor = GetDouble(req, "factor", 1.0);
            if (op == "SCALE" && Math.Abs(factor) < 1e-9) throw new ArgumentException("Facteur d'echelle nul interdit.");
            if (op == "ERASE" && !simulation && !confirmDestructive)
                throw new InvalidOperationException("Operation destructive ERASE refusee sans confirmDestructive=true.");

            var rawHandles = req.ContainsKey("handles") ? req["handles"] as List<object> : null;
            if (rawHandles == null || rawHandles.Count == 0) throw new ArgumentException("Liste 'handles' requise.");

            Document doc = RequireDocument();
            int modified = 0;
            int skipped = 0;
            var createdHandles = new List<string>();

            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                var ltt = (LinetypeTable)tr.GetObject(doc.Database.LinetypeTableId, OpenMode.ForRead);
                var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], simulation ? OpenMode.ForRead : OpenMode.ForWrite);

                if (!simulation && autoCreateLayer && !string.IsNullOrEmpty(targetLayer) && !lt.Has(targetLayer))
                {
                    lt.UpgradeOpen();
                    var nl = new LayerTableRecord { Name = targetLayer };
                    lt.Add(nl);
                    tr.AddNewlyCreatedDBObject(nl, true);
                }
                bool validLayer = !string.IsNullOrEmpty(targetLayer) && lt.Has(targetLayer);
                bool validLt = !string.IsNullOrEmpty(linetype) && ltt.Has(linetype);

                foreach (object item in rawHandles)
                {
                    long hv;
                    if (!long.TryParse(Convert.ToString(item), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out hv)) continue;
                    ObjectId id;
                    if (!doc.Database.TryGetObjectId(new Handle(hv), out id) || id.IsErased) continue;

                    // Ouvrir ForRead d'abord pour eviter eOnLockedLayer avant le test skipLocked.
                    var ent = tr.GetObject(id, OpenMode.ForRead) as Entity;
                    if (ent == null) continue;

                    if (skipLocked && lt.Has(ent.Layer))
                    {
                        var ltr = (LayerTableRecord)tr.GetObject(lt[ent.Layer], OpenMode.ForRead);
                        if (ltr.IsLocked) { skipped++; continue; }
                    }

                    if (!simulation)
                    {
                        bool shouldClone = (op == "MIRROR")
                            ? !eraseSource
                            : (keepSource && (op == "COPY" || op == "MOVE" || op == "ROTATE" || op == "SCALE"));
                        if (op == "ERASE")
                        {
                            ent.UpgradeOpen();
                            ent.Erase(true);
                        }
                        else if (shouldClone)
                        {
                            for (int c = 1; c <= copies; c++)
                            {
                                var clone = ent.Clone() as Entity;
                                if (clone == null) continue;
                                ApplyTransform(clone, op, basePt, dx * c, dy * c, dz * c, angleDeg * c, factor, req);
                                if (validLayer) clone.Layer = targetLayer;
                                if (hasColor && colorIndex >= 0 && colorIndex <= 256) clone.ColorIndex = colorIndex;
                                if (validLt) clone.Linetype = linetype;
                                ms.AppendEntity(clone);
                                tr.AddNewlyCreatedDBObject(clone, true);
                                createdHandles.Add(clone.Handle.Value.ToString("X", CultureInfo.InvariantCulture));
                            }
                        }
                        else
                        {
                            ent.UpgradeOpen();
                            ApplyTransform(ent, op, basePt, dx, dy, dz, angleDeg, factor, req);
                            if (op == "CLOSE_POLY")
                            {
                                var pl = ent as Polyline;
                                if (pl != null) pl.Closed = true;
                            }
                            if (hasElev)
                            {
                                var pl = ent as Polyline;
                                if (pl != null) pl.Elevation = elevation;
                                else if (ent.Bounds.HasValue)
                                    ent.TransformBy(Matrix3d.Displacement(new Vector3d(0, 0, elevation - ent.Bounds.Value.MinPoint.Z)));
                            }
                            if (validLayer) ent.Layer = targetLayer;
                            if (hasColor && colorIndex >= 0 && colorIndex <= 256) ent.ColorIndex = colorIndex;
                            if (validLt) ent.Linetype = linetype;
                        }
                    }
                    modified++;
                }

                if (simulation) tr.Abort(); else tr.Commit();
            }

            return new Dictionary<string, object>
            {
                { "ok", true }, { "simulated", false }, { "simulation", simulation },
                { "op", op }, { "modified", modified }, { "skippedLocked", skipped },
                { "createdHandles", createdHandles }
            };
        }

        public Dictionary<string, object> AuditDrawing(Dictionary<string, object> req)
        {
            bool checkDefpoints = GetBool(req, "checkDefpoints", true);
            bool checkLayer0 = GetBool(req, "checkLayer0", true);
            bool checkZeroLen = GetBool(req, "checkZeroLength", true);
            bool checkEmptyText = GetBool(req, "checkEmptyText", true);
            bool checkMissingMark = GetBool(req, "checkMissingMark", false);
            bool checkOpenPoly = GetBool(req, "checkOpenPolylines", false);
            bool checkDuplicates = GetBool(req, "checkDuplicates", false);
            double minTextH = GetDouble(req, "minTextHeight", 0);
            double tol = Math.Max(1e-6, GetDouble(req, "tolerance", 0.01));
            bool autoFix = GetBool(req, "autoFix", false);
            bool simulation = GetBool(req, "simulation", true);
            string fallbackLayer = GetString(req, "fallbackLayer", "STRUCTURE");

            Document doc = RequireDocument();
            var issues = new List<Dictionary<string, object>>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int fixedCount = 0;

            using (doc.LockDocument())
            using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
            {
                var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                bool canMoveToFallback = autoFix && !simulation && lt.Has(fallbackLayer);
                var bt = (BlockTable)tr.GetObject(doc.Database.BlockTableId, OpenMode.ForRead);
                var ms = (BlockTableRecord)tr.GetObject(bt[BlockTableRecord.ModelSpace], OpenMode.ForRead);

                foreach (ObjectId id in ms)
                {
                    if (id.IsErased) continue;
                    var ent = tr.GetObject(id, OpenMode.ForRead) as Entity;
                    if (ent == null) continue;
                    string h = ent.Handle.Value.ToString("X", CultureInfo.InvariantCulture);

                    if (checkDefpoints && string.Equals(ent.Layer, "DEFPOINTS", StringComparison.OrdinalIgnoreCase))
                    {
                        issues.Add(Issue("QA-01", h, "Majeure", "Entite sur DEFPOINTS"));
                        if (canMoveToFallback) { ent.UpgradeOpen(); ent.Layer = fallbackLayer; fixedCount++; }
                    }
                    var pl = ent as Polyline;
                    if (checkLayer0 && pl != null && ent.Layer == "0")
                    {
                        issues.Add(Issue("QA-02", h, "Majeure", "Polyligne sur calque 0"));
                        if (canMoveToFallback) { ent.UpgradeOpen(); ent.Layer = fallbackLayer; fixedCount++; }
                    }
                    if (checkOpenPoly && pl != null && !pl.Closed)
                        issues.Add(Issue("QA-08", h, "Mineure", "Polyligne ouverte"));

                    var line = ent as Line;
                    if (checkZeroLen && line != null && line.Length <= tol)
                        issues.Add(Issue("QA-04", h, "Majeure", "Ligne de longueur nulle (<= " + tol + ")"));

                    var txt = ent as DBText;
                    if (txt != null)
                    {
                        if (checkEmptyText && string.IsNullOrWhiteSpace(txt.TextString))
                            issues.Add(Issue("QA-03", h, "Mineure", "Texte vide"));
                        else if (minTextH > 0 && txt.Height < minTextH)
                            issues.Add(Issue("QA-07", h, "Mineure", "Hauteur texte " + txt.Height + " < " + minTextH));
                    }

                    if (checkMissingMark && ent is BlockReference)
                    {
                        bool hasMark = false;
                        foreach (ObjectId attId in ((BlockReference)ent).AttributeCollection)
                        {
                            if (attId.IsErased) continue;
                            var att = tr.GetObject(attId, OpenMode.ForRead) as AttributeReference;
                            if (att != null && string.Equals(att.Tag, "MARK", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(att.TextString))
                            { hasMark = true; break; }
                        }
                        if (!hasMark) issues.Add(Issue("QA-05", h, "Majeure", "Attribut MARK manquant"));
                    }

                    if (checkDuplicates && ent.Bounds.HasValue)
                    {
                        Point3d mn = ent.Bounds.Value.MinPoint;
                        Point3d mx = ent.Bounds.Value.MaxPoint;
                        string key = ent.GetRXClass().DxfName + "|" + ent.Layer + "|" +
                            Math.Round(mn.X / tol) + "|" + Math.Round(mn.Y / tol) + "|" +
                            Math.Round(mx.X / tol) + "|" + Math.Round(mx.Y / tol);
                        if (!seen.Add(key)) issues.Add(Issue("CL-01", h, "Majeure", "Doublon geometrique (OVERKILL tol=" + tol + ")"));
                    }
                }
                if (simulation && autoFix) tr.Abort(); else tr.Commit();
            }
            int score = Math.Max(0, 100 - issues.Count * 9);
            return new Dictionary<string, object>
            {
                { "ok", true }, { "simulated", false }, { "simulation", simulation },
                { "score", score }, { "count", issues.Count }, { "fixedCount", fixedCount }, { "issues", issues }
            };
        }

        public Dictionary<string, object> ExecuteCommand(Dictionary<string, object> req)
        {
            string cmd = GetString(req, "command", "").Trim();
            bool simulation = GetBool(req, "simulation", true);
            bool activate = GetBool(req, "activate", true);
            if (string.IsNullOrEmpty(cmd)) throw new ArgumentException("Parametre 'command' requis.");
            if (simulation)
                return new Dictionary<string, object> { { "ok", true }, { "simulated", false }, { "simulation", true }, { "queued", cmd } };

            Document doc = RequireDocument();
            doc.SendStringToExecute(cmd.EndsWith(" ") ? cmd : cmd + " ", activate, false, false);
            return new Dictionary<string, object> { { "ok", true }, { "simulated", false }, { "queued", cmd } };
        }

        /// <summary>
        /// Execute une chaine ordonnee de briques/sous-taches AutoCAD sous un unique LockDocument.
        /// Si atomic=true, une Transaction englobante annule toutes les etapes en cas d'erreur ou de simulation.
        /// </summary>
        public Dictionary<string, object> ExecutePipeline(Dictionary<string, object> req)
        {
            var rawSteps = req.ContainsKey("steps") ? req["steps"] as List<object> : null;
            if (rawSteps == null) throw new ArgumentException("Parametre 'steps' (tableau) requis.");

            bool simulation = GetBool(req, "simulation", true);
            bool atomic = GetBool(req, "atomic", true);
            bool stopOnError = GetBool(req, "stopOnError", true);
            bool rollbackOnError = GetBool(req, "rollbackOnError", true);
            string pipelineName = GetString(req, "name", "Pipeline");

            var workingEntities = new List<Dictionary<string, object>>();
            var workingHandles = new List<object>();
            var initHandles = req.ContainsKey("handles") ? req["handles"] as List<object> : null;
            if (initHandles != null) workingHandles.AddRange(initHandles);

            var traces = new List<Dictionary<string, object>>();
            bool hasError = false;
            bool committed = false;
            bool rolledBack = false;

            Document doc = RequireDocument();
            using (doc.LockDocument())
            {
                Transaction outerTx = atomic ? doc.Database.TransactionManager.StartTransaction() : null;
                try
                {
                    // Hydrate les DTO si le pipeline recoit des handles initiaux depuis un noeud amont.
                    if (workingHandles.Count > 0 && workingEntities.Count == 0)
                    {
                        using (Transaction htr = doc.Database.TransactionManager.StartTransaction())
                        {
                            foreach (object h in workingHandles)
                            {
                                long hv; ObjectId oid;
                                if (!long.TryParse(Convert.ToString(h), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out hv)) continue;
                                if (!doc.Database.TryGetObjectId(new Handle(hv), out oid) || oid.IsErased) continue;
                                var ent = htr.GetObject(oid, OpenMode.ForRead) as Entity;
                                if (ent == null) continue;
                                bool closedFlag;
                                workingEntities.Add(ReadEntityDto(ent, htr, out closedFlag));
                            }
                            htr.Commit();
                        }
                        workingHandles = ExtractHandles(workingEntities);
                    }

                    for (int i = 0; i < rawSteps.Count; i++)
                    {
                        var step = rawSteps[i] as Dictionary<string, object>;
                        if (step == null) continue;
                        string sid = GetString(step, "id", "step-" + (i + 1));
                        string op = GetString(step, "op", "snapshot").ToLowerInvariant();
                        string label = GetString(step, "label", op);
                        bool enabled = GetBool(step, "enabled", true);
                        string onError = GetString(step, "onError", stopOnError ? "stop" : "warn").ToLowerInvariant();
                        var p = (step.ContainsKey("params") ? step["params"] as Dictionary<string, object> : null)
                            ?? new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

                        int inCount = workingEntities.Count > 0 ? workingEntities.Count : workingHandles.Count;
                        if (!enabled)
                        {
                            traces.Add(StepTrace(sid, op, label, "skipped", inCount, inCount, 0, "Brique desactivee", null));
                            continue;
                        }

                        var sw = Stopwatch.StartNew();
                        try
                        {
                            string summary = "OK";
                            if (op == "select")
                            {
                                var res = QuerySelection(p);
                                workingEntities = (res["entities"] as List<Dictionary<string, object>>) ?? new List<Dictionary<string, object>>();
                                workingHandles = ExtractHandles(workingEntities);
                                summary = workingEntities.Count + " entite(s) selectionnee(s)";
                            }
                            else if (op == "filter_exclude")
                            {
                                HashSet<string> exL = ParseCsvSet(p, "excludeLayers");
                                HashSet<string> exT = ParseCsvSet(p, "excludeTypes");
                                workingEntities = workingEntities.FindAll(e => !exL.Contains(Convert.ToString(e["layer"])) && !exT.Contains(Convert.ToString(e["type"])));
                                workingHandles = ExtractHandles(workingEntities);
                                summary = inCount + " -> " + workingEntities.Count + " apres exclusion";
                            }
                            else if (op == "skip_locked")
                            {
                                var locked = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                                using (Transaction tr = doc.Database.TransactionManager.StartTransaction())
                                {
                                    var lt = (LayerTable)tr.GetObject(doc.Database.LayerTableId, OpenMode.ForRead);
                                    foreach (ObjectId lid in lt)
                                    {
                                        var ltr = (LayerTableRecord)tr.GetObject(lid, OpenMode.ForRead);
                                        if (ltr.IsLocked || (GetBool(p, "skipFrozen", true) && ltr.IsFrozen)) locked.Add(ltr.Name);
                                    }
                                    tr.Commit();
                                }
                                workingEntities = workingEntities.FindAll(e => !locked.Contains(Convert.ToString(e["layer"])));
                                workingHandles = ExtractHandles(workingEntities);
                                summary = (inCount - workingEntities.Count) + " verrouillee(s) ignoree(s)";
                            }
                            else if (op == "overkill")
                            {
                                double tol = Math.Max(1e-6, GetDouble(p, "tolerance", 0.01));
                                bool ignoreLayer = GetBool(p, "ignoreLayer", false);
                                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                                var kept = new List<Dictionary<string, object>>();
                                foreach (var e in workingEntities)
                                {
                                    string k = Convert.ToString(e["type"]) + "|" + (ignoreLayer ? "*" : Convert.ToString(e["layer"])) + "|" +
                                        Math.Round(GetDouble(e, "x", 0) / tol) + "|" + Math.Round(GetDouble(e, "y", 0) / tol) + "|" + Math.Round(GetDouble(e, "length", 0) / tol);
                                    if (seen.Add(k)) kept.Add(e);
                                }
                                workingEntities = kept;
                                workingHandles = ExtractHandles(workingEntities);
                                summary = (inCount - kept.Count) + " doublon(s) retire(s) (tol=" + tol + ")";
                            }
                            else if (op == "sort")
                            {
                                SortDtos(workingEntities, GetString(p, "by", "X"), string.Equals(GetString(p, "dir", "ASC"), "DESC", StringComparison.OrdinalIgnoreCase));
                                workingHandles = ExtractHandles(workingEntities);
                                summary = "Trie par " + GetString(p, "by", "X");
                            }
                            else if (op == "limit")
                            {
                                int off = Math.Max(0, (int)GetDouble(p, "offset", 0));
                                int max = Math.Max(1, (int)GetDouble(p, "max", 100));
                                var sliced = new List<Dictionary<string, object>>();
                                for (int k = off; k < workingEntities.Count && sliced.Count < max; k++) sliced.Add(workingEntities[k]);
                                workingEntities = sliced;
                                workingHandles = ExtractHandles(workingEntities);
                                summary = "Limite " + sliced.Count + "/" + inCount;
                            }
                            else if (op == "guard")
                            {
                                int min = (int)GetDouble(p, "min", 0);
                                int max = (int)GetDouble(p, "max", 0);
                                int cur = workingEntities.Count > 0 ? workingEntities.Count : workingHandles.Count;
                                if (cur < min) throw new InvalidOperationException("Garde echouee : " + cur + " < min " + min);
                                if (max > 0 && cur > max) throw new InvalidOperationException("Garde echouee : " + cur + " > max " + max);
                                summary = "Garde OK (" + cur + " element(s))";
                            }
                            else if (op == "modify")
                            {
                                var mp = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                if (!mp.ContainsKey("handles")) mp["handles"] = workingHandles;
                                mp["simulation"] = simulation;
                                var res = workingHandles.Count > 0 ? ModifyEntities(mp) : new Dictionary<string, object> { { "modified", 0 } };
                                summary = GetString(mp, "op", "MOVE") + " : " + Convert.ToString(res["modified"]) + " entite(s)";
                            }
                            else if (op == "create")
                            {
                                var cp = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                cp["simulation"] = simulation;
                                var res = CreateEntity(cp);
                                if (res.ContainsKey("handle")) workingHandles.Add(res["handle"]);
                                summary = "Create " + GetString(cp, "kind", "LINE") + (simulation ? " (dry-run)" : " OK");
                            }
                            else if (op == "layer_create")
                            {
                                var lp = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                lp["simulation"] = simulation;
                                CreateLayer(lp);
                                summary = "Calque " + GetString(lp, "name", "");
                            }
                            else if (op == "layer_state")
                            {
                                var lp = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                lp["simulation"] = simulation;
                                SetLayerState(lp);
                                summary = "Etat calque " + GetString(lp, "name", "");
                            }
                            else if (op == "audit")
                            {
                                var ap = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                ap["simulation"] = simulation;
                                var res = AuditDrawing(ap);
                                summary = "Audit score=" + Convert.ToString(res["score"]) + "/100 (" + Convert.ToString(res["count"]) + " anomalie(s))";
                            }
                            else if (op == "highlight")
                            {
                                if (!simulation && workingHandles.Count > 0 && doc.Editor != null)
                                {
                                    var ids = new List<ObjectId>();
                                    foreach (object h in workingHandles)
                                    {
                                        long hv; ObjectId oid;
                                        if (long.TryParse(Convert.ToString(h), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out hv) &&
                                            doc.Database.TryGetObjectId(new Handle(hv), out oid) && !oid.IsErased) ids.Add(oid);
                                    }
                                    if (ids.Count > 0) doc.Editor.SetImpliedSelection(ids.ToArray());
                                }
                                summary = "Selection surlignee (" + workingHandles.Count + ")";
                            }
                            else if (op == "command")
                            {
                                var cp = new Dictionary<string, object>(p, StringComparer.OrdinalIgnoreCase);
                                cp["simulation"] = simulation;
                                ExecuteCommand(cp);
                                summary = "Commande " + GetString(cp, "command", "");
                            }
                            else
                            {
                                summary = "Checkpoint « " + GetString(p, "tag", label) + " » (" + inCount + ")";
                            }

                            int outCount = workingEntities.Count > 0 ? workingEntities.Count : workingHandles.Count;
                            traces.Add(StepTrace(sid, op, label, "ok", inCount, outCount, sw.Elapsed.TotalMilliseconds, summary, null));
                        }
                        catch (System.Exception ex)
                        {
                            if (onError == "skip")
                            {
                                traces.Add(StepTrace(sid, op, label, "skipped", inCount, inCount, sw.Elapsed.TotalMilliseconds, "Ignore: " + ex.Message, ex.Message));
                            }
                            else if (onError == "warn")
                            {
                                traces.Add(StepTrace(sid, op, label, "warn", inCount, inCount, sw.Elapsed.TotalMilliseconds, ex.Message, ex.Message));
                            }
                            else
                            {
                                hasError = true;
                                traces.Add(StepTrace(sid, op, label, "error", inCount, inCount, sw.Elapsed.TotalMilliseconds, ex.Message, ex.Message));
                                if (stopOnError) break;
                            }
                        }
                    }

                    if (outerTx != null)
                    {
                        if (simulation || (hasError && rollbackOnError))
                        {
                            outerTx.Abort();
                            rolledBack = hasError && rollbackOnError;
                        }
                        else
                        {
                            outerTx.Commit();
                            committed = true;
                        }
                    }
                }
                finally
                {
                    if (outerTx != null) outerTx.Dispose();
                }
            }

            return new Dictionary<string, object>
            {
                { "ok", !hasError },
                { "simulated", false },
                { "name", pipelineName },
                { "simulation", simulation },
                { "atomic", atomic },
                { "committed", committed },
                { "rolledBack", rolledBack },
                { "documentIdentity", doc.Database.FingerprintGuid },
                { "count", workingEntities.Count > 0 ? workingEntities.Count : workingHandles.Count },
                { "handles", workingHandles },
                { "entities", workingEntities },
                { "steps", traces }
            };
        }

        private static void ApplyTransform(Entity ent, string op, Point3d basePt, double dx, double dy, double dz, double angleDeg, double factor, Dictionary<string, object> req)
        {
            if (op == "ROTATE")
            {
                ent.TransformBy(Matrix3d.Rotation(angleDeg * Math.PI / 180.0, Vector3d.ZAxis, basePt));
            }
            else if (op == "SCALE")
            {
                ent.TransformBy(Matrix3d.Scaling(factor, basePt));
            }
            else if (op == "MIRROR")
            {
                var p2 = new Point3d(GetDouble(req, "mirrorX", basePt.X), GetDouble(req, "mirrorY", basePt.Y + 100), basePt.Z);
                if (basePt.DistanceTo(p2) > 1e-6)
                    ent.TransformBy(Matrix3d.Mirroring(new Line3d(basePt, p2)));
            }
            else if (dx != 0 || dy != 0 || dz != 0)
            {
                ent.TransformBy(Matrix3d.Displacement(new Vector3d(dx, dy, dz)));
            }
        }

        private static Dictionary<string, object> ReadEntityDto(Entity ent, Transaction tr, out bool isClosed)
        {
            isClosed = false;
            string dxfType = ent.GetRXClass().DxfName.ToUpperInvariant();
            string blockName = "";
            string mark = "";
            string text = "";
            Point3d pos = Point3d.Origin;
            double length = 0.0;
            double area = 0.0;
            double rot = 0.0;
            double hText = 0.0;

            var br = ent as BlockReference;
            if (br != null)
            {
                pos = br.Position;
                rot = br.Rotation * 180.0 / Math.PI;
                var defId = br.IsDynamicBlock ? br.DynamicBlockTableRecord : br.BlockTableRecord;
                var def = (BlockTableRecord)tr.GetObject(defId, OpenMode.ForRead);
                blockName = def.Name;
                foreach (ObjectId attId in br.AttributeCollection)
                {
                    if (attId.IsErased) continue;
                    var att = tr.GetObject(attId, OpenMode.ForRead) as AttributeReference;
                    if (att != null && string.Equals(att.Tag, "MARK", StringComparison.OrdinalIgnoreCase))
                    {
                        mark = att.TextString;
                        break;
                    }
                }
            }
            else if (ent is DBText)
            {
                var t = (DBText)ent;
                pos = t.Position; text = t.TextString; hText = t.Height; rot = t.Rotation * 180.0 / Math.PI;
            }
            else if (ent is MText)
            {
                var mt = (MText)ent;
                pos = mt.Location; text = mt.Text; hText = mt.TextHeight; rot = mt.Rotation * 180.0 / Math.PI;
            }
            else
            {
                var curve = ent as Curve;
                if (curve != null)
                {
                    try { pos = curve.StartPoint; } catch { }
                    try { length = curve.GetDistanceAtParameter(curve.EndParam); } catch { }
                    try { isClosed = curve.Closed; if (curve.Closed) area = curve.Area; } catch { }
                }
                else if (ent.Bounds.HasValue)
                {
                    pos = ent.Bounds.Value.MinPoint;
                }
            }

            return new Dictionary<string, object>
            {
                { "handle", ent.Handle.Value.ToString("X", CultureInfo.InvariantCulture) },
                { "type", dxfType },
                { "layer", ent.Layer },
                { "block", blockName },
                { "mark", mark },
                { "text", text },
                { "colorIndex", ent.ColorIndex },
                { "lt", ent.Linetype },
                { "x", Math.Round(pos.X, 3) },
                { "y", Math.Round(pos.Y, 3) },
                { "z", Math.Round(pos.Z, 3) },
                { "rot", Math.Round(rot, 2) },
                { "hText", Math.Round(hText, 2) },
                { "length", Math.Round(length, 3) },
                { "area", Math.Round(area, 3) }
            };
        }

        private static void SortDtos(List<Dictionary<string, object>> list, string by, bool desc)
        {
            string k = by.ToLowerInvariant();
            list.Sort((a, b) =>
            {
                int r;
                if (k == "length" || k == "area" || k == "x" || k == "y" || k == "z")
                    r = GetDouble(a, k, 0).CompareTo(GetDouble(b, k, 0));
                else if (k == "layer" || k == "mark" || k == "type" || k == "block")
                    r = string.Compare(GetString(a, k, ""), GetString(b, k, ""), StringComparison.OrdinalIgnoreCase);
                else
                    r = string.Compare(GetString(a, "handle", ""), GetString(b, "handle", ""), StringComparison.OrdinalIgnoreCase);
                return desc ? -r : r;
            });
        }

        private static List<object> ExtractHandles(List<Dictionary<string, object>> list)
        {
            var outList = new List<object>(list.Count);
            for (int i = 0; i < list.Count; i++)
            {
                if (list[i].ContainsKey("handle")) outList.Add(list[i]["handle"]);
            }
            return outList;
        }

        private static HashSet<string> ParseCsvSet(Dictionary<string, object> d, string key)
        {
            var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (d == null || !d.ContainsKey(key) || d[key] == null) return set;
            var arr = d[key] as List<object>;
            if (arr != null)
            {
                foreach (object o in arr)
                {
                    string s = Convert.ToString(o).Trim();
                    if (!string.IsNullOrEmpty(s)) set.Add(s);
                }
                return set;
            }
            string raw = Convert.ToString(d[key]);
            foreach (string part in raw.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries))
            {
                string s = part.Trim();
                if (!string.IsNullOrEmpty(s)) set.Add(s);
            }
            return set;
        }

        private static double Snap(double v, double grid) { return grid > 0 ? Math.Round(v / grid) * grid : v; }

        private static Document RequireDocument()
        {
            Document doc = AcadApp.DocumentManager.MdiActiveDocument;
            if (doc == null) throw new InvalidOperationException("Aucun document DWG actif dans AutoCAD.");
            return doc;
        }

        private static Dictionary<string, object> StepTrace(string id, string op, string label, string status, int inCount, int outCount, double ms, string summary, string error)
        {
            var d = new Dictionary<string, object>
            {
                { "id", id }, { "op", op }, { "label", label }, { "status", status },
                { "inCount", inCount }, { "outCount", outCount },
                { "elapsedMs", Math.Round(ms, 2) }, { "summary", summary }
            };
            if (!string.IsNullOrEmpty(error)) d["error"] = error;
            return d;
        }

        private static Dictionary<string, object> Check(string id, bool ok, string detail)
        {
            return new Dictionary<string, object> { { "id", id }, { "ok", ok }, { "detail", detail } };
        }

        private static Dictionary<string, object> Issue(string rule, string handle, string severity, string msg)
        {
            return new Dictionary<string, object> { { "rule", rule }, { "handle", handle }, { "severity", severity }, { "msg", msg } };
        }

        private static Dictionary<string, object> Pt(Point3d p)
        {
            return new Dictionary<string, object> { { "x", Math.Round(p.X, 3) }, { "y", Math.Round(p.Y, 3) }, { "z", Math.Round(p.Z, 3) } };
        }

        private static string GetString(Dictionary<string, object> d, string k, string def)
        {
            return d != null && d.ContainsKey(k) && d[k] != null ? Convert.ToString(d[k], CultureInfo.InvariantCulture) : def;
        }

        private static bool GetBool(Dictionary<string, object> d, string k, bool def)
        {
            if (d == null || !d.ContainsKey(k) || d[k] == null) return def;
            if (d[k] is bool) return (bool)d[k];
            bool b;
            return bool.TryParse(Convert.ToString(d[k]), out b) ? b : def;
        }

        private static bool HasNumber(Dictionary<string, object> d, string k)
        {
            if (d == null || !d.ContainsKey(k) || d[k] == null) return false;
            string s = Convert.ToString(d[k], CultureInfo.InvariantCulture);
            double v;
            return !string.IsNullOrWhiteSpace(s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out v);
        }

        private static double GetDouble(Dictionary<string, object> d, string k, double def)
        {
            if (!HasNumber(d, k)) return def;
            return double.Parse(Convert.ToString(d[k], CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture);
        }
    }
}

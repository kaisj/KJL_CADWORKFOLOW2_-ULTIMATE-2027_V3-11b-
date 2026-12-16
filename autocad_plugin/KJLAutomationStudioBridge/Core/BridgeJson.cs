using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace KJL.AutomationStudio.Bridge.Core
{
    /// <summary>
    /// Serialiseur/parseur JSON RFC 8259 autonome (zero dependance externe).
    /// Evite les conflits de version Newtonsoft.Json dans l'AppDomain AutoCAD (2015-2024)
    /// et fonctionne a l'identique sur net45, net46, net47, net48, net8.0-windows et net10.0-windows.
    /// </summary>
    public static class BridgeJson
    {
        public static string Serialize(object value)
        {
            var sb = new StringBuilder(256);
            WriteValue(sb, value);
            return sb.ToString();
        }

        public static Dictionary<string, object> ParseObject(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
            var parser = new Parser(json);
            object parsed = parser.ParseValue();
            var dict = parsed as Dictionary<string, object>;
            if (dict == null) throw new FormatException("Objet JSON attendu a la racine.");
            return dict;
        }

        private static void WriteValue(StringBuilder sb, object value)
        {
            if (value == null) { sb.Append("null"); return; }

            var str = value as string;
            if (str != null) { WriteString(sb, str); return; }

            if (value is bool) { sb.Append((bool)value ? "true" : "false"); return; }

            if (value is double || value is float || value is decimal)
            {
                double d = Convert.ToDouble(value, CultureInfo.InvariantCulture);
                if (double.IsNaN(d) || double.IsInfinity(d)) sb.Append("null");
                else sb.Append(d.ToString("R", CultureInfo.InvariantCulture));
                return;
            }

            if (value is int || value is long || value is short || value is byte || value is uint || value is ulong)
            {
                sb.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
                return;
            }

            if (value is DateTime)
            {
                WriteString(sb, ((DateTime)value).ToUniversalTime().ToString("o", CultureInfo.InvariantCulture));
                return;
            }

            var dict = value as IDictionary;
            if (dict != null)
            {
                sb.Append('{');
                bool first = true;
                foreach (DictionaryEntry entry in dict)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, Convert.ToString(entry.Key, CultureInfo.InvariantCulture));
                    sb.Append(':');
                    WriteValue(sb, entry.Value);
                }
                sb.Append('}');
                return;
            }

            var enumerable = value as IEnumerable;
            if (enumerable != null)
            {
                sb.Append('[');
                bool first = true;
                foreach (object item in enumerable)
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteValue(sb, item);
                }
                sb.Append(']');
                return;
            }

            WriteString(sb, Convert.ToString(value, CultureInfo.InvariantCulture));
        }

        private static void WriteString(StringBuilder sb, string s)
        {
            sb.Append('"');
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }

        private sealed class Parser
        {
            private readonly string _src;
            private int _pos;

            public Parser(string src) { _src = src; }

            public object ParseValue()
            {
                SkipWs();
                if (_pos >= _src.Length) throw new FormatException("Fin JSON inattendue.");
                char c = _src[_pos];
                if (c == '{') return ParseObj();
                if (c == '[') return ParseArr();
                if (c == '"') return ParseStr();
                if (c == 't') { Expect("true"); return true; }
                if (c == 'f') { Expect("false"); return false; }
                if (c == 'n') { Expect("null"); return null; }
                return ParseNum();
            }

            private Dictionary<string, object> ParseObj()
            {
                var d = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                _pos++; // '{'
                SkipWs();
                if (_pos < _src.Length && _src[_pos] == '}') { _pos++; return d; }
                while (true)
                {
                    SkipWs();
                    string key = ParseStr();
                    SkipWs();
                    if (_pos >= _src.Length || _src[_pos++] != ':') throw new FormatException("':' attendu.");
                    d[key] = ParseValue();
                    SkipWs();
                    if (_pos >= _src.Length) throw new FormatException("'}' attendu.");
                    char sep = _src[_pos++];
                    if (sep == '}') break;
                    if (sep != ',') throw new FormatException("',' ou '}' attendu.");
                }
                return d;
            }

            private List<object> ParseArr()
            {
                var list = new List<object>();
                _pos++; // '['
                SkipWs();
                if (_pos < _src.Length && _src[_pos] == ']') { _pos++; return list; }
                while (true)
                {
                    list.Add(ParseValue());
                    SkipWs();
                    if (_pos >= _src.Length) throw new FormatException("']' attendu.");
                    char sep = _src[_pos++];
                    if (sep == ']') break;
                    if (sep != ',') throw new FormatException("',' ou ']' attendu.");
                }
                return list;
            }

            private string ParseStr()
            {
                if (_pos >= _src.Length || _src[_pos++] != '"') throw new FormatException("'\"' attendu.");
                var sb = new StringBuilder();
                while (_pos < _src.Length)
                {
                    char c = _src[_pos++];
                    if (c == '"') return sb.ToString();
                    if (c == '\\')
                    {
                        if (_pos >= _src.Length) throw new FormatException("Echappement JSON incomplet.");
                        char esc = _src[_pos++];
                        switch (esc)
                        {
                            case '"': sb.Append('"'); break;
                            case '\\': sb.Append('\\'); break;
                            case '/': sb.Append('/'); break;
                            case 'b': sb.Append('\b'); break;
                            case 'f': sb.Append('\f'); break;
                            case 'n': sb.Append('\n'); break;
                            case 'r': sb.Append('\r'); break;
                            case 't': sb.Append('\t'); break;
                            case 'u':
                                if (_pos + 4 > _src.Length) throw new FormatException("Unicode JSON invalide.");
                                string hex = _src.Substring(_pos, 4);
                                _pos += 4;
                                sb.Append((char)int.Parse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                                break;
                            default: throw new FormatException("Echappement JSON inconnu.");
                        }
                    }
                    else sb.Append(c);
                }
                throw new FormatException("Chaine JSON non fermee.");
            }

            private object ParseNum()
            {
                int start = _pos;
                while (_pos < _src.Length && "-+0123456789.eE".IndexOf(_src[_pos]) >= 0) _pos++;
                string token = _src.Substring(start, _pos - start);
                long l;
                if (token.IndexOf('.') < 0 && token.IndexOf('e') < 0 && token.IndexOf('E') < 0 &&
                    long.TryParse(token, NumberStyles.Integer, CultureInfo.InvariantCulture, out l))
                {
                    if (l >= int.MinValue && l <= int.MaxValue) return (int)l;
                    return l;
                }
                double d;
                if (double.TryParse(token, NumberStyles.Float, CultureInfo.InvariantCulture, out d)) return d;
                throw new FormatException("Nombre JSON invalide : " + token);
            }

            private void Expect(string literal)
            {
                if (_pos + literal.Length > _src.Length || string.CompareOrdinal(_src, _pos, literal, 0, literal.Length) != 0)
                    throw new FormatException("Litteral JSON attendu : " + literal);
                _pos += literal.Length;
            }

            private void SkipWs()
            {
                while (_pos < _src.Length && char.IsWhiteSpace(_src[_pos])) _pos++;
            }
        }
    }
}

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

namespace VideoThumbnailOverlay
{
    /// <summary>
    /// Small, dependency-free JSON reader/writer.
    /// Objects keep their key order and every field (known or not), so files can be
    /// re-saved without losing fields the other app added ("keep unknown fields").
    /// Values: JsonObject, List&lt;object&gt;, string, double, bool, null.
    /// </summary>
    public sealed class JsonObject
    {
        private readonly List<string> m_Keys = new List<string>();
        private readonly Dictionary<string, object> m_Values = new Dictionary<string, object>();

        public IEnumerable<string> Keys => m_Keys;
        public bool Has(string key) => m_Values.ContainsKey(key);

        public object this[string key]
        {
            get => m_Values.TryGetValue(key, out var v) ? v : null;
            set
            {
                if (!m_Values.ContainsKey(key)) m_Keys.Add(key);
                m_Values[key] = value;
            }
        }

        public void Remove(string key)
        {
            if (m_Values.Remove(key)) m_Keys.Remove(key);
        }

        public string GetString(string key, string fallback = "") => this[key] is string s ? s : fallback;
        public double GetNumber(string key, double fallback = 0) => this[key] is double d ? d : fallback;
        public bool GetBool(string key, bool fallback = false) => this[key] is bool b ? b : fallback;
        public JsonObject GetObject(string key) => this[key] as JsonObject;
        public List<object> GetArray(string key) => this[key] as List<object>;
    }

    public static class MiniJson
    {
        // ---------- Parse ----------

        public static object Parse(string text)
        {
            if (text == null) throw new FormatException("No JSON text");
            var p = new Parser(text);
            p.SkipWs();
            var value = p.ReadValue();
            p.SkipWs();
            if (!p.AtEnd) throw new FormatException("Unexpected text after JSON value at " + p.Pos);
            return value;
        }

        public static JsonObject ParseObject(string text) =>
            Parse(text) as JsonObject ?? throw new FormatException("JSON root is not an object");

        private sealed class Parser
        {
            private readonly string s;
            public int Pos;
            public Parser(string text) { s = text; Pos = text.Length > 0 && text[0] == '﻿' ? 1 : 0; }
            public bool AtEnd => Pos >= s.Length;

            public void SkipWs()
            {
                while (Pos < s.Length && char.IsWhiteSpace(s[Pos])) Pos++;
            }

            private char Next()
            {
                if (Pos >= s.Length) throw new FormatException("Unexpected end of JSON");
                return s[Pos++];
            }

            public object ReadValue()
            {
                SkipWs();
                if (AtEnd) throw new FormatException("Unexpected end of JSON");
                char c = s[Pos];
                switch (c)
                {
                    case '{': return ReadObject();
                    case '[': return ReadArray();
                    case '"': return ReadString();
                    case 't': Expect("true"); return true;
                    case 'f': Expect("false"); return false;
                    case 'n': Expect("null"); return null;
                    default:
                        if (c == '-' || (c >= '0' && c <= '9')) return ReadNumber();
                        throw new FormatException("Unexpected character '" + c + "' at " + Pos);
                }
            }

            private void Expect(string word)
            {
                if (string.CompareOrdinal(s, Pos, word, 0, word.Length) != 0)
                    throw new FormatException("Expected " + word + " at " + Pos);
                Pos += word.Length;
            }

            private JsonObject ReadObject()
            {
                var obj = new JsonObject();
                Next(); // {
                SkipWs();
                if (!AtEnd && s[Pos] == '}') { Pos++; return obj; }
                while (true)
                {
                    SkipWs();
                    if (AtEnd || s[Pos] != '"') throw new FormatException("Expected property name at " + Pos);
                    string key = ReadString();
                    SkipWs();
                    if (Next() != ':') throw new FormatException("Expected ':' at " + (Pos - 1));
                    obj[key] = ReadValue();
                    SkipWs();
                    char c = Next();
                    if (c == '}') return obj;
                    if (c != ',') throw new FormatException("Expected ',' or '}' at " + (Pos - 1));
                }
            }

            private List<object> ReadArray()
            {
                var list = new List<object>();
                Next(); // [
                SkipWs();
                if (!AtEnd && s[Pos] == ']') { Pos++; return list; }
                while (true)
                {
                    list.Add(ReadValue());
                    SkipWs();
                    char c = Next();
                    if (c == ']') return list;
                    if (c != ',') throw new FormatException("Expected ',' or ']' at " + (Pos - 1));
                }
            }

            private string ReadString()
            {
                Next(); // "
                var sb = new StringBuilder();
                while (true)
                {
                    char c = Next();
                    if (c == '"') return sb.ToString();
                    if (c != '\\') { sb.Append(c); continue; }
                    char e = Next();
                    switch (e)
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
                            if (Pos + 4 > s.Length) throw new FormatException("Bad \\u escape");
                            sb.Append((char)int.Parse(s.Substring(Pos, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture));
                            Pos += 4;
                            break;
                        default: throw new FormatException("Bad escape \\" + e);
                    }
                }
            }

            private double ReadNumber()
            {
                int start = Pos;
                if (s[Pos] == '-') Pos++;
                while (Pos < s.Length && "0123456789+-.eE".IndexOf(s[Pos]) >= 0) Pos++;
                return double.Parse(s.Substring(start, Pos - start), NumberStyles.Float, CultureInfo.InvariantCulture);
            }
        }

        // ---------- Write ----------

        public static string Serialize(object value, bool pretty = true)
        {
            var sb = new StringBuilder();
            Write(sb, value, pretty, 0);
            if (pretty) sb.Append('\n');
            return sb.ToString();
        }

        private static void Indent(StringBuilder sb, bool pretty, int depth)
        {
            if (!pretty) return;
            sb.Append('\n');
            sb.Append(' ', depth * 2);
        }

        private static void Write(StringBuilder sb, object v, bool pretty, int depth)
        {
            switch (v)
            {
                case null: sb.Append("null"); break;
                case bool b: sb.Append(b ? "true" : "false"); break;
                case string str: WriteString(sb, str); break;
                case double d: sb.Append(FormatNumber(d)); break;
                case float f: sb.Append(FormatNumber(f)); break;
                case int i: sb.Append(i.ToString(CultureInfo.InvariantCulture)); break;
                case long l: sb.Append(l.ToString(CultureInfo.InvariantCulture)); break;
                case JsonObject obj:
                {
                    sb.Append('{');
                    bool first = true;
                    foreach (var key in obj.Keys)
                    {
                        if (!first) sb.Append(',');
                        first = false;
                        Indent(sb, pretty, depth + 1);
                        WriteString(sb, key);
                        sb.Append(pretty ? ": " : ":");
                        Write(sb, obj[key], pretty, depth + 1);
                    }
                    if (!first) Indent(sb, pretty, depth);
                    sb.Append('}');
                    break;
                }
                case List<object> list:
                {
                    sb.Append('[');
                    for (int n = 0; n < list.Count; n++)
                    {
                        if (n > 0) sb.Append(',');
                        Indent(sb, pretty, depth + 1);
                        Write(sb, list[n], pretty, depth + 1);
                    }
                    if (list.Count > 0) Indent(sb, pretty, depth);
                    sb.Append(']');
                    break;
                }
                default: WriteString(sb, Convert.ToString(v, CultureInfo.InvariantCulture)); break;
            }
        }

        private static string FormatNumber(double d)
        {
            if (double.IsNaN(d) || double.IsInfinity(d)) return "0";
            if (Math.Abs(d % 1) < 1e-12 && Math.Abs(d) < 1e15) return ((long)Math.Round(d)).ToString(CultureInfo.InvariantCulture);
            return d.ToString("R", CultureInfo.InvariantCulture);
        }

        private static void WriteString(StringBuilder sb, string str)
        {
            sb.Append('"');
            foreach (char c in str)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }
    }
}

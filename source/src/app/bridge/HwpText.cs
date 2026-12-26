using System;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;

namespace Lemonade.DocumentBridge {
    internal static class HwpText {
        // Hancom 2014 interprets a Unicode BSTR using the HTML-declared byte encoding.
        // ASCII character references avoid that lossy ANSI/UTF-8 round trip entirely.
        internal static string Html(string html) {
            var result = new StringBuilder(html.Length);
            for (int i = 0; i < html.Length; i++) {
                int code = html[i];
                if (Char.IsHighSurrogate(html[i]) && i + 1 < html.Length && Char.IsLowSurrogate(html[i + 1])) code = Char.ConvertToUtf32(html[i], html[++i]);
                if (code > 127) result.Append("&#" + code + ";"); else result.Append((char)code);
            }
            return result.ToString();
        }
        private static string Compact(string text) { return Regex.Replace((text ?? "").Normalize(), @"[\s\x00-\x1f\x7f\u200b-\u200f\ufeff]", ""); }
        internal static bool Matches(string text, object[] blocks) {
            string actual = Compact(text); int offset = 0;
            foreach (object raw in blocks ?? new object[0]) {
                var block = raw as Dictionary<string, object>; if (block == null) continue;
                var parts = new List<string>();
                if (Json.Str(block, "type") == "table") {
                    object rows; if (block.TryGetValue("rows", out rows)) foreach (object row in Json.Array(rows) ?? new object[0]) foreach (object cell in Json.Array(row) ?? new object[0]) parts.Add(Convert.ToString(cell));
                } else parts.Add(Regex.Replace(Json.Str(block, "text"), @"^\s*(?:\d+[.)]|[•*-])\s+", ""));
                foreach (string part in parts) {
                    string expected = Compact(part); if (expected.Length == 0) continue;
                    int found = actual.IndexOf(expected, offset, StringComparison.Ordinal);
                    if (found < 0) return false; offset = found + expected.Length;
                }
            }
            return true;
        }
    }
}

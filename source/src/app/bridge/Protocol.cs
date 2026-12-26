using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace Lemonade.DocumentBridge {
    internal sealed class BridgeError : Exception {
        internal readonly string Code;
        internal BridgeError(string code, string message) : base(message) { Code = code; }
    }
    internal static class Json {
        internal const int Limit = 8 * 1024 * 1024;
        internal static JavaScriptSerializer Serializer() { return new JavaScriptSerializer { MaxJsonLength = Limit, RecursionLimit = 80 }; }
        internal static string Encode(object value) { return Serializer().Serialize(value); }
        internal static Dictionary<string, object> Decode(string value) {
            if (value == null || value.Length > Limit) throw new BridgeError("invalid", "브릿지 요청이 너무 큽니다.");
            return Serializer().Deserialize<Dictionary<string, object>>(value);
        }
        internal static object[] Array(object value) { var list = value as System.Collections.IEnumerable; if (list == null || value is string) return null; var result = new List<object>(); foreach (object item in list) result.Add(item); return result.ToArray(); }
        internal static string Str(IDictionary<string, object> value, string key, string fallback = "") { object item; return value.TryGetValue(key, out item) && item != null ? Convert.ToString(item, CultureInfo.InvariantCulture) : fallback; }
        internal static int Int(IDictionary<string, object> value, string key, int fallback = 0) { object item; return value.TryGetValue(key, out item) && item != null ? Convert.ToInt32(item, CultureInfo.InvariantCulture) : fallback; }
        internal static bool Bool(IDictionary<string, object> value, string key, bool fallback = false) { object item; return value.TryGetValue(key, out item) && item != null ? Convert.ToBoolean(item) : fallback; }
        internal static object Ok(object value) { return new { ok = true, result = value }; }
        internal static object Error(Exception error) {
            var known = error as BridgeError;
            return new { ok = false, code = known == null ? "adapter_error" : known.Code, error = error.Message };
        }
        internal static string Line(StreamReader reader) {
            var text = new StringBuilder(); int value;
            while ((value = reader.Read()) != -1) {
                if (value == 10) return text.ToString().TrimEnd('\r');
                if (text.Length >= Limit) throw new BridgeError("invalid", "브릿지 요청 크기를 초과했습니다.");
                text.Append((char)value);
            }
            return text.Length == 0 ? null : text.ToString();
        }
        internal static string Normalize(string text) { return (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n"); }
    }
}

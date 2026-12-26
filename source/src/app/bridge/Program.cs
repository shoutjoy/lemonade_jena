using System;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Diagnostics;
using System.Collections.Generic;

namespace Lemonade.DocumentBridge {
    internal static class Program {
        internal const string NativeName = "com.lemonade.jena.bridge";
        internal static string UserId { get { return WindowsIdentity.GetCurrent().User.Value; } }
        internal static string TestSuffix { get { var value = Environment.GetEnvironmentVariable("LEMONADE_BRIDGE_TEST_INSTANCE") ?? ""; return System.Text.RegularExpressions.Regex.IsMatch(value, "^[a-z0-9-]{1,64}$") ? "-test-" + value : ""; } }
        internal static string PipeName { get { return "LemonadeDocumentBridge-" + UserId.Replace('-', '_') + TestSuffix; } }
        internal static string DataDirectory { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "lemonade_server", "bridge" + TestSuffix); } }
        [STAThread] private static int Main(string[] args) {
            try {
                if (args.Length > 0 && args[0].StartsWith("chrome-extension://", StringComparison.Ordinal)) return NativeHost(args[0]);
                if (args.Length > 0 && args[0] == "--pipe-name") { using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))) output.Write(PipeName); return 0; }
                if (args.Length > 0 && args[0] == "--rpc") {
                    string request; using (var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8)) request = input.ReadToEnd();
                    using (var pipe = Connect(true)) {
                        var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true); writer.WriteLine(request); writer.Flush();
                        var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true);
                        using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))) { output.WriteLine(Json.Line(reader)); }
                    }
                    return 0;
                }
                return Serve();
            } catch (Exception error) {
                try { using (var output = new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false))) output.WriteLine(error.Message); } catch { }
                return 1;
            }
        }
        internal static NamedPipeClientStream Connect(bool launch) {
            Exception last = null;
            for (int attempt = 0; attempt < 40; attempt++) {
                var pipe = new NamedPipeClientStream(".", PipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
                try { pipe.Connect(200); return pipe; }
                catch (TimeoutException error) { last = error; pipe.Dispose(); }
                if (attempt == 0 && launch) {
                    string executable = System.Reflection.Assembly.GetExecutingAssembly().Location;
                    if (File.Exists(Path.Combine(Path.GetDirectoryName(executable), ".maintenance"))) throw new BridgeError("maintenance", "브릿지를 업데이트 중입니다. 잠시 후 다시 연결하세요.");
                    Native.Detached(executable);
                }
                Thread.Sleep(50);
            }
            throw new BridgeError("disconnected", "문서 브릿지에 연결할 수 없습니다: " + (last == null ? "" : last.Message));
        }
        private static int Serve() {
            bool created;
            using (var mutex = new Mutex(true, "Local\\LemonadeDocumentBridge-" + UserId + TestSuffix, out created)) {
                if (!created) return 0;
                var broker = new Broker(DataDirectory);
                while (true) {
                    var security = new PipeSecurity();
                    security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
                    security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
                    var pipe = new NamedPipeServerStream(PipeName, PipeDirection.InOut, 64, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 65536, 65536, security);
                    pipe.WaitForConnection();
                    ThreadPool.QueueUserWorkItem(_ => ServeConnection(broker, pipe));
                }
            }
        }
        private static void ServeConnection(Broker broker, NamedPipeServerStream pipe) {
            using (pipe) using (var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true)) using (var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true)) {
                try {
                    string line = Json.Line(reader); if (line == null) return;
                    var request = Json.Decode(line);
                    if (Json.Str(request, "action") == "browserHello") {
                        var peer = new WebPeer(writer);
                        try {
                            while ((line = Json.Line(reader)) != null) {
                                var message = Json.Decode(line);
                                if (Json.Str(message, "type") == "register") broker.RegisterWeb(peer, message);
                                else if (Json.Str(message, "type") == "ack") peer.Ack(message);
                            }
                        } finally { peer.Close(); }
                    } else { writer.WriteLine(Json.Encode(broker.Handle(request))); writer.Flush(); }
                } catch (Exception error) { try { writer.WriteLine(Json.Encode(Json.Error(error))); writer.Flush(); } catch { } }
            }
        }
        private static int NativeHost(string origin) {
            string configuration = Path.Combine(Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location), "extension-id.txt");
            string id = File.ReadAllText(configuration).Trim();
            if (origin != "chrome-extension://" + id + "/") throw new BridgeError("unauthorized", "허용된 Lemonade 확장만 연결할 수 있습니다.");
            using (var pipe = Connect(true)) using (var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true)) using (var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true)) {
                writer.WriteLine(Json.Encode(new { action = "browserHello" })); writer.Flush();
                var output = Console.OpenStandardOutput();
                byte[] ready = Encoding.UTF8.GetBytes(Json.Encode(new { type = "ready", instance = TestSuffix }));
                byte[] readyLength = BitConverter.GetBytes(ready.Length); output.Write(readyLength, 0, 4); output.Write(ready, 0, ready.Length); output.Flush();
                var pump = new Thread(() => { try { string line; while ((line = Json.Line(reader)) != null) { byte[] bytes = Encoding.UTF8.GetBytes(line); if (bytes.Length > 1000000) break; lock (output) { byte[] length = BitConverter.GetBytes(bytes.Length); output.Write(length, 0, 4); output.Write(bytes, 0, bytes.Length); output.Flush(); } } } catch { } finally { Environment.Exit(0); } });
                pump.IsBackground = true; pump.Start();
                var input = Console.OpenStandardInput();
                while (true) {
                    byte[] length = new byte[4]; if (!ReadExactly(input, length)) break;
                    int count = BitConverter.ToInt32(length, 0); if (count <= 0 || count > 1000000) break;
                    byte[] data = new byte[count]; if (!ReadExactly(input, data)) break;
                    string line = Encoding.UTF8.GetString(data); var message = Json.Decode(line);
                    string type = Json.Str(message, "type"); if (type != "register" && type != "ack") continue;
                    writer.WriteLine(line); writer.Flush();
                }
            }
            return 0;
        }
        private static bool ReadExactly(Stream stream, byte[] data) { int offset = 0; while (offset < data.Length) { int count = stream.Read(data, offset, data.Length - offset); if (count == 0) return false; offset += count; } return true; }
    }
}

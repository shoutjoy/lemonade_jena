using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;

namespace Lemonade.DocumentBridge {
    internal sealed class Session {
        internal readonly object Sync = new object();
        internal string PendingRaw = "", PendingText = ""; internal int PendingSeq;
        internal string Id, Raw = "", Text = "", State = "ready", Mode, Error;
        internal int Seq;
        internal bool DocumentSaved;
        internal Binding Binding;
        internal ReplyArea Area;
        internal string PathName;
        internal object View() { return new { id = Id, bindingId = Binding.Id, seq = Seq, state = State, characters = Text.Length, error = Error ?? "", documentSaved = DocumentSaved, warning = Area == null ? "" : Area.Warning, appendWrites = Area == null ? 0 : Area.AppendWrites, replacementWrites = Area == null ? 0 : Area.ReplacementWrites, writtenCharacters = Area == null ? 0 : Area.WrittenCharacters, transport = Binding.Target.Kind == "hwp" ? "한글 문서 API" : Binding.Target.Kind == "word" ? "Word 문서 API" : Binding.Target.Kind == "web" ? "브라우저 확장" : "파일/편집 컨트롤 API", clipboardUsed = false }; }
        internal void Save(string phase, string pendingRaw, string pendingText, int pendingSeq) {
            string json = Json.Encode(new { version = 1, sessionId = Id, bindingId = Binding.Id, kind = Binding.Target.Kind, title = Binding.Title,
                phase = phase, state = State, seq = Seq, acknowledgedText = Text, content = pendingRaw, text = pendingText, pendingSeq = pendingSeq,
                error = Error ?? "", warning = Area == null ? "" : Area.Warning, documentSaved = DocumentSaved, appendWrites = Area == null ? 0 : Area.AppendWrites, replacementWrites = Area == null ? 0 : Area.ReplacementWrites, writtenCharacters = Area == null ? 0 : Area.WrittenCharacters, clipboardUsed = false, filePath = Binding.FilePath, backupPath = Binding.BackupPath, time = DateTime.UtcNow.ToString("o") });
            string next = PathName + ".pending";
            using (var file = new FileStream(next, FileMode.Create, FileAccess.Write, FileShare.None)) {
                byte[] data = Encoding.UTF8.GetBytes(json); file.Write(data, 0, data.Length); file.Flush(true);
            }
            if (File.Exists(PathName)) File.Replace(next, PathName, null); else File.Move(next, PathName);
        }
    }

    internal sealed class Broker {
        private readonly object gate = new object();
        private readonly Dictionary<string, Binding> bindings = new Dictionary<string, Binding>();
        private readonly Dictionary<string, Session> sessions = new Dictionary<string, Session>();
        private readonly Dictionary<string, WebTarget> webTargets = new Dictionary<string, WebTarget>();
        internal readonly string DataDirectory;
        internal Broker(string directory) { DataDirectory = directory; Directory.CreateDirectory(Path.Combine(directory, "journal")); }
        internal object Handle(Dictionary<string, object> request) {
            try { return Json.Ok(Dispatch(request)); } catch (Exception error) { return Json.Error(error); }
        }
        private object Dispatch(Dictionary<string, object> request) {
            string action = Json.Str(request, "action");
            if (action == "status") {
                lock (gate) return new { version = 1, bindings = bindings.Values.Select(value => value.View()).ToArray(), sessions = sessions.Values.Where(value => value.State != "complete" && value.State != "cancelled").Select(value => value.View()).ToArray(),
                    hwpInstalled = Type.GetTypeFromProgID("HWPFrame.HwpObject") != null, wordInstalled = Type.GetTypeFromProgID("Word.Application") != null,
                    interrupted = Directory.GetFiles(Path.Combine(DataDirectory, "journal"), "*.json").Length };
            }
            if (action == "discover") {
                string kind = Json.Str(request, "kind");
                if (!new[] { "hwp", "word", "notepad", "web", "all" }.Contains(kind)) throw new BridgeError("invalid", "문서 종류를 선택하세요.");
                var list = new List<object>(); var errors = new List<object>();
                foreach (string item in new[] { "hwp", "word", "notepad" }) {
                    if (kind != item && kind != "all") continue;
                    try { list.AddRange(Documents.Discover(item).Select(value => value.View())); }
                    catch (Exception error) { errors.Add(new { kind = item, error = error.Message }); }
                }
                if (kind == "web" || kind == "all") lock (gate) list.AddRange(webTargets.Values.Where(value => value.Peer.Connected).Select(value => value.View()));
                return new { targets = list.ToArray(), errors = errors.ToArray() };
            }
            if (action == "bindFile") {
                Binding binding = DocumentFileBinding.Load(Json.Str(request, "path"), DataDirectory);
                lock (gate) bindings[binding.Id] = binding;
                return binding.View();
            }
            if (action == "bind") {
                string kind = Json.Str(request, "kind"); Binding binding;
                if (kind == "txt") binding = new FileBinding(Json.Str(request, "path"));
                else if (kind == "web") {
                    WebTarget target; lock (gate) webTargets.TryGetValue(Json.Str(request, "targetId"), out target);
                    if (target == null || !target.Peer.Connected) throw new BridgeError("disconnected", "브라우저 확장에서 입력 칸을 먼저 연결하세요.");
                    binding = new WebBinding(target);
                } else binding = Documents.Bind(Documents.Find(Json.Str(request, "targetId")));
                lock (gate) bindings[binding.Id] = binding;
                return binding.View();
            }
            if (action == "begin") {
                Binding binding = GetBinding(Json.Str(request, "bindingId"));
                lock (binding.Sync) {
                    if (binding.Disconnected) throw new BridgeError("disconnected", "문서 연결을 다시 지정하세요.");
                    if (binding.ActiveSession != null) throw new BridgeError("busy", "이 작성 영역에 다른 답변을 전송 중입니다.");
                    string id = Guid.NewGuid().ToString("N");
                    var session = new Session { Id = id, Binding = binding, Mode = Json.Str(request, "mode", "rich"), PathName = Path.Combine(DataDirectory, "journal", id + ".json") };
                    session.Save("opening", "", "", 0);
                    session.Area = Documents.Run(binding.Target.Kind, () => { var area = binding.Begin(id); area.Validate(); return area; }); session.State = "streaming"; binding.ActiveSession = id;
                    lock (gate) sessions[id] = session;
                    session.Save("acknowledged", "", "", 0); return session.View();
                }
            }
            if (action == "unbind") {
                Binding binding = GetBinding(Json.Str(request, "bindingId"));
                lock (binding.Sync) {
                    if (binding.ActiveSession != null) throw new BridgeError("busy", "전송을 중지한 후 연결을 해제하세요.");
                    Documents.Run(binding.Target.Kind, () => { binding.Close(); return true; }); lock (gate) bindings.Remove(binding.Id);
                    return new { disconnected = true };
                }
            }
            Session current = GetSession(Json.Str(request, "sessionId"));
            lock (current.Sync) {
                if (action == "inspect") return current.View();
                if (action == "pause") {
                    if (current.State != "streaming" && current.State != "paused") throw new BridgeError(current.State, "이 전송은 일시 중지할 수 없습니다. 문서를 확인하세요.");
                    current.State = "paused";
                    current.Save("acknowledged", current.Raw, current.Text, current.Seq); return current.View();
                }
                if (action == "resume") {
                    if (current.State != "paused") throw new BridgeError("invalid", "일시 중지된 전송만 재개할 수 있습니다.");
                    Documents.Run(current.Binding.Target.Kind, () => { current.Area.Validate(); return true; });
                    current.State = "streaming"; current.Save("acknowledged", current.Raw, current.Text, current.Seq); return current.View();
                }
                if (action == "cancel") {
                    if (current.State == "complete" || current.State == "cancelled") return current.View();
                    try { Documents.Run(current.Binding.Target.Kind, () => { current.Area.End(); return true; }); } catch { }
                    bool uncertain = current.State == "uncertain" || current.State == "conflict";
                    current.State = "cancelled"; current.Binding.ActiveSession = null;
                    current.Save(uncertain ? "cancelled-uncertain" : "acknowledged", current.PendingRaw, current.PendingText, current.PendingSeq); return current.View();
                }
                if (action != "update" && action != "finish") throw new BridgeError("invalid", "알 수 없는 브릿지 동작입니다.");
                string raw = Json.Str(request, "content"), text = Json.Normalize(Json.Str(request, "text")); int seq = Json.Int(request, "seq");
                if (raw.Length > 2000000 || text.Length > 2000000 || text.Any(c => Char.IsControl(c) && c != '\n' && c != '\t')) throw new BridgeError("invalid", "답변이 너무 크거나 지원하지 않는 제어 문자가 있습니다.");
                if (seq == current.Seq) {
                    if (text != current.Text || raw != current.Raw) throw new BridgeError("sequence", "같은 전송 순번의 내용이 다릅니다.");
                    if (action == "update" || current.State == "complete") return current.View();
                } else if (seq != current.Seq + 1) throw new BridgeError("sequence", "전송 순서가 다릅니다. 자동 재전송을 중지했습니다.");
                if (current.State != "streaming") throw new BridgeError(current.State, "외부 전송이 중지되었습니다. 내부 답변은 보관되어 있습니다.");
                current.PendingRaw = raw; current.PendingText = text; current.PendingSeq = seq;
                current.Save("pending", raw, text, seq);
                try {
                    Documents.Run(current.Binding.Target.Kind, () => {
                        current.Area.Validate(); if (text != current.Area.Expected) current.Area.Write(text);
                        if (action == "finish" && current.Mode == "rich" && (current.Binding.Target.Kind == "hwp" || current.Binding.Target.Kind == "word" || current.Binding.Target.Kind == "web")) {
                            object blocksRaw; var blocks = request.TryGetValue("blocks", out blocksRaw) ? Json.Array(blocksRaw) : null;
                            string html = Json.Str(request, "html");
                            if (html.Length > 4000000) throw new BridgeError("invalid", "서식 답변이 너무 큽니다.");
                            if (!String.IsNullOrWhiteSpace(html) && blocks != null) current.Area.Format(html, blocks);
                        }
                        if (action == "finish") { current.Area.End(); current.Binding.Commit(); current.DocumentSaved = current.Binding.DocumentSaved; } return true;
                    });
                    current.Raw = raw; current.Text = text; current.Seq = seq;
                    if (action == "finish") { current.State = "complete"; current.Binding.ActiveSession = null; }
                    current.Save("acknowledged", raw, text, seq); return current.View();
                } catch (Exception error) {
                    current.State = error is BridgeError && ((BridgeError)error).Code == "conflict" ? "conflict" : "uncertain";
                    current.Error = error.Message;
                    try { current.Save("uncertain", raw, text, seq); } catch { }
                    throw;
                }
            }
        }
        private Binding GetBinding(string id) { lock (gate) { Binding value; if (!bindings.TryGetValue(id, out value)) throw new BridgeError("disconnected", "문서 연결을 다시 지정하세요."); return value; } }
        private Session GetSession(string id) { lock (gate) { Session value; if (!sessions.TryGetValue(id, out value)) throw new BridgeError("disconnected", "브릿지가 재시작되어 전송을 중지했습니다. 내부 기록과 문서를 확인한 후 다시 연결하세요."); return value; } }
        internal void RegisterWeb(WebPeer peer, Dictionary<string, object> value) {
            string key = Json.Str(value, "targetId");
            if (key.Length == 0 || key.Length > 200) throw new BridgeError("invalid", "잘못된 웹 입력 대상입니다.");
            string origin = Json.Str(value, "origin"); Uri uri;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https")) throw new BridgeError("invalid", "허용하지 않는 웹 입력 주소입니다.");
            var target = new WebTarget { Id = "web:" + key, ElementId = key, Peer = peer, Title = Json.Str(value, "title") + " · " + uri.Authority, Rich = Json.Bool(value, "rich") };
            lock (gate) { WebTarget existing; if (webTargets.TryGetValue(target.Id, out existing)) { existing.Peer = peer; existing.Title = target.Title; existing.Rich = target.Rich; } else webTargets[target.Id] = target; }
        }
    }

    internal sealed class WebPending { internal readonly ManualResetEventSlim Done = new ManualResetEventSlim(); internal Dictionary<string, object> Response; }
    internal sealed class WebPeer {
        internal readonly string Id = Guid.NewGuid().ToString("N");
        internal volatile bool Connected = true;
        private readonly object writeGate = new object(), pendingGate = new object();
        private readonly Dictionary<string, WebPending> pending = new Dictionary<string, WebPending>();
        private readonly StreamWriter writer;
        internal WebPeer(StreamWriter output) { writer = output; }
        internal Dictionary<string, object> Call(object payload) {
            if (!Connected) throw new BridgeError("disconnected", "브라우저 확장 연결이 끊겼습니다.");
            string id = Guid.NewGuid().ToString("N"); var wait = new WebPending();
            lock (pendingGate) pending[id] = wait;
            try {
                string json = Json.Encode(new { type = "apply", requestId = id, payload = payload });
                if (Encoding.UTF8.GetByteCount(json) > 900000) throw new BridgeError("unsupported", "웹 입력 답변이 너무 큽니다. 더 작은 답변을 보내세요.");
                lock (writeGate) { writer.WriteLine(json); writer.Flush(); }
                if (!wait.Done.Wait(10000)) throw new BridgeError("uncertain", "웹 입력 응답이 없습니다. 페이지와 입력 내용을 확인하세요.");
                if (wait.Response == null || !Json.Bool(wait.Response, "ok")) throw new BridgeError(wait.Response == null ? "disconnected" : Json.Str(wait.Response, "code", "conflict"), wait.Response == null ? "브라우저 연결이 끊겼습니다." : Json.Str(wait.Response, "error", "웹 입력이 변경되었습니다."));
                object result; return wait.Response.TryGetValue("result", out result) ? result as Dictionary<string, object> ?? new Dictionary<string, object>() : new Dictionary<string, object>();
            } finally { lock (pendingGate) pending.Remove(id); }
        }
        internal void Ack(Dictionary<string, object> response) { lock (pendingGate) { WebPending wait; if (pending.TryGetValue(Json.Str(response, "requestId"), out wait)) { wait.Response = response; wait.Done.Set(); } } }
        internal void Close() { Connected = false; lock (pendingGate) foreach (var wait in pending.Values) wait.Done.Set(); }
    }
    internal sealed class WebTarget {
        internal string Id, ElementId, Title; internal bool Rich; internal WebPeer Peer;
        internal object View() { return new { id = Id, kind = "web", title = Title, supported = Peer.Connected, rich = Rich, reason = Peer.Connected ? "" : "확장 연결이 끊겼습니다." }; }
    }
    internal sealed class WebBinding : Binding {
        internal readonly WebTarget Web;
        internal WebBinding(WebTarget target) {
            Web = target; Target = new Target { Kind = "web", Title = target.Title }; Title = target.Title; Anchor = "웹 입력 작성 영역";
            Web.Peer.Call(new { action = "bind", targetId = Web.ElementId, bindingId = Id });
        }
        internal override ReplyArea Begin(string sessionId) { Web.Peer.Call(new { action = "begin", targetId = Web.ElementId, bindingId = Id, sessionId = sessionId }); return new WebReply(this, sessionId); }
        internal override void Close() { try { Web.Peer.Call(new { action = "unbind", targetId = Web.ElementId, bindingId = Id }); } finally { base.Close(); } }
    }
    internal sealed class WebReply : ReplyArea {
        private readonly WebBinding binding; private readonly string session;
        internal WebReply(WebBinding owner, string id) { binding = owner; session = id; }
        private Dictionary<string, object> Call(string action, string text, string html) { return binding.Web.Peer.Call(new { action = action, targetId = binding.Web.ElementId, bindingId = binding.Id, sessionId = session, expected = Expected, text = text, html = html }); }
        internal override string Read() { return Json.Str(Call("read", "", ""), "text"); }
        internal override void Write(string text) { Call("write", text, ""); RecordWrite(Expected, text); Expected = text; }
        internal override void Format(string html, object[] blocks) { if (binding.Web.Rich) { var response = Call("format", "", html); Expected = Json.Str(response, "text"); } }
        internal override void End() { Call("end", "", ""); }
    }
}

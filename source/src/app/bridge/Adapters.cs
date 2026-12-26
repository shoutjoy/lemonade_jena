using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Xml;
using System.Security;

namespace Lemonade.DocumentBridge {
    internal sealed class Target {
        internal string Id = Guid.NewGuid().ToString("N"), Kind, Title, Key, Reason, TabIdentity;
        internal dynamic App, Document;
        internal IntPtr Window, Edit;
        internal long ProcessStarted;
        internal object View() { return new { id = Id, kind = Kind, title = Title, supported = String.IsNullOrEmpty(Reason), reason = Reason ?? "", rich = Kind == "hwp" || Kind == "word" }; }
    }

    internal abstract class Binding {
        internal readonly string Id = Guid.NewGuid().ToString("N");
        internal readonly object Sync = new object();
        internal Target Target;
        internal string Anchor, Title;
        internal string ActiveSession;
        internal bool Disconnected;
        internal bool Background, DocumentSaved;
        internal string FilePath = "", BackupPath = "";
        internal abstract ReplyArea Begin(string sessionId);
        internal virtual void Commit() { }
        internal virtual void Close() { Disconnected = true; }
        internal object View() { return new { id = Id, kind = Target.Kind, title = Title, anchor = Anchor, rich = Target.Kind == "hwp" || Target.Kind == "word" || (this is WebBinding && ((WebBinding)this).Web.Rich), connected = !Disconnected, activeSession = ActiveSession, background = Background, filePath = FilePath, backupPath = BackupPath, documentSaved = DocumentSaved }; }
    }
    internal abstract class ReplyArea {
        internal string Expected = "";
        internal string Warning = "";
        internal int AppendWrites, ReplacementWrites, WrittenCharacters;
        internal void RecordWrite(string before, string after) {
            if (before == after) return;
            if (after.StartsWith(before, StringComparison.Ordinal)) { AppendWrites++; WrittenCharacters += after.Length - before.Length; }
            else { ReplacementWrites++; WrittenCharacters += after.Length; }
        }
        internal abstract string Read();
        internal abstract void Write(string text);
        internal virtual void Format(string html, object[] blocks) { }
        internal virtual void End() { }
        internal void Validate() { if (Json.Normalize(Read()) != Json.Normalize(Expected)) throw new BridgeError("conflict", "작성 영역의 내용이 변경되었습니다. 전송을 중지하고 문서를 확인하세요."); }
    }

    internal static class Documents {
        internal static readonly StaWorker Hwp = new StaWorker("Lemonade HWP"), Word = new StaWorker("Lemonade Word");
        private static readonly Dictionary<string, Target> cache = new Dictionary<string, Target>();
        private static readonly HashSet<string> managedApps = new HashSet<string>();
        internal static void ManagedApp(object app, bool add) { lock (managedApps) { if (add) managedApps.Add(Native.Identity(app)); else managedApps.Remove(Native.Identity(app)); } }
        private static bool Managed(object app) { lock (managedApps) return managedApps.Contains(Native.Identity(app)); }
        internal static List<Target> Discover(string kind) {
            if (kind == "hwp") return Hwp.Run(() => DiscoverHwp());
            if (kind == "word") return Word.Run(() => DiscoverWord());
            if (kind == "notepad") return DiscoverNotepad();
            return new List<Target>();
        }
        private static Target Remember(Target value) {
            lock (cache) {
                Target old;
                if (cache.TryGetValue(value.Key, out old)) { old.Title = value.Title; old.Reason = value.Reason; return old; }
                cache[value.Key] = value; return value;
            }
        }
        internal static Target Find(string id) { lock (cache) return cache.Values.FirstOrDefault(value => value.Id == id); }
        internal static List<Target> DiscoverHwp() {
            var result = new List<Target>();
            foreach (var entry in Native.RunningHwp()) {
                try {
                    dynamic app = entry.Value;
                    if (app == null) continue;
                    if (Managed(app)) continue;
                    int count = app.XHwpDocuments.Count;
                    for (int i = 0; i < count; i++) {
                        dynamic document = app.XHwpDocuments.Item(i);
                        string path = Convert.ToString(document.FullName);
                        var value = new Target { Kind = "hwp", App = app, Document = document, Key = "hwp:" + Native.Identity(app) + ":" + document.DocumentID,
                            Title = String.IsNullOrWhiteSpace(path) ? "한글 · 미저장 문서 " + (i + 1) : Path.GetFileName(path) };
                        result.Add(Remember(value));
                    }
                } catch (COMException) { }
            }
            return result;
        }
        internal static List<Target> DiscoverWord() {
            var result = new List<Target>();
            var applications = Native.RunningWordApplications();
            try { applications.Add(Marshal.GetActiveObject("Word.Application")); } catch (COMException) { }
            var seen = new HashSet<string>();
            foreach (dynamic app in applications) try {
                if (Managed(app)) continue;
                int count = app.Documents.Count;
                for (int i = 1; i <= count; i++) {
                    dynamic document = app.Documents.Item(i); string identity = Native.Identity(document);
                    if (!seen.Add(identity)) continue;
                    var value = new Target { Kind = "word", App = app, Document = document, Key = "word:" + identity, Title = Convert.ToString(document.Name) };
                    if (Convert.ToBoolean(document.ReadOnly)) value.Reason = "읽기 전용 Word 문서입니다.";
                    result.Add(Remember(value));
                }
            } catch (COMException) { }
            return result;
        }
        internal static List<Target> DiscoverNotepad() {
            var result = new List<Target>();
            foreach (var root in Native.Windows()) {
                uint pid; Native.GetWindowThreadProcessId(root, out pid);
                Process process;
                try { process = Process.GetProcessById((int)pid); } catch { continue; }
                if (!String.Equals(process.ProcessName, "notepad", StringComparison.OrdinalIgnoreCase)) continue;
                if (!Native.IsWindowVisible(root)) continue;
                string title = Native.Title(root);
                if (String.IsNullOrWhiteSpace(title)) continue;
                var edits = Native.Children(root).Where(h => { if (!Native.IsWindowVisible(h)) return false; string type = Native.ClassName(h); return type.Equals("Edit", StringComparison.OrdinalIgnoreCase) || type.StartsWith("RichEdit", StringComparison.OrdinalIgnoreCase); }).ToList();
                if (edits.Count == 0) {
                    result.Add(Remember(new Target { Kind = "notepad", Window = root, Key = "notepad:" + root + ":unsupported", Title = title, Reason = "이 메모장 버전은 직접 편집 컨트롤을 노출하지 않습니다. TXT 파일 기록 모드를 사용하세요." }));
                } else foreach (var edit in edits) {
                    try {
                        Native.Text(edit); Native.Selection(edit);
                        string tab = Native.SelectedTab(root);
                        result.Add(Remember(new Target { Kind = "notepad", Window = root, Edit = edit, TabIdentity = tab, ProcessStarted = process.StartTime.ToFileTimeUtc(), Key = "notepad:" + pid + ":" + process.StartTime.ToFileTimeUtc() + ":" + edit + ":" + tab, Title = title }));
                    } catch (BridgeError error) {
                        result.Add(Remember(new Target { Kind = "notepad", Window = root, Key = "notepad:" + root + ":unsupported", Title = title, Reason = error.Message }));
                    }
                }
            }
            return result;
        }
        internal static Binding Bind(Target target) {
            if (target == null) throw new BridgeError("disconnected", "대상을 새로 고친 뒤 다시 선택하세요.");
            if (!String.IsNullOrEmpty(target.Reason)) throw new BridgeError("unsupported", target.Reason);
            if (target.Kind == "hwp") return Hwp.Run<Binding>(() => new HwpBinding(target));
            if (target.Kind == "word") return Word.Run<Binding>(() => new WordBinding(target));
            if (target.Kind == "notepad") return new NotepadBinding(target);
            throw new BridgeError("unsupported", "지원하지 않는 문서 연결입니다.");
        }
        internal static T Run<T>(string kind, Func<T> action) { return kind == "hwp" ? Hwp.Run(action) : kind == "word" ? Word.Run(action) : action(); }
    }

    internal sealed class HwpBinding : Binding {
        private readonly int documentId;
        internal HwpBinding(Target target) {
            Target = target; Title = target.Title; Anchor = "LB_" + Id;
            documentId = (int)target.Document.DocumentID;
            Activate();
            dynamic position = Target.App.GetPosBySet();
            Target.App.HAction.Run("Cancel"); Target.App.SetPosBySet(position);
            if (!Convert.ToBoolean(Target.App.CreateField("Lemonade AI 작성 영역", "", Anchor))) throw new BridgeError("unsupported", "이 위치에 한글 작성 영역을 만들 수 없습니다.");
            if (!Convert.ToBoolean(Target.App.FieldExist(Anchor))) throw new BridgeError("unsupported", "한글 작성 영역을 확인할 수 없습니다.");
        }
        internal void Activate() {
            if ((int)Target.Document.DocumentID != documentId) throw new BridgeError("disconnected", "연결한 한글 문서가 닫혔습니다.");
            Target.Document.SetActive_XHwpDocument();
        }
        internal override ReplyArea Begin(string sessionId) {
            Activate();
            if (!Convert.ToBoolean(Target.App.FieldExist(Anchor))) throw new BridgeError("disconnected", "한글 AI 작성 영역이 삭제되었습니다. 다시 연결하세요.");
            Target.App.MoveToField(Anchor, true, false, false);
            string previous = Convert.ToString(Target.App.GetFieldText(Anchor));
            if (!String.IsNullOrEmpty(previous)) HwpReply.Insert(Target.App, "\r\n\r\n");
            string field = "LR_" + sessionId;
            if (!Convert.ToBoolean(Target.App.CreateField("AI 답변", "", field))) throw new BridgeError("unsupported", "한글 답변 영역을 만들 수 없습니다.");
            return new HwpReply(this, field);
        }
    }
    internal sealed class HwpReply : ReplyArea {
        private readonly HwpBinding binding; private readonly string field;
        private bool formatted;
        internal HwpReply(HwpBinding owner, string name) { binding = owner; field = name; }
        private dynamic App { get { return binding.Target.App; } }
        private void Select(bool select) {
            binding.Activate();
            if (!Convert.ToBoolean(App.FieldExist(field)) || !Convert.ToBoolean(App.MoveToField(field, true, true, select))) throw new BridgeError("disconnected", "한글 답변 영역이 삭제되었습니다.");
        }
        internal override string Read() {
            binding.Activate();
            if (!Convert.ToBoolean(App.FieldExist(field))) throw new BridgeError("disconnected", "한글 답변 영역이 삭제되었습니다.");
            if (!formatted) return Json.Normalize(Convert.ToString(App.GetFieldText(field)));
            Select(true);
            try { return Json.Normalize(Convert.ToString(App.GetTextFile("UNICODE", "saveblock"))); }
            finally { App.MoveToField(field, true, false, false); }
        }
        internal static void Insert(dynamic app, string text) {
            app.HAction.GetDefault("InsertText", app.HParameterSet.HInsertText.HSet);
            app.HParameterSet.HInsertText.Text = text;
            if (!Convert.ToBoolean(app.HAction.Execute("InsertText", app.HParameterSet.HInsertText.HSet))) throw new BridgeError("uncertain", "한글 입력 결과를 확인해야 합니다.");
        }
        internal override void Write(string text) {
            Validate();
            if (text.StartsWith(Expected, StringComparison.Ordinal)) {
                App.MoveToField(field, true, false, false);
                string delta = text.Substring(Expected.Length);
                if (delta.Length != 0) { Insert(App, delta.Replace("\n", "\r\n")); AppendWrites++; WrittenCharacters += delta.Length; }
            } else { App.PutFieldText(field, text.Replace("\n", "\r\n")); ReplacementWrites++; WrittenCharacters += text.Length; }
            Expected = text;
            Validate();
        }
        internal override void Format(string html, object[] blocks) {
            Validate(); Warning = ""; dynamic converter = null;
            try {
                converter = Activator.CreateInstance(Type.GetTypeFromProgID("HWPFrame.HwpObject", true));
                converter.XHwpWindows.Item(0).Visible = false;
                if (Convert.ToInt32(converter.SetTextFile(HwpText.Html(html), "HTML", "")) == 0) throw new BridgeError("unsupported", "한글 서식 변환을 완료하지 못했습니다.");
                if (!HwpText.Matches(Convert.ToString(converter.GetTextFile("UNICODE", "")), blocks)) {
                    Warning = "한글 서식 변환에서 문자 차이를 감지해 정상 입력된 텍스트를 유지했습니다."; return;
                }
                string xml = Convert.ToString(converter.GetTextFile("HWPML2X", ""));
                Validate(); string original = Expected;
                Select(true);
                if (Convert.ToInt32(App.SetTextFile(xml, "HWPML2X", "insertfile")) == 0) throw new BridgeError("uncertain", "한글 서식 반영 결과를 확인해야 합니다.");
                formatted = true; string applied = Read();
                if (!HwpText.Matches(applied, blocks)) {
                    Select(true); Insert(App, original.Replace("\n", "\r\n")); formatted = false; Expected = original; Validate();
                    Warning = "한글 서식 반영에서 문자 차이를 감지해 원래 텍스트로 복구했습니다.";
                } else Expected = applied;
            } finally {
                if (converter != null) { try { converter.Clear(1); converter.Quit(); } catch { } }
            }
        }
    }

    internal sealed class WordBinding : Binding {
        internal WordBinding(Target target) {
            Target = target; Title = target.Title; Anchor = "LB_" + Id;
            dynamic document = Target.Document;
            dynamic range;
            try {
                range = document.ActiveWindow.Selection.Range.Duplicate;
                if (Native.Identity(range.Document) != Native.Identity(document)) throw new Exception();
            } catch { throw new BridgeError("unsupported", "Word 문서의 커서 위치를 확인할 수 없습니다. 해당 문서에서 본문을 클릭한 뒤 다시 연결하세요."); }
            range.Collapse(1);
            document.Bookmarks.Add(Anchor, range);
        }
        internal override ReplyArea Begin(string sessionId) {
            dynamic document = Target.Document;
            if (!Convert.ToBoolean(document.Bookmarks.Exists(Anchor))) throw new BridgeError("disconnected", "Word 작성 위치가 삭제되었습니다. 다시 연결하세요.");
            dynamic range = document.Bookmarks.Item(Anchor).Range.Duplicate;
            int start = Convert.ToInt32(range.Start);
            range.Text = "\r\r";
            // A complete paragraph makes this a block rich-text control, allowing tables and multiple paragraphs.
            range = document.Range(start + 1, start + 2);
            dynamic control = document.ContentControls.Add(0, range);
            control.Tag = "LR_" + sessionId; control.Title = "Lemonade AI 답변";
            return new WordReply(this, control);
        }
        internal void Tail(dynamic control) {
            dynamic range = control.Range.Duplicate; range.Collapse(0);
            Target.Document.Bookmarks.Add(Anchor, range);
        }
    }
    internal sealed class WordReply : ReplyArea {
        private readonly WordBinding binding; private readonly dynamic control;
        internal WordReply(WordBinding owner, dynamic value) { binding = owner; control = value; }
        internal override string Read() { return Convert.ToBoolean(control.ShowingPlaceholderText) ? "" : Json.Normalize(Convert.ToString(control.Range.Text)); }
        internal override void Write(string text) {
            Validate();
            if (Expected.Length > 0 && text.StartsWith(Expected, StringComparison.Ordinal)) {
                string delta = text.Substring(Expected.Length); dynamic tail = control.Range.Duplicate; tail.Collapse(0); tail.InsertAfter(delta.Replace("\n", "\r"));
                AppendWrites++; WrittenCharacters += delta.Length;
            } else { control.Range.Text = text.Replace("\n", "\r"); if (Expected.Length == 0) AppendWrites++; else ReplacementWrites++; WrittenCharacters += text.Length; }
            Expected = text; Validate(); binding.Tail(control);
        }
        internal override void Format(string html, object[] blocks) {
            Validate();
            control.Range.InsertXML(WordXml.Build(blocks));
            Expected = Read(); binding.Tail(control);
        }
        internal override void End() { binding.Tail(control); }
    }

    internal sealed class NotepadBinding : Binding {
        internal string DocumentText;
        internal int Position;
        internal NotepadBinding(Target target) {
            Target = target; Title = target.Title; Anchor = "메모장 작성 위치";
            Check(); DocumentText = Native.Text(Target.Edit); var selection = Native.Selection(Target.Edit);
            if (selection[0] != selection[1]) throw new BridgeError("selection", "메모장에서 선택 영역을 해제하고 글을 넣을 위치에 커서를 놓으세요.");
            Position = Native.EditOffset(target.Edit, DocumentText, selection[0], false);
        }
        internal void Check() {
            uint pid; Native.GetWindowThreadProcessId(Target.Window, out pid);
            if (!Native.IsWindow(Target.Window) || !Native.IsWindow(Target.Edit) || Process.GetProcessById((int)pid).StartTime.ToFileTimeUtc() != Target.ProcessStarted)
                throw new BridgeError("disconnected", "연결한 메모장 창이 닫혔습니다.");
            if (Native.Title(Target.Window).TrimStart('*', '●', ' ') != Title.TrimStart('*', '●', ' ')) throw new BridgeError("conflict", "메모장 문서 또는 탭이 변경되었습니다.");
            if (Target.TabIdentity != null && Native.SelectedTab(Target.Window) != Target.TabIdentity) throw new BridgeError("conflict", "메모장 탭이 변경되었습니다. 연결한 탭으로 돌아온 후 다시 연결하세요.");
        }
        internal override ReplyArea Begin(string sessionId) {
            Check();
            if (Native.Text(Target.Edit) != DocumentText) throw new BridgeError("conflict", "메모장 내용이 변경되었습니다. 글자 위치를 다시 연결하세요.");
            return new NotepadReply(this);
        }
    }
    internal sealed class NotepadReply : ReplyArea {
        private readonly NotepadBinding binding; private readonly int start;
        private string prefix, suffix;
        internal NotepadReply(NotepadBinding owner) { binding = owner; start = owner.Position; prefix = owner.DocumentText.Substring(0, start); suffix = owner.DocumentText.Substring(start); }
        internal override string Read() {
            binding.Check(); string actual = Native.Text(binding.Target.Edit);
            if (!actual.StartsWith(prefix, StringComparison.Ordinal) || !actual.EndsWith(suffix, StringComparison.Ordinal) || actual.Length < prefix.Length + suffix.Length)
                throw new BridgeError("conflict", "메모장 내용이 변경되었습니다. 전송을 중지했습니다.");
            return Json.Normalize(actual.Substring(prefix.Length, actual.Length - prefix.Length - suffix.Length));
        }
        internal override void Write(string text) {
            Validate(); var selection = Native.Selection(binding.Target.Edit);
            int oldLength = binding.DocumentText.Length - prefix.Length - suffix.Length;
            string inserted = text.Replace("\n", "\r\n");
            int nativeStart = Native.EditOffset(binding.Target.Edit, binding.DocumentText, start, true);
            int nativeEnd = Native.EditOffset(binding.Target.Edit, binding.DocumentText, start + oldLength, true);
            if (text.StartsWith(Expected, StringComparison.Ordinal)) Native.Replace(binding.Target.Edit, nativeEnd, nativeEnd, text.Substring(Expected.Length).Replace("\n", "\r\n"));
            else Native.Replace(binding.Target.Edit, nativeStart, nativeEnd, inserted);
            binding.DocumentText = prefix + inserted + suffix; binding.Position = start + inserted.Length;
            int shift = Native.EditOffset(binding.Target.Edit, inserted, inserted.Length, true) - (nativeEnd - nativeStart);
            int first = selection[0] >= nativeEnd ? selection[0] + shift : selection[0];
            int last = selection[1] >= nativeEnd ? selection[1] + shift : selection[1];
            Native.Number(binding.Target.Edit, 0x00b1, first, last);
            RecordWrite(Expected, text); Expected = text; Validate();
        }
    }

    internal sealed class FileBinding : Binding {
        internal readonly string PathName;
        internal string ExpectedFile;
        internal bool Bom;
        internal FileBinding(string path) {
            PathName = Path.GetFullPath(path);
            if (!String.Equals(Path.GetExtension(PathName), ".txt", StringComparison.OrdinalIgnoreCase)) throw new BridgeError("invalid", "TXT 파일만 선택하세요.");
            if (File.Exists(PathName) && new FileInfo(PathName).Length > 8 * 1024 * 1024) throw new BridgeError("unsupported", "8MB 이하의 TXT 파일을 선택하세요.");
            if (File.Exists(PathName)) {
                byte[] bytes = File.ReadAllBytes(PathName); Bom = bytes.Length >= 3 && bytes[0] == 239 && bytes[1] == 187 && bytes[2] == 191;
                try { ExpectedFile = new UTF8Encoding(false, true).GetString(bytes, Bom ? 3 : 0, bytes.Length - (Bom ? 3 : 0)); }
                catch (DecoderFallbackException) { throw new BridgeError("unsupported", "이 파일은 UTF-8이 아닙니다. 원본을 변환하지 않고 새 UTF-8 TXT 파일을 선택하세요."); }
            } else { using (File.Open(PathName, FileMode.CreateNew, FileAccess.Write, FileShare.Read)) { } ExpectedFile = ""; }
            Background = true; FilePath = PathName;
            Target = new Target { Kind = "txt", Title = System.IO.Path.GetFileName(PathName) }; Title = Target.Title; Anchor = "TXT 파일 끝";
        }
        internal override ReplyArea Begin(string sessionId) { return new FileReply(this); }
    }
    internal sealed class FileReply : ReplyArea {
        private readonly FileBinding binding; private readonly string prefix;
        internal FileReply(FileBinding owner) { binding = owner; prefix = owner.ExpectedFile; }
        internal override string Read() {
            byte[] bytes = File.ReadAllBytes(binding.PathName);
            string text = new UTF8Encoding(false, true).GetString(bytes, binding.Bom ? 3 : 0, bytes.Length - (binding.Bom ? 3 : 0));
            if (text != binding.ExpectedFile) throw new BridgeError("conflict", "TXT 파일이 다른 프로그램에서 변경되었습니다. 전송을 중지했습니다.");
            return Json.Normalize(text.Substring(prefix.Length));
        }
        internal override void Write(string text) {
            Validate(); string output = prefix + text;
            using (var stream = new FileStream(binding.PathName, FileMode.Open, FileAccess.ReadWrite, FileShare.Read)) {
                byte[] existing = new byte[stream.Length]; stream.Read(existing, 0, existing.Length);
                string checkedText = new UTF8Encoding(false, true).GetString(existing, binding.Bom ? 3 : 0, existing.Length - (binding.Bom ? 3 : 0));
                if (checkedText != binding.ExpectedFile) throw new BridgeError("conflict", "TXT 파일이 변경되었습니다.");
                string addition = text.StartsWith(Expected, StringComparison.Ordinal) ? text.Substring(Expected.Length) : null;
                if (addition != null) { stream.Position = stream.Length; byte[] bytes = Encoding.UTF8.GetBytes(addition); stream.Write(bytes, 0, bytes.Length); }
                else { byte[] bytes = new UTF8Encoding(binding.Bom).GetBytes(output); stream.Position = binding.Bom ? 3 : 0; stream.Write(bytes, 0, bytes.Length); stream.SetLength(stream.Position); }
                stream.Flush(true);
            }
            binding.ExpectedFile = output; binding.DocumentSaved = true; RecordWrite(Expected, text); Expected = text; Validate();
        }
    }

    internal static class WordXml {
        private static string E(string value) { return SecurityElement.Escape(value ?? ""); }
        internal static string Build(object[] blocks) {
            var xml = new StringBuilder("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>");
            foreach (object raw in blocks ?? new object[0]) {
                var block = raw as Dictionary<string, object>; if (block == null) continue;
                string type = Json.Str(block, "type");
                if (type == "table") {
                    xml.Append("<w:tbl><w:tblPr><w:tblBorders>");
                    foreach (string edge in new[] { "top", "left", "bottom", "right", "insideH", "insideV" }) xml.Append("<w:" + edge + " w:val=\"single\" w:sz=\"4\"/>");
                    xml.Append("</w:tblBorders></w:tblPr>");
                    object rowsRaw; var rows = block.TryGetValue("rows", out rowsRaw) ? Json.Array(rowsRaw) : null;
                    foreach (var rowRaw in rows ?? new object[0]) {
                        xml.Append("<w:tr>"); foreach (var cell in Json.Array(rowRaw) ?? new object[0]) xml.Append("<w:tc>" + Paragraph(Convert.ToString(cell), null, 0) + "</w:tc>"); xml.Append("</w:tr>");
                    }
                    xml.Append("</w:tbl><w:p/>");
                } else {
                    object runsRaw; var runs = block.TryGetValue("runs", out runsRaw) ? Json.Array(runsRaw) : null;
                    xml.Append(Paragraph(Json.Str(block, "text"), runs, type == "heading" ? Json.Int(block, "level", 1) : 0));
                }
            }
            string document = xml.Append("</w:body></w:document>").ToString();
            return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><pkg:package xmlns:pkg=\"http://schemas.microsoft.com/office/2006/xmlPackage\"><pkg:part pkg:name=\"/_rels/.rels\" pkg:contentType=\"application/vnd.openxmlformats-package.relationships+xml\"><pkg:xmlData><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships></pkg:xmlData></pkg:part><pkg:part pkg:name=\"/word/document.xml\" pkg:contentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"><pkg:xmlData>" + document + "</pkg:xmlData></pkg:part></pkg:package>";
        }
        private static string Paragraph(string text, object[] runs, int level) {
            var xml = new StringBuilder("<w:p>"); if (level > 0) xml.Append("<w:pPr><w:pStyle w:val=\"Heading" + Math.Min(level, 6) + "\"/></w:pPr>");
            if (runs == null || runs.Length == 0) runs = new object[] { new Dictionary<string, object> { { "text", text } } };
            foreach (var raw in runs) {
                var run = raw as Dictionary<string, object>; if (run == null) continue;
                xml.Append("<w:r><w:rPr>"); if (Json.Bool(run, "bold")) xml.Append("<w:b/>"); if (Json.Bool(run, "italic")) xml.Append("<w:i/>"); xml.Append("</w:rPr>");
                string[] lines = Json.Str(run, "text").Split('\n');
                for (int i = 0; i < lines.Length; i++) { if (i > 0) xml.Append("<w:br/>"); xml.Append("<w:t xml:space=\"preserve\">" + E(lines[i]) + "</w:t>"); }
                xml.Append("</w:r>");
            }
            return xml.Append("</w:p>").ToString();
        }
    }
}

using System;
using System.IO;
using System.Security.Cryptography;

namespace Lemonade.DocumentBridge {
    internal sealed class DocumentFileBinding : Binding {
        private readonly string directory, format;
        private readonly Binding inner;
        private readonly dynamic app, document;
        private string expectedHash;
        internal static Binding Load(string path, string dataDirectory) {
            string full = Path.GetFullPath(path), extension = Path.GetExtension(full).ToLowerInvariant();
            if (!File.Exists(full)) throw new BridgeError("invalid", "선택한 파일이 없습니다.");
            if (extension == ".txt") return new FileBinding(full);
            if (extension != ".hwp" && extension != ".hwpx" && extension != ".docx") throw new BridgeError("unsupported", "HWP, HWPX, DOCX, UTF-8 TXT 파일을 선택하세요.");
            string kind = extension == ".docx" ? "word" : "hwp";
            return Documents.Run<Binding>(kind, () => new DocumentFileBinding(full, kind, dataDirectory));
        }
        private DocumentFileBinding(string path, string kind, string dataDirectory) {
            FilePath = path; Background = true; Title = Path.GetFileName(path);
            if (new FileInfo(path).Length > 64 * 1024 * 1024) throw new BridgeError("unsupported", "64MB 이하의 문서 파일을 선택하세요.");
            if ((File.GetAttributes(path) & FileAttributes.ReadOnly) != 0) throw new BridgeError("unsupported", "읽기 전용 파일에는 작성할 수 없습니다.");
            var opened = kind == "hwp" ? Documents.DiscoverHwp() : Documents.DiscoverWord();
            foreach (var target in opened) {
                try { if (String.Equals(Path.GetFullPath(Convert.ToString(target.Document.FullName)), path, StringComparison.OrdinalIgnoreCase)) throw new BridgeError("busy", "이미 대상 앱에서 열린 파일입니다. 열린 문서 연결을 사용하거나 해당 파일을 닫고 불러오세요."); }
                catch (ArgumentException) { }
            }
            directory = Path.Combine(Path.GetTempPath(), "LemonadeDocumentBridge", Id); Directory.CreateDirectory(directory);
            string backups = Path.Combine(dataDirectory, "backups"); Directory.CreateDirectory(backups);
            BackupPath = Path.Combine(backups, Id + "-" + Title); File.Copy(path, BackupPath, false);
            expectedHash = Hash(BackupPath);
            string working = Path.Combine(directory, "working" + Path.GetExtension(path)); File.Copy(BackupPath, working, false);
            format = kind == "word" ? "DOCX" : Path.GetExtension(path).Substring(1).ToUpperInvariant();
            dynamic created = null;
            try {
                created = Activator.CreateInstance(Type.GetTypeFromProgID(kind == "hwp" ? "HWPFrame.HwpObject" : "Word.Application", true));
                app = created; Documents.ManagedApp(app, true);
                if (kind == "hwp") {
                    app.XHwpWindows.Item(0).Visible = false;
                    if (!Convert.ToBoolean(app.Open(working, format, "forceopen:true"))) throw new BridgeError("unsupported", "한글 파일을 불러오지 못했습니다. 암호·보호 문서는 지원하지 않습니다.");
                    document = app.XHwpDocuments.Item(0);
                    app.HAction.Run("MoveDocEnd");
                    if (!String.IsNullOrEmpty(Convert.ToString(app.GetTextFile("UNICODE", "")))) HwpReply.Insert(app, "\r\n\r\n");
                    inner = new HwpBinding(new Target { Kind = kind, Title = Title, App = app, Document = document });
                } else {
                    app.Visible = false; app.DisplayAlerts = 0; app.AutomationSecurity = 3;
                    document = app.Documents.Open(working, false, false, false, "", "", false, "", "", 0, 0, false, true, 0, true);
                    if (Convert.ToBoolean(document.ReadOnly) || Convert.ToInt32(document.ProtectionType) != -1) throw new BridgeError("unsupported", "읽기 전용 또는 보호된 Word 문서입니다.");
                    document.Range(document.Content.End - 1, document.Content.End - 1).Select();
                    inner = new WordBinding(new Target { Kind = kind, Title = Title, App = app, Document = document });
                }
                Target = inner.Target; Anchor = "파일 끝에 이어쓰기 · 완료 시 원본에 저장";
                CheckFile();
            } catch {
                if (created != null) { try { if (kind == "hwp") { created.Clear(1); created.Quit(); } else created.Quit(0); } catch { } try { Documents.ManagedApp((object)created, false); } catch (System.Runtime.InteropServices.COMException) { } }
                throw;
            }
        }
        private static string Hash(string path) { using (var stream = File.OpenRead(path)) using (var sha = SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(stream)); }
        private void CheckFile() { if (!File.Exists(FilePath) || Hash(FilePath) != expectedHash) throw new BridgeError("conflict", "원본 파일이 외부에서 변경되었습니다. 원본을 덮어쓰지 않고 중지합니다. 파일을 다시 불러오세요."); }
        internal override ReplyArea Begin(string id) { CheckFile(); DocumentSaved = false; return new DocumentFileReply(this, inner.Begin(id)); }
        internal override void Commit() {
            CheckFile();
            string output = Path.Combine(directory, "saved-" + Guid.NewGuid().ToString("N") + Path.GetExtension(FilePath));
            string before;
            if (Target.Kind == "hwp") {
                before = Json.Normalize(Convert.ToString(app.GetTextFile("UNICODE", "")));
                if (!Convert.ToBoolean(app.SaveAs(output, format, ""))) throw new BridgeError("save_failed", "한글 파일을 저장하지 못했습니다. 원본은 유지됩니다.");
                dynamic verify = null;
                string verifyPath = Path.Combine(directory, "verify-" + Guid.NewGuid().ToString("N") + Path.GetExtension(FilePath)); File.Copy(output, verifyPath);
                try {
                    verify = Activator.CreateInstance(Type.GetTypeFromProgID("HWPFrame.HwpObject", true)); verify.XHwpWindows.Item(0).Visible = false;
                    if (!Convert.ToBoolean(verify.Open(verifyPath, format, "forceopen:true")) || Json.Normalize(Convert.ToString(verify.GetTextFile("UNICODE", ""))) != before) throw new BridgeError("save_failed", "저장한 한글 파일의 문자가 달라 원본을 교체하지 않았습니다.");
                } finally { if (verify != null) try { verify.Clear(1); verify.Quit(); } catch { } if (File.Exists(verifyPath)) File.Delete(verifyPath); }
            } else { before = Json.Normalize(Convert.ToString(document.Content.Text)); document.SaveAs2(output, 12); }
            byte[] bytes;
            using (var saved = new FileStream(output, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) using (var memory = new MemoryStream()) { saved.CopyTo(memory); bytes = memory.ToArray(); }
            if (bytes.Length < 8 || (format == "HWP" ? !(bytes[0] == 0xd0 && bytes[1] == 0xcf) : !(bytes[0] == 0x50 && bytes[1] == 0x4b))) throw new BridgeError("save_failed", "파일 형식을 확인할 수 없어 원본을 유지했습니다.");
            string pending = Path.Combine(Path.GetDirectoryName(FilePath), ".lemonade-" + Id + ".pending" + Path.GetExtension(FilePath));
            try {
                using (var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { stream.Write(bytes, 0, bytes.Length); stream.Flush(true); }
                CheckFile(); File.Replace(pending, FilePath, null); expectedHash = Hash(FilePath); DocumentSaved = true;
            } finally { if (File.Exists(pending)) File.Delete(pending); }
        }
        internal override void Close() {
            try { if (Target.Kind == "hwp") { app.Clear(1); app.Quit(); } else { document.Close(0); app.Quit(0); } }
            catch (System.Runtime.InteropServices.COMException) { }
            finally { try { Documents.ManagedApp((object)app, false); } catch (System.Runtime.InteropServices.COMException) { } base.Close(); }
        }
        private sealed class DocumentFileReply : ReplyArea {
            private readonly DocumentFileBinding owner; private readonly ReplyArea innerArea;
            internal DocumentFileReply(DocumentFileBinding binding, ReplyArea area) { owner = binding; innerArea = area; }
            internal override string Read() { owner.CheckFile(); return innerArea.Read(); }
            internal override void Write(string text) { owner.CheckFile(); innerArea.Write(text); Expected = innerArea.Expected; AppendWrites = innerArea.AppendWrites; ReplacementWrites = innerArea.ReplacementWrites; WrittenCharacters = innerArea.WrittenCharacters; }
            internal override void Format(string html, object[] blocks) { owner.CheckFile(); innerArea.Format(html, blocks); Expected = innerArea.Expected; Warning = innerArea.Warning; }
            internal override void End() { innerArea.End(); }
        }
    }
}

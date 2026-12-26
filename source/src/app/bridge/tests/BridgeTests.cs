using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;
using Lemonade.DocumentBridge;

internal class BridgeTests {
    static int checks;
    static void Assert(bool value, string name) { if (!value) throw new Exception(name); checks++; Console.WriteLine("PASS " + name); }
    static void Conflict(Action action, string name) { try { action(); } catch (BridgeError e) { Assert(e.Code == "conflict", name); return; } throw new Exception("Missing conflict: " + name); }
    static string Html = "<html><head><meta http-equiv=\"Content-Type\" content=\"text/html;charset=utf-8\"></head><body><h2>제목</h2><p><b>굵게</b> 문장</p><table border=\"1\"><tr><td>셀1</td><td>셀2</td></tr></table><p>마지막</p></body></html>";
    static object[] Blocks() { return Json.Array(Json.Decode("{\"blocks\":[{\"type\":\"heading\",\"level\":2,\"text\":\"제목\"},{\"type\":\"paragraph\",\"text\":\"굵게 문장\",\"runs\":[{\"text\":\"굵게\",\"bold\":true},{\"text\":\" 문장\"}]},{\"type\":\"table\",\"rows\":[[\"셀1\",\"셀2\"]]},{\"type\":\"paragraph\",\"text\":\"마지막\"}]}")["blocks"]); }
    [STAThread] static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if (args.Length==2 && (args[0]=="fixture" || args[0]=="inspect")) {
                dynamic a=null;try {
                    a=Activator.CreateInstance(Type.GetTypeFromProgID("HWPFrame.HwpObject",true));a.XHwpWindows.Item(0).Visible=false;
                    if(args[0]=="fixture"){if(File.Exists(args[1]))throw new Exception("Fixture already exists");a.SetTextFile("기존 본문 보존", "UNICODE", "");File.WriteAllBytes(args[1],Convert.FromBase64String(Convert.ToString(a.GetTextFile("HWP",""))));}
                    else{a.SetTextFile(Convert.ToBase64String(File.ReadAllBytes(args[1])),"HWP","");Console.WriteLine(Json.Encode(new {text=Convert.ToString(a.GetTextFile("UNICODE",""))}));}
                }finally{if(a!=null){a.Clear(1);a.Quit();}}return 0;
            }
            if (args.Length == 0 || args[0] == "file") { FileTest(); BrokerTest(); }
            if (args.Length == 0 || args[0] == "edit") { EditTest(false); EditTest(true); }
            if (args.Length == 0 || args[0] == "hwp") HwpTest();
            if (args.Length == 0 || args[0] == "word") WordTest();
            if (args.Length == 0 || args[0] == "documents") DocumentFilesTest();
            Console.WriteLine("PASS checks=" + checks); return 0;
        } catch (Exception e) { Console.WriteLine(e); return 1; }
    }
    static void BrokerTest() {
        string dir=Path.Combine(Path.GetTempPath(),"lemonade-broker-test-"+Guid.NewGuid().ToString("N")); Directory.CreateDirectory(dir);
        try {
            var broker=new Broker(dir); string file=Path.Combine(dir,"output.txt");
            Func<object,System.Collections.Generic.Dictionary<string,object>> call = request => Json.Decode(Json.Encode(broker.Handle(Json.Decode(Json.Encode(request)))));
            Func<object,System.Collections.Generic.Dictionary<string,object>> ok = request => {var response=call(request); if(!Json.Bool(response,"ok"))throw new Exception(Json.Encode(response));return (System.Collections.Generic.Dictionary<string,object>)response["result"];};
            string binding=Json.Str(ok(new{action="bind",kind="txt",path=file}),"id");
            string session=Json.Str(ok(new{action="begin",bindingId=binding,mode="plain"}),"id");
            ok(new{action="update",sessionId=session,seq=1,content="**한글😀**",text="한글😀"});
            ok(new{action="update",sessionId=session,seq=1,content="**한글😀**",text="한글😀"}); Assert(File.ReadAllText(file)=="한글😀","Broker duplicate sequence never duplicates input");
            Assert(!Json.Bool(call(new{action="update",sessionId=session,seq=1,content="다른 글",text="다른 글"}),"ok"),"Broker rejects reused sequence with changed content");
            ok(new{action="pause",sessionId=session}); Assert(!Json.Bool(call(new{action="update",sessionId=session,seq=2,content="중지",text="중지"}),"ok"),"Broker paused session rejects write");
            ok(new{action="resume",sessionId=session}); ok(new{action="finish",sessionId=session,seq=2,content="**완료**",text="완료"});
            Assert(File.ReadAllText(file)=="완료","Broker resume and finish correction");
            string journal=File.ReadAllText(Path.Combine(dir,"journal",session+".json"));Assert(Json.Str(Json.Decode(journal),"content")=="**완료**","Broker journals raw Markdown internally");
            session=Json.Str(ok(new{action="begin",bindingId=binding,mode="plain"}),"id"); File.AppendAllText(file,"수동");
            var failed=call(new{action="update",sessionId=session,seq=1,content="**보존할 답변**",text="보존할 답변"});Assert(Json.Str(failed,"code")=="conflict","Broker detects external modification");
            ok(new{action="cancel",sessionId=session});journal=File.ReadAllText(Path.Combine(dir,"journal",session+".json"));Assert(Json.Str(Json.Decode(journal),"content")=="**보존할 답변**","Broker cancellation retains uncertain pending answer");
            Assert(File.ReadAllText(file)=="완료수동","Broker conflict never overwrites external edits");
        } finally { Directory.Delete(dir,true); }
    }
    static void FileTest() {
        string path = Path.Combine(Path.GetTempPath(), "lemonade-bridge-test-" + Guid.NewGuid().ToString("N") + ".txt");
        try {
            File.WriteAllText(path, "기존\n", new UTF8Encoding(true));
            var binding = new FileBinding(path); var area = binding.Begin("test"); area.Validate(); area.Write("첫"); area.Write("첫 답변\n둘째 줄"); area.Write("수정 답변");
            Assert(File.ReadAllText(path) == "기존\n수정 답변", "TXT preserves prefix and replaces owned tail");
            Assert(File.ReadAllBytes(path)[0] == 239, "TXT preserves UTF8 BOM");
            area.End(); var next = binding.Begin("next"); next.Validate(); next.Write("다음");
            Assert(File.ReadAllText(path) == "기존\n수정 답변다음", "TXT repeated reply same binding");
            File.AppendAllText(path, "외부 편집"); Conflict(() => next.Write("추가"), "TXT stops on external edits");
        } finally { File.Delete(path); }
    }
    static void EditTest(bool rich) {
        Form form = null; TextBoxBase box = null; Exception failure = null; var ready = new ManualResetEventSlim();
        var thread = new Thread(() => { try { form = new Form { Text = "Lemonade adapter test" }; box = rich ? (TextBoxBase)new RichTextBox { Dock = DockStyle.Fill, Text = "앞뒤" } : new TextBox { Multiline = true, Dock = DockStyle.Fill, Text = "앞뒤" }; form.Controls.Add(box); form.Load += (s,e) => { box.Select(1,0); ready.Set(); }; Application.Run(form); } catch (Exception e) { failure=e; ready.Set(); } });
        thread.SetApartmentState(ApartmentState.STA); thread.Start(); ready.Wait(); if(failure!=null)throw failure;
        try {
            var target = new Target { Kind="notepad", Title=form.Text, Window=form.Handle, Edit=box.Handle, ProcessStarted=Process.GetCurrentProcess().StartTime.ToFileTimeUtc() };
            var binding = new NotepadBinding(target); var area=binding.Begin("test"); area.Validate(); area.Write("첫"); area.Write("첫 답변\n두 줄");
            Assert(Native.Text(box.Handle)=="앞첫 답변\r\n두 줄뒤", "Edit streams at captured character position");
            Console.WriteLine("Edit class="+Native.ClassName(box.Handle)+" selection="+String.Join(",",Native.Selection(box.Handle))); try { area.Write("수정"); } catch { Console.WriteLine("Edit failed text="+Native.Text(box.Handle).Replace("\r","\\r").Replace("\n","\\n")); throw; } Assert(Native.Text(box.Handle)=="앞수정뒤", "Edit replaces only owned region");
            var next=binding.Begin("next"); next.Validate(); next.Write("다음"); Assert(Native.Text(box.Handle)=="앞수정다음뒤", "Edit repeated replies preserve anchor");
            Native.Replace(box.Handle,0,0,"외부"); Conflict(()=>next.Write("충돌"), "Edit detects changed prefix");
            form.Invoke(new Action(() => { box.Text = "앞\r\n뒤"; }));
            Native.Number(box.Handle,0x00b1,rich ? 2 : 3,rich ? 2 : 3);
            binding=new NotepadBinding(target); area=binding.Begin("after-newline"); area.Write("새\n답변");
            Assert(Native.Text(box.Handle)=="앞\r\n새\r\n답변뒤","Edit captures caret after existing newline");
        } finally { form.BeginInvoke(new Action(()=>form.Close())); thread.Join(3000); }
    }
    static void HwpTest() {
        dynamic app = null;
        try {
            app=Activator.CreateInstance(Type.GetTypeFromProgID("HWPFrame.HwpObject",true)); app.XHwpWindows.Item(0).Visible=false;
            app.SetTextFile("앞뒤", "UNICODE", ""); app.HAction.Run("MoveDocBegin"); app.HAction.Run("MoveRight");
            var target=new Target{Kind="hwp",Title="scratch",App=app,Document=app.XHwpDocuments.Item(0)};
            var binding=new HwpBinding(target); var area=binding.Begin(Guid.NewGuid().ToString("N")); area.Validate();
            Assert(area.Read()=="", "HWP empty owned field read"); area.Write("첫"); area.Write("첫 답변\n두 줄");
            string all=Convert.ToString(app.GetTextFile("UNICODE","")); Console.WriteLine("HWP stream="+all.Replace("\r","\\r").Replace("\n","\\n"));
            Assert(all.IndexOf("앞",StringComparison.Ordinal)<all.IndexOf("첫 답변",StringComparison.Ordinal) && all.IndexOf("뒤",StringComparison.Ordinal)>all.IndexOf("두 줄",StringComparison.Ordinal),"HWP captures middle caret and preserves surrounding text");
            Assert(area.AppendWrites == 2 && area.ReplacementWrites == 0 && area.WrittenCharacters == "첫 답변\n두 줄".Length,"HWP streams only new characters without replacing prior text");
            area.Write("첫 답변\n두 줄\n");area.Write("첫 답변\n두 줄\n\n마지막\n");Assert(area.Read()=="첫 답변\n두 줄\n\n마지막\n","HWP preserves trailing and consecutive streamed newlines");
            area.Write("수정 답변"); area.Format("<html><body><p>wrong import</p></body></html>",Blocks());
            Assert(area.Read()=="수정 답변" && area.Warning.Length > 0,"HWP rejects lossy formatting before touching streamed text");
            area.Format(Html,Blocks()); area.End(); Assert(area.Warning=="","HWP production UTF8 meta preserves text during rich conversion");
            all=Convert.ToString(app.GetTextFile("UNICODE","")); Assert(all.Contains("셀1") && all.Contains("셀2") && all.Contains("제목") && !all.Contains("수정 답변"),"HWP rich replacement includes table");
            Assert(area.Read().Contains("셀1"),"HWP owned field reads table cell text");
            var next=binding.Begin(Guid.NewGuid().ToString("N")); next.Validate(); next.Write("다음응답"); all=Convert.ToString(app.GetTextFile("UNICODE",""));
            Assert(all.Contains("셀1") && all.Contains("다음응답"),"HWP persistent root supports second reply");
            app.HAction.Run("MoveDocEnd"); app.HAction.Run("SelectAll"); app.HAction.Run("Delete");
            bool stopped=false;try{next.Write("충돌");}catch{stopped=true;}Assert(stopped,"HWP deleted anchor stops writes");
        } finally { if(app!=null)try{app.Clear(1);app.Quit();}catch{} }
    }
    static void DocumentFilesTest() {
        string dir=Path.Combine(Path.GetTempPath(),"lemonade-document-files-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(dir);
        try {
            foreach(string extension in new[]{"hwp","hwpx","docx"}) {
                string file=Path.Combine(dir,"기존 문서."+extension), kind=extension=="docx"?"word":"hwp";
                dynamic creator=null, document=null;
                try {
                    creator=Activator.CreateInstance(Type.GetTypeFromProgID(kind=="hwp"?"HWPFrame.HwpObject":"Word.Application",true));
                    if(kind=="hwp"){creator.XHwpWindows.Item(0).Visible=false;creator.SetTextFile("기존 본문 보존", "UNICODE", "");creator.SaveAs(file,extension.ToUpperInvariant(),"");}
                    else{creator.Visible=false;creator.DisplayAlerts=0;document=creator.Documents.Add();document.Content.Text="기존 본문 보존";document.SaveAs2(file,12);}
                }finally{if(creator!=null){if(kind=="hwp"){creator.Clear(1);creator.Quit();}else{if(document!=null)document.Close(0);creator.Quit(0);}}}
                byte[] original=File.ReadAllBytes(file);Lemonade.DocumentBridge.Binding binding=DocumentFileBinding.Load(file,Path.Combine(dir,"runtime"));
                try {
                    Documents.Run(kind,()=>{
                        Assert(binding.Background && File.Exists(binding.BackupPath),extension+" loads hidden document and backs up original");
                        Assert(Convert.ToBase64String(File.ReadAllBytes(binding.BackupPath))==Convert.ToBase64String(original),extension+" backup preserves exact original bytes");
                        var area=binding.Begin(Guid.NewGuid().ToString("N"));area.Validate();area.Write("제목");area.Write("제목\n굵게 문장\n셀1 셀2\n마지막");
                        Assert(Convert.ToBase64String(File.ReadAllBytes(file))==Convert.ToBase64String(original),extension+" keeps original unchanged until completion");
                        area.Format(Html,Blocks());Assert(area.Warning=="",extension+" final formatting preserves Korean");area.End();binding.Commit();Assert(binding.DocumentSaved,extension+" completion commits document atomically");return true;
                    });
                    dynamic verify=null, loaded=null;
                    try {
                        verify=Activator.CreateInstance(Type.GetTypeFromProgID(kind=="hwp"?"HWPFrame.HwpObject":"Word.Application",true));string text;
                        if(kind=="hwp"){verify.XHwpWindows.Item(0).Visible=false;verify.Open(file,extension.ToUpperInvariant(),"forceopen:true");text=Convert.ToString(verify.GetTextFile("UNICODE",""));}
                        else{verify.Visible=false;verify.DisplayAlerts=0;loaded=verify.Documents.Open(file);text=Convert.ToString(loaded.Content.Text);}
                        Assert(text.Contains("기존 본문 보존") && text.Contains("셀1") && text.Contains("마지막"),extension+" saved file reopens with original text and rich reply");
                    }finally{if(verify!=null){if(kind=="hwp"){verify.Clear(1);verify.Quit();}else{if(loaded!=null)loaded.Close(0);verify.Quit(0);}}}
                    Documents.Run(kind,()=>{var follow=binding.Begin(Guid.NewGuid().ToString("N"));follow.Write("두 번째 답변");follow.End();binding.Commit();Assert(binding.DocumentSaved,extension+" continues and saves second reply on same binding");return true;});
                    byte[] saved=File.ReadAllBytes(file);File.AppendAllText(file,"external-change");
                    Documents.Run(kind,()=>{Conflict(()=>binding.Begin(Guid.NewGuid().ToString("N")),extension+" external file changes stop writing");return true;});
                    Assert(File.ReadAllBytes(file).Length>saved.Length,extension+" conflict leaves external file untouched");
                }finally{Documents.Run(kind,()=>{binding.Close();return true;});}
            }
        }finally{Directory.Delete(dir,true);}
    }
    static void WordTest() {
        dynamic app=null, doc=null;
        try {
            app=Activator.CreateInstance(Type.GetTypeFromProgID("Word.Application",true)); app.Visible=false; app.DisplayAlerts=0; doc=app.Documents.Add(); doc.Content.Text="앞뒤"; doc.Range(1,1).Select();
            var binding=new WordBinding(new Target{Kind="word",Title="scratch",App=app,Document=doc});
            var area=binding.Begin(Guid.NewGuid().ToString("N")); area.Validate(); Console.WriteLine("Word version="+app.Version+" controls="+doc.ContentControls.Count); Console.WriteLine("Word first write"); area.Write("첫"); Console.WriteLine("Word multiline write"); area.Write("첫 답변\n두 줄");
            Console.WriteLine("Word stream="+Convert.ToString(doc.Content.Text).Replace("\r","\\r")); Assert(Convert.ToString(doc.Content.Text).StartsWith("앞\r첫 답변\r두 줄\r뒤"),"Word captured middle caret");
            area.Write("첫 답변\n두 줄\n");area.Write("첫 답변\n두 줄\n\n마지막\n");Assert(area.Read()=="첫 답변\n두 줄\n\n마지막\n","Word preserves trailing and consecutive streamed newlines");
            area.Write("수정 답변"); area.Format(Html,Blocks()); area.End(); string all=Convert.ToString(doc.Content.Text);
            Assert(all.Contains("셀1") && all.Contains("셀2") && !all.Contains("수정 답변"),"Word formatted replacement with table");
            var next=binding.Begin(Guid.NewGuid().ToString("N")); next.Validate(); next.Write("다음응답"); all=Convert.ToString(doc.Content.Text);
            Assert(all.Contains("셀1") && all.Contains("다음응답"),"Word persistent bookmark second reply");
            doc.ContentControls.Item(doc.ContentControls.Count).Range.Text="사용자 수정"; Conflict(()=>next.Write("충돌"),"Word detects owned area edit");
        } finally { if(doc!=null)try{doc.Close(0);}catch{} if(app!=null)try{app.Quit(0);}catch{} }
    }
}

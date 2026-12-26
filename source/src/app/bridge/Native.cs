using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace Lemonade.DocumentBridge {
    internal sealed class StaWorker {
        private readonly BlockingCollection<Action> queue = new BlockingCollection<Action>();
        internal StaWorker(string name) {
            var thread = new Thread(() => { foreach (var action in queue.GetConsumingEnumerable()) action(); });
            thread.Name = name; thread.IsBackground = true; thread.SetApartmentState(ApartmentState.STA); thread.Start();
        }
        internal T Run<T>(Func<T> action) {
            T result = default(T); Exception failure = null;
            var done = new ManualResetEventSlim();
            queue.Add(() => { try { result = action(); } catch (Exception error) { failure = error; } finally { done.Set(); } });
            if (!done.Wait(20000)) throw new BridgeError("uncertain", "문서 프로그램의 응답이 늦습니다. 반영 결과를 확인한 뒤 다시 연결하세요.");
            if (failure != null) System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();
            return result;
        }
    }

    internal sealed class RotObject { internal string Name; internal object Value; }
    internal static class Native {
        internal static string SelectedTab(IntPtr window) {
            var root = AutomationElement.FromHandle(window);
            var tabs = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem));
            if (tabs.Count == 0) return "";
            foreach (AutomationElement tab in tabs) {
                object pattern;
                if (tab.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern) && ((SelectionItemPattern)pattern).Current.IsSelected)
                    return String.Join(".", tab.GetRuntimeId());
            }
            throw new BridgeError("unsupported", "현재 메모장 탭을 식별할 수 없습니다. TXT 파일 기록 모드를 사용하세요.");
        }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct StartupInfo {
            internal uint cb; internal string reserved, desktop, title;
            internal uint x, y, width, height, charsX, charsY, fill, flags;
            internal ushort show, reservedCount; internal IntPtr reservedData, input, output, error;
        }
        [StructLayout(LayoutKind.Sequential)] private struct ProcessInformation { internal IntPtr process, thread; internal uint processId, threadId; }
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInformation result);
        [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
        internal static void Detached(string executable) {
            var startup = new StartupInfo { cb = (uint)Marshal.SizeOf(typeof(StartupInfo)), flags = 1, show = 0 }; ProcessInformation result;
            // Inheriting any Native Messaging/CLI pipe handle prevents its caller from observing EOF.
            if (!CreateProcess(executable, new StringBuilder("\"" + executable + "\" --broker"), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, System.IO.Path.GetDirectoryName(executable), ref startup, out result))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            CloseHandle(result.thread); CloseHandle(result.process);
        }
        [DllImport("ole32.dll")] private static extern int GetRunningObjectTable(int reserved, out IRunningObjectTable table);
        [DllImport("ole32.dll")] private static extern int CreateBindCtx(int reserved, out IBindCtx context);
        [DllImport("user32.dll")] internal static extern bool IsWindow(IntPtr window);
        [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int count);
        [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, EnumWindow callback, IntPtr data);
        [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindow callback, IntPtr data);
        internal delegate bool EnumWindow(IntPtr window, IntPtr data);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
        private static extern IntPtr SendText(IntPtr window, uint message, UIntPtr wParam, string text, uint flags, uint timeout, out UIntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")]
        private static extern IntPtr ReadText(IntPtr window, uint message, UIntPtr wParam, StringBuilder text, uint flags, uint timeout, out UIntPtr result);
        [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
        private static extern IntPtr SendNumber(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
        [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
        private static extern IntPtr ReadSelection(IntPtr window, uint message, ref int start, ref int end, uint flags, uint timeout, out UIntPtr result);

        [DllImport("oleacc.dll")] private static extern int AccessibleObjectFromWindow(IntPtr window, uint objectId, ref Guid interfaceId, [MarshalAs(UnmanagedType.Interface)] out object result);
        internal static List<object> RunningWordApplications() {
            var result = new List<object>();
            foreach (var root in Windows()) {
                if (ClassName(root) != "OpusApp") continue;
                foreach (var child in Children(root)) {
                    if (ClassName(child) != "_WwG") continue;
                    try { var id = new Guid("00020400-0000-0000-C000-000000000046"); object window;
                        if (AccessibleObjectFromWindow(child, unchecked((uint)-16), ref id, out window) == 0) { dynamic nativeWindow = window; result.Add(nativeWindow.Application); break; }
                    } catch (COMException) { }
                }
            }
            return result;
        }
        internal static List<RotObject> RunningHwp() {
            var found = new List<RotObject>(); IRunningObjectTable table = null; IBindCtx context = null; IEnumMoniker entries = null;
            try {
                Marshal.ThrowExceptionForHR(GetRunningObjectTable(0, out table));
                Marshal.ThrowExceptionForHR(CreateBindCtx(0, out context));
                table.EnumRunning(out entries); var item = new IMoniker[1];
                while (entries.Next(1, item, IntPtr.Zero) == 0) {
                    try {
                        string name; item[0].GetDisplayName(context, null, out name);
                        if (name.StartsWith("!HwpObject.", StringComparison.Ordinal)) {
                            object value; table.GetObject(item[0], out value);
                            found.Add(new RotObject { Name = name, Value = value });
                        }
                    } catch (COMException) { }
                    finally { if (item[0] != null) Marshal.ReleaseComObject(item[0]); }
                }
            } finally {
                if (entries != null) Marshal.ReleaseComObject(entries);
                if (context != null) Marshal.ReleaseComObject(context);
                if (table != null) Marshal.ReleaseComObject(table);
            }
            return found;
        }
        internal static string Identity(object value) {
            var pointer = Marshal.GetIUnknownForObject(value);
            try { return pointer.ToInt64().ToString("x"); } finally { Marshal.Release(pointer); }
        }
        internal static string Title(IntPtr window) { var text = new StringBuilder(1024); GetWindowText(window, text, text.Capacity); return text.ToString(); }
        internal static string ClassName(IntPtr window) { var text = new StringBuilder(256); GetClassName(window, text, text.Capacity); return text.ToString(); }
        // WM_GETTEXT expands CRLF while RichEdit's EM_GETSEL/EM_SETSEL count a paragraph as one character.
        internal static int EditOffset(IntPtr edit, string text, int offset, bool toControl) {
            if (ClassName(edit).IndexOf("RichEdit", StringComparison.OrdinalIgnoreCase) < 0) return offset;
            int source = 0, control = 0;
            while (source < text.Length && (toControl ? source < offset : control < offset)) {
                if (text[source] == '\r' && source + 1 < text.Length && text[source + 1] == '\n') source++;
                source++; control++;
            }
            return toControl ? control : source;
        }
        internal static List<IntPtr> Windows() { var list = new List<IntPtr>(); EnumWindows((h, d) => { list.Add(h); return true; }, IntPtr.Zero); return list; }
        internal static List<IntPtr> Children(IntPtr window) { var list = new List<IntPtr>(); EnumChildWindows(window, (h, d) => { list.Add(h); return true; }, IntPtr.Zero); return list; }
        internal static long Number(IntPtr window, uint message, long first, long second) {
            UIntPtr result;
            if (SendNumber(window, message, new UIntPtr(unchecked((ulong)first)), new IntPtr(second), 2, 2000, out result) == IntPtr.Zero)
                throw new BridgeError("disconnected", "편집 컨트롤이 응답하지 않습니다.");
            return unchecked((long)result.ToUInt64());
        }
        internal static string Text(IntPtr window) {
            long length = Number(window, 0x000e, 0, 0);
            if (length > 4000000) throw new BridgeError("unsupported", "메모장 문서가 너무 커서 안전하게 연결할 수 없습니다.");
            var text = new StringBuilder((int)length + 1); UIntPtr result;
            if (ReadText(window, 0x000d, new UIntPtr((uint)text.Capacity), text, 2, 2000, out result) == IntPtr.Zero)
                throw new BridgeError("disconnected", "메모장 내용을 확인할 수 없습니다.");
            return text.ToString();
        }
        internal static int[] Selection(IntPtr window) {
            int start = 0, end = 0; UIntPtr result;
            if (ReadSelection(window, 0x00b0, ref start, ref end, 2, 2000, out result) == IntPtr.Zero)
                throw new BridgeError("unsupported", "이 메모장의 글자 위치를 확인할 수 없습니다.");
            return new[] { start, end };
        }
        internal static void Replace(IntPtr window, int start, int end, string text) {
            Number(window, 0x00b1, start, end); UIntPtr result;
            if (SendText(window, 0x00c2, new UIntPtr(1), text, 2, 2000, out result) == IntPtr.Zero)
                throw new BridgeError("uncertain", "메모장 입력 결과를 확인해야 합니다.");
        }
    }
}

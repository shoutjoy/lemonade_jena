# Generated file formats

## Findings and contract

The original `generatedFiles.ts` language map omitted R. A fenced R answer therefore produced `file-N.txt`. Every generated download and project write also encoded the body as UTF-8, even when the filename ended in `.docx` or `.hwp`.

`codeFiles` now resolves language aliases, including uppercase R, Rscript and R Markdown fence notation. Quoted filename metadata preserves spaces and Korean characters. A filename without an extension gets the language extension; a `.txt` placeholder gets corrected when the block has a recognized code language. Other explicit extensions are preserved. Narrow content detection handles unlabelled R, Python, JavaScript and HTML. Unknown languages remain `.txt`. Explicit language tags remain the preferred contract.

`downloadFiles` validates tool output and repairs `.txt` or extensionless filenames when the body provides strong code evidence. This also applies when displaying older persisted tool results and exporting conversations. Existing user project filenames are not migrated.

## Bytes and save routes

| Format | Serialization | Verification |
| --- | --- | --- |
| R, Python, JS, HTML, MD and other text | UTF-8 body, original whitespace | Runtime tests and actual browser downloads |
| DOCX | Open XML package with content types, package relationship and `word/document.xml` | Python `zipfile` CRC and `python-docx` paragraph parsing |
| HWP | Windows Hancom COM imports Unicode, exports base64 HWP in memory, reloads it and compares text; PowerShell writes decoded bytes | Actual Hancom 2014 round trip and OLE signature |
| HWPX | Same Hancom memory conversion, when the installed Hancom version supports it | Unsupported-format error verified on this PC's Hancom 2014; successful HWPX export requires a capable version |

DOCX and Hancom export preserve document text, line breaks and tabs. They do not promise rich Markdown rendering, embedded images, tables, fonts or equations. The code editor holds the source text of newly generated documents, not a parsed representation of existing binary documents.

`serializeGeneratedFile` is shared by individual downloads, `generatedFilesZip`, conversation ZIP export and project writes. ZIP entries contain the serialized document bytes, not their source text. Native project writes require binary bytes for document extensions, check signatures, and permit only new document filenames. Existing binary documents cannot be overwritten with text. Text project writes retain their original-content conflict checks. The native download dialog adds an extension filter and rejects a selected path with a different extension.

Hancom conversions are serialized to avoid overlapping COM operations. They run with a 45-second timeout and temporary-file cleanup. Document text, paths and format are passed through files/environment variables rather than interpolated into PowerShell code. Export uses the supported memory API instead of changing Hancom security configuration or automating permission dialogs. Missing Hancom, unsupported formats, conversion errors and content loss fail without returning a downloadable fake document. PDF, DOC, XLSX, PPTX, images and other explicitly blocked binary formats require a dedicated encoder.

`validateFiles` retains relative-path checks, Windows reserved-name checks, case-insensitive duplicate detection, 100-file and 5MB limits. Encoded archives and native project writes additionally enforce byte limits. Generated duplicate names get numeric suffixes before the extension.

## Verification commands

From `source/src/app`:

```powershell
node tests/generated-files.runtime.cjs
node tests/conversation-export.runtime.cjs
npm.cmd run typecheck
node scripts/generated-file-formats-web-smoke.cjs
# Opt-in: close other Lemonade UI instances; requires Windows and Hancom Office.
node scripts/generated-file-formats-native-smoke.cjs
cargo test --manifest-path src-tauri/Cargo.toml project::tests --lib
```

The web smoke test uses an isolated browser profile and fixture conversation, downloads five R files plus Python, JavaScript, HTML, Markdown and DOCX files, then checks that ZIP entry bytes equal the individual downloads. Test artifacts belong under the ignored `.test-work` directory.

Build the distributable through `scripts/Build-App.ps1`, which also refreshes `payload/app/lemonade-app.exe` and the manifest. The workflow skill is `source/skills/accurate-file-generation/SKILL.md`; its matching preset is available in the app's skills panel. Merely adding a skill preset does not enable it or change the user's installed skills.

Hancom API references: [GetTextFile](https://developer.hancom.com/webhwp/devguide/hwpctrl/methods/gettextfile), [automation SetTextFile discussion](https://forum.developer.hancom.com/t/settextfile-chwpobject/940). The successful HWP claim above comes from the local Hancom automation test, not from the web API documentation.

## Chat preview and approved folder export

Generated code and document source text appear in expandable previews below the answer. A single file opens its preview by default. The editor and download actions remain available. Successful project writes and edits also attach the complete saved contents to the tool result so the chat can display them. Older successful `write_project_files` records are recovered from structured `rawArgs` when available; failed or incomplete records do not produce a preview.

Desktop chat folder exports use a separate remembered `chat_export_folder.json` setting. The first selection opens the native folder picker at Downloads (Documents fallback), and the user can choose another location or change it later. Opening the save panel, selecting a location or cancelling does not create a folder or write generated files. The explicit create/save approval button creates one new child folder and writes files there. Existing folder names fail, and the Agent project and remembered export base remain unchanged; the saved folder becomes the Chat selection only. If writing fails after folder creation, the UI reports the folder path and warns that some files may have been saved.

`node scripts/chat-file-preview-native-smoke.cjs` checks previews of legacy saved tool calls and the selection, cancellation and approval flow in an isolated native WebView profile with mocked export commands. Rust project tests cover actual child creation, path validation, duplicate-folder refusal and base persistence.

## Chat and Agent workspaces

Chat and Agent use independent project selections, active files, editor instances, open tabs and recovery histories. The existing `project_workspace.json` remains the Agent setting; Chat uses `chat_workspace.json`. Selecting, disconnecting or restoring either space does not change the other. Chat tool calls receive only the Chat selection; Agent tasks and terminal sessions retain the Agent project.

Approved Chat exports create `<selected base>/Lemonade Chat/<new folder>/...`. The export base remains remembered separately, and a successfully saved output folder becomes the current Chat folder only. The native host rejects a Chat folder that is the same as, above or below the Agent folder. Agent selection also excludes the remembered `Lemonade Chat` output container so earlier exports remain separate when new Chat folders are created. Existing user files are not moved.

[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$payload = Join-Path $root 'payload'
$files = @(Get-ChildItem -LiteralPath $payload -Recurse -File | Sort-Object FullName | ForEach-Object {
    [ordered]@{ path = $_.FullName.Substring($payload.Length + 1); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
})
$server = (Get-Item -LiteralPath (Join-Path $payload 'bin\LemonadeServer.exe')).VersionInfo.FileVersion
[ordered]@{ name = 'Lemonade Jena'; version = '1.0.0'; serverVersion = $server;
    appSourceCommit = '6b853e9fa43551a87af361ff109789c82dfbc6cd';
    agentRequestActions = @('copy', 'retry', 'edit');
    appFeatures = @('collapsible-agent-footer-settings','agent-task-tabs','movable-agent-task-dock','editor-changed-line-shading','indexeddb-editor-original-baseline','persistent-granular-editor-undo','editor-revision-recovery','persistent-agent-history','agent-history-search-reuse-delete','separated-agent-menu-task-layout','editor-find-replace','editor-line-move-duplicate','agent-local-menu','single-agent-model-settings','project-root-tree','cloud-ai-role-settings','cloud-provider-model-discovery','chat-provider-model-selectors','cloud-chat-context-budget','cloud-coding-agent','visible-plan-mode','local-json-cloud-settings','agent-adaptive-context','agent-length-retry','syntax-highlighted-editing','coding-agent-workspace','agent-file-scope','agent-ctrl-l-selection-edit','agent-selection-undo','agent-readonly-review-plan','agent-task-shortcuts','agent-log-export','agent-model-roundtrip-probe','approved-project-shell-tests','agent-command-cancellation','agent-file-change-review','ctrl-l-original-edit-agent','selection-agent-undo','selection-agent-no-new-files','designated-file-agent','document-answer-insert','live-document-input','file-location-context-menu','compressed-code-selection-ctrl-l','response-selection-replacement','complete-paged-folder-explorer','docked-project-explorer','remembered-local-project','live-project-refresh','editor-to-chat-file-context','code-workspace-tabs-editor','static-html-preview','markdown-pv-preview','desktop-mcp-install-connect','user-workflow-skills','focused-code-edit-skill','file-type-download-colors','project-folder-create-edit','ai-generated-download-files','code-file-download','conversation-code-zip-export','persistent-chat-history','markdown-export','chat-markdown-file-request','copy-conversation','chat-context-recovery','chat-generation-settings','independent-question-context-reset','question-actions','interrupted-answer-continuation','continuation-approval','auto-continuation','academic-search','web-search','google-scholar-launch','automatic-research-context','duckduckgo-search','flm-thinking-toggle','maximum-context-output','unlimited-generation-time','chat-writing-style','light-code-block-contrast','no-decorative-answer-emoji'); files = $files } |
    ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $root 'manifest.json') -Encoding UTF8
Write-Output "Manifest updated: $($files.Count) files"


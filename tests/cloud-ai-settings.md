# Cloud AI settings and planning

The top navigation **Cloud AI setting** button opens AI JENA configuration.
Add a provider, enter its API key and exact model ID, assign it to Chat, Plan,
or Agent, then save. Each role can keep using the selected local model instead.
Chat에서는 `AI 공급자`와 `모델`을 각각 선택합니다. 공급자는 로컬 Lemonade 또는 저장된 클라우드 연결이며, 같은 공급자의 연결이 여럿이면 연결 이름으로 구분합니다.
클라우드는 선택한 연결의 모델 목록을 조회하고, 조회에 실패하면 저장된 모델을 유지합니다. 모델 변경은 해당 연결에 저장됩니다.
공급자 선택은 Chat 역할에 저장되며 Plan과 Agent의 역할 선택은 유지됩니다. 같은 연결을 여러 역할에서 사용하면 변경된 모델도 공유합니다.
로컬 모델 선택은 기존 검색·다운로드·로딩 기능을 사용합니다.

The same connection can serve all three roles; multiple connections to one
provider can use different models and token budgets.

Context and maximum output are token budgets, not character counts. Set them
within the provider/model's supported limits. Input estimates include tool
definitions and a safety margin. Requests that exceed the configured budget
fail with an explanation instead of silently dropping conversation turns.
This client budget does not change a cloud model's actual context capacity.

Desktop API keys, connection metadata, token budgets and role assignments are
saved together in `%LOCALAPPDATA%\lemonade_server\user-settings\cloud-ai.json`
(version 1, settings and apiKeys). Keys are plain text; keep this file private.
Successful model discovery or response tests save automatically; the Save button
also saves edits. The file loads before the app renders on restart. Removing a
connection or clearing its saved key updates the JSON. Browser mode retains
session-only keys. Corrupt or unreadable JSON blocks writes to protect the file. Existing MDproViewer credentials and conversations are not imported.
The response-test button performs a real generation and may consume quota.
Agent commands retain the existing explicit per-command approval step.

**Agent**, **Plan**, and **코드 분석** are visible above the agent input.
Plan and analysis expose read-only tools. Editing and command tools remain
unavailable in those modes. Cloud agent models must pass the existing real
structured-tool-call and tool-result round-trip probe before project work.
Each queued task captures its provider/model/settings so later settings changes
apply to subsequent tasks. Cloud completions currently display once the response
has completed; token-by-token cloud streaming is not implemented.

## Source observations and adaptation

The supplied MDproViewer source was available, so no decompiler or REA server
setup was needed. Provider definitions in `js/app.js` (provider registry near
lines 2342–2370) and EXAONE request policy near lines 2889–2918 established the
provider-specific address/profile approach and EXAONE low-effort / thinking
history policy. `Docs/porting/EXAONE_AI_PORTING.md` describes the same split
between connection metadata, output budgets, and actual generation tests.
These source observations establish implementation behavior, not successful
live authentication with any user's provider account.

Jena uses a new typed profile store and Tauri HTTP commands instead of copying
MDproViewer's global browser application or stored credentials. AI Studio uses
its OpenAI compatibility endpoint; all presets have editable model IDs.
The native HTTP adapter avoids desktop browser CORS restrictions, disables
redirects, restricts HTTP to loopback, bounds responses, and supports cancellation.

## Validation

Runtime tests: `cloud-ai.runtime.cjs`, `cloud-chat.runtime.cjs`,
`coding-agent.runtime.cjs`, `agent-context.runtime.cjs`,
`chat-streaming-abort.runtime.cjs`, and `context-meter.runtime.cjs`.
Native adapter URL validation: `cargo test --lib cloud_ai::tests`.
The focused Playwright spec is `cloud-ai-settings.spec.ts`.
Actual provider authentication and model capabilities require a user-supplied key;
mocked responses cannot establish those account-specific facts.

Validated on 2026-12-26: TypeScript check, all six runtime test scripts above,
all 26 native library tests, all three focused Playwright cases, and four
automatic-sync tests passed. The Windows app was built using
`scripts/Build-App.ps1 -SkipDependencyInstall`; the 84-file installed payload
matched the manifest. App SHA-256:
`D42628568A37103BF60DB78D19C87127A0319D7C78429BFC8D15A57FF373BD10`.
The installation was restarted without changing startup preferences.

Local JSON persistence validation (2026-12-26): `cloud-settings-storage.runtime.cjs`
checks desktop restart, role/settings restoration, removal of keys and profiles,
queued saves, write errors, and refusing to overwrite unsupported JSON.
`cargo test --lib cloud_ai::tests` covers actual file replacement and invalid
payload preservation. TypeScript, the cloud runtime tests, and seven focused
Playwright cases passed with installed Chrome, including desktop auto-save,
restart restoration and persisted key/connection deletion.

Chat selector validation (2026-12-26): TypeScript and cloud chat/settings runtime checks passed. Six focused Playwright cases passed with installed Chrome, including separate provider/model selection, sending with the changed model, local switching, and saved-model fallback after discovery failure.

The local JSON update was built with `scripts/Build-App.ps1 -SkipDependencyInstall`
and installed with `Install.ps1 -NoStartup`. All 84 installed payload files
matched the manifest. App SHA-256:
`A93870EDFAAA3CADAF21437039E68132495F3AD09E7DA045ABDC8FE72B75E3F3`.

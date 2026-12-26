# Cloud AI settings and planning

The top navigation **Cloud AI setting** button opens AI JENA configuration.
Add a provider, enter its API key and exact model ID, assign it to Chat, Plan,
or Agent, then save. Each role can keep using the selected local model instead.
Chat의 Model 목록에서도 저장된 클라우드 연결을 이름·공급자·모델 ID로 검색하고 선택할 수 있습니다.
클라우드 연결을 선택하면 Chat 역할에 저장되며, 로컬 모델을 선택하면 Chat 역할은 로컬로 전환됩니다.
Plan과 Agent의 역할 설정은 유지됩니다.

The same connection can serve all three roles; multiple connections to one
provider can use different models and token budgets.

Context and maximum output are token budgets, not character counts. Set them
within the provider/model's supported limits. Input estimates include tool
definitions and a safety margin. Requests that exceed the configured budget
fail with an explanation instead of silently dropping conversation turns.
This client budget does not change a cloud model's actual context capacity.

API keys remain in the app process memory and must be re-entered after restart.
Only connection metadata and role assignments are stored in local client
settings. Existing MDproViewer credentials and conversations are not imported.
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

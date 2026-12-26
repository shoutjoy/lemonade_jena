# Inference speed check

Local check: 2026-12-27. AMD Ryzen AI 7 445 / Radeon 840M, 32 GB RAM, Gemma-4-E4B-it-GGUF Q4_K_M, llama.cpp Vulkan b11393, context 4096, one parallel slot.

The screenshot displays an approximate text-length estimate. The server recorded 922 generated tokens in 76.04 seconds (12.11 tok/s). The screenshot alone does not establish the server decode rate.

Synthetic comparison used the same 19-token English prompt, temperature 0, thinking disabled, and a 96-token cap. No user conversation was used.

| Runtime | Decode tok/s |
| --- | ---: |
| Original Vulkan | 13.35 |
| Vulkan, Flash Attention on, 4 threads | 13.82 / 13.87 |
| Vulkan, Flash Attention on, 6 threads | 13.81 / 12.84 |
| CPU, 6 threads | 14.02 |
| Vulkan, all GPU layers | 13.83 |

No persistent runtime tuning was applied because these comparisons did not show a meaningful improvement. The original model options were restored. Other app builds were running concurrently; a CPU utilization sample was about 50%. These results cannot establish the cause of a regression from an earlier 20–50 tok/s measurement without a matching model, prompt, and idle-system baseline.

The app now requests `timings_per_token` for identified llama.cpp models. This uses backend token counts and decode timing during generation instead of text-length estimates. A final streaming check delivered 97 timing chunks for 96 generated tokens, reporting 12.66 tok/s. Other backends retain their existing request format.

Validation: TypeScript check and context-meter runtime tests passed. The full runtime suite initially passed 68/79 tests; failures include existing source-contract assertions and sandbox temporary paths containing `!`, which Webpack rejects. Full-suite results must not be described as passing.

## NPU selection

The XDNA2 NPU and FastFlowLM backend are installed. Windows reports the NPU Compute Accelerator Device as OK, driver 32.0.20101.4320. GGUF models use llama.cpp; the separately installed FLM models use NPU. A model choice must not change merely because a health snapshot still reports the previous runtime.

Fixed App and ChatView reconciliation to preserve a known composer-capable selection across stale health snapshots and unload/load gaps. A failed picker load now retains the requested model and shows its error instead of selecting the previous runtime. The temporary diagnostic process was stopped when the user selected NPU, preventing its original-model restoration from overriding that selection. The selection-persistence regression exercises the actual reconciliation callbacks with stale GGUF, empty and ready NPU snapshots.

FLM `validate -j` reported `amd_device_found`, `npu_driver_ok`, and `ready` all true. The server subsequently reported `gemma4-it-e4b-FLM` on `device: npu`, ready. A short request on the already selected NPU model returned 94 output tokens at 14.06 tok/s, TTFT 1.28 seconds; its template/tokenizer counted 24 prompt tokens, so it is not a token-for-token backend benchmark against the GGUF run. This confirms working NPU inference, not recovery to the earlier 20–50 tok/s range.

Focused checks passed: typecheck; model-selection-persistence; default-chat-model; context-meter; chat-streaming-abort; monitor-throughput; model-state-deduplication; model-kind-classification.

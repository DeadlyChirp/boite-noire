# Boîte noire: prior art and facts (2026-12-22)

Limit: ~14 fetches. Rows marked (mem) come from prior knowledge, not fetched. Check them before public claims.

## 1. Prior art
| Tool | Replay w/o model call | Fork with edited tool result | Auto causal attribution by re-running | Licence |
|---|---|---|---|---|
| LangGraph time travel | No: nodes after the checkpoint re-execute, LLM calls included. [docs](https://docs.langchain.com/oss/python/langgraph/use-time-travel) | Yes: `update_state` on a past checkpoint creates a fork. Same page. Resumes only at super-step boundaries. | No | MIT (mem) |
| LangSmith, Langfuse, Phoenix, Braintrust, Helicone, Laminar, AgentOps | Trace viewers and playgrounds that re-run a single LLM call live (mem). Not fetched. | Not for a whole run (mem) | No (mem) | Langfuse/Phoenix/Laminar open source, others SaaS (mem) |
| Temporal agents | Durable-execution replay of recorded activity results (mem). Not fetched. | No | No | MIT (mem) |
| llm-run-recorder ("AgentRewind") [pypi](https://pypi.org/project/llm-run-recorder/) | Yes, no API calls | Not stated | No: it diffs two runs | not checked |
| llmreplay [pypi](https://pypi.org/project/llmreplay/), reeltime [pypi](https://pypi.org/project/reeltime/) | Yes, SQLite store, no network (llmreplay). reeltime targets clock/HTTP/sampling nondeterminism. | Not stated | No | not checked |
| langchain-replay [github](https://github.com/sixty-north/langchain-replay) | Replays LLM decisions, tools run live | No | No | not checked |
| AgentRR paper [arXiv](https://arxiv.org/abs/2505.17716) | Records traces, summarises them into reusable experience. Not bit-exact. | No | No | n/a |
| Who&When, ICML 2025 [arXiv](https://arxiv.org/abs/2505.00212) | n/a | n/a | Failure attribution by LLM judges reading logs, best 53.5% on agent attribution. Not by re-execution. [PMLR](https://proceedings.mlr.press/v267/zhang25cq.html) | repo: [link](https://github.com/ag2ai/Agents_Failure_Attribution) |
| VCR-style cassettes (vcrpy, Polly) | Yes at HTTP level (mem) | Manual edit of cassette | No | MIT/BSD (mem) |

## 2. Honest claim (2 sentences)
Existing tools either replay a recorded run offline (small libraries), or fork from a checkpoint with edited state while re-running the tail live (LangGraph). We combine both over one content-addressed log that also captures the clock, and add what we did not see in the tools above: an automatic counterfactual sweep that re-runs the run with each tool result changed and names the step that flips the ending. Attribution by re-execution, not by an LLM judge reading logs, is the difference. It is not proven that nobody has done this, since the search was shallow.

## 3. OpenTelemetry GenAI semconv
The spec moved from opentelemetry.io (page now says "no longer maintained") to [semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai) (Apache-2.0). Everything is stability **Development**, except `error.type` (Stable). Pin and re-check before shipping. The repo shows no release version, and its schema URL is `https://opentelemetry.io/schemas/semconv-genai-dev/X.Y.Z-dev`.
- **Inference/chat** [spec](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/registry/spans/gen_ai.client.inference.md): name `{gen_ai.operation.name} {gen_ai.request.model}` (e.g. `chat gpt-x`), kind CLIENT, status per Recording Errors (set `error.type`). Required: `gen_ai.operation.name`, `gen_ai.provider.name`. Cond. required: `gen_ai.request.model`, `error.type`, `gen_ai.conversation.id`. Recommended: `gen_ai.request.temperature`, `gen_ai.request.max_tokens`, `gen_ai.response.id`, `gen_ai.response.model`, `gen_ai.response.finish_reasons`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `server.address`. Opt-in content: `gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.tool.definitions`, plus `*_ref` variants.
- **execute_tool** [spec](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/execute-tool.md): kind INTERNAL (the fetch gave this for refinements). Name `{gen_ai.operation.name} {gen_ai.tool.name}`. Required `gen_ai.operation.name` (value `execute_tool`), `gen_ai.tool.name`. Cond. required `gen_ai.tool.call.id`, `error.type`. Recommended `gen_ai.tool.description`, `gen_ai.tool.type`. Opt-in `gen_ai.tool.call.arguments`, `gen_ai.tool.call.result` (+ `_ref`).
- **Agent** [spec](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/invoke-agent.md): the new layout has `gen_ai.invoke_agent.internal` (in-process) and `gen_ai.client.invoke_agent` ([spec](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/client-invoke-agent.md), remote). `client-create-agent.md` also exists. Span kind, attributes and name pattern were NOT retrieved. Fill from the registry before use. `gen_ai.agent.name` and `gen_ai.conversation.id` appear on tool spans.
- **OTLP/JSON** [spec](https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding) (mem, not fetched): `{"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"x"}}]},"scopeSpans":[{"scope":{"name":"n"},"spans":[{"traceId":"<32 hex>","spanId":"<16 hex>","parentSpanId":"<16 hex>","name":"chat m","kind":3,"startTimeUnixNano":"1700000000000000000","endTimeUnixNano":"...","attributes":[{"key":"k","value":{"intValue":"12"}}],"status":{"code":1}}]}]}]}`. Ids are hex, not base64. int64 and nanos are strings. Field names are lowerCamelCase. Kind: 1 internal, 2 server, 3 client. Status: 0 unset, 1 ok, 2 error.

## 4. Cloudflare Workers AI
Free: 10,000 neurons/day, reset 00:00 UTC. Paid $0.011 per 1,000 neurons. [pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)
The function-calling doc names only `@hf/nousresearch/hermes-2-pro-mistral-7b` ([doc](https://developers.cloudflare.com/workers-ai/features/function-calling/)). The model catalog text mentions tool calling for glm-4.7-flash, glm-5.3, inkling-2-small ([catalog](https://developers.cloudflare.com/workers-ai/models/)). The capability filter did not render, so only glm-4.7-flash is confirmed below.

Neurons per M tokens in/out, from the pricing page:
1. `@cf/zai-org/glm-4.7-flash`: 5500 / 36400. Tool calling confirmed, multi-turn.
2. `@cf/qwen/qwen3-30b-a3b-fp8`: 4625 / 30475. Cheaper than #1. Tool support NOT verified here, check the catalog.
3. `@cf/google/gemma-4-26b-a4b-it`: 9091 / 27273. Tool support NOT verified.
Fallbacks: `@cf/meta/llama-3.1-8b-instruct-fp8-fast` 4119/34868. `@cf/ibm-granite/granite-4.0-h-micro` 1542/10158 is cheapest, but the tool-call quality is unknown.
Budget: a 2k-in/500-out call on glm-4.7-flash is about 29 neurons, so roughly 340 free calls per day.

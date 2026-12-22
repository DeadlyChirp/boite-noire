/**
 * OpenTelemetry semantic conventions for generative AI, stability "Development", read on 2026-12-22 from
 * https://github.com/open-telemetry/semantic-conventions-genai (docs/gen-ai/registry/spans).
 * The convention still moves. Every name used by the export is here, so a new version is a change in one file.
 */
export const SPAN_KIND = { internal: 1, client: 3 } as const;
export const STATUS = { ok: 1, error: 2 } as const;

export const OPERATION = { agent: 'invoke_agent', chat: 'chat', tool: 'execute_tool' } as const;

export const ATTR = {
  operation: 'gen_ai.operation.name',
  provider: 'gen_ai.provider.name',
  agentName: 'gen_ai.agent.name',
  requestModel: 'gen_ai.request.model',
  temperature: 'gen_ai.request.temperature',
  maxTokens: 'gen_ai.request.max_tokens',
  finishReasons: 'gen_ai.response.finish_reasons',
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  toolName: 'gen_ai.tool.name',
  toolCallId: 'gen_ai.tool.call.id',
  toolArguments: 'gen_ai.tool.call.arguments',
  toolResult: 'gen_ai.tool.call.result',
  inputMessages: 'gen_ai.input.messages',
  outputMessages: 'gen_ai.output.messages',
  errorType: 'error.type',
  // Ours, outside the convention: the link back to the tape.
  tapeHash: 'boite_noire.event.hash',
  forkParent: 'boite_noire.fork.parent',
} as const;

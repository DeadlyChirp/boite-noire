import { sha256 } from '../core/canonical.ts';
import type { Tape, TapeEvent } from '../core/tape.ts';
import { ATTR, OPERATION, SPAN_KIND, STATUS } from './semconv.ts';

type Value = { stringValue?: string; intValue?: string; doubleValue?: number; arrayValue?: { values: Value[] } };
export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: { key: string; value: Value }[];
  status: { code: number };
}
export interface Otlp {
  resourceSpans: { resource: { attributes: OtlpSpan['attributes'] }; scopeSpans: { scope: { name: string }; spans: OtlpSpan[] }[] }[];
}

const encode = (v: string | number | string[]): Value => {
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (typeof v === 'string') return { stringValue: v };
  // In OTLP/JSON a 64-bit integer travels as text.
  return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
};
const attributes = (fields: Record<string, string | number | string[] | undefined>) =>
  Object.entries(fields).flatMap(([key, v]) => (v === undefined ? [] : [{ key, value: encode(v) }]));

export interface OtlpOptions {
  /** Unix milliseconds of the first event: a tape only holds elapsed time. */
  startedAt: number;
  /** Prompts, answers and tool contents are opt-in, as the convention asks. */
  content?: boolean;
  agent?: string;
}

export async function toOtlp(tape: Tape, { startedAt, content = false, agent = 'cold-store-night-agent' }: OtlpOptions): Promise<Otlp> {
  const first = tape[0];
  const last = tape.at(-1);
  if (!first || !last) throw new Error('empty tape');
  const traceId = (await sha256(last.hash)).slice(0, 32);
  const rootId = first.hash.slice(0, 16);
  const nanos = (ms: number) => String((BigInt(startedAt) + BigInt(Math.round(ms))) * 1_000_000n);
  const span = (from: TapeEvent, to: TapeEvent, name: string, kind: number, failed: boolean, fields: Parameters<typeof attributes>[0]): OtlpSpan => ({
    traceId,
    spanId: from.hash.slice(0, 16),
    parentSpanId: rootId,
    name,
    kind,
    startTimeUnixNano: nanos(from.t),
    endTimeUnixNano: nanos(to.t),
    attributes: attributes({ ...fields, [ATTR.tapeHash]: to.hash }),
    status: { code: failed ? STATUS.error : STATUS.ok },
  });

  const spans: OtlpSpan[] = [];
  let question: Extract<TapeEvent, { kind: 'llm.request' }> | undefined;
  let call: Extract<TapeEvent, { kind: 'tool.call' }> | undefined;
  const tokens = { input: 0, output: 0 };
  for (const e of tape) {
    if (e.kind === 'llm.request') question = e;
    if (e.kind === 'tool.call') call = e;
    if (e.kind === 'llm.response' && question) {
      tokens.input += e.data.usage?.input ?? 0;
      tokens.output += e.data.usage?.output ?? 0;
      const { model } = question.data;
      spans.push(span(question, e, `${OPERATION.chat} ${model}`, SPAN_KIND.client, false, {
        [ATTR.operation]: OPERATION.chat,
        [ATTR.provider]: model.startsWith('@cf/') ? 'cloudflare.workers_ai' : 'ollama',
        [ATTR.requestModel]: model,
        [ATTR.temperature]: question.data.temperature,
        [ATTR.maxTokens]: question.data.max_tokens,
        [ATTR.finishReasons]: [e.data.toolCalls.length ? 'tool_calls' : 'stop'],
        [ATTR.inputTokens]: e.data.usage?.input,
        [ATTR.outputTokens]: e.data.usage?.output,
        [ATTR.inputMessages]: content ? JSON.stringify(question.data.messages) : undefined,
        [ATTR.outputMessages]: content ? JSON.stringify({ content: e.data.content, tool_calls: e.data.toolCalls }) : undefined,
      }));
    }
    if (e.kind === 'tool.result' && call) {
      const failed = /^\s*\{\s*"error"/.test(e.data.content);
      spans.push(span(call, e, `${OPERATION.tool} ${call.data.name}`, SPAN_KIND.internal, failed, {
        [ATTR.operation]: OPERATION.tool,
        [ATTR.toolName]: call.data.name,
        [ATTR.toolCallId]: call.data.id,
        [ATTR.errorType]: failed ? 'tool_error' : undefined,
        [ATTR.toolArguments]: content ? call.data.arguments : undefined,
        [ATTR.toolResult]: content ? e.data.content : undefined,
      }));
    }
  }
  const fork = tape.findLast((e) => e.kind === 'fork');
  const { parentSpanId: _none, ...root } = span(first, last, `${OPERATION.agent} ${agent}`, SPAN_KIND.internal, last.kind === 'run.end' && last.data.action === 'none', {
    [ATTR.operation]: OPERATION.agent,
    [ATTR.agentName]: agent,
    [ATTR.inputTokens]: tokens.input,
    [ATTR.outputTokens]: tokens.output,
    [ATTR.forkParent]: fork?.kind === 'fork' ? fork.data.parent : undefined,
  });
  return {
    resourceSpans: [{
      resource: { attributes: attributes({ 'service.name': 'boite-noire' }) },
      scopeSpans: [{ scope: { name: 'boite-noire' }, spans: [root, ...spans] }],
    }],
  };
}

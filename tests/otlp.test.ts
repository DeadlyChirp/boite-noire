import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseTape } from '../src/core/tape.ts';
import { toOtlp, type OtlpSpan } from '../src/otel/otlp.ts';

const tape = parseTape(readFileSync('results/incident.jsonl', 'utf8'));
const value = (s: OtlpSpan, key: string) => s.attributes.find((a) => a.key === key)?.value;

test('one agent span, one chat span per model call, one execute_tool span per tool call', async () => {
  const otlp = await toOtlp(tape, { startedAt: 1_700_000_000_000 });
  const spans = otlp.resourceSpans[0]!.scopeSpans[0]!.spans;
  const count = (op: string) => spans.filter((s) => value(s, 'gen_ai.operation.name')?.stringValue === op).length;
  expect(count('invoke_agent')).toBe(1);
  expect(count('chat')).toBe(tape.filter((e) => e.kind === 'llm.response').length);
  expect(count('execute_tool')).toBe(tape.filter((e) => e.kind === 'tool.result').length);
});

test('ids and times have the OTLP/JSON shape: hex ids, nanoseconds and integers as text', async () => {
  const spans = (await toOtlp(tape, { startedAt: 1_700_000_000_000 })).resourceSpans[0]!.scopeSpans[0]!.spans;
  const [agent, ...rest] = spans;
  expect(agent!.parentSpanId).toBeUndefined();
  expect(agent!.startTimeUnixNano).toBe('1700000000000000000');
  expect(agent!.endTimeUnixNano).toBe(String(1_700_000_000_000n * 1_000_000n + BigInt(tape.at(-1)!.t) * 1_000_000n));
  for (const s of spans) {
    expect(s.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(s.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(s.traceId).toBe(agent!.traceId);
  }
  expect(rest.every((s) => s.parentSpanId === agent!.spanId)).toBe(true);
  expect(new Set(spans.map((s) => s.spanId)).size).toBe(spans.length);
  const chat = spans.find((s) => s.name.startsWith('chat '))!;
  expect(chat.name).toBe('chat @cf/ibm-granite/granite-4.0-h-micro');
  expect(chat.kind).toBe(3);
  expect(value(chat, 'gen_ai.usage.input_tokens')?.intValue).toMatch(/^\d+$/);
});

test('a refused or unknown tool is an error span', async () => {
  const edited = structuredClone(tape);
  const result = edited.find((e) => e.kind === 'tool.result')!;
  if (result.kind === 'tool.result') result.data.content = '{"error": "probe offline"}';
  const spans = (await toOtlp(edited, { startedAt: 0 })).resourceSpans[0]!.scopeSpans[0]!.spans;
  const tool = spans.find((s) => s.name === 'execute_tool read_probe')!;
  expect(tool.status.code).toBe(2);
  expect(value(tool, 'error.type')?.stringValue).toBe('tool_error');
});

test('prompts stay out unless asked for, because they may hold personal data', async () => {
  const quiet = JSON.stringify(await toOtlp(tape, { startedAt: 0 }));
  expect(quiet).not.toContain('night agent of a vaccine');
  const full = JSON.stringify(await toOtlp(tape, { startedAt: 0, content: true }));
  expect(full).toContain('night agent of a vaccine');
});

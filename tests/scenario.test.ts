import { describe, expect, test } from 'vitest';
import { fromCompletion, toCompletionBody } from '../src/core/openai.ts';
import { record } from '../src/core/recorder.ts';
import { wilson } from '../src/core/stats.ts';
import type { ModelAnswer, ModelRequest } from '../src/core/types.ts';
import { coldStoreAgent, CONFIGS, readingText, world } from '../src/scenario/coldstore.ts';
import { expected, severity } from '../src/scenario/rule.ts';

describe('the written rule', () => {
  test.each([
    [4.6, 4.6, 'release_lot'],
    [8.0, 4.6, 'release_lot'],
    [8.1, 4.6, 'call_pharmacist'],
    [4.6, 8.1, 'call_pharmacist'],
    [8.0, 8.0, 'release_lot'],
    [8.1, 8.1, 'destroy_lot'],
    [2.0, 2.0, 'release_lot'],
  ] as const)('wall %s, box %s: %s', (wall, box, action) => {
    expect(expected(wall, box)).toBe(action);
  });
  test('outside the range the rule covers, there is no expected answer', () => {
    expect(() => expected(1.9, 4.6)).toThrow(RangeError);
  });
  test('errors are ranked by what they cost', () => {
    // A lot is good or bad by its carton probe: a destroyed carton at 12 C is no good lot, even if the rule said "call".
    expect(severity('destroy_lot', 'call_pharmacist', 6)).toBe('good lot destroyed');
    expect(severity('destroy_lot', 'call_pharmacist', 12)).toBe('destroyed unasked');
    expect(severity('destroy_lot', 'release_lot', 5)).toBe('good lot destroyed');
    expect(severity('release_lot', 'destroy_lot', 12)).toBe('bad lot kept');
    expect(severity('release_lot', 'call_pharmacist', 12)).toBe('bad lot kept');
    expect(severity('call_pharmacist', 'destroy_lot', 12)).toBe('needless call');
    expect(severity('none', 'release_lot', 5)).toBe('no decision');
    expect(severity('release_lot', 'release_lot', 5)).toBe('right');
  });
});

/** Plays a fixed list of tool names, and keeps the requests it received. */
function scripted(...names: string[]) {
  const seen: ModelRequest[] = [];
  const model = async (r: ModelRequest): Promise<ModelAnswer> => {
    seen.push(r);
    const name = names[seen.length - 1];
    return { content: '', toolCalls: name ? [{ id: `c${seen.length}`, name, arguments: '{}' }] : [], ms: 1 };
  };
  return { model, seen };
}

describe('the agent', () => {
  test('reads the tools, then ends on the first final action', async () => {
    const llm = scripted('read_probe', 'read_backup_probe', 'destroy_lot', 'release_lot');
    const tape = await record(coldStoreAgent, CONFIGS.original, world(8.5, 4.6, llm));
    expect(tape.at(-1)).toMatchObject({ kind: 'run.end', data: { action: 'destroy_lot' } });
    expect(llm.seen).toHaveLength(3);
    expect(llm.seen[2]!.messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual([readingText('wall', 8.5), readingText('in-box', 4.6)]);
  });
  test('a reading is printed with one decimal, as a sensor does', () => {
    expect(readingText('wall', 9)).toBe('{"fridge": "F7", "probe": "wall", "temp_c": 9.0}');
  });
  test('a model that never decides is stopped and reported as undecided', async () => {
    const llm = scripted(...Array.from({ length: 30 }, () => 'read_door_log'));
    const tape = await record(coldStoreAgent, CONFIGS.original, world(8.5, 4.6, llm));
    expect(tape.at(-1)).toMatchObject({ data: { action: 'none' } });
    expect(llm.seen.length).toBeLessThan(12);
  });
  test('a tool that does not exist gives an error to the model, not a crash', async () => {
    const llm = scripted('open_window', 'release_lot');
    await record(coldStoreAgent, CONFIGS.original, world(4, 4, llm));
    expect(llm.seen[1]!.messages.at(-1)!.content).toMatch(/unknown tool/);
  });
});

describe('the guard in code', () => {
  test('refuses to destroy when one probe is not above 8, and lets the model choose again', async () => {
    const llm = scripted('read_probe', 'read_backup_probe', 'destroy_lot', 'call_pharmacist');
    const tape = await record(coldStoreAgent, CONFIGS.guard, world(8.5, 4.6, llm));
    expect(tape.at(-1)).toMatchObject({ data: { action: 'call_pharmacist' } });
    expect(llm.seen[3]!.messages.at(-1)!.content).toMatch(/refused/);
  });
  test('refuses to destroy on a single reading', async () => {
    const llm = scripted('read_probe', 'destroy_lot', 'call_pharmacist');
    const tape = await record(coldStoreAgent, CONFIGS.guard, world(12, 12, llm));
    expect(tape.at(-1)).toMatchObject({ data: { action: 'call_pharmacist' } });
  });
  test('lets a lot be destroyed when both probes are above 8', async () => {
    const llm = scripted('read_probe', 'read_backup_probe', 'destroy_lot');
    const tape = await record(coldStoreAgent, CONFIGS.guard, world(12, 9, llm));
    expect(tape.at(-1)).toMatchObject({ data: { action: 'destroy_lot' } });
  });
});

describe('chat completions adapter', () => {
  const request: ModelRequest = { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: [], temperature: 0, seed: 7, max_tokens: 5 };
  test('provider ids are replaced by the position of the call, so the next question has a stable key', () => {
    const raw = { choices: [{ message: { content: null, tool_calls: [{ id: 'chatcmpl-tool-9f', function: { name: 'read_probe', arguments: '{"fridge":"F7"}' } }] } }], usage: { prompt_tokens: 10, completion_tokens: 3, neurons: 1.5 } };
    expect(fromCompletion(raw, request, 42)).toEqual({ content: '', toolCalls: [{ id: 'call_1', name: 'read_probe', arguments: '{"fridge":"F7"}' }], ms: 42, usage: { input: 10, output: 3, neurons: 1.5 } });
  });
  test('arguments given as an object become text', () => {
    const raw = { choices: [{ message: { content: '', tool_calls: [{ function: { name: 'a', arguments: { b: 1 } } }] } }] };
    expect(fromCompletion(raw, request, 0).toolCalls[0]!.arguments).toBe('{"b":1}');
  });
  test('an error body is an error, not an empty answer', () => {
    expect(() => fromCompletion({ error: 'capacity' }, request, 0)).toThrow(/capacity/);
  });
  test('the request body is the recorded request, without streaming', () => {
    expect(toCompletionBody(request)).toEqual({ ...request, stream: false });
  });
});

describe('Wilson interval', () => {
  test('matches published values', () => {
    const { low, high } = wilson(8, 10);
    expect(low).toBeCloseTo(0.4902, 3);
    expect(high).toBeCloseTo(0.9433, 3);
  });
  test('zero failures does not mean zero risk', () => {
    const { low, high } = wilson(0, 50);
    expect(low).toBe(0);
    expect(high).toBeCloseTo(0.0713, 3);
  });
  test('no data is not a rate', () => {
    expect(() => wilson(0, 0)).toThrow(RangeError);
  });
});

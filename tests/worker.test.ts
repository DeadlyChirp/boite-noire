import { readFileSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { parseTape, verify } from '../src/core/tape.ts';
import { readingText } from '../src/scenario/coldstore.ts';
import { Budget, RESERVE, type Storage } from '../worker/budget.ts';
import { flightApi, type Deps } from '../worker/flight.ts';

class Memory implements Storage {
  map = new Map<string, unknown>();
  get = async <T>(key: string) => structuredClone(this.map.get(key)) as T | undefined;
  put = async (key: string, value: unknown) => void this.map.set(key, structuredClone(value));
}
const day = (d: number) => Date.UTC(2026, 11, d, 12);

describe('daily budget', () => {
  test('stops before the cap, counting the runs still in the air', async () => {
    const budget = new Budget(new Memory(), { cap: RESERVE * 2, perVisitor: 99 });
    expect(await budget.reserve('a', day(22))).toEqual({ ok: true });
    expect(await budget.reserve('b', day(22))).toEqual({ ok: true });
    expect(await budget.reserve('c', day(22))).toEqual({ ok: false, reason: 'budget' });
  });
  test('gives back what a run did not use', async () => {
    const budget = new Budget(new Memory(), { cap: RESERVE + 5, perVisitor: 99 });
    await budget.reserve('a', day(22));
    await budget.settle(4, day(22));
    expect(await budget.left(day(22))).toBe(RESERVE + 1);
    expect(await budget.reserve('b', day(22))).toEqual({ ok: true });
  });
  test('one visitor cannot take the whole day', async () => {
    const budget = new Budget(new Memory(), { cap: 1000, perVisitor: 2 });
    await budget.reserve('a', day(22));
    await budget.reserve('a', day(22));
    expect(await budget.reserve('a', day(22))).toEqual({ ok: false, reason: 'visitor' });
    expect(await budget.reserve('b', day(22))).toEqual({ ok: true });
  });
  test('starts again the next UTC day', async () => {
    const budget = new Budget(new Memory(), { cap: RESERVE, perVisitor: 1 });
    await budget.reserve('a', day(22));
    expect(await budget.reserve('a', day(23))).toEqual({ ok: true });
  });
});

const completion = (name: string) => ({ choices: [{ message: { content: '', tool_calls: [{ id: 'x', function: { name, arguments: '{}' } }] } }], usage: { prompt_tokens: 1, completion_tokens: 1, neurons: 1.5 } });
const incident = parseTape(readFileSync('results/incident.jsonl', 'utf8'));

function deps(over: Partial<Deps> = {}): Deps & { asked: unknown[]; settled: number[] } {
  const asked: unknown[] = [];
  const settled: number[] = [];
  return {
    incident,
    ai: async (_model, body) => { asked.push(body); return completion(asked.length === 1 ? 'read_backup_probe' : 'call_pharmacist'); },
    reserve: async () => ({ ok: true }),
    settle: async (n) => void settled.push(n),
    left: async () => 100,
    timeoutMs: 1000,
    asked, settled, ...over,
  };
}
const post = (body: unknown) => new Request('https://x/api/fork', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const flight = { version: 'original', wall: readingText('wall', 9.3), box: readingText('in-box', 4.6) };

describe('POST /api/fork', () => {
  test('flies only the tail: the prefix comes from the incident tape', async () => {
    const d = deps();
    const response = await flightApi(post(flight), 'ip', d);
    expect(response.status).toBe(200);
    const { tape: text, neurons } = (await response.json()) as { tape: string; neurons: number };
    const tape = parseTape(text);
    const at = tape.findIndex((e) => e.kind === 'fork');
    expect(at).toBeGreaterThan(3);
    expect(tape.slice(0, at)).toEqual(incident.slice(0, at));
    expect(await verify(tape)).toEqual({ ok: true });
    expect(tape.at(-1)).toMatchObject({ data: { action: 'call_pharmacist' } });
    expect(d.asked).toHaveLength(2);
    expect(neurons).toBe(3);
    expect(d.settled).toEqual([3]);
  });
  test('the model is chosen by the server, whatever the visitor sends', async () => {
    const models: string[] = [];
    const d = deps({ ai: async (model) => { models.push(model); return completion('call_pharmacist'); } });
    await flightApi(post({ ...flight, model: '@cf/expensive/one' }), 'ip', d);
    expect(new Set(models)).toEqual(new Set(['@cf/ibm-granite/granite-4.0-h-micro']));
  });
  test.each([
    ['not JSON', 'hello', 400],
    ['unknown version', { ...flight, version: 'nope' }, 400],
    ['prototype key as version', { ...flight, version: 'constructor' }, 400],
    ['a reading that is not text', { ...flight, wall: 9 }, 400],
    ['a reading that is too long', { ...flight, wall: 'x'.repeat(401) }, 413],
    ['a body that is too long', 'x'.repeat(5000), 413],
  ])('refuses %s without spending anything', async (_name, body, status) => {
    const d = deps();
    const response = await flightApi(post(body), 'ip', d);
    expect(response.status).toBe(status);
    expect(d.asked).toHaveLength(0);
    expect(d.settled).toHaveLength(0);
  });
  test('says so when the day is over', async () => {
    const d = deps({ reserve: async () => ({ ok: false, reason: 'budget' }) });
    const response = await flightApi(post(flight), 'ip', d);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: 'budget' });
    expect(d.asked).toHaveLength(0);
  });
  test('a model failure is reported, logged and still paid for', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    const d = deps({ ai: async () => { calls += 1; if (calls === 2) throw new Error('capacity'); return completion('read_backup_probe'); } });
    const response = await flightApi(post(flight), 'ip', d);
    expect(response.status).toBe(502);
    expect(d.settled).toEqual([1.5]);
    expect(log).toHaveBeenCalledWith('fork failed', expect.any(Error));
    log.mockRestore();
  });
  test('a slow model is cut', async () => {
    const d = deps({ ai: () => new Promise(() => {}), timeoutMs: 20 });
    expect((await flightApi(post(flight), 'ip', d)).status).toBe(504);
  });
});

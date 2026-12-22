import { describe, expect, test } from 'vitest';
import { fork } from '../src/core/fork.ts';
import { Divergence, replay } from '../src/core/player.ts';
import { record } from '../src/core/recorder.ts';
import { Store, storeKey, throughStore } from '../src/core/store.ts';
import { head, verify, type Tape } from '../src/core/tape.ts';
import type { Agent, Boundary, Message, ModelRequest } from '../src/core/types.ts';

/** A real little agent loop. The "model" below is a rule, so that the tests need no network. */
interface Config { system: string }
const agent: Agent<Config> = async (config, world) => {
  const messages: Message[] = [
    { role: 'system', content: config.system },
    { role: 'user', content: `${await world.clock()} alarm` },
  ];
  for (;;) {
    const answer = await world.model({ model: 'toy', messages: [...messages], tools: [], temperature: 0, seed: 1, max_tokens: 9 });
    const call = answer.toolCalls[0];
    if (!call) return { action: 'none', detail: answer.content };
    if (call.name !== 'read' && call.name !== 'read2') return { action: call.name, detail: call.arguments };
    const result = await world.tool(call);
    messages.push(
      { role: 'assistant', content: '', tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }] },
      { role: 'tool', content: result.content, tool_call_id: call.id },
    );
  }
};

class World implements Boundary {
  calls = { model: 0, tool: 0 };
  readonly reading: string;
  constructor(reading: string) {
    this.reading = reading;
  }
  clock = async () => '03:06';
  tool = async () => ((this.calls.tool += 1), { content: this.reading, ms: 5 });
  model = async (r: ModelRequest) => {
    this.calls.model += 1;
    const seen = r.messages.filter((m) => m.role === 'tool').map((m) => Number(m.content));
    const name = seen.length === 0 ? 'read' : seen.every((v) => v <= 8) ? 'keep' : 'destroy';
    return { content: '', toolCalls: [{ id: `c${seen.length}`, name, arguments: '{}' }], ms: 100 };
  };
}
const config = { system: 'rules' };
const ending = (t: Tape) => { const e = t.at(-1)!; return e.kind === 'run.end' ? e.data.action : '?'; };
const seqOf = (t: Tape, kind: string, nth = 0) => t.filter((e) => e.kind === kind)[nth]!.seq;

describe('record', () => {
  test('keeps every exchange, in order, on a valid tape', async () => {
    const tape = await record(agent, config, new World('8.5'));
    expect(tape.map((e) => e.kind)).toEqual(['run.start', 'clock', 'llm.request', 'llm.response', 'tool.call', 'tool.result', 'llm.request', 'llm.response', 'run.end']);
    expect(await verify(tape)).toEqual({ ok: true });
    expect(ending(tape)).toBe('destroy');
  });
});

describe('replay', () => {
  test('runs the agent again without the model and ends on the same hash', async () => {
    const tape = await record(agent, config, new World('8.5'));
    const again = await replay(agent, config, tape);
    expect(head(again.tape)).toBe(head(tape));
    expect(again.served).toEqual({ model: 2, tool: 1, clock: 1 });
  });
  test('stops where the agent asks for something that was not recorded, and says what changed', async () => {
    const tape = await record(agent, config, new World('8.5'));
    const run = replay(agent, { system: 'other rules' }, tape);
    await expect(run).rejects.toThrow(Divergence);
    await expect(run).rejects.toMatchObject({ at: 2, path: 'messages[0].content', recorded: 'rules', asked: 'other rules' });
  });
  test('an agent that goes on after the end of the tape is a divergence too', async () => {
    const tape = await record(agent, config, new World('8.5'));
    await expect(replay(agent, config, tape.slice(0, 6))).rejects.toMatchObject({ at: 6, path: '(end of tape)' });
  });
});

describe('fork', () => {
  test('one reading changed: same prefix, byte for byte, then another ending', async () => {
    const parent = await record(agent, config, new World('8.5'));
    const live = new World('unused');
    const at = seqOf(parent, 'tool.result');
    const child = await fork(agent, config, parent, { type: 'tool-result', at, content: '7.9' }, live);
    expect(child.slice(0, at)).toEqual(parent.slice(0, at));
    expect(child[at]).toMatchObject({ kind: 'fork', data: { parent: head(parent), intervention: { at, content: '7.9' } } });
    expect(ending(child)).toBe('keep');
    expect(await verify(child)).toEqual({ ok: true });
    expect(live.calls).toEqual({ model: 1, tool: 0 });
  });
  test('the model can be made to call another tool, and the rest is live', async () => {
    const parent = await record(agent, config, new World('7'));
    const at = seqOf(parent, 'llm.response', 1);
    const live = new World('12');
    const child = await fork(agent, config, parent, { type: 'model-call', at, call: { id: 'x', name: 'read2', arguments: '{}' } }, live);
    expect(live.calls).toEqual({ model: 1, tool: 1 });
    expect(ending(child)).toBe('destroy');
  });
  test('a fork of a fork keeps both forks and still replays without the model', async () => {
    const parent = await record(agent, config, new World('8.5'));
    const at = seqOf(parent, 'tool.result');
    const child = await fork(agent, config, parent, { type: 'tool-result', at, content: '7.9' }, new World(''));
    const grandchild = await fork(agent, config, child, { type: 'tool-result', at: seqOf(child, 'tool.result'), content: '9.9' }, new World(''));
    expect(grandchild.filter((e) => e.kind === 'fork')).toHaveLength(2);
    expect(ending(grandchild)).toBe('destroy');
    expect(head((await replay(agent, config, grandchild)).tape)).toBe(head(grandchild));
  });
  test('refuses to change an event that is not what the intervention says', async () => {
    const parent = await record(agent, config, new World('8.5'));
    await expect(fork(agent, config, parent, { type: 'tool-result', at: 2, content: 'x' }, new World(''))).rejects.toThrow(/tool\.result/);
  });
});

describe('store', () => {
  const request = (content: string): ModelRequest => ({ model: 'toy', messages: [{ role: 'user', content }], tools: [], temperature: 0, seed: 1, max_tokens: 9 });
  test('the same request is paid once', async () => {
    const world = new World('');
    const store = new Store();
    const cached = throughStore(world, store);
    const first = await cached.model(request('a'));
    expect(await cached.model(request('a'))).toEqual(first);
    await cached.model(request('b'));
    expect(world.calls.model).toBe(2);
    expect(store.stats).toEqual({ hits: 1, misses: 2 });
  });
  test('any parameter that can change the answer changes the key', async () => {
    const base = await storeKey(request('a'));
    expect(await storeKey({ ...request('a'), temperature: 0.1 })).not.toBe(base);
    expect(await storeKey({ ...request('a'), model: 'other' })).not.toBe(base);
    expect(await storeKey({ ...request('a') })).toBe(base);
  });
  test('two identical requests in flight share one call', async () => {
    const world = new World('');
    const cached = throughStore(world, new Store());
    await Promise.all([cached.model(request('a')), cached.model(request('a'))]);
    expect(world.calls.model).toBe(1);
  });
  test('closed store refuses to call the model', async () => {
    const cached = throughStore(null, new Store());
    await expect(cached.model(request('a'))).rejects.toThrow(/not recorded/);
  });
});

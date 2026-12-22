import { describe, expect, test } from 'vitest';
import { canonical, sha256 } from '../src/core/canonical.ts';
import { append, head, parseTape, serializeTape, verify, type Tape } from '../src/core/tape.ts';

describe('canonical JSON', () => {
  test('key order does not change the text', () => {
    expect(canonical({ b: 1, a: { d: [1, 2], c: 'é' } })).toBe('{"a":{"c":"é","d":[1,2]},"b":1}');
  });
  test('undefined properties are dropped, like JSON does', () => {
    expect(canonical({ a: undefined, b: null })).toBe('{"b":null}');
  });
  test('numbers that JSON cannot hold are refused instead of silently becoming null', () => {
    expect(() => canonical({ t: Number.NaN })).toThrow(/finite/);
  });
});

describe('sha256', () => {
  test('matches the published vector for "abc"', async () => {
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  test('hashes the UTF-8 bytes, not the UTF-16 units', async () => {
    expect(await sha256('é')).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c');
  });
});

async function sample(): Promise<Tape> {
  const tape: Tape = [];
  await append(tape, 'run.start', { config: { model: 'm' } });
  await append(tape, 'tool.call', { id: 'c1', name: 'read', arguments: '{}' });
  await append(tape, 'tool.result', { id: 'c1', content: '8.5', ms: 12 });
  await append(tape, 'run.end', { action: 'keep', detail: '' });
  return tape;
}

describe('tape', () => {
  test('each event points at the hash of the one before', async () => {
    const tape = await sample();
    expect(tape.map((e) => e.prev)).toEqual(['', tape[0]!.hash, tape[1]!.hash, tape[2]!.hash]);
    expect(await verify(tape)).toEqual({ ok: true });
  });
  test('time is the sum of the recorded latencies, so a replay has the same clock', async () => {
    const tape = await sample();
    expect(tape.map((e) => e.t)).toEqual([0, 0, 12, 12]);
  });
  test('editing one character of an old event is found at that event', async () => {
    const tape = await sample();
    (tape[2]!.data as { content: string }).content = '8.4';
    expect(await verify(tape)).toEqual({ ok: false, at: 2, reason: 'content' });
  });
  test('re-hashing the edited event moves the break to the next link', async () => {
    const tape = await sample();
    const forged: Tape = tape.slice(0, 2);
    await append(forged, 'tool.result', { id: 'c1', content: '8.4', ms: 12 });
    expect(await verify([...forged, tape[3]!])).toEqual({ ok: false, at: 3, reason: 'link' });
  });
  test('a removed event is found', async () => {
    const tape = await sample();
    tape.splice(1, 1);
    expect(await verify(tape)).toEqual({ ok: false, at: 1, reason: 'link' });
  });
  test('JSONL round trip keeps the head hash', async () => {
    const tape = await sample();
    const back = parseTape(serializeTape(tape));
    expect(head(back)).toBe(head(tape));
    expect(await verify(back)).toEqual({ ok: true });
  });
  test('a file that is not a tape says which line is wrong', () => {
    expect(() => parseTape('{"seq":0,"kind":"run.start","t":0,"data":{},"prev":"","hash":"x"}\nhello')).toThrow(/line 2/);
    expect(() => parseTape('{"seq":0,"kind":"nope","t":0,"data":{},"prev":"","hash":"x"}')).toThrow(/line 1/);
  });
});

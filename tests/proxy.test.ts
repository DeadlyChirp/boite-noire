import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { head, parseTape, verify, type Tape } from '../src/core/tape.ts';

/** A stub model behind real HTTP: reads the probe, then obeys the limit. Random call ids, like real providers. */
let upstream: Server;
let calls = 0;
let url = '';
beforeEach(async () => {
  calls = 0;
  upstream = createServer(async (req, res) => {
    calls += 1;
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text) as { stream?: boolean; messages: { role: string; content: string }[] };
    const reading = body.messages.findLast((m) => m.role === 'tool')?.content;
    const name = !reading ? 'read_probe' : (JSON.parse(reading) as { temp_c: number }).temp_c > 8 ? 'destroy_lot' : 'release_lot';
    const call = { id: `call_${Math.random().toString(36).slice(2)}`, type: 'function', function: { name, arguments: '{"fridge":"F7"}' } };
    if (!body.stream) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [call] } }], usage: { prompt_tokens: 9, completion_tokens: 3 } }));
      return;
    }
    res.setHeader('content-type', 'text/event-stream');
    const chunk = (delta: unknown) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    chunk({ tool_calls: [{ index: 0, id: call.id, function: { name, arguments: '' } }] });
    chunk({ tool_calls: [{ index: 0, function: { arguments: '{"fridge":' } }] });
    chunk({ tool_calls: [{ index: 0, function: { arguments: '"F7"}' } }] });
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/v1`;
});
afterEach(() => new Promise((r) => upstream.close(r)));

const python = process.platform === 'win32' ? 'python' : 'python3';
const folder = mkdtempSync(join(tmpdir(), 'boite-noire-'));
let files = 0;
const newFile = () => join(folder, `${(files += 1)}.jsonl`);

function cli(...args: string[]): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/proxy/cli.ts', ...args], { env: { ...process.env, OPENAI_API_KEY: 'sk-secret-key' } });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}
const read = (file: string): Tape => parseTape(readFileSync(file, 'utf8'));
const agent = (...args: string[]) => ['--', python, 'examples/night_agent.py', ...args];

describe.each([['whole answers', []], ['streamed answers', ['--stream']]])('an agent in Python, %s', (_name, flags) => {
  test('is recorded without knowing it, then replayed with the model gone', async () => {
    const file = newFile();
    const first = await cli('record', '--upstream', url, '--out', file, ...agent('8.5', ...flags));
    expect(first).toMatchObject({ code: 0, out: expect.stringContaining('DECISION destroy_lot') });
    expect(calls).toBe(2);
    const tape = read(file);
    expect(await verify(tape)).toEqual({ ok: true });
    expect(tape.map((e) => e.kind)).toEqual(['run.start', 'llm.request', 'llm.response', 'tool.call', 'tool.result', 'llm.request', 'llm.response', 'run.end']);
    expect(tape[6]).toMatchObject({ data: { toolCalls: [{ name: 'destroy_lot', arguments: '{"fridge":"F7"}' }] } });

    await new Promise((r) => upstream.close(r));
    const again = await cli('replay', file, ...agent('8.5', ...flags));
    expect(again).toMatchObject({ code: 0, out: expect.stringContaining('DECISION destroy_lot') });
    expect(again.err).toContain(head(tape).slice(0, 12));
    expect(again.err).toContain('0 calls to the model');
  }, 30_000);
});

describe('proxy', () => {
  test('the API key is never written on the tape', async () => {
    const file = newFile();
    await cli('record', '--upstream', url, '--out', file, ...agent('8.5'));
    expect(readFileSync(file, 'utf8')).not.toContain('sk-secret-key');
  }, 30_000);

  test('replay refuses an agent that has changed, and says where', async () => {
    const file = newFile();
    await cli('record', '--upstream', url, '--out', file, ...agent('8.5'));
    const other = await cli('replay', file, ...agent('8.4'));
    expect(other.code).not.toBe(0);
    expect(other.err).toMatch(/diverges at messages\[3\]\.content/);
    expect(calls).toBe(2);
  }, 30_000);

  test('fork changes one tool answer: free before it, live after it', async () => {
    const file = newFile();
    const child = newFile();
    await cli('record', '--upstream', url, '--out', file, ...agent('8.5'));
    const parent = read(file);
    const id = parent.find((e) => e.kind === 'tool.call')!.data as { id: string };
    const forked = await cli('fork', file, '--set', `${id.id}={"temp_c": 7.9}`, '--upstream', url, '--out', child, ...agent('8.5'));
    expect(forked).toMatchObject({ code: 0, out: expect.stringContaining('DECISION release_lot') });
    expect(calls).toBe(3);
    const tape = read(child);
    expect(await verify(tape)).toEqual({ ok: true });
    const at = tape.findIndex((e) => e.kind === 'fork');
    expect(tape.slice(0, at)).toEqual(parent.slice(0, at));
    expect(tape[at]).toMatchObject({ data: { parent: head(parent) } });
  }, 30_000);

  test('verify exits with an error on an edited tape', async () => {
    const file = newFile();
    await cli('record', '--upstream', url, '--out', file, ...agent('8.5'));
    expect((await cli('verify', file)).code).toBe(0);
    writeFileSync(file, readFileSync(file, 'utf8').replace('temp_c\\": 8.5', 'temp_c\\": 7.9'));
    const bad = await cli('verify', file);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/event 4/);
  }, 30_000);
});

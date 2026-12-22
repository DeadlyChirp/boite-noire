#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { head, parseTape, serializeTape, verify, type Tape } from '../core/tape.ts';
import { toOtlp } from '../otel/otlp.ts';
import { Session, type Raw, type Upstream } from './session.ts';

const HELP = `boite-noire: a flight recorder for any agent that speaks the OpenAI chat API

  boite-noire record [--out flight.jsonl] [--upstream URL] -- <command>
  boite-noire replay <tape> -- <command>            the model is not called
  boite-noire fork <tape> --set <tool_call_id>=<content> [--out fork.jsonl] [--upstream URL] -- <command>
  boite-noire verify <tape>
  boite-noire otlp <tape> [--content]               OpenTelemetry JSON on stdout

The command gets OPENAI_BASE_URL pointing at the recorder. The upstream is --upstream, or the
OPENAI_BASE_URL you already use, or https://api.openai.com/v1. API keys pass through and are never written.
`;

const say = (text: string) => process.stderr.write(`[boite-noire] ${text}\n`);

const argv = process.argv.slice(2);
const split = argv.indexOf('--');
const command = split < 0 ? [] : argv.slice(split + 1);
const { values, positionals } = parseArgs({
  args: split < 0 ? argv : argv.slice(0, split),
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    upstream: { type: 'string' },
    set: { type: 'string', multiple: true },
    content: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const [verb, file] = positionals;

const readTape = (): Tape => {
  if (!file) throw new Error(`${verb} needs a tape`);
  return parseTape(readFileSync(file, 'utf8'));
};

function upstreamAt(authorization: () => string | undefined): Upstream {
  const base = (values.upstream ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  return async (body) => {
    const key = authorization();
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key && { authorization: key }) },
      body,
    });
    return { status: response.status, type: response.headers.get('content-type') ?? 'application/json', body: await response.text() };
  };
}

/** Starts the proxy, runs the command against it, returns when the command ends. */
async function fly(session: Session, seen: { authorization?: string }): Promise<number> {
  await session.start();
  const server = createServer(async (request, response) => {
    seen.authorization = request.headers.authorization;
    let text = '';
    request.setEncoding('utf8');
    for await (const chunk of request) text += chunk;
    let raw: Raw;
    try {
      if (request.method !== 'POST' || !request.url?.endsWith('/chat/completions')) throw new Error(`only POST /chat/completions is recorded, got ${request.method} ${request.url}`);
      raw = await session.handle(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      say(message);
      raw = { status: 409, type: 'application/json', body: JSON.stringify({ error: { message, type: 'boite_noire' } }) };
    }
    response.writeHead(raw.status, { 'content-type': raw.type }).end(raw.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const [program, ...args] = command;
  if (!program) throw new Error('missing command after --');
  const code = await new Promise<number>((resolve, reject) => {
    const child = spawn(program, args, { stdio: 'inherit', env: { ...process.env, OPENAI_BASE_URL: base } });
    child.on('error', reject);
    child.on('close', (c) => resolve(c ?? 1));
  });
  server.close();
  server.closeAllConnections();
  await session.end(code);
  return code;
}

function keep(tape: Tape, fallback: string): void {
  const out = values.out ?? fallback;
  writeFileSync(out, serializeTape(tape));
  say(`${tape.length} events, fingerprint ${head(tape).slice(0, 12)}, written to ${out}`);
}

async function main(): Promise<number> {
  const seen: { authorization?: string } = {};
  const line = command.join(' ');
  switch (values.help ? 'help' : verb) {
    case 'record': {
      const session = new Session({ command: line, upstream: upstreamAt(() => seen.authorization) });
      const code = await fly(session, seen);
      keep(session.tape, 'flight.jsonl');
      return code;
    }
    case 'replay': {
      const parent = readTape();
      const session = new Session({ command: line, parent });
      const code = await fly(session, seen);
      const same = head(session.tape) === head(parent);
      say(`${same ? 'identical run' : 'different run'}, fingerprint ${head(session.tape).slice(0, 12)}, ${session.live.calls} calls to the model`);
      return same ? code : code || 1;
    }
    case 'fork': {
      const parent = readTape();
      const changes = new Map((values.set ?? []).map((s) => [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)] as const));
      if (!changes.size || changes.has('')) throw new Error('fork needs --set <tool_call_id>=<content>');
      const session = new Session({ command: line, parent, changes, upstream: upstreamAt(() => seen.authorization) });
      const code = await fly(session, seen);
      keep(session.tape, 'fork.jsonl');
      say(`${session.live.calls} live calls after the change`);
      if (session.missedChange) say('warning: that tool call id was never seen, nothing was changed');
      return code;
    }
    case 'verify': {
      const tape = readTape();
      const verdict = await verify(tape);
      say(verdict.ok ? `intact: ${tape.length} events, fingerprint ${head(tape).slice(0, 12)}` : `edited: event ${verdict.at} does not match its fingerprint (${verdict.reason})`);
      return verdict.ok ? 0 : 1;
    }
    case 'otlp': {
      process.stdout.write(`${JSON.stringify(await toOtlp(readTape(), { startedAt: Date.now(), content: values.content ?? false }), null, 2)}\n`);
      return 0;
    }
    default:
      process.stdout.write(HELP);
      return values.help || !verb ? 0 : 2;
  }
}

main().then((code) => { process.exitCode = code; }, (error: unknown) => {
  say(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

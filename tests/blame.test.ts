import { expect, test } from 'vitest';
import { blame } from '../src/core/blame.ts';
import { record } from '../src/core/recorder.ts';
import type { ModelRequest } from '../src/core/types.ts';
import { coldStoreAgent, CONFIGS, readingText, world } from '../src/scenario/coldstore.ts';

/** A stand-in model that only looks at the wall probe. A right blame must point at the wall and clear the box. */
const wallOnly = {
  async model(r: ModelRequest) {
    const seen = r.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content) as { probe: string; temp_c: number });
    const name = seen.length === 0 ? 'read_probe' : seen.length === 1 ? 'read_backup_probe' : seen[0]!.temp_c > 8 ? 'destroy_lot' : 'release_lot';
    return { content: '', toolCalls: [{ id: `call_${seen.length + 1}`, name, arguments: '{}' }], ms: 1 };
  },
};

test('names the step that decided, by re-running and not by reading the log', async () => {
  const parent = await record(coldStoreAgent, CONFIGS.original, world(8.5, 4.6, wallOnly));
  const [wallAt, boxAt] = parent.filter((e) => e.kind === 'tool.result').map((e) => e.seq);
  const live = () => world(8.5, 4.6, wallOnly);
  const variants = (at: number, probe: 'wall' | 'in-box') =>
    [4, 6, 8, 10].map((t) => ({ label: String(t), change: { type: 'tool-result' as const, at, content: readingText(probe, t) } }));

  const wall = await blame(coldStoreAgent, CONFIGS.original, parent, variants(wallAt!, 'wall'), live);
  expect(wall.changed).toMatchObject({ k: 3, n: 4 });
  expect(wall.endings).toEqual({ release_lot: 3, destroy_lot: 1 });

  const box = await blame(coldStoreAgent, CONFIGS.original, parent, variants(boxAt!, 'in-box'), live);
  expect(box.changed).toMatchObject({ k: 0, n: 4 });
  expect(box.changed.high).toBeGreaterThan(0.4);
});

test('a variant that changes the instructions runs with its own config from the first event', async () => {
  const parent = await record(coldStoreAgent, CONFIGS.original, world(8.5, 4.6, wallOnly));
  const result = await blame(coldStoreAgent, CONFIGS.original, parent, [{ label: 'fixed', change: { type: 'config', at: 0, label: 'fixed' }, config: CONFIGS.fixed }], () => world(8.5, 4.6, wallOnly));
  expect(result.runs[0]!.tape[1]).toMatchObject({ kind: 'run.start', data: { config: { system: CONFIGS.fixed.system } } });
});

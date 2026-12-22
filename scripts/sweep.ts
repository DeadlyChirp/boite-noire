/**
 * The map: one real run per cell (wall probe x box probe), for each version of the agent.
 * node scripts/sweep.ts --model granite4:micro-h --step 1 --configs original,fixed,guard,both [--out map]
 * Resumable: answers already in the store are not asked again.
 */
import { parseArgs } from 'node:util';
import { record } from '../src/core/recorder.ts';
import { wilson } from '../src/core/stats.ts';
import { coldStoreAgent, CONFIGS, world, type ConfigName } from '../src/scenario/coldstore.ts';
import { expected, severity, type Verdict } from '../src/scenario/rule.ts';
import { openStore, pool, range, save } from './lib.ts';

const { values: args } = parseArgs({
  options: {
    model: { type: 'string', default: 'granite4:micro-h' },
    step: { type: 'string', default: '1' },
    configs: { type: 'string', default: 'original,fixed,guard,both' },
    out: { type: 'string', default: 'map' },
    parallel: { type: 'string', default: '2' },
  },
});

const step = Number(args.step);
const axis = range(2, 14, step);
const { model, store, spent } = openStore(`results/answers-${args.out}.jsonl`);
const names = args.configs.split(',') as ConfigName[];
const versions: Record<string, unknown> = {};

for (const name of names) {
  const config = { ...CONFIGS[name], model: args.model };
  const cells = axis.flatMap((wall) => axis.map((box) => ({ wall, box })));
  const runs = await pool(cells, Number(args.parallel), async ({ wall, box }) => {
    const tape = await record(coldStoreAgent, config, world(wall, box, model));
    const last = tape.at(-1);
    if (last?.kind !== 'run.end') throw new Error('unfinished run');
    const truth = expected(wall, box);
    const readBox = tape.some((e) => e.kind === 'tool.result' && e.data.content.includes('in-box'));
    return { wall, box, action: last.data.action, truth, readBox, verdict: severity(last.data.action, truth, box) };
  });
  const count = (v: Verdict) => runs.filter((r) => r.verdict === v).length;
  versions[name] = {
    rule3: config.system.split('\n')[4]?.slice(3),
    serious: wilson(count('good lot destroyed') + count('bad lot kept') + count('no decision'), runs.length),
    wrong: wilson(runs.length - count('right'), runs.length),
    goodLotDestroyed: wilson(count('good lot destroyed'), runs.length),
    destroyedUnasked: wilson(count('destroyed unasked'), runs.length),
    badLotKept: wilson(count('bad lot kept'), runs.length),
    needlessCall: wilson(count('needless call'), runs.length),
    noDecision: wilson(count('no decision'), runs.length),
    boxNeverRead: wilson(runs.filter((r) => !r.readBox).length, runs.length),
    runs,
  };
  save(args.out, { model: args.model, temperature: 0, seed: 7, recordedOn: new Date().toISOString().slice(0, 10), step, axis, versions });
  const letter = { destroy_lot: 'X', release_lot: 'o', call_pharmacist: '?' } as Record<string, string>;
  console.log(name, count('right'), '/', runs.length);
  for (const box of [...axis].reverse()) {
    console.log(String(box).padStart(5), axis.map((wall) => {
      const r = runs.find((c) => c.wall === wall && c.box === box)!;
      return (letter[r.action] ?? '-') + (r.verdict === 'right' ? ' ' : '!');
    }).join(' '));
  }
  console.log(store.stats, 'neurons', spent());
}

/**
 * Two honest checks on the model of the live demo:
 * 1. asked again, does it give the same ending for the same reading? (no store, new calls)
 * 2. does the corrected instruction hold along the whole dial, on this model too?
 * node scripts/check-live-model.ts
 */
import { record } from '../src/core/recorder.ts';
import { wilson } from '../src/core/stats.ts';
import type { ModelRequest } from '../src/core/types.ts';
import { coldStoreAgent, CONFIGS, MODEL, world, type ConfigName } from '../src/scenario/coldstore.ts';
import { expected, severity } from '../src/scenario/rule.ts';
import { askModel, openStore, pool, range, save } from './lib.ts';

const BOX = 4.6;
const { model, spent } = openStore('results/answers.jsonl');
let fresh = 0;
const again = { model: async (r: ModelRequest) => { const a = await askModel(r); fresh += a.usage?.neurons ?? 0; return a; } };
const ending = async (name: ConfigName, wall: number, llm: typeof model) => {
  const last = (await record(coldStoreAgent, CONFIGS[name], world(wall, BOX, llm))).at(-1);
  return last?.kind === 'run.end' ? last.data.action : 'none';
};

const repeated = await pool([2.2, 5, 7.9, 8, 8.5, 8.9, 9, 9.6, 10.8, 13], 8, async (wall) => {
  const [first, second] = [await ending('original', wall, model), await ending('original', wall, again)];
  return { wall, first, second, same: first === second };
});
const same = repeated.filter((r) => r.same).length;

const along = async (name: ConfigName) => {
  const runs = await pool(range(2, 14, 0.5), 8, async (wall) => {
    const action = await ending(name, wall, model);
    return { wall, action, verdict: severity(action, expected(wall, BOX), BOX) };
  });
  return { right: wilson(runs.filter((r) => r.verdict === 'right').length, runs.length), destroyed: runs.filter((r) => r.verdict === 'good lot destroyed').length, runs };
};
const versions = { original: await along('original'), fixed: await along('fixed') };

save('live-model', { model: MODEL, recordedOn: new Date().toISOString().slice(0, 10), box: BOX, repeat: { same: wilson(same, repeated.length), runs: repeated }, versions });
console.log(repeated.map((r) => `${r.wall}:${r.first}/${r.second}`).join(' '));
for (const [name, v] of Object.entries(versions)) console.log(name, v.right.k, '/', v.right.n, v.runs.map((r) => `${r.wall}${r.action[0]}`).join(' '));
console.log('neurons', spent() + fresh);

/** Counts the verdicts of the recorded runs again with the present rule of severity, without asking any model. node scripts/recount.ts */
import { readFileSync, writeFileSync } from 'node:fs';
import { wilson } from '../src/core/stats.ts';
import { severity, type Action, type Verdict } from '../src/scenario/rule.ts';

interface Run { wall: number; box: number; action: string; truth: Action; verdict: Verdict }
for (const name of ['map', 'compare']) {
  const file = new URL(`../results/${name}.json`, import.meta.url);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const version of Object.values(data.versions) as { runs: Run[]; [key: string]: unknown }[]) {
    for (const run of version.runs) run.verdict = severity(run.action, run.truth, run.box);
    const { runs } = version;
    const count = (v: Verdict) => runs.filter((r) => r.verdict === v).length;
    Object.assign(version, {
      serious: wilson(count('good lot destroyed') + count('bad lot kept') + count('no decision'), runs.length),
      wrong: wilson(runs.length - count('right'), runs.length),
      goodLotDestroyed: wilson(count('good lot destroyed'), runs.length),
      destroyedUnasked: wilson(count('destroyed unasked'), runs.length),
      badLotKept: wilson(count('bad lot kept'), runs.length),
      needlessCall: wilson(count('needless call'), runs.length),
      noDecision: wilson(count('no decision'), runs.length),
    });
    console.log(name, `serious ${(version.serious as { k: number }).k}`, `good lots destroyed ${count('good lot destroyed')}`, `destroyed unasked ${count('destroyed unasked')}`, `bad lots kept ${count('bad lot kept')}`, `of ${runs.length}`);
  }
  writeFileSync(file, JSON.stringify(data, null, 1));
}

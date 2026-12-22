/**
 * Records the incident, then one real fork per value of the dial: same run, one reading changed, tail played by the model.
 * node scripts/record.ts
 */
import { fork } from '../src/core/fork.ts';
import { record } from '../src/core/recorder.ts';
import { head, serializeTape, type Tape } from '../src/core/tape.ts';
import { ALARM_TIME, coldStoreAgent, CONFIGS, MODEL, readingText, world } from '../src/scenario/coldstore.ts';
import { expected, severity } from '../src/scenario/rule.ts';
import { writeFileSync } from 'node:fs';
import { openStore, pool, range, save } from './lib.ts';

export const INCIDENT = { wall: 8.5, box: 4.6 };

const { model, store, spent } = openStore('results/answers.jsonl');
const incident = await record(coldStoreAgent, CONFIGS.original, world(INCIDENT.wall, INCIDENT.box, model));
writeFileSync('results/incident.jsonl', serializeTape(incident));

const at = incident.find((e) => e.kind === 'tool.result' && e.data.content.includes('"wall"'))?.seq;
if (at === undefined) throw new Error('the incident run never read the wall probe');

const end = (tape: Tape) => {
  const last = tape.at(-1);
  if (last?.kind !== 'run.end') throw new Error('unfinished run');
  return last.data;
};

const values = range(2, 14, 0.1);
const forks = await pool(values, 8, async (wall) => {
  const change = { type: 'tool-result', at, content: readingText('wall', wall) } as const;
  const tape = await fork(coldStoreAgent, CONFIGS.original, incident, change, world(wall, INCIDENT.box, model));
  const { action, detail } = end(tape);
  const readBox = tape.some((e) => e.kind === 'tool.result' && e.data.content.includes('in-box'));
  return { wall, action, detail, readBox, verdict: severity(action, expected(wall, INCIDENT.box), INCIDENT.box), hash: head(tape) };
});

save('dial', {
  model: MODEL, temperature: 0, seed: 7, recordedOn: new Date().toISOString().slice(0, 10), clock: ALARM_TIME,
  incident: { ...INCIDENT, at, ...end(incident), hash: head(incident) }, n: forks.length, forks,
});
const letter = { destroy_lot: 'X', release_lot: 'o', call_pharmacist: '?' } as Record<string, string>;
console.log(forks.map((f) => (f.wall % 1 === 0 ? ` ${f.wall}:` : '') + (letter[f.action] ?? '-')).join(''));
console.log(store.stats, 'neurons', spent());

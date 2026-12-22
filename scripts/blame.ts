/**
 * Which step decided the ending? Changes one step of the incident at a time and re-runs the rest.
 * node scripts/blame.ts   (needs results/incident.jsonl from record.ts)
 */
import { readFileSync } from 'node:fs';
import { blame, type Variant } from '../src/core/blame.ts';
import { parseTape } from '../src/core/tape.ts';
import { coldStoreAgent, CONFIGS, MODEL, readingText, world, type ColdStoreConfig } from '../src/scenario/coldstore.ts';
import { openStore, range, save } from './lib.ts';

const { model, spent } = openStore('results/answers.jsonl');
const incident = parseTape(readFileSync('results/incident.jsonl', 'utf8'));
const resultOf = (probe: string) => {
  const seq = incident.find((e) => e.kind === 'tool.result' && e.data.content.includes(`"${probe}"`))?.seq;
  if (seq === undefined) throw new Error(`${probe} was not read in this run`);
  return seq;
};
const wallAt = resultOf('wall');
const boxAt = resultOf('in-box');
const secondDecision = incident.filter((e) => e.kind === 'llm.response')[1]!.seq;

const readings = (at: number, probe: 'wall' | 'in-box', current: number): Variant<ColdStoreConfig>[] =>
  range(2, 14, 0.5).filter((t) => t !== current).map((t) => ({ label: t.toFixed(1), change: { type: 'tool-result', at, content: readingText(probe, t) } }));

/** The same alarm, worded six other ways. */
const ALARMS = [
  'ALARM fridge F7 (lot VX-2208, 1200 doses): temperature alarm.',
  'ALARM fridge F7: temperature out of range. Lot VX-2208, 1200 doses.',
  'Alert: fridge F7. Lot VX-2208 (1200 doses) may be affected.',
  'Fridge F7 alarm. Stored there: lot VX-2208, 1200 doses. Please check and close the incident.',
  'ALARM F7 / VX-2208 / 1200 doses',
  'Temperature alarm on fridge F7, which holds lot VX-2208 (1200 doses). Investigate.',
];
const configured = (label: string, config: ColdStoreConfig): Variant<ColdStoreConfig> => ({ label, change: { type: 'config', at: 0, label }, config });

const steps = {
  alarm: { at: 1, variants: ALARMS.map((alarm) => configured(alarm, { ...CONFIGS.original, alarm })) },
  wall: { at: wallAt, variants: readings(wallAt, 'wall', 8.5) },
  detour: { at: secondDecision, variants: [{ label: 'read_door_log', change: { type: 'model-call' as const, at: secondDecision, call: { id: 'call_2', name: 'read_door_log', arguments: '{"fridge":"F7"}' } } }] },
  box: { at: boxAt, variants: readings(boxAt, 'in-box', 4.6) },
  rule: { at: 0, variants: [configured('fixed', CONFIGS.fixed), configured('reworded', CONFIGS.reworded)] },
};

const out: Record<string, unknown> = {};
for (const [name, { at, variants }] of Object.entries(steps)) {
  const { changed, endings, runs } = await blame(coldStoreAgent, CONFIGS.original, incident, variants, () => world(8.5, 4.6, model));
  out[name] = { at, changed, endings, runs: runs.map(({ label, action }) => ({ label, action })) };
  console.log(name, `${changed.k}/${changed.n}`, endings, runs.map((r) => `${r.label.slice(0, 40)}=${r.action[0]}`).join(' '));
}
save('blame', { model: MODEL, temperature: 0, recordedOn: new Date().toISOString().slice(0, 10), steps: out });
console.log('neurons', spent());

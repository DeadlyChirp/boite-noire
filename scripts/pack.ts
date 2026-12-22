/**
 * Keeps only the recorded answers the page needs, so that the browser can run the agent again on its own.
 * node scripts/pack.ts   (after record.ts, blame.ts and sweep.ts)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fork } from '../src/core/fork.ts';
import { record } from '../src/core/recorder.ts';
import { Store, storeKey, throughStore } from '../src/core/store.ts';
import { parseTape } from '../src/core/tape.ts';
import type { ModelAnswer, ModelRequest } from '../src/core/types.ts';
import { coldStoreAgent, CONFIGS, readingText, world, type ConfigName } from '../src/scenario/coldstore.ts';

const load = (file: string) => new Store(readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as [string, ModelAnswer]));

function collector(store: Store) {
  const used = new Map<string, ModelAnswer>();
  const closed = throughStore(null, store);
  return {
    used,
    model: async (request: ModelRequest) => {
      const answer = await closed.model(request);
      used.set(await storeKey(request), answer);
      return answer;
    },
  };
}

function write(name: string, used: Map<string, ModelAnswer>) {
  mkdirSync('web/data', { recursive: true });
  const text = JSON.stringify([...used]);
  writeFileSync(`web/data/${name}.json`, text);
  console.log(`web/data/${name}.json`, used.size, 'answers', Math.round(text.length / 1024), 'KB');
}

interface Dial { incident: { at: number; box: number }; forks: { wall: number }[] }
const dial = JSON.parse(readFileSync('results/dial.json', 'utf8')) as Dial;
const incident = parseTape(readFileSync('results/incident.jsonl', 'utf8'));
const answers = collector(load('results/answers.jsonl'));
await record(coldStoreAgent, CONFIGS.original, world(8.5, dial.incident.box, answers));
for (const { wall } of dial.forks) {
  await fork(coldStoreAgent, CONFIGS.original, incident, { type: 'tool-result', at: dial.incident.at, content: readingText('wall', wall) }, world(wall, dial.incident.box, answers));
}
write('dial-answers', answers.used);

if (existsSync('results/map.json')) {
  interface GridMap { model: string; versions: Record<string, { runs: { wall: number; box: number }[] }> }
  const map = JSON.parse(readFileSync('results/map.json', 'utf8')) as GridMap;
  const cells = collector(load('results/answers-map.jsonl'));
  for (const [name, { runs }] of Object.entries(map.versions)) {
    for (const { wall, box } of runs) await record(coldStoreAgent, { ...CONFIGS[name as ConfigName], model: map.model }, world(wall, box, cells));
  }
  write('map-answers', cells.used);
}

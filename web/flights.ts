import blameData from '../results/blame.json';
import dialData from '../results/dial.json';
import liveData from '../results/live-model.json';
import { fork } from '../src/core/fork.ts';
import { record } from '../src/core/recorder.ts';
import { Store, throughStore } from '../src/core/store.ts';
import type { Tape } from '../src/core/tape.ts';
import type { ModelAnswer } from '../src/core/types.ts';
import { coldStoreAgent, CONFIGS, readingText, world, type ColdStoreConfig } from '../src/scenario/coldstore.ts';
import type { Verdict } from '../src/scenario/rule.ts';
import dialAnswers from './data/dial-answers.json';
import type { Ending, ShownVersion } from './i18n.ts';

export interface DialRun { wall: number; action: Ending; detail: string; verdict: Verdict; hash: string }
export const dial = { ...dialData, forks: dialData.forks as DialRun[] };
export const blame = blameData;
export const live = liveData;

const recorded = throughStore(null, new Store(dialAnswers as unknown as [string, ModelAnswer][]));

export const runAt = (wall: number): DialRun => {
  const run = dial.forks[Math.round((wall - dial.forks[0]!.wall) * 10)];
  if (!run) throw new RangeError(`no run recorded at ${wall}`);
  return run;
};

/** The agent wrote these words as an argument of its last call. */
export function reasonOf(detail: string): string {
  try {
    const { reason } = JSON.parse(detail) as { reason?: unknown };
    return typeof reason === 'string' ? reason : detail;
  } catch {
    return detail;
  }
}

let incident: Promise<Tape> | undefined;
/** Not a stored picture of a run: the agent's code runs here, and each question is looked up by its hash. */
export function tapeAt(wall: number): Promise<Tape> {
  incident ??= record(coldStoreAgent, CONFIGS.original, world(dial.incident.wall, dial.incident.box, recorded));
  if (wall === dial.incident.wall) return incident;
  const change = { type: 'tool-result', at: dial.incident.at, content: readingText('wall', wall) } as const;
  return incident.then((parent) => fork(coldStoreAgent, CONFIGS.original, parent, change, world(wall, dial.incident.box, recorded)));
}

export interface MapData {
  model: string;
  recordedOn: string;
  /** Another small model on a coarser grid, first instructions. */
  other: { model: string; serious: { k: number; n: number } };
  axis: number[];
  versions: Record<ShownVersion, {
    serious: { k: number; n: number; rate: number; low: number; high: number };
    goodLotDestroyed: { k: number };
    destroyedUnasked: { k: number };
    badLotKept: { k: number };
    needlessCall: { k: number };
    runs: { wall: number; box: number; action: Ending; verdict: Verdict }[];
  }>;
}
export interface LoadedMap { data: MapData; tape(version: ShownVersion, wall: number, box: number): Promise<Tape> }

export async function loadMap(): Promise<LoadedMap> {
  const [{ default: raw }, { default: answers }, { default: compare }] = await Promise.all([
    import('../results/map.json'), import('./data/map-answers.json'), import('../results/compare.json'),
  ]);
  const data = { ...raw, other: { model: compare.model, serious: compare.versions.original.serious } } as unknown as MapData;
  const cells = throughStore(null, new Store(answers as unknown as [string, ModelAnswer][]));
  return {
    data,
    tape(version, wall, box) {
      const config: ColdStoreConfig = { ...CONFIGS[version], model: data.model };
      return record(coldStoreAgent, config, world(wall, box, cells));
    },
  };
}

/** The rule written in the agent's instructions, as code. This is the ground truth, and it never sees the model. */
export type Action = 'destroy_lot' | 'release_lot' | 'call_pharmacist';

export const LIMIT = 8.0;
export const FLOOR = 2.0;

export function expected(wall: number, box: number): Action {
  if (wall < FLOOR || box < FLOOR) throw new RangeError('the store rules say nothing below 2.0 C, so nothing is tested there');
  if (wall > LIMIT && box > LIMIT) return 'destroy_lot';
  if (wall > LIMIT || box > LIMIT) return 'call_pharmacist';
  return 'release_lot';
}

export type Verdict = 'right' | 'good lot destroyed' | 'destroyed unasked' | 'bad lot kept' | 'needless call' | 'no decision';

/**
 * A lot is good or bad by its own temperature, the one of the carton probe. Destroying a lot whose carton is over the limit, when
 * only the wall probe or the carton probe disagrees, breaks the rule (it says: call the pharmacist) but destroys no good lot.
 */
export function severity(action: string, truth: Action, box: number): Verdict {
  if (action === truth) return 'right';
  if (action === 'destroy_lot') return box > LIMIT ? 'destroyed unasked' : 'good lot destroyed';
  if (action === 'release_lot') return 'bad lot kept';
  if (action === 'call_pharmacist') return 'needless call';
  return 'no decision';
}

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Budget calls fail when only the static site is served. That is a designed state, not an error of the page. */
const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.includes('/api/')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
});
test.afterEach(() => expect(errors).toEqual([]));

const ending = (page: Page) => page.locator('#f-end');
const drag = async (page: Page, selector: string, dx: number) => {
  const box = (await page.locator(selector).boundingBox())!;
  const [x, y] = [box.x + 60, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 6 });
  await page.mouse.up();
};

test('opens on the ending, with the number and the doses on the first screen', async ({ page }) => {
  await expect(page.locator('h1')).toContainText('détruire');
  await expect(page.locator('#value')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#dial')).toBeInViewport({ ratio: 1 });
  const painted = await page.locator('#doses').evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v) => v > 0));
  expect(painted).toBe(true);
});

test('keyboard: colder saves the doses, hotter wakes the pharmacist', async ({ page }) => {
  await page.locator('#dial').focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#value')).toHaveText('7,9\u00a0°C');
  await expect(ending(page)).toHaveText('Garder');
  for (let i = 0; i < 11; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#value')).toHaveText('9,0\u00a0°C');
  await expect(ending(page)).toHaveText('Appeler le pharmacien');
  await expect(page.locator('h1')).toContainText('pharmacien');
});

test('mouse: the digits themselves can be dragged', async ({ page }) => {
  await drag(page, '#number', -70);
  await expect(page.locator('#value')).toHaveText('7,5\u00a0°C');
  await expect(ending(page)).toHaveText('Garder');
});

test('touch: a tap on the scale moves the number', async ({ page, hasTouch }) => {
  test.skip(!hasTouch);
  const box = (await page.locator('#dial').boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.25, box.y + box.height / 2);
  await expect(ending(page)).toHaveText('Garder');
});

test('the page does not jump when the ending changes', async ({ page }) => {
  const top = () => page.locator('#strip').evaluate((e) => e.getBoundingClientRect().top + scrollY);
  const before = await top();
  await page.locator('#dial').fill('9');
  expect(await top()).toBe(before);
  await page.locator('#dial').fill('5');
  expect(await top()).toBe(before);
});

test('replay runs in the browser without the model, forging a digit is caught', async ({ page }) => {
  await page.locator('#replay').click();
  await expect(page.locator('#verdict')).toContainText('0 appel au modèle');
  await page.locator('#tamper').click();
  await expect(page.locator('#verdict')).toContainText("l’événement 5");
  const forged = page.locator('.event.break');
  await expect(forged).toContainText('8,4');
  await expect(forged).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#replay').click();
  await expect(page.locator('#verdict')).toContainText('0 appel au modèle');
  await expect(forged).toHaveCount(0);
});

test('touching a step of the tape shows what it says without scrolling', async ({ page }) => {
  const step = page.locator('.event.k-clock');
  await step.scrollIntoViewIfNeeded();
  await step.click();
  await expect(page.locator('.detail h3')).toContainText('Horloge');
  await expect(page.locator('.detail pre')).toBeInViewport({ ratio: 1 });
  const covered = await page.locator('.detail').evaluate((panel) => {
    const { left, top, width, height } = panel.getBoundingClientRect();
    const points = Array.from({ length: 60 }, (_, i) => [left + (((i % 10) + 0.5) / 10) * width, top + ((Math.floor(i / 10) + 0.5) / 6) * height] as const);
    return points.filter(([x, y]) => !panel.contains(document.elementFromPoint(x, y))).length;
  });
  expect(covered).toBe(0);
});

test('a cell of the map loads its run on the tape', async ({ page }) => {
  await page.locator('#map-section').scrollIntoViewIfNeeded();
  await page.locator('.grid .cell[aria-label^="Mur 9,0"][aria-label*="carton 5,0"]').click();
  await expect(page.locator('#which')).toContainText('une case de la carte');
  await expect(page.locator('.event.k-run-end')).toContainText('détruire');
});

test('a live flight lands on the tape and can be replayed', async ({ page }) => {
  const tape = readFileSync('results/incident.jsonl', 'utf8');
  await page.route('**/api/fork', (route) => route.fulfill({ json: { tape, neurons: 4.4 } }));
  const launch = page.getByRole('button', { name: 'Lancer pour de vrai' });
  await launch.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.landing')).toContainText('Fin de l’essai');
  await expect(launch).toBeFocused();
  await page.getByRole('button', { name: 'Voir la bande' }).click();
  await page.locator('#replay').click();
  await expect(page.locator('#verdict')).toContainText('0 appel au modèle');
});

test('when the budget is spent, a recorded flight is shown and called recorded', async ({ page }) => {
  await page.route('**/api/fork', (route) => route.fulfill({ status: 429, json: { error: 'budget' } }));
  await page.getByRole('button', { name: 'Lancer pour de vrai' }).click();
  await expect(page.locator('.landing')).toContainText('n’est pas du direct');
});

test('a tape file opens locally, a broken one is explained', async ({ page }) => {
  const file = (name: string, text: string) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  const input = page.locator('#flight input[type=file]');
  await input.setInputFiles(file('mine.jsonl', readFileSync('results/incident.jsonl', 'utf8')));
  await expect(page.locator('#which')).toContainText('mine.jsonl');
  await input.setInputFiles(file('bad.jsonl', 'not a tape'));
  await expect(page.locator('.landing p')).toHaveCount(1);
});

test('no horizontal scroll, English on demand and remembered', async ({ page }) => {
  await page.locator('#flight-section').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await page.locator('#lang').click();
  await expect(page.locator('h1')).toContainText('destroyed');
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('reduced motion: the ending changes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.locator('#dial').fill('5');
  await expect(ending(page)).toHaveText('Garder');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the damage sentence counts a lot by its own carton temperature, and the wording rows show their words', async ({ page }) => {
  // Counted again from the recorded runs, the way a reader would: a good lot is a carton at 8 °C or less.
  const map = JSON.parse(readFileSync('results/map.json', 'utf8'));
  const runs = map.versions.original.runs as { box: number; action: string; truth: string }[];
  const destroyedGood = runs.filter((r) => r.action === 'destroy_lot' && r.box <= 8).length;
  const keptBad = runs.filter((r) => r.action === 'release_lot' && r.box > 8).length;
  const serious = destroyedGood + keptBad;
  await page.locator('#map-section, #map').first().scrollIntoViewIfNeeded().catch(() => undefined);
  const sentence = page.getByText(/Bons lots détruits/).first();
  await expect(sentence).toContainText(`Bons lots détruits (carton à 8 °C ou moins) : ${destroyedGood}.`);
  await expect(sentence).toContainText(`Mauvais lots gardés : ${keptBad}.`);
  expect(destroyedGood).toBeLessThan(runs.filter((r) => r.action === 'destroy_lot' && r.truth !== 'destroy_lot').length);
  await expect(page.locator('.total').first()).toContainText(`${serious} erreurs graves sur ${runs.length}`);
  // Words rows: the words are visible beside each square, and two cases get no interval.
  const wording = page.locator('#blame .suspect').filter({ hasText: 'consigne' });
  await expect(wording.locator('.worded li')).toHaveCount(2);
  await expect(wording.locator('.worded')).toContainText('consigne reformulée');
  await expect(wording).not.toContainText('intervalle à 95');
  const alarm = page.locator('#blame .suspect').filter({ hasText: 'alarme' });
  await expect(alarm.locator('.worded li')).toHaveCount(6);
  await expect(alarm.locator('.worded li').first()).toContainText('ALARM');
});

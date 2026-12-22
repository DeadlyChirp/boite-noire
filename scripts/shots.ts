/** Screenshots for review: node scripts/shots.ts <folder> [url]. Not part of the product. */
import { chromium } from '@playwright/test';

const [folder = 'test-results', url = 'http://localhost:8811/'] = process.argv.slice(2);
const browser = await chromium.launch();
for (const [name, width, height] of [['d', 1280, 800], ['m', 375, 740]] as const) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: name === 'm' ? 2 : 1, hasTouch: name === 'm' });
  page.on('console', (m) => { if (m.type() === 'error') console.log(name, 'console:', m.text()); });
  page.on('pageerror', (e) => console.log(name, 'error:', e.message));
  await page.goto(url);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${folder}/${name}-1-open.png` });
  await page.waitForTimeout(1900);
  await page.locator('#dial').focus();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${folder}/${name}-2-call.png` });
  for (let i = 0; i < 30; i += 1) await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${folder}/${name}-3-keep.png` });
  for (const id of ['tape-section', 'blame-section', 'map-section', 'flight-section']) {
    await page.locator(`#${id}`).evaluate((e) => e.scrollIntoView());
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  for (const id of ['tape-section', 'blame-section', 'map-section', 'flight-section']) {
    await page.locator(`#${id}`).screenshot({ path: `${folder}/${name}-${id}.png` });
  }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(name, 'horizontal scroll', wide);
  await page.close();
}
await browser.close();

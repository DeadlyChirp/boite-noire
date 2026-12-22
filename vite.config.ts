import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { num, t } from './web/i18n.ts';

/** Writes the opening screen into the HTML at build time, so that it is readable before any script runs. */
function openingScreen(): Plugin {
  return {
    name: 'opening-screen',
    transformIndexHtml(html) {
      const { incident, clock } = JSON.parse(readFileSync(new URL('./results/dial.json', import.meta.url), 'utf8')) as { incident: { wall: number; box: number }; clock: string };
      const texts: Record<string, string> = {
        headline: t().headline.destroy_lot,
        cause: t().causeFirst,
        value: `${num(incident.wall)}\u00a0°C`,
        'f-alarm': clock.replace(':', '\u00a0h\u00a0'),
        'f-box': `${num(incident.box)}\u00a0°C`,
        'f-end': t().ending.destroy_lot,
        why: t().why.destroyedAbove,
      };
      return html
        .replace(/(<(\w+)[^>]*\bid="([\w-]+)"[^>]*>)(<\/\2>)/g, (all, open: string, _tag, id: string, close: string) => (texts[id] ? open + texts[id] + close : all))
        .replace(/(<(\w+)[^>]*\bdata-t="(\w+)"[^>]*>)(<\/\2>)/g, (all, open: string, _tag, key: string, close: string) => {
          const text = (t() as unknown as Record<string, unknown>)[key];
          return typeof text === 'string' ? open + text + close : all;
        });
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [openingScreen()],
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2023' },
  server: { port: 8811, strictPort: true, proxy: { '/api': 'http://localhost:8812' }, fs: { allow: ['..'] } },
  preview: { port: 8811, strictPort: true },
});

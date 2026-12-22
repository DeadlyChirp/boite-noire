import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:8811' },
  ...(process.env.BASE_URL ? {} : { webServer: { command: 'npx vite preview', url: 'http://localhost:8811', reuseExistingServer: true } }),
  projects: [
    { name: 'phone', use: { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
});

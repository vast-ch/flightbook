import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { API_URL } from './tests/seed-data.js';

// The app under test is a *built* bundle (default: a production `ng build`,
// whose API URL placeholder serve.mjs fills with the e2e API's URL).
// compare.sh points E2E_WWW at a build of the base ref to record baselines.
const www = path.resolve(process.env.E2E_WWW ?? '../dist/flightbook-instructor-app/browser');
const port = Number(process.env.E2E_PORT ?? 4400);
// E2E_VIDEO=1 records every test (out/results/<test>/video.webm, also in the
// HTML report), slowed down by E2E_SLOWMO ms per action (default 300) so the
// steps can be followed when watching it.
const video = !!process.env.E2E_VIDEO;
const slowMo = Number(process.env.E2E_SLOWMO ?? (video ? 300 : 0));
const viewport = { width: 1440, height: 900 };

export default defineConfig({
  testDir: './tests',
  outputDir: './out/results',
  snapshotPathTemplate: '__screenshots__/{projectName}/{arg}{ext}',
  fullyParallel: false,
  workers: 1, // tests share one seeded school
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'out/report', open: 'never' }]],
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.001,
      animations: 'disabled',
      caret: 'hide',
      stylePath: './screenshot.css',
    },
  },
  use: {
    baseURL: `http://localhost:${port}`,
    channel: 'chrome',
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    video: video ? { mode: 'on', size: viewport } : 'off',
    launchOptions: { slowMo },
  },
  projects: [{ name: 'desktop-chrome', use: { ...devices['Desktop Chrome'], viewport } }],
  webServer: {
    command: `node serve.mjs "${www}" ${port} ${API_URL}`,
    port,
    reuseExistingServer: false,
  },
});

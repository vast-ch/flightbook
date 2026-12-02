import { test as base, expect, type Locator, type Page, type PageAssertionsToHaveScreenshotOptions, type Route } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import { JWT_SECRET, PG_CONTAINER } from './seed-data.js';

const AUTH = new URL('../.auth/', import.meta.url);
const BLANK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

// Google Fonts (Sora, Material Icons, Material Symbols — src/index.html) are
// fetched once and then served from here, so icons render as icons, not as
// their ligature text, without each run depending on Google. Not committed;
// delete it to pick up new font versions.
const FONT_CACHE = new URL('../.cache/fonts/', import.meta.url);
const FONT_HOSTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const KEPT_HEADERS = ['content-type', 'access-control-allow-origin', 'timing-allow-origin'];

async function serveFont(route: Route) {
  const key = createHash('sha1').update(route.request().url()).digest('hex');
  const body = new URL(`${key}.body`, FONT_CACHE);
  const meta = new URL(`${key}.json`, FONT_CACHE);
  if (!fs.existsSync(body)) {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response }); // don't cache failures
    fs.mkdirSync(FONT_CACHE, { recursive: true });
    const headers = Object.fromEntries(Object.entries(response.headers()).filter(([k]) => KEPT_HEADERS.includes(k)));
    fs.writeFileSync(body, await response.body());
    fs.writeFileSync(meta, JSON.stringify({ url: route.request().url(), headers }));
  }
  const { headers } = JSON.parse(fs.readFileSync(meta, 'utf8'));
  await route.fulfill({ status: 200, headers, body: fs.readFileSync(body) });
}

export function token(): string {
  const f = new URL('token.txt', AUTH);
  if (!fs.existsSync(f)) throw new Error('No e2e token — run `npm run stack:up` first.');
  return fs.readFileSync(f, 'utf8').trim();
}

export const schoolId = (): number => Number(fs.readFileSync(new URL('school.txt', AUTH), 'utf8').trim());

/** Runs SQL against the e2e Postgres (test setup, assertions, cleanup). */
export const psql = (sql: string): string =>
  execFileSync('docker', ['exec', PG_CONTAINER, 'psql', '-U', 'fb', '-d', 'flightbook_test', '-tAqc', sql], { encoding: 'utf8' }).trim();

/**
 * A legacy JWT for any seeded user, e.g. a student calling the student API
 * (`Authorization: Bearer …`). Signed like seed.mjs signs the instructor's.
 */
export function tokenFor(email: string): string {
  const id = Number(psql(`select id from data.app_user where email = '${email}'`));
  if (!id) throw new Error(`no user ${email}`);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: id, email, iat: now, exp: now + 3600 })}`;
  return `${body}.${createHmac('sha256', JWT_SECRET).update(body).digest('base64url')}`;
}

/** True for the student-list request the appointments page fires on load. */
export const isStudentsRequest = (url: URL) => /\/instructor\/schools\/\d+\/students$/.test(url.pathname);

type Fixtures = {
  /** Set to false for screens that must be visited logged out. */
  loggedIn: boolean;
  /** Console errors and uncaught exceptions collected during the test. */
  consoleErrors: string[];
};

export const test = base.extend<Fixtures>({
  loggedIn: [true, { option: true }],

  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      // Requests the page fixture blocks on purpose.
      if (m.type() === 'error' && !m.text().includes('ERR_BLOCKED_BY_CLIENT')) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(`Uncaught: ${e.message}`));
    await use(errors);
  },

  page: async ({ page, loggedIn }, use) => {
    // Nothing else leaves the machine: external requests would make
    // screenshots slow, flaky and dependent on someone else's server. Images
    // get a transparent pixel, the rest fails. Fonts come from the cache.
    await page.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) =>
      FONT_HOSTS.test(route.request().url())
        ? serveFont(route)
        : route.request().resourceType() === 'image'
          ? route.fulfill({ contentType: 'image/png', body: BLANK_PNG })
          : route.abort('blockedbyclient'),
    );
    // Chrome follows macOS's scrollbar setting: with "automatic", scrollbars
    // (and the space `scrollbar-gutter: stable` keeps for them) are 15 px wide
    // while a mouse is connected and take no space without one, which shifts
    // every scrolling table and list. Chrome's --hide-scrollbars hides them
    // but still keeps the gutter; this removes both.
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.textContent = '* { scrollbar-width: none !important; }';
      // Init scripts can run before the document has an <html> element.
      if (document.documentElement) document.documentElement.appendChild(style);
      else
        new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          document.documentElement.appendChild(style);
          observer.disconnect();
        }).observe(document, { childList: true });
    });
    await page.addInitScript(
      ([t, loggedIn]) => {
        localStorage.setItem('language', 'de');
        if (loggedIn) localStorage.setItem('access_token', t as string);
      },
      [token(), loggedIn] as const,
    );
    await use(page);
  },
});

/** Navigates and waits until the app has rendered and stopped fetching. */
export async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'load' });
  await settle(page);
}

export async function settle(page: Page) {
  // Capped: anything that matters is asserted on afterwards anyway.
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  // Material icons and fonts land a beat after networkidle.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
}

/**
 * A use-case step reached its screen: compare it with its baseline
 * (`<name>.png`). With E2E_VIDEO the screen also stays up for a moment, so the
 * video shows it: slowMo only slows actions, and a step without one would
 * flash by. `options` go to toHaveScreenshot (e.g. `clip`).
 */
export async function expectScreen(page: Page, name: string, options: PageAssertionsToHaveScreenshotOptions = {}) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(`${name}.png`, options);
  if (process.env.E2E_VIDEO) await page.waitForTimeout(1200);
}

/**
 * Clicks `trigger`, which opens a generated PDF (pdfmake) in a new tab, and
 * compares it with `<name>.png`. Chrome's viewer title bar shows the random
 * blob id, so only the page area is compared.
 */
export async function expectPdf(page: Page, trigger: Locator, name: string) {
  const pdfTab = page.context().waitForEvent('page');
  await trigger.click();
  const pdf = await pdfTab;
  await expect.poll(() => pdf.url()).toMatch(/^blob:/);
  await pdf.waitForLoadState();
  const clip = { x: 300, y: 56, width: 1140, height: 844 };
  // The viewer shows an empty grey area until the page is drawn, and that is
  // "stable" too: wait for content (an empty area compresses to ~5 KB of PNG,
  // a drawn page is well above 20 KB).
  await expect.poll(async () => (await pdf.screenshot({ clip })).length, { message: 'PDF page drawn', timeout: 15_000 }).toBeGreaterThan(20_000);
  await expectScreen(pdf, name, { clip });
  await pdf.close();
}

/** The "saved" snackbar shows `text`, then goes away (before the next screenshot). */
export async function expectSnackbar(page: Page, text: string) {
  const snackbar = page.locator('.mat-mdc-snack-bar-container');
  await expect(snackbar).toContainText(text);
  await expect(snackbar).toBeHidden({ timeout: 10_000 });
}

export async function waitForAppointments(page: Page) {
  await expect(page.getByRole('button', { name: 'Termin bearbeiten' }).first()).toBeVisible({ timeout: 15_000 });
}

export { expect };

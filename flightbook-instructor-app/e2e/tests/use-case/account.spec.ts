// Use case: someone without a school registers one, then manages the account.
//
// A pilot with a Flightbook login (SEED.existingPilot, in the fake Keycloak)
// but no school:
// - the login page: switching the language, showing the password, a wrong
//   password;
// - logging in: no school, so the "no school" page;
// - registering a school from there (logging in again inside the stepper,
//   in French and back, a step back and forth);
// - logging in: the new school's pages;
// - changing the password (cancelled once, a wrong old one first), logging out, the old
//   password no longer works, the new one does;
// - "password forgotten": the request is sent and the password is replaced.
//
// The school is removed and the password put back after the test, in the
// database and the fake Keycloak.
import type { Page } from '@playwright/test';
import { expect, expectScreen, expectSnackbar, open, psql, test } from '../fixtures';
import { KEYCLOAK_URL, SEED } from '../seed-data.js';

test.use({ loggedIn: false });

const PILOT = SEED.existingPilot;
const NEW_PASSWORD = 'Neues-Passwort-456';
const SCHOOL = {
  name: 'Gleitschirmschule Seeblick', address1: 'Seeweg 3', plz: '6375', city: 'Beckenried',
  phone: '+41 41 555 66 77', email: 'seeblick@local.test', language: 'Deutsch',
};

// --- data ----------------------------------------------------------------

const pilotId = `(select id from data.app_user where email = '${PILOT.email}')`;

async function cleanUp() {
  const school = `(select id from data.school where name = '${SCHOOL.name}')`;
  psql(`delete from data.team_member where school_id = ${school}`);
  psql(`delete from data.school where name = '${SCHOOL.name}'`);
  // The password as seeded, in the fake Keycloak.
  const keycloakId = psql(`select keycloak_id from data.app_user where email = '${PILOT.email}'`);
  const reset = await fetch(`${KEYCLOAK_URL}/admin/realms/flightbook/users/${keycloakId}/reset-password`, {
    method: 'PUT',
    headers: { Authorization: 'Bearer e2e', 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'password', value: PILOT.password, temporary: false }),
  });
  expect(reset.status, 'password put back').toBe(204);
}

test.beforeEach(cleanUp); // a run that was interrupted may have left changes behind
test.afterEach(cleanUp);

// --- screen --------------------------------------------------------------

const input = (page: Page, name: string) => page.locator(`input[formcontrolname="${name}"]`);
const loginError = (page: Page) => page.locator('.fb-login__error');
const dialog = (page: Page) => page.locator('mat-dialog-container');
// A wrong old password opens two snackbars at once (the interceptor's 403, then the dialog's own),
// the second replacing the first. Zoneless, the replaced one stays in the DOM, marked mat-exit,
// until the next render a few ms later: never seen, so not part of what the user is shown.
const snackbar = (page: Page) => page.locator('.mat-mdc-snack-bar-container:not([mat-exit])');

async function logIn(page: Page, password: string, button = 'Anmelden') {
  await input(page, 'email').fill(PILOT.email);
  await input(page, 'password').fill(password);
  await page.getByRole('button', { name: button }).click();
}

/** A snackbar that stays until closed. */
async function closeSnackbar(page: Page, text: string) {
  await expect(snackbar(page)).toContainText(text);
  await snackbar(page).getByRole('button', { name: 'Ok' }).click();
  await expect(snackbar(page)).toBeHidden();
}

async function accountMenu(page: Page, item: 'Passwort ändern' | 'Abmelden') {
  await page.getByRole('button', { name: 'Konto' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

// --- the use case --------------------------------------------------------

test('register a school, log in, change the password, log out, password forgotten', async ({ page, consoleErrors }) => {
  test.setTimeout(120_000);
  const shot = (n: string) => expectScreen(page, `account--${n}`);

  await test.step('login page: in French and back', async () => {
    await open(page, '/login');
    await expect(page.getByRole('heading', { name: 'Log In' })).toBeVisible();
    await page.getByRole('button', { name: 'Französisch' }).click();
    // The French texts are loaded first.
    await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
    await expect(page.getByText('Mot de passe oublié ?')).toBeVisible();
    await page.getByRole('button', { name: 'Allemand' }).click();
    await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
  });

  await test.step('the password: shown and hidden again', async () => {
    await input(page, 'password').fill('Falsch-123');
    await expect(input(page, 'password')).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Passwort anzeigen' }).click();
    await expect(input(page, 'password')).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Passwort verbergen' }).click();
    await expect(input(page, 'password')).toHaveAttribute('type', 'password');
    await page.mouse.move(0, 0);
  });

  await test.step('a wrong password', async () => {
    await logIn(page, 'Falsch-123');
    await expect(loginError(page)).toHaveText(/E-Mail-Adresse oder Passwort ist nicht korrekt!/);
    await expect(page).toHaveURL(/\/login$/);
    await shot('01-wrong-password');
  });

  await test.step('logged in, but no school', async () => {
    await logIn(page, PILOT.password);
    await expect(page).toHaveURL(/\/no-school$/);
    await expect(page.getByRole('heading', { name: 'Keine Flugschule gefunden' })).toBeVisible();
    // The page logs out: no school, no session.
    await expect.poll(() => page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
    await shot('02-no-school');
  });

  await test.step('register a school: log in again', async () => {
    await page.getByRole('link', { name: /Flugschule registrieren/ }).click();
    await expect(page).toHaveURL(/\/school\/register$/);
    await expect(page.getByRole('heading', { name: 'Flugschule registrieren' })).toBeVisible();
    await page.getByRole('button', { name: 'Französisch' }).click();
    await expect(page.getByRole('heading', { name: 'Créer une école' })).toBeVisible();
    await page.getByRole('button', { name: 'Allemand' }).click();
    await expect(page.getByRole('heading', { name: 'Flugschule registrieren' })).toBeVisible();
    await page.getByRole('button', { name: 'Ja, anmelden' }).click();
    await logIn(page, PILOT.password, 'Anmelden und weiter');
    await expect(input(page, 'name')).toBeVisible();
  });

  await test.step('register a school: a step back and forth', async () => {
    await input(page, 'name').fill(SCHOOL.name);
    await page.getByRole('button', { name: 'Zurück' }).click();
    await expect(input(page, 'name')).toBeHidden();
    await expect(page.locator('.fb-steps__button[aria-current="step"]')).toContainText('Konto');
    // Logged in already: the step tells so and goes on.
    await page.getByRole('button', { name: 'Ja, anmelden' }).click();
    await logIn(page, PILOT.password, 'Anmelden und weiter');
    await expect(input(page, 'name')).toBeVisible();
    await expect(page.locator('.fb-steps__button[aria-current="step"]')).toContainText('Schule');
    // Back to the first step from the step list as well.
    await page.locator('.fb-steps__button', { hasText: 'Konto' }).click();
    await expect(input(page, 'name')).toBeHidden();
    await page.getByRole('button', { name: 'Ja, anmelden' }).click();
    await logIn(page, PILOT.password, 'Anmelden und weiter');
    await expect(input(page, 'name')).toBeVisible();
  });

  await test.step('register a school: its details', async () => {
    for (const field of ['name', 'address1', 'plz', 'city', 'phone', 'email'] as const) await input(page, field).fill(SCHOOL[field]);
    await page.getByRole('combobox', { name: 'Kommunikationssprache' }).click();
    await page.getByRole('option', { name: SCHOOL.language }).click();
    await shot('03-school-form');
    const created = page.waitForResponse((r) => r.request().method() === 'POST' && /\/schools$/.test(new URL(r.url()).pathname));
    await page.getByRole('button', { name: 'Flugschule registrieren' }).click();
    expect((await created).status()).toBe(201);
    await expect(page.getByRole('heading', { name: `Die Flugschule ${SCHOOL.name} wurde erstellt` })).toBeVisible();
    expect(psql(`select s.city || '|' || s.language || '|' || t.admin from data.school s join data.team_member t on t.school_id = s.id
                 where s.name = '${SCHOOL.name}' and t.user_id = ${pilotId}`)).toBe(`${SCHOOL.city}|de|true`);
    await shot('04-school-registered');
  });

  await test.step("log in: the new school's pages", async () => {
    await open(page, '/login');
    await logIn(page, PILOT.password);
    await expect(page).toHaveURL(/\/students$/);
    await expect(page.locator('.fb-toolbar__school--static')).toHaveText(new RegExp(SCHOOL.name));
    await expect(page.getByRole('tab', { name: /Aktiv/ })).toContainText('0');
    await expect(page.getByRole('button', { name: 'Konto' })).toHaveText('EE');
    await shot('05-new-school');
  });

  await test.step('change the password: cancelled', async () => {
    await accountMenu(page, 'Passwort ändern');
    await dialog(page).locator('input[formcontrolname="oldPassword"]').fill(PILOT.password);
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  await test.step('change the password: the old one is checked', async () => {
    await accountMenu(page, 'Passwort ändern');
    await expect(dialog(page).getByRole('heading', { name: 'Passwort ändern' })).toBeVisible();
    await dialog(page).locator('input[formcontrolname="oldPassword"]').fill('Falsch-123');
    await dialog(page).locator('input[formcontrolname="newPassword"]').fill(NEW_PASSWORD);
    await dialog(page).locator('input[formcontrolname="confirmPassword"]').fill(`${NEW_PASSWORD}x`);
    await dialog(page).locator('input[formcontrolname="confirmPassword"]').blur(); // shown once the field is left
    await expect(dialog(page).getByText('Die Passwörter stimmen nicht überein')).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: 'Speichern' })).toBeDisabled();
    await dialog(page).locator('input[formcontrolname="confirmPassword"]').fill(NEW_PASSWORD);
    await expect(dialog(page).getByRole('button', { name: 'Speichern' })).toBeEnabled();
    await shot('06-password-dialog');
    await dialog(page).getByRole('button', { name: 'Speichern' }).click();
    await closeSnackbar(page, 'Das alte Passwort ist nicht korrekt');
    await expect(dialog(page)).toBeVisible(); // to try again
  });

  await test.step('change the password', async () => {
    await dialog(page).locator('input[formcontrolname="oldPassword"]').fill(PILOT.password);
    await dialog(page).getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog(page)).toBeHidden();
    await closeSnackbar(page, 'Passwort wurde erfolgreich geändert');
  });

  await test.step('log out', async () => {
    await accountMenu(page, 'Abmelden');
    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  });

  await test.step('the old password no longer works, the new one does', async () => {
    await logIn(page, PILOT.password);
    await expect(loginError(page)).toBeVisible();
    await input(page, 'password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Anmelden' }).click();
    await expect(page).toHaveURL(/\/students$/);
    await accountMenu(page, 'Abmelden');
    await expect(page).toHaveURL(/\/login$/);
  });

  await test.step('password forgotten: a new one is set and sent', async () => {
    await page.getByRole('button', { name: 'Passwort vergessen?' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Passwort vergessen?' })).toBeVisible();
    await dialog(page).locator('input[formcontrolname="email"]').fill(PILOT.email);
    await shot('07-password-forgotten');
    const sent = page.waitForResponse((r) => /\/auth\/reset-password\//.test(r.url()));
    await dialog(page).getByRole('button', { name: 'Senden' }).click();
    expect((await sent).ok()).toBe(true);
    await expect(dialog(page)).toBeHidden();
    await expectSnackbar(page, 'Die Anfrage wurde gesendet');
    // The e-mail with the new password isn't sent here; the old one is gone.
    await logIn(page, NEW_PASSWORD);
    await expect(loginError(page)).toBeVisible();
  });
  // Only the browser's log of the refusals asked for: three wrong logins, one
  // wrong old password.
  const refused = (status: string) => `Failed to load resource: the server responded with a status of ${status}`;
  expect(consoleErrors).toEqual([refused('401 (Unauthorized)'), refused('403 (Forbidden)'), refused('401 (Unauthorized)'), refused('401 (Unauthorized)')]);
});

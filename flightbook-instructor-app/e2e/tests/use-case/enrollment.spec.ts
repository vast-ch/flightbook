// Use case: someone follows an invitation link (/enrollments/:token) from a
// flight school and goes through every step: account (log in or create one),
// payment (students and tandem pilots), share / accept, confirmation.
//
// The invitation is created the way the instructor app creates it (the API's
// enrollment endpoints, as the school's admin); the e-mail with the link is
// blocked in the e2e API, so the test reads the token from the database.
// Log in and account creation run through the real API against
// stack/fake-keycloak.mjs.
//
// Every screen a flow reaches is compared with a screenshot baseline
// (__screenshots__/…/enrollment--<flow>--<n>-<step>.png), taken when the step
// is reached, before anything is typed or clicked. compare.sh records the
// baselines from the base ref.
//
// Run with E2E_VIDEO=1 (npm run use-cases:video) to watch each flow.
import type { Page } from '@playwright/test';
import { expect, psql, schoolId, test, token } from '../fixtures';
import { API_URL, KEYCLOAK_URL, SEED } from '../seed-data.js';

const SCHOOL = SEED.school.name;
const PILOT = SEED.existingPilot;
// Accounts the flows create. Fixed (they are on the screenshots), so each test
// removes its account again — in the database and in the fake Keycloak.
const NEW_STUDENT = 'new.student@local.test';
const NEW_TEAM_MEMBER = 'new.instructor@local.test';
const newAccounts = [NEW_STUDENT, NEW_TEAM_MEMBER];

type Role = 'students' | 'team-members' | 'tandem-pilots';

test.use({ loggedIn: false }); // whoever follows the link is not logged in yet

/** Invites `email` the way the instructor app does and returns the link's token. */
async function invite(role: Role, email: string): Promise<string> {
  const path = role === 'tandem-pilots' ? `/schools/${schoolId()}/${role}/enrollment` : `/instructor/schools/${schoolId()}/${role}/enrollment`;
  const r = await fetch(API_URL + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'content-type': 'application/json', origin: 'http://localhost:4400' },
    body: JSON.stringify({ email }),
  });
  expect(r.status, `POST ${path}`).toBe(204);
  let t = '';
  await expect.poll(() => (t = psql(`select token from data.enrollment where email = '${email}' order by id desc limit 1`))).not.toBe('');
  return t;
}

/** Whether `email` now has the role at the seeded school. */
const hasRole = (table: 'student' | 'team_member' | 'tandem_pilot', email: string) =>
  psql(`select count(*) from data.${table} r join data.app_user u on u.id = r.user_id
        where u.email = '${email}' and r.school_id = ${schoolId()}`) === '1';

async function removeFromKeycloak(email: string) {
  const admin = { Authorization: 'Bearer cleanup' };
  const users: { id: string }[] = await (await fetch(`${KEYCLOAK_URL}/admin/realms/flightbook/users?email=${encodeURIComponent(email)}`, { headers: admin })).json();
  for (const { id } of users) await fetch(`${KEYCLOAK_URL}/admin/realms/flightbook/users/${id}`, { method: 'DELETE', headers: admin });
}

const cleanUp = async () => {
  // Back to the seeded state: the existing pilot has no role at the school
  // again, the accounts the flows create are gone, and so are the invitations.
  for (const email of newAccounts) await removeFromKeycloak(email);
  const emails = [PILOT.email, ...newAccounts].map((e) => `'${e}'`).join(',');
  const users = `select id from data.app_user where email in (${emails})`;
  for (const table of ['student', 'team_member', 'tandem_pilot', 'control_sheet']) {
    psql(`delete from data.${table} where user_id in (${users})`);
  }
  psql(`delete from data.enrollment where email in (${emails})`);
  psql(`delete from data.app_user where email in (${emails}) and email <> '${PILOT.email}'`);
};
// Before as well: a run that was interrupted may have left them behind.
test.beforeEach(cleanUp);
test.afterEach(cleanUp);

const card = (page: Page) => page.locator('.fb-enroll__card');
const stepLabels = (page: Page) => page.locator('.fb-steps__label');
const currentStep = (page: Page) => page.locator('.fb-steps__label--current');
const field = (page: Page, name: string) => page.locator(`input[formcontrolname="${name}"]`);

/**
 * A step's screen is reached: compare it with its baseline. With E2E_VIDEO it
 * also stays up for a moment, so the video shows it: slowMo only slows
 * actions, and a step without one (the payment screen before the Stripe
 * redirect, the confirmation) would flash by.
 */
async function screen(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(`enrollment--${name}.png`);
  if (process.env.E2E_VIDEO) await page.waitForTimeout(1200);
}

/**
 * Payment status: the API asks Stripe for the user's subscription, which would
 * leave the machine (with a dummy key). Answer what the API answers for a
 * pilot who is not exempted and has no subscription.
 */
async function notPaidYet(page: Page) {
  await page.route((url) => url.pathname === '/payments/status', (route) =>
    route.fulfill({ json: { active: false, state: 'NONE' } }),
  );
}

async function openInvitation(page: Page, enrollmentToken: string, role: string, steps: string[]) {
  await page.goto(`/enrollments/${enrollmentToken}`);
  await expect(card(page).getByRole('heading', { name: `${SCHOOL} lädt dich ein` })).toBeVisible();
  await expect(card(page).getByText(`Einschreibung · ${role}`)).toBeVisible();
  await expect(stepLabels(page)).toHaveText(steps);
}

async function logIn(page: Page, flow: string, email: string) {
  await expect(page.getByText('Für diese E-Mail existiert bereits ein Flightbook-Konto')).toBeVisible();
  await expect(field(page, 'email')).toHaveValue(email);
  await expect(field(page, 'email')).toBeDisabled();
  await screen(page, `${flow}--1-login`);
  await field(page, 'password').fill(PILOT.password);
  await page.getByRole('button', { name: 'Anmelden und weiter' }).click();
}

async function createAccount(page: Page, flow: string, email: string, firstname: string, lastname: string) {
  await expect(page.getByText('Erstelle dein Flightbook-Konto, um die Einladung anzunehmen.')).toBeVisible();
  await expect(field(page, 'email')).toHaveValue(email);
  await expect(field(page, 'email')).toBeDisabled();
  await screen(page, `${flow}--1-create-account`);
  await field(page, 'firstname').fill(firstname);
  await field(page, 'lastname').fill(lastname);
  await field(page, 'password').fill('New-Secret-123');
  await page.getByRole('button', { name: 'Konto erstellen und weiter' }).click();
}

/** Back from Stripe: Stripe sends the pilot to /enrollments/:token/success after paying. */
async function payWithStripe(page: Page, flow: string, enrollmentToken: string) {
  await expect(currentStep(page)).toHaveText('Zahlung');
  await expect(card(page).locator('.fb-price__main')).toHaveText('CHF 12.–');
  await expect(page.getByRole('button', { name: 'Bezahlen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Überspringen' })).toHaveCount(0); // not optional for students
  await screen(page, `${flow}--2-payment`);
  await page.goto(`/enrollments/${enrollmentToken}/success`);
}

async function accept(page: Page, shot: string, title: string, text: string) {
  await expect(currentStep(page)).toHaveText('Akzeptieren');
  await expect(card(page).getByRole('heading', { name: title })).toBeVisible();
  await expect(card(page).getByText(text)).toBeVisible();
  await expect(card(page).getByText('Bist du damit einverstanden?')).toBeVisible();
  await screen(page, shot);
  await page.getByRole('button', { name: 'Akzeptieren' }).click();
}

async function expectConfirmation(page: Page, shot: string, title: string) {
  await expect(currentStep(page)).toHaveText('Bestätigung');
  await expect(card(page).getByRole('heading', { name: title })).toBeVisible();
  await expect(card(page).getByRole('link', { name: /Log In/ })).toBeVisible();
  // Accepting logs out again: the account was only needed for the invitation.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  await screen(page, shot);
}

test.describe('student enrollment', () => {
  const steps = (account: string) => [account, 'Zahlung', 'Akzeptieren', 'Bestätigung'];

  test('with an existing Flightbook account: log in, pay, share, confirmation', async ({ page, consoleErrors }) => {
    const enrollmentToken = await invite('students', PILOT.email);
    await notPaidYet(page);

    await test.step('open the invitation', () => openInvitation(page, enrollmentToken, 'Schüler*in', steps('Log In')));
    await test.step('log in', () => logIn(page, 'student-existing', PILOT.email));
    await test.step('pay (back from Stripe)', () => payWithStripe(page, 'student-existing', enrollmentToken));
    await test.step('share the flightbook', () =>
      accept(page, 'student-existing--3-share', 'Flugbuch teilen', 'möchte Zugriff auf dein Flugbuch haben.'));
    await test.step('confirmation', () =>
      expectConfirmation(page, 'student-existing--4-confirmation', `${SCHOOL} hat nun Einsicht in dein Flugbuch`));

    expect(hasRole('student', PILOT.email), 'is a student of the school').toBe(true);
    expect(psql(`select count(*) from data.control_sheet c join data.app_user u on u.id = c.user_id where u.email = '${PILOT.email}'`),
      'got a control sheet').toBe('1');
    expect(consoleErrors).toEqual([]);
  });

  test('without a Flightbook account: create one, pay, share, confirmation', async ({ page, consoleErrors }) => {
    const email = NEW_STUDENT;
    const enrollmentToken = await invite('students', email);
    await notPaidYet(page);

    await test.step('open the invitation', () => openInvitation(page, enrollmentToken, 'Schüler*in', steps('Account erstellen')));
    await test.step('create an account', () => createAccount(page, 'student-new', email, 'Nora', 'Newcomer'));
    await test.step('pay (back from Stripe)', () => payWithStripe(page, 'student-new', enrollmentToken));
    await test.step('share the flightbook', () =>
      accept(page, 'student-new--3-share', 'Flugbuch teilen', 'möchte Zugriff auf dein Flugbuch haben.'));
    await test.step('confirmation', () =>
      expectConfirmation(page, 'student-new--4-confirmation', `${SCHOOL} hat nun Einsicht in dein Flugbuch`));

    expect(psql(`select firstname || ' ' || lastname || ' ' || (keycloak_id is not null) from data.app_user where email = '${email}'`),
      'account created, linked to Keycloak').toBe('Nora Newcomer true');
    expect(hasRole('student', email), 'is a student of the school').toBe(true);
    expect(consoleErrors).toEqual([]);
  });
});

test('team member enrollment: create an account, accept, confirmation — no payment step', async ({ page, consoleErrors }) => {
  const email = NEW_TEAM_MEMBER;
  const enrollmentToken = await invite('team-members', email);

  await test.step('open the invitation', () =>
    openInvitation(page, enrollmentToken, 'Team', ['Account erstellen', 'Akzeptieren', 'Bestätigung']));
  await test.step('create an account', () => createAccount(page, 'team-member', email, 'Toni', 'Teamer'));
  await test.step('join the team', () => accept(page, 'team-member--2-join', 'Team', 'möchte dich ins Team aufnehmen.'));
  await test.step('confirmation', () => expectConfirmation(page, 'team-member--3-confirmation', `Du bist nun im Team von ${SCHOOL}.`));

  expect(hasRole('team_member', email), 'is a team member of the school').toBe(true);
  expect(psql(`select admin from data.team_member t join data.app_user u on u.id = t.user_id where u.email = '${email}'`),
    'not an admin').toBe('f');
  expect(consoleErrors).toEqual([]);
});

test('tandem pilot enrollment: log in, skip the optional payment, share, confirmation', async ({ page, consoleErrors }) => {
  const enrollmentToken = await invite('tandem-pilots', PILOT.email);
  await notPaidYet(page);

  await test.step('open the invitation', () =>
    openInvitation(page, enrollmentToken, 'Tandempilot*in', ['Log In', 'Zahlung', 'Akzeptieren', 'Bestätigung']));
  await test.step('log in', () => logIn(page, 'tandem-pilot', PILOT.email));
  await test.step('skip the optional payment', async () => {
    await expect(currentStep(page)).toHaveText('Zahlung');
    await expect(card(page).locator('.fb-price__main')).toHaveText('25 Flüge');
    await expect(page.getByRole('button', { name: 'Bezahlen' })).toBeVisible();
    await screen(page, 'tandem-pilot--2-payment');
    await page.getByRole('button', { name: 'Überspringen' }).click();
  });
  await test.step('share the tandem flights', () =>
    accept(page, 'tandem-pilot--3-share', 'Flugbuch teilen', 'möchte Zugriff auf deine Tandemflüge haben welche mit der Flugschule verknüpft sind.'));
  await test.step('confirmation', () =>
    expectConfirmation(page, 'tandem-pilot--4-confirmation', `${SCHOOL} hat nun Einsicht in deine Tandemflüge`));

  expect(hasRole('tandem_pilot', PILOT.email), 'is a tandem pilot of the school').toBe(true);
  expect(consoleErrors).toEqual([]);
});

test('invalid token: the invitation is refused, no steps are shown', async ({ page, consoleErrors }) => {
  await page.goto('/enrollments/not-a-valid-token');

  await expect(page.getByRole('heading', { name: 'Einladung ungültig' })).toBeVisible();
  await expect(page.getByText('Dieses Token gibt es nicht oder ist ungültig.')).toBeVisible();
  await expect(page.locator('.fb-steps')).toHaveCount(0);
  await expect(page.locator('input')).toHaveCount(0);
  await screen(page, 'invalid-token');
  expect(consoleErrors).toEqual([]);
});

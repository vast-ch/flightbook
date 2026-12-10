// Use case: an instructor configures the school.
//
// - settings: comments on subscription, the start page (and where "/" leads
//   then), the Google calendar (the API would ask Google, so its answers are
//   given in the browser: connected, two calendars, choosing one,
//   disconnecting).
// - team: the members, four per page, inviting one, removing one (after
//   cancelling once), who can't be removed and why, an invitation cancelled.
// - appointment types: adding, renaming, the colour, archiving, an edit
//   cancelled.
// - tandem fields: editing a field, disabling one, reordering them by drag,
//   a new choice field with options added and removed, cancelled.
// - switching schools (as the co-instructor, who also owns a second school):
//   every card, the menu and the students page follow the chosen school.
//
// Every step waits for the request it causes and then checks the screen
// without touching the page again, so a screen that only updates on the next
// click fails here. Every step's screen is compared with a screenshot
// baseline (configuration--<scenario>--<n>-<step>.png).
import type { Locator, Page, Route } from '@playwright/test';
import { expect, expectScreen, expectSnackbar, open, psql, schoolId, test, tokenFor } from '../fixtures';
import { SEED } from '../seed-data.js';

const SCHOOL = SEED.school.name;
const SECOND = SEED.secondSchool;
const name = (u: { firstname: string; lastname: string }) => `${u.firstname} ${u.lastname}`;

// Three more members, so the team needs a second page (four per page).
const MEMBERS = [
  { email: 'fabian.flug@local.test', firstname: 'Fabian', lastname: 'Flug' },
  { email: 'gina.gleit@local.test', firstname: 'Gina', lastname: 'Gleit' },
  { email: 'hans.hang@local.test', firstname: 'Hans', lastname: 'Hang' },
];
const REMOVED = MEMBERS[1];
const INVITED = 'invited.member@local.test';

const TYPE = { name: 'Thermikkurs', renamed: 'Thermikkurs Fortgeschrittene', color: '#e53935' };

// Tandem fields as the configuration stores them (keys are random UUIDs in
// the app; fixed here).
const FIELDS = [
  { key: 'e2e-weight', label: 'Gewicht Passagier (kg)', type: 'number', required: true, disabled: false },
  { key: 'e2e-ticket', label: 'Ticketnummer', type: 'text', required: false, disabled: false },
  { key: 'e2e-voucher', label: 'Gutschein', type: 'boolean', required: false, disabled: false },
];
const TICKET_RENAMED = 'Ticketnummer (Kasse)';

const CALENDARS = [
  { id: 'ivo@local.test', summary: 'Ivo Instructor', primary: true },
  { id: 'school-calendar@local.test', summary: 'Flugschule Termine', primary: false },
];

// --- data ----------------------------------------------------------------

const userId = (email: string) => `(select id from data.app_user where email = '${email}')`;
const config = (path: string) => psql(`select config #>> '{${path}}' from data.school where id = ${schoolId()}`);

function cleanUp() {
  const emails = MEMBERS.map((m) => `'${m.email}'`).join(',');
  psql(`delete from data.team_member where user_id in (select id from data.app_user where email in (${emails}))`);
  psql(`delete from data.app_user where email in (${emails})`);
  psql(`delete from data.enrollment where email = '${INVITED}'`);
  psql(`delete from data.appointment_type where school_id = ${schoolId()} and name in ('${TYPE.name}', '${TYPE.renamed}')`);
  psql(`update data.school set config = config #- '{schoolModule,commentsOnSubscription}' #- '{startPage}' #- '{googleCalendar}'
          #- '{tandemModule,flightConfig}' where id = ${schoolId()}`);
}

test.beforeEach(cleanUp); // a run that was interrupted may have left changes behind
test.afterEach(cleanUp);

// --- screen --------------------------------------------------------------

const dialog = (page: Page) => page.locator('mat-dialog-container');
const card = (page: Page, title: string) => page.locator('mat-card', { has: page.getByRole('heading', { name: title, exact: true }) });
const settings = (page: Page) => card(page, 'Einstellungen');
const team = (page: Page) => card(page, 'Team');
const types = (page: Page) => card(page, 'Terminart');
const fields = (page: Page) => card(page, 'Tandem Zusatzfelder');
const teamNames = (page: Page) => team(page).locator('.fb-team-row__name');
const typeRow = (page: Page, typeName: string) => types(page).locator('tr.mat-mdc-row', { has: page.getByRole('cell', { name: typeName, exact: true }) });
const fieldLabels = (page: Page) => fields(page).locator('tr.mat-mdc-row .mat-column-label');
const fieldRow = (page: Page, label: string) => fields(page).locator('tr.mat-mdc-row', { has: page.getByRole('cell', { name: label, exact: true }) });
const eyebrow = (page: Page) => page.locator('.fb-config-header__eyebrow');

const isPut = (path: RegExp) => (r: { request(): { method(): string }; url(): string }) => r.request().method() === 'PUT' && path.test(new URL(r.url()).pathname);
const CONFIG_PUT = isPut(/\/schools\/\d+\/configuration$/);

async function openConfiguration(page: Page) {
  await open(page, '/configuration');
  await expect(page.getByRole('heading', { name: 'Konfiguration' })).toBeVisible();
  await expect(eyebrow(page)).toHaveText(SCHOOL);
}

async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
}

/** The pointer rests on the last button clicked: move it away, so its tooltip goes. */
async function noTooltip(page: Page) {
  await page.mouse.move(0, 0);
  await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
}

const storedFields = () =>
  JSON.parse(psql(`select coalesce(config #> '{tandemModule,flightConfig,customFields}', '[]') from data.school where id = ${schoolId()}`)) as typeof FIELDS;

// --- scenarios -----------------------------------------------------------

test('settings: comments on subscription, start page, Google calendar', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `configuration--settings--${n}`);

  await test.step('the configuration page', async () => {
    await openConfiguration(page);
    await expect(settings(page).getByRole('button', { name: 'Verbinden' })).toBeVisible(); // not connected
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor), name(SEED.instructor)]);
    await expect(types(page).getByText('Keine Terminarten vorhanden.')).toBeVisible();
    await expect(fields(page).getByText('Keine Zusatzfelder vorhanden.')).toBeVisible();
    await shot('1-overview');
  });

  await test.step('comments on subscription', async () => {
    const toggle = settings(page).getByRole('switch', { name: 'Kommentar bei Anmeldung' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    const saved = page.waitForResponse(CONFIG_PUT);
    await toggle.click();
    expect((await saved).ok()).toBe(true);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(config('schoolModule,commentsOnSubscription')).toBe('true');
  });

  await test.step('start page: appointments, "/" leads there', async () => {
    const select = settings(page).getByRole('combobox', { name: 'Startseite' });
    await expect(select).toHaveText('Schüler');
    const saved = page.waitForResponse(CONFIG_PUT);
    await choose(page, select, 'Termine');
    expect((await saved).ok()).toBe(true);
    await expect(select).toHaveText('Termine');
    expect(config('startPage')).toBe('appointments');
    await shot('2-start-page');

    await open(page, '/');
    await expect(page).toHaveURL(/\/appointments$/);
    await expect(page.getByRole('heading', { name: 'Termine' })).toBeVisible();
  });

  await test.step('Google calendar: connected, the primary calendar is taken', async () => {
    // The API would ask Google: its answers come from here.
    const chosen: string[] = [];
    let disconnected = false;
    await page.route(/\/schools\/\d+\/google-calendar\/(status|calendars|calendar|disconnect)$/, (route: Route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { connected: !disconnected } });
      if (path.endsWith('/calendars')) return route.fulfill({ json: CALENDARS });
      if (path.endsWith('/calendar')) chosen.push(route.request().postDataJSON().calendarId);
      if (path.endsWith('/disconnect')) disconnected = true;
      return route.fulfill({ status: 200, body: '' });
    });
    await openConfiguration(page);
    const select = settings(page).getByRole('combobox', { name: 'Kalender auswählen' });
    await expect(settings(page).getByText('Verbunden')).toBeVisible();
    await expect(select).toHaveText('Ivo Instructor (Primär)');
    // No calendar was configured: the app stores the primary one.
    await expect.poll(() => chosen).toEqual([CALENDARS[0].id]);
    await expect(settings(page).getByRole('combobox', { name: 'Startseite' })).toHaveText('Termine'); // kept
    await shot('3-calendar-connected');

    await test.step('choose another calendar', async () => {
      await choose(page, select, CALENDARS[1].summary);
      await expect.poll(() => chosen).toEqual([CALENDARS[0].id, CALENDARS[1].id]);
      await expect(select).toHaveText(CALENDARS[1].summary);
      await expect(select).not.toHaveAttribute('aria-disabled', 'true'); // saving is over
    });

    await test.step('disconnect', async () => {
      await settings(page).getByRole('button', { name: 'Trennen' }).click();
      await expect(settings(page).getByRole('button', { name: 'Verbinden' })).toBeVisible();
      await expect(settings(page).getByText('Verbunden')).toHaveCount(0);
      expect(disconnected).toBe(true);
      await shot('4-calendar-disconnected');
    });
  });
  expect(consoleErrors).toEqual([]);
});

test('team: four per page, invite a member, remove one, who cannot be removed', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `configuration--team--${n}`);
  for (const m of MEMBERS) {
    psql(`insert into data.app_user (email, firstname, lastname, enabled, created_at, validated_at, payment_exempted)
          values ('${m.email}', '${m.firstname}', '${m.lastname}', true, now(), now(), true)`);
    psql(`insert into data.team_member (admin, user_id, school_id) values (false, ${userId(m.email)}, ${schoolId()})`);
  }
  const pager = () => team(page).locator('.fb-team-pager__label');
  const next = () => team(page).getByRole('button', { name: 'Nächste Seite' });
  const previous = () => team(page).getByRole('button', { name: 'Vorherige Seite' });

  await test.step('five members: four on the first page, by first name', async () => {
    await openConfiguration(page);
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor), ...MEMBERS.map(name)]);
    await expect(pager()).toHaveText('1–4 von 5 Mitgliedern');
    await expect(previous()).toBeDisabled();
    await shot('1-first-page');
  });

  await test.step('second page: the owner, who cannot be removed', async () => {
    await next().click();
    await expect(teamNames(page)).toHaveText([name(SEED.instructor)]);
    await expect(pager()).toHaveText('5–5 von 5 Mitgliedern');
    await expect(team(page).locator('.fb-role-pill')).toHaveText('Inhaber*in');
    await expect(next()).toBeDisabled();
    await team(page).getByRole('button', { name: 'Inhaber*innen können nicht entfernt werden' }).hover();
    await expect(page.locator('.mat-mdc-tooltip')).toHaveText('Inhaber*innen können nicht entfernt werden');
    await shot('2-owner');
    await noTooltip(page);
    await previous().click();
    await expect(teamNames(page).first()).toHaveText(name(SEED.coInstructor));
  });

  await test.step('remove a member: cancelled first, then confirmed', async () => {
    const remove = team(page).getByRole('button', { name: `${name(REMOVED)} entfernen` });
    const message = `Möchtest du ${name(REMOVED)} wirklich aus dem Team entfernen?`;

    page.once('dialog', (d) => { expect(d.message()).toBe(message); void d.dismiss(); });
    await remove.click();
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor), ...MEMBERS.map(name)]);
    expect(psql(`select count(*) from data.team_member where user_id = ${userId(REMOVED.email)}`)).toBe('1');

    page.once('dialog', (d) => void d.accept());
    const deleted = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/team-members\/\d+$/.test(r.url()));
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/team-members$/.test(r.url()));
    await remove.click();
    expect((await deleted).ok()).toBe(true);
    await reloaded;
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor), name(MEMBERS[0]), name(MEMBERS[2]), name(SEED.instructor)]);
    await expect(pager()).toHaveText('1–4 von 4 Mitgliedern');
    await expect(next()).toBeDisabled();
    expect(psql(`select count(*) from data.team_member where user_id = ${userId(REMOVED.email)}`)).toBe('0');
    await noTooltip(page);
    await shot('3-removed');
  });

  await test.step('invite a member, cancelled: nothing is sent', async () => {
    await team(page).getByRole('button', { name: 'Mitglied hinzufügen' }).click();
    await dialog(page).locator('input[formcontrolname="email"]').fill(INVITED);
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(psql(`select count(*) from data.enrollment where email = '${INVITED}'`)).toBe('0');
  });

  await test.step('invite a member: someone already in the team is refused', async () => {
    await team(page).getByRole('button', { name: 'Mitglied hinzufügen' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Mitglied hinzufügen' })).toBeVisible();
    await dialog(page).locator('input[formcontrolname="email"]').fill(MEMBERS[0].email);
    await dialog(page).getByRole('button', { name: 'Senden' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.mat-mdc-snack-bar-container')).toContainText('Diese E-Mail-Adresse wurde bereits hinzugefügt');
    await page.locator('.mat-mdc-snack-bar-container').getByRole('button', { name: 'Ok' }).click();
    await expect(page.locator('.mat-mdc-snack-bar-container')).toBeHidden();
  });

  await test.step('invite a member: the invitation is sent', async () => {
    await team(page).getByRole('button', { name: 'Mitglied hinzufügen' }).click();
    await dialog(page).locator('input[formcontrolname="email"]').fill(INVITED);
    await noTooltip(page);
    await shot('4-invite');
    await dialog(page).getByRole('button', { name: 'Senden' }).click();
    await expect(dialog(page)).toBeHidden();
    await expectSnackbar(page, 'Die Anfrage wurde gesendet');
    expect(psql(`select type from data.enrollment where email = '${INVITED}'`)).toBe('TEAM_MEMBER');
    // An invitation is no member yet.
    await expect(pager()).toHaveText('1–4 von 4 Mitgliedern');
  });
  expect(consoleErrors).toEqual([]);
});

test('appointment types: add, rename, colour, archive', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `configuration--types--${n}`);
  const TYPES_PUT = isPut(/\/appointment-types\/\d+$/);
  const dbType = () => {
    const [typeName, color, archived] = psql(
      `select name, coalesce(color, ''), archived from data.appointment_type where school_id = ${schoolId()} and name in ('${TYPE.name}', '${TYPE.renamed}')`,
    ).split('|');
    return { name: typeName, color, archived: archived === 't' };
  };

  await test.step('add a type', async () => {
    await openConfiguration(page);
    await types(page).getByRole('button', { name: 'Hinzufügen' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Hinzufügen' })).toBeVisible();
    await dialog(page).locator('input[formcontrolname="name"]').fill(TYPE.name);
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/appointment-types/.test(r.url()));
    await dialog(page).getByRole('button', { name: 'Speichern' }).click();
    await expect(dialog(page)).toBeHidden();
    await reloaded;
    await expect(typeRow(page, TYPE.name)).toBeVisible();
    expect(dbType()).toMatchObject({ name: TYPE.name, archived: false });
    await noTooltip(page);
    await shot('1-added');
  });

  await test.step('rename it', async () => {
    await typeRow(page, TYPE.name).getByRole('button', { name: `${TYPE.name} ändern` }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Terminart bearbeiten' })).toBeVisible();
    await expect(dialog(page).locator('input[formcontrolname="name"]')).toHaveValue(TYPE.name);
    await dialog(page).locator('input[formcontrolname="name"]').fill(TYPE.renamed);
    const saved = page.waitForResponse(TYPES_PUT);
    await dialog(page).getByRole('button', { name: 'Speichern' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(dialog(page)).toBeHidden();
    await expect(typeRow(page, TYPE.renamed)).toBeVisible();
    await expect(typeRow(page, TYPE.name)).toHaveCount(0);
    expect(dbType().name).toBe(TYPE.renamed);
  });

  await test.step('an edit cancelled: the type keeps its name', async () => {
    await typeRow(page, TYPE.renamed).getByRole('button', { name: `${TYPE.renamed} ändern` }).click();
    await dialog(page).locator('input[formcontrolname="name"]').fill('Verworfen');
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(typeRow(page, TYPE.renamed)).toBeVisible();
    await expect(typeRow(page, 'Verworfen')).toHaveCount(0);
    expect(dbType().name).toBe(TYPE.renamed);
  });

  await test.step('change its colour', async () => {
    const saved = page.waitForResponse(TYPES_PUT);
    await typeRow(page, TYPE.renamed).getByLabel(`Farbe von ${TYPE.renamed}`).fill(TYPE.color);
    expect((await saved).ok()).toBe(true);
    await expect.poll(() => dbType().color).toBe(TYPE.color);
    await expect(typeRow(page, TYPE.renamed).getByLabel(`Farbe von ${TYPE.renamed}`)).toHaveValue(TYPE.color);
  });

  await test.step('archive it', async () => {
    const toggle = typeRow(page, TYPE.renamed).getByRole('switch', { name: `${TYPE.renamed} archivieren` });
    const saved = page.waitForResponse(TYPES_PUT);
    await toggle.click();
    expect((await saved).ok()).toBe(true);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => dbType().archived).toBe(true);
    await noTooltip(page);
    await shot('2-renamed-colour-archived');
  });

  await test.step('after a reload: as stored', async () => {
    await openConfiguration(page);
    await expect(typeRow(page, TYPE.renamed).getByRole('switch', { name: `${TYPE.renamed} archivieren` })).toHaveAttribute('aria-checked', 'true');
    await expect(typeRow(page, TYPE.renamed).getByLabel(`Farbe von ${TYPE.renamed}`)).toHaveValue(TYPE.color);
  });
  expect(consoleErrors).toEqual([]);
});

test('tandem fields: edit, disable, reorder by drag', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `configuration--tandem-fields--${n}`);
  psql(`update data.school set config = jsonb_set(config, '{tandemModule,flightConfig}', '${JSON.stringify({ customFields: FIELDS })}')
        where id = ${schoolId()}`);
  const [WEIGHT, TICKET, VOUCHER] = FIELDS;

  await test.step('the fields, in their order', async () => {
    await openConfiguration(page);
    await expect(fieldLabels(page)).toHaveText(FIELDS.map((f) => f.label));
    await expect(fields(page).locator('tr.mat-mdc-row .mat-column-type')).toHaveText(['Zahl', 'Text', 'Ja/Nein']);
    await fields(page).scrollIntoViewIfNeeded();
    await shot('1-fields');
  });

  await test.step('edit a field: new label, required', async () => {
    await fieldRow(page, TICKET.label).getByRole('button', { name: `${TICKET.label} bearbeiten` }).click();
    const d = dialog(page);
    await expect(d.getByRole('heading', { name: 'Feld bearbeiten' })).toBeVisible();
    await expect(d.locator('input[formcontrolname="label"]')).toHaveValue(TICKET.label);
    await d.locator('input[formcontrolname="label"]').fill(TICKET_RENAMED);
    await d.getByRole('switch', { name: 'Erforderlich' }).click();
    await noTooltip(page);
    await shot('2-edit-dialog');
    const saved = page.waitForResponse(CONFIG_PUT);
    await d.getByRole('button', { name: 'Speichern' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(d).toBeHidden();
    await expect(fieldLabels(page)).toHaveText([WEIGHT.label, TICKET_RENAMED, VOUCHER.label]);
    expect(storedFields()[1]).toMatchObject({ key: TICKET.key, label: TICKET_RENAMED, required: true });
  });

  await test.step('a new choice field, options added and one removed, then cancelled: nothing added', async () => {
    await fields(page).getByRole('button', { name: 'Feld hinzufügen' }).click();
    const d = dialog(page);
    await expect(d.getByRole('heading', { name: 'Feld hinzufügen' })).toBeVisible();
    await d.locator('input[formcontrolname="label"]').fill('Zahlungsart');
    await choose(page, d.locator('mat-select[formcontrolname="type"]'), 'Auswahl');
    const options = d.locator('.fb-option-item input');
    await options.nth(0).fill('Kasse');
    await d.getByRole('button', { name: 'Option hinzufügen' }).click();
    await expect(options).toHaveCount(2);
    await options.nth(1).fill('Online');
    await d.getByRole('button', { name: 'Option 1 entfernen' }).click();
    await expect(options).toHaveCount(1);
    await expect(options.nth(0)).toHaveValue('Online');
    await expect(d.getByRole('button', { name: 'Option 1 entfernen' })).toBeDisabled(); // one option is the least
    await d.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(d).toBeHidden();
    await expect(fieldLabels(page)).toHaveText([WEIGHT.label, TICKET_RENAMED, VOUCHER.label]);
    expect(storedFields()).toHaveLength(3);
  });

  await test.step('disable a field', async () => {
    const toggle = fieldRow(page, VOUCHER.label).getByRole('switch', { name: `${VOUCHER.label} deaktivieren` });
    const saved = page.waitForResponse(CONFIG_PUT);
    await toggle.click();
    expect((await saved).ok()).toBe(true);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(storedFields()[2]).toMatchObject({ key: VOUCHER.key, disabled: true });
  });

  await test.step('drag the last field to the top', async () => {
    const handle = fieldRow(page, VOUCHER.label).locator('.fb-drag-handle');
    const target = fieldRow(page, WEIGHT.label);
    const from = (await handle.boundingBox())!;
    const to = (await target.boundingBox())!;
    const saved = page.waitForResponse(CONFIG_PUT);
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 10, { steps: 5 }); // starts the drag
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 20 });
    await page.mouse.up();
    expect((await saved).ok()).toBe(true);
    await expect(fieldLabels(page)).toHaveText([VOUCHER.label, WEIGHT.label, TICKET_RENAMED]);
    expect(storedFields().map((f) => f.key)).toEqual([VOUCHER.key, WEIGHT.key, TICKET.key]);
    await noTooltip(page);
    await shot('3-reordered');
  });

  await test.step('after a reload: as stored', async () => {
    await openConfiguration(page);
    await expect(fieldLabels(page)).toHaveText([VOUCHER.label, WEIGHT.label, TICKET_RENAMED]);
    await expect(fieldRow(page, VOUCHER.label).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });
  expect(consoleErrors).toEqual([]);
});

test('switching schools: every card, the menu and the students page follow', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `configuration--switch-school--${n}`);
  // The co-instructor: a member of the first school, owner of the second.
  await page.addInitScript((t) => localStorage.setItem('access_token', t), tokenFor(SEED.coInstructor.email));
  const schoolButton = () => page.locator('button.fb-toolbar__school');
  const tandemLink = () => page.locator('.fb-toolbar__nav').getByRole('link', { name: 'Tandempiloten' });

  async function switchTo(school: string) {
    await schoolButton().click();
    await page.getByRole('menuitem', { name: school }).click();
    await expect(schoolButton()).toHaveAccessibleName(school);
    await noTooltip(page);
  }

  await test.step('the first school', async () => {
    await openConfiguration(page);
    await expect(schoolButton()).toHaveAccessibleName(SCHOOL);
    await expect(tandemLink()).toBeVisible();
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor), name(SEED.instructor)]);
    await expect(settings(page).getByRole('switch', { name: 'Flüge validieren' })).toHaveAttribute('aria-checked', 'true');
    await expect(fields(page)).toBeVisible();
    await schoolButton().click();
    await expect(page.getByRole('menuitem', { name: SECOND.name })).toBeVisible();
    await shot('1-menu');
    await page.keyboard.press('Escape');
  });

  await test.step('switch to the second school: the configuration follows', async () => {
    await switchTo(SECOND.name);
    await expect(eyebrow(page)).toHaveText(SECOND.name);
    await expect(teamNames(page)).toHaveText([name(SEED.coInstructor)]);
    await expect(team(page).locator('.fb-role-pill')).toHaveText('Inhaber*in');
    await expect(typeRow(page, SECOND.appointmentType)).toBeVisible();
    await expect(settings(page).getByRole('switch', { name: 'Flüge validieren' })).toHaveAttribute('aria-checked', 'false');
    await expect(fields(page)).toHaveCount(0); // no tandem module
    await expect(tandemLink()).toHaveCount(0);
    await shot('2-second-school');
  });

  await test.step('its students', async () => {
    await page.locator('.fb-toolbar__nav').getByRole('link', { name: 'Schüler' }).click();
    await expect(page.locator('.fb-detail-header h1')).toHaveText(name(SECOND.student));
    await expect(page.locator('.fb-student-row')).toHaveText([new RegExp(name(SECOND.student))]);
    await expect(page.getByRole('button', { name: 'Alle validieren' })).toHaveCount(0);
    await shot('3-second-school-students');
  });

  await test.step('back to the first school, on the students page', async () => {
    await switchTo(SCHOOL);
    await expect(page.locator('.fb-detail-header h1')).toHaveText(name(SEED.students[0]));
    await expect(page.locator('.fb-student-row')).toHaveCount(SEED.students.length);
    await expect(page.locator('.fb-student-row', { hasText: name(SECOND.student) })).toHaveCount(0);
    await expect(tandemLink()).toBeVisible();
  });
  expect(consoleErrors).toEqual([]);
});

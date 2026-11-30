// Use case: an instructor works with the school's students.
//
// - adding a student: the e-mail form only; what the invited student does
//   next is enrollment.spec.ts.
// - with flight validation (the seeded school): control sheet, note,
//   validating and rejecting flights, the "alone" toggle, printing the
//   flightbook, archiving, and what an archived student still allows.
// - without flight validation (switched off in the configuration): control
//   sheet, note, "alone" toggle, and no validation anywhere.
//
// Every step's screen is compared with a screenshot baseline
// (student--<scenario>--<n>-<step>.png). The browser clock is fixed, so dates
// the app fills in itself (a new note, the printout) stay the same.
// Run with E2E_VIDEO=1 (npm run use-cases:video) to watch each scenario.
import type { Locator, Page } from '@playwright/test';
import { expect, expectScreen, expectSnackbar, open, psql, schoolId, test } from '../fixtures';
import { SEED } from '../seed-data.js';

const [STUDENT1, STUDENT2, STUDENT3] = SEED.students;
const name = (s: { firstname: string; lastname: string }) => `${s.firstname} ${s.lastname}`;
const flightsOf = (i: number) => SEED.flights.filter((f) => f.student === i);
const INVITED = 'invited.student@local.test';
/** Logged by the student after being archived: an archived student must not show it. */
const AFTER_ARCHIVE = 'Nach dem Archivieren erfasst.';
const NOTE = { title: 'Theorieabend', text: 'Wetterkunde besprochen, Föhnlage erkannt.' };
const REJECT_COMMENT = 'Landung zu weit vom Ziel, bitte Volte nochmals üben.';

// --- data ----------------------------------------------------------------

const studentUsers = `select id from data.app_user where email in (${SEED.students.slice(0, 3).map((s) => `'${s.email}'`).join(',')})`;

/** Back to the seeded state for the first three students and the school. */
function cleanUp() {
  psql(`delete from data.note where student_id in (select id from data.student where user_id in (${studentUsers}))`);
  psql(`delete from data.control_sheet where user_id in (${studentUsers})`);
  psql(`delete from data.flight where user_id in (${studentUsers}) and description = '${AFTER_ARCHIVE}'`);
  psql(`update data.flight set shv_alone = false, validation_state = null, validation_comment = null,
          validation_user_id = null, validation_school_id = null, validation_timestamp = null
        where user_id in (${studentUsers})`);
  for (const f of SEED.flights.filter((f) => f.validated)) {
    psql(`update data.flight set validation_state = 'VALIDATED', validation_school_id = ${schoolId()},
            validation_user_id = (select id from data.app_user where email = '${SEED.instructor.email}'),
            validation_timestamp = now() - interval '20 days'
          where user_id in (${studentUsers}) and description = '${f.description.replace(/'/g, "''")}'`);
  }
  psql(`update data.student set "isArchived" = false, "isAppointmentActive" = true, "isTandem" = false where user_id in (${studentUsers})`);
  psql(`update data.school set config = jsonb_set(config, '{schoolModule,validateFlights}', 'true') where id = ${schoolId()}`);
  psql(`delete from data.enrollment where email = '${INVITED}'`);
}

test.beforeEach(async ({ page }) => {
  cleanUp(); // a run that was interrupted may have left changes behind
  await page.clock.setFixedTime(new Date('2026-10-22T10:00:00+02:00'));
});
test.afterEach(cleanUp);

const dbFlight = (description: string) => {
  const [state, comment, alone] = psql(
    `select coalesce(validation_state, ''), coalesce(validation_comment, ''), shv_alone from data.flight where description = '${description}'`,
  ).split('|');
  return { state, comment, alone: alone === 't' };
};
const hasControlSheet = (email: string) =>
  psql(`select count(*) from data.control_sheet c join data.app_user u on u.id = c.user_id where u.email = '${email}'`) === '1';
const notesOf = (email: string) =>
  psql(`select n.title || ' / ' || n.text from data.note n join data.student s on s.id = n.student_id
        join data.app_user u on u.id = s.user_id where u.email = '${email}'`);

// --- screen --------------------------------------------------------------

const listRow = (page: Page, s: { firstname: string; lastname: string }) => page.locator('.fb-student-row', { hasText: name(s) });
const detailName = (page: Page) => page.locator('.fb-detail-header h1');
const tile = (page: Page, label: string) => page.locator('.fb-stat-tile', { hasText: label }).locator('.fb-stat-tile__value');
const flightRow = (page: Page, description: string) => page.locator('tr.mat-mdc-row', { hasText: description });
const notesCard = (page: Page) => page.locator('.fb-card--notes');
const controlSheetCard = (page: Page) => page.locator('.fb-card--controlsheet');
const alone = (row: Locator) => row.getByRole('switch');

async function openStudents(page: Page) {
  await open(page, '/students');
  await expect(detailName(page)).toHaveText(name(STUDENT1)); // the first student is selected
  await expect(flightRow(page, flightsOf(0)[0].description)).toBeVisible();
}

async function selectStudent(page: Page, s: (typeof SEED.students)[number], flights: typeof SEED.flights) {
  await listRow(page, s).click();
  await expect(detailName(page)).toHaveText(name(s));
  await expect(page.locator('tr.mat-mdc-row')).toHaveCount(flights.length);
  for (const f of flights) await expect(flightRow(page, f.description)).toBeVisible();
}

async function addControlSheet(page: Page, email: string) {
  await controlSheetCard(page).getByRole('button', { name: 'Ausbildungskontrollblatt hinzufügen' }).click();
  // The three sections, nothing rated yet.
  for (const section of ['Übungshang 0/18', 'Theorie 0/5', 'Höhenflüge 0/30']) {
    await expect(controlSheetCard(page).getByRole('button', { name: section, exact: true })).toBeVisible();
  }
  await expect(controlSheetCard(page).getByText('Theorie bestanden am')).toBeVisible(); // the exam dates appear with the sheet
  await expect.poll(() => hasControlSheet(email), 'control sheet stored').toBe(true);
}

async function addNote(page: Page, email: string) {
  await notesCard(page).getByRole('button', { name: 'Notiz hinzufügen' }).click();
  const form = notesCard(page).locator('.fb-note-row--editing');
  await expect(form.locator('input[formcontrolname="date"]')).toHaveValue('22.10.2026'); // today, by default
  await form.locator('input[formcontrolname="title"]').fill(NOTE.title);
  await form.locator('textarea[formcontrolname="text"]').fill(NOTE.text);
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form).toBeHidden();
  await expect(notesCard(page).getByText(NOTE.text)).toBeVisible();
  await expect(notesCard(page).getByText(`${NOTE.title} · 22.10.2026`)).toBeVisible();
  await expect.poll(() => notesOf(email), 'note stored').toBe(`${NOTE.title} / ${NOTE.text}`);
}

/** Switches "alone" on for the flight; the "alone" tile counts it. */
async function markAlone(page: Page, description: string) {
  const row = flightRow(page, description);
  await expect(alone(row)).toHaveAttribute('aria-checked', 'false');
  await alone(row).click();
  await expectSnackbar(page, 'Änderung gespeichert');
  await expect(alone(row)).toHaveAttribute('aria-checked', 'true');
  await expect(tile(page, 'Anzahl Alleinflüge')).toHaveText(/^1\s*\/ 1$/);
  expect(dbFlight(description).alone, 'stored as alone flight').toBe(true);
}

// --- scenarios -----------------------------------------------------------

test('add a student: the e-mail form sends an invitation', async ({ page, consoleErrors }) => {
  await openStudents(page);

  await test.step('enter the e-mail', async () => {
    await page.getByRole('button', { name: 'Schüler hinzufügen' }).click();
    const dialog = page.locator('mat-dialog-container');
    await expect(dialog.getByRole('heading', { name: 'Schüler hinzufügen' })).toBeVisible();
    await dialog.locator('input[formcontrolname="email"]').fill(INVITED);
    await expectScreen(page, 'student--add--1-email-form');
    await dialog.getByRole('button', { name: 'Senden' }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step('invitation sent', async () => {
    await expectSnackbar(page, 'Die Anfrage wurde gesendet');
    await expect.poll(() => psql(`select type from data.enrollment where email = '${INVITED}'`), 'student invitation stored').toBe('STUDENT');
  });
  expect(consoleErrors).toEqual([]);
});

test('student with flight validation: control sheet, note, validate, reject, alone, print, archive', async ({ page, context, consoleErrors }) => {
  test.setTimeout(120_000);
  const [first, second, third] = flightsOf(0).map((f) => f.description);
  const shot = (n: string) => expectScreen(page, `student--validation--${n}`);

  await test.step('overview: three flights to check, none counted yet', async () => {
    await openStudents(page);
    await expect(listRow(page, STUDENT1).locator('.fb-pill-danger')).toHaveText('3 zu prüfen');
    await expect(listRow(page, STUDENT1)).toContainText('0 Flüge');
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(/^0\s*\/ 50$/);
    for (const f of [first, second, third]) {
      await expect(flightRow(page, f).locator('.fb-state-pill')).toHaveText('Angefragt');
      await expect(flightRow(page, f).getByRole('button', { name: 'Flug validieren' })).toBeVisible();
    }
    await shot('01-overview');
  });

  await test.step('add the control sheet', async () => {
    await addControlSheet(page, STUDENT1.email);
    await shot('02-control-sheet');
  });

  await test.step('add a note', async () => {
    await addNote(page, STUDENT1.email);
    await shot('03-note');
  });

  await test.step('validate a flight: counted, one less to check', async () => {
    await flightRow(page, first).getByRole('button', { name: 'Flug validieren' }).click();
    await expectSnackbar(page, 'Änderung gespeichert');
    await expect(flightRow(page, first).locator('.fb-state-pill')).toHaveText('Validiert');
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(/^1\s*\/ 50$/);
    await expect(listRow(page, STUDENT1)).toContainText('1 Flüge');
    await expect(listRow(page, STUDENT1).locator('.fb-pill-danger')).toHaveText('2 zu prüfen');
    expect(dbFlight(first).state).toBe('VALIDATED');
    await shot('04-validated');
  });

  await test.step('reject a flight with a comment', async () => {
    await flightRow(page, third).getByRole('button', { name: 'Flug ablehnen' }).click();
    const box = page.locator('.fb-reject-box');
    await expect(box.getByText('Ablehnungsgrund')).toBeVisible();
    await box.locator('textarea').fill(REJECT_COMMENT);
    await shot('05-reject-reason');
    await box.getByRole('button', { name: 'Flug ablehnen' }).click();
    await expectSnackbar(page, 'Änderung gespeichert');
    await expect(flightRow(page, third).locator('.fb-state-pill')).toHaveText('Abgelehnt');
    // Checked, but not counted.
    await expect(listRow(page, STUDENT1).locator('.fb-pill-danger')).toHaveText('1 zu prüfen');
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(/^1\s*\/ 50$/);
    expect(dbFlight(third)).toMatchObject({ state: 'REJECTED', comment: REJECT_COMMENT });
  });

  await test.step('the comment shows when hovering the rejected state', async () => {
    await flightRow(page, third).locator('.fb-state-pill').hover();
    await expect(page.locator('.mat-mdc-tooltip')).toHaveText(REJECT_COMMENT);
    await shot('06-reject-comment-hover');
    await page.mouse.move(0, 0);
    await expect(page.locator('.mat-mdc-tooltip')).toBeHidden();
  });

  await test.step('mark the validated flight as alone flight', async () => {
    await markAlone(page, first);
    await shot('07-alone');
  });

  await test.step('print the flightbook (validated flights only)', async () => {
    const pdfTab = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Flugbuch drucken' }).click();
    const pdf = await pdfTab;
    await expect.poll(() => pdf.url()).toMatch(/^blob:/);
    await pdf.waitForLoadState();
    // The viewer's title bar shows the random blob id: compare the page area only.
    await expectScreen(pdf, 'student--validation--08-print', { clip: { x: 300, y: 56, width: 1140, height: 844 } });
    await pdf.close();
  });

  await test.step('archive the student', async () => {
    await page.getByRole('button', { name: 'Schüler*in archivieren' }).click();
    const dialog = page.locator('mat-dialog-container');
    await expect(dialog.getByRole('heading', { name: `Möchtest du ${name(STUDENT1)} wirklich archivieren?` })).toBeVisible();
    await shot('09-archive-dialog');
    await dialog.getByRole('button', { name: 'Ok' }).click();
    await expect(dialog).toBeHidden();
    await expect(listRow(page, STUDENT1)).toHaveCount(0); // gone from the active list
    await expect(detailName(page)).toHaveText(name(STUDENT2));
    await expect.poll(() => psql(`select "isArchived" from data.student where user_id = (select id from data.app_user where email = '${STUDENT1.email}')`)).toBe('t');
  });

  await test.step('archived: read-only, and flights logged afterwards are not shown', async () => {
    // The student keeps logging after leaving the school.
    psql(`insert into data.flight (user_id, glider_id, start_id, landing_id, date, time, km, description, shv_alone)
          select f.user_id, f.glider_id, f.start_id, f.landing_id, '2026-10-01', '00:20:00', 5, '${AFTER_ARCHIVE}', false
          from data.flight f where f.description = '${first}'`);

    await page.getByRole('tab', { name: /Archiviert/ }).click();
    await expect(page.getByRole('tab', { name: /Archiviert/ })).toContainText('1');
    await expect(detailName(page)).toHaveText(name(STUDENT1));
    for (const f of [first, second, third]) await expect(flightRow(page, f)).toBeVisible();
    await expect(flightRow(page, AFTER_ARCHIVE)).toHaveCount(0);

    // No new notes, the existing one can't be changed.
    await expect(notesCard(page).getByText(NOTE.text)).toBeVisible();
    await expect(notesCard(page).getByRole('button', { name: 'Notiz hinzufügen' })).toHaveCount(0);
    await expect(notesCard(page).getByRole('button', { name: /Notiz (bearbeiten|löschen)/ })).toHaveCount(0);
    // No validation: no actions, the states stay visible.
    await expect(page.getByRole('button', { name: 'Flug validieren' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Flug ablehnen' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Alle validieren' })).toHaveCount(0);
    await expect(flightRow(page, first).locator('.fb-state-pill')).toHaveText('Validiert');
    for (const f of [first, second, third]) await expect(alone(flightRow(page, f))).toBeDisabled();
    await shot('10-archived');
  });

  await test.step('switch to another student', async () => {
    await page.getByRole('tab', { name: /Aktiv/ }).click();
    await expect(detailName(page)).toHaveText(name(STUDENT2));
    await selectStudent(page, STUDENT3, flightsOf(2));
    // Nothing of the previous student is left on the page.
    await expect(notesCard(page).getByText(NOTE.text)).toHaveCount(0);
    await expect(controlSheetCard(page).getByRole('button', { name: 'Ausbildungskontrollblatt hinzufügen' })).toBeVisible();
    await expect(listRow(page, STUDENT3).locator('.fb-pill-danger')).toHaveText('1 zu prüfen');
    await shot('11-switch-student');
  });
  expect(consoleErrors).toEqual([]);
});

test('student without flight validation: control sheet, note, alone — no validation anywhere', async ({ page, consoleErrors }) => {
  test.setTimeout(90_000);
  const [first] = flightsOf(0).map((f) => f.description);
  const shot = (n: string) => expectScreen(page, `student--no-validation--${n}`);

  await test.step('switch flight validation off in the configuration', async () => {
    await open(page, '/configuration');
    const toggle = page.getByRole('switch', { name: 'Flüge validieren' });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => psql(`select config->'schoolModule'->>'validateFlights' from data.school where id = ${schoolId()}`),
      'stored in the school configuration').toBe('false');
    await shot('1-configuration');
  });

  await test.step('overview: all flights count, nothing to check', async () => {
    await page.getByRole('link', { name: 'Schüler' }).first().click();
    await expect(detailName(page)).toHaveText(name(STUDENT1));
    await expect(flightRow(page, first)).toBeVisible();
    await expect(listRow(page, STUDENT1)).toContainText('3 Flüge');
    await expect(page.locator('.fb-pill-danger')).toHaveCount(0);
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(/^3\s*\/ 50$/);
    await expectNoValidation(page);
    await shot('2-overview');
  });

  await test.step('add the control sheet', async () => {
    await addControlSheet(page, STUDENT1.email);
    await shot('3-control-sheet');
  });

  await test.step('add a note', async () => {
    await addNote(page, STUDENT1.email);
    await shot('4-note');
  });

  await test.step('mark a flight as alone flight', async () => {
    await markAlone(page, first);
    await shot('5-alone');
  });

  await test.step('switch to another student', async () => {
    await selectStudent(page, STUDENT2, flightsOf(1));
    await expect(listRow(page, STUDENT2)).toContainText('2 Flüge');
    await expect(notesCard(page).getByText(NOTE.text)).toHaveCount(0);
    await expectNoValidation(page);
    await shot('6-switch-student');
  });
  expect(consoleErrors).toEqual([]);
});

async function expectNoValidation(page: Page) {
  await expect(page.getByRole('button', { name: 'Flug validieren' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Flug ablehnen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Alle validieren' })).toHaveCount(0);
  await expect(page.locator('.fb-state-pill')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Status' })).toHaveCount(0);
}

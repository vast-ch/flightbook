// Use case: an instructor works with the school's students.
//
// - adding a student: the e-mail form only; what the invited student does
//   next is enrollment.spec.ts.
// - with flight validation (the seeded school): control sheet, note,
//   validating and rejecting flights, the "alone" toggle, printing the
//   flightbook, archiving, and what an archived student still allows.
// - without flight validation (switched off in the configuration): control
//   sheet, note, "alone" toggle, and no validation anywhere.
// - the rest of a student's page: sorting the list, rating the level and an
//   exercise, the theory exam date, editing and deleting a note, the tandem
//   and appointment switches, and all of it again after a reload.
// - the rest of the control sheet (theory, altitude flights, the practical
//   exam), validating all flights at once, a note and an archiving that are
//   cancelled, and a student with more flights and notes than fit on a page.
//
// Every step's screen is compared with a screenshot baseline
// (student--<scenario>--<n>-<step>.png). The browser clock is fixed, so dates
// the app fills in itself (a new note, the printout) stay the same.
// Run with E2E_VIDEO=1 (npm run use-cases:video) to watch each scenario.
import type { Locator, Page } from '@playwright/test';
import { expect, expectPdf, expectScreen, expectSnackbar, open, psql, schoolId, test } from '../fixtures';
import { SEED } from '../seed-data.js';

const [STUDENT1, STUDENT2, STUDENT3, STUDENT4] = SEED.students;
const name = (s: { firstname: string; lastname: string }) => `${s.firstname} ${s.lastname}`;
const flightsOf = (i: number) => SEED.flights.filter((f) => f.student === i);
const INVITED = 'invited.student@local.test';
/** Logged by the student after being archived: an archived student must not show it. */
const AFTER_ARCHIVE = 'Nach dem Archivieren erfasst.';
const NOTE = { title: 'Theorieabend', text: 'Wetterkunde besprochen, Föhnlage erkannt.' };
const REJECT_COMMENT = 'Landung zu weit vom Ziel, bitte Volte nochmals üben.';
/** Student04 has no seeded flights or notes: the paging test gives it more than a page of each. */
const MANY_FLIGHTS = 21; // 20 per page
const MANY_NOTES = 6; // 5 per page
const manyFlight = (n: number) => `Übungsflug ${String(n).padStart(2, '0')}`;
const manyNote = (n: number) => `Notiz ${String(n).padStart(2, '0')}`;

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
  const student4 = `(select id from data.app_user where email = '${STUDENT4.email}')`;
  psql(`delete from data.flight where user_id = ${student4}`);
  psql(`delete from data.note where student_id in (select id from data.student where user_id = ${student4})`);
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

test('student with flight validation: control sheet, note, validate, reject, alone, print, archive', async ({ page, consoleErrors }) => {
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
    await expectPdf(page, page.getByRole('button', { name: 'Flugbuch drucken' }), 'student--validation--08-print');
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

test('student details: sorting, level, ratings, exam date, edit and delete a note, tandem and appointment switches', async ({ page, consoleErrors }) => {
  test.setTimeout(90_000);
  const shot = (n: string) => expectScreen(page, `student--details--${n}`);
  const studentUser = (email: string) => `(select id from data.app_user where email = '${email}')`;
  const sheet = (column: string, table: string, join: string) =>
    psql(`select coalesce(t.${column}::text, '') from data.control_sheet c join data.${table} t on t.id = c."${join}" where c.user_id = ${studentUser(STUDENT1.email)}`);
  const student = () => psql(`select "isTandem" || '|' || "isAppointmentActive" from data.student where user_id = ${studentUser(STUDENT1.email)}`);
  const listNames = () => page.locator('.fb-student-row');
  const sortBy = page.getByRole('combobox', { name: 'Sortieren nach' });
  const levelCard = page.locator('.fb-card--level');

  await test.step('sort the list: most flights, most to check', async () => {
    await openStudents(page);
    await sortBy.click();
    await page.getByRole('option', { name: 'Anzahl Flüge (absteigend)' }).click();
    await expect(listNames().nth(0)).toContainText(name(STUDENT2)); // one validated flight
    await sortBy.click();
    await page.getByRole('option', { name: 'Anzahl nicht validierter Flüge' }).click();
    for (const [i, s] of [STUDENT1, STUDENT2, STUDENT3].entries()) await expect(listNames().nth(i)).toContainText(name(s));
    await expect(listNames().nth(0).locator('.fb-pill-danger')).toHaveText('3 zu prüfen');
    await shot('1-sorted');
  });

  await test.step('rate the level', async () => {
    await addControlSheet(page, STUDENT1.email);
    await expect(levelCard).toContainText('0/3 bewertet');
    const star = levelCard.getByRole('button', { name: 'Start: Bewertung 2 von 3' });
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/control-sheet/.test(r.url()));
    await star.click();
    expect((await saved).ok()).toBe(true);
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(levelCard.getByRole('button', { name: 'Start: Bewertung 3 von 3' })).toHaveAttribute('aria-pressed', 'false');
    await expect(levelCard).toContainText('1/3 bewertet');
    await expect.poll(() => sheet('start', 'level', 'levelId')).toBe('2');
  });

  await test.step('rate an exercise of the training hill', async () => {
    await controlSheetCard(page).getByRole('button', { name: 'Übungshang 0/18', exact: true }).click();
    const star = controlSheetCard(page).getByRole('button', { name: 'Auslegen: Bewertung 3 von 3' });
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/control-sheet/.test(r.url()));
    await star.click();
    expect((await saved).ok()).toBe(true);
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(controlSheetCard(page).getByRole('button', { name: 'Übungshang 1/18', exact: true })).toBeVisible();
    await expect.poll(() => sheet('auslegen', 'training_hill', 'trainingHillId')).toBe('3');
    await shot('2-ratings');
  });

  await test.step('set the theory exam date', async () => {
    const exams = page.locator('.fb-exam-row', { hasText: 'Theorie bestanden am' });
    await expect(exams).toContainText('Nicht gesetzt');
    await exams.getByRole('button', { name: 'Datum setzen' }).click();
    const calendar = page.locator('mat-calendar');
    await expect(calendar).toBeVisible(); // October 2026: the browser's today
    const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/control-sheet/.test(r.url()));
    await calendar.locator('.mat-calendar-body-cell-content', { hasText: /^\s*15\s*$/ }).click();
    expect((await saved).ok()).toBe(true);
    await expect(calendar).toBeHidden();
    await expect(exams).toContainText('15.10.2026');
    await expect(exams.getByRole('button', { name: 'Ändern' })).toBeVisible();
    await expect.poll(() => psql(`select pass_theory_exam from data.control_sheet where user_id = ${studentUser(STUDENT1.email)}`)).toBe('2026-10-15');
    await shot('3-exam-date');
  });

  await test.step('edit a note', async () => {
    await addNote(page, STUDENT1.email);
    const edited = 'Wetterkunde besprochen, Föhnlage und Bise erkannt.';
    await notesCard(page).getByRole('button', { name: 'Notiz bearbeiten' }).click();
    const form = notesCard(page).locator('.fb-note-row--editing');
    await expect(form.locator('textarea[formcontrolname="text"]')).toHaveValue(NOTE.text);
    await form.locator('textarea[formcontrolname="text"]').fill(edited);
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/notes\?/.test(r.url()));
    await form.getByRole('button', { name: 'Speichern' }).click();
    await reloaded;
    await expect(form).toBeHidden();
    await expect(notesCard(page).getByText(edited)).toBeVisible();
    await expect(notesCard(page).getByText(NOTE.text, { exact: true })).toHaveCount(0);
    expect(notesOf(STUDENT1.email)).toBe(`${NOTE.title} / ${edited}`);
  });

  await test.step('delete it', async () => {
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/notes\?/.test(r.url()));
    await notesCard(page).getByRole('button', { name: 'Notiz löschen' }).click();
    await reloaded;
    await expect(notesCard(page).getByText('Noch keine Notizen')).toBeVisible();
    expect(notesOf(STUDENT1.email)).toBe('');
  });

  await test.step('a tandem student', async () => {
    const tandem = page.getByRole('switch', { name: 'Tandem' });
    await expect(tandem).toHaveAttribute('aria-checked', 'false');
    // Only archived students have the appointment switch.
    await expect(page.getByRole('switch', { name: 'Termine weiterhin ersichtlich?' })).toHaveCount(0);
    await tandem.click();
    await expect.poll(student).toBe('true|true');
    await expect(tandem).toHaveAttribute('aria-checked', 'true');
    await page.mouse.move(0, 0);
    await shot('4-tandem');
  });

  await test.step('after a reload: as stored; a tandem student only has tandem flights', async () => {
    await open(page, '/students');
    await expect(detailName(page)).toHaveText(name(STUDENT1));
    await expect(page.getByRole('switch', { name: 'Tandem' })).toHaveAttribute('aria-checked', 'true');
    // Flown with a solo glider: neither listed nor to check.
    await expect(page.locator('mat-card', { has: page.getByRole('heading', { name: 'Flüge', exact: true }) }).getByText('Keine Daten')).toBeVisible();
    await expect(listRow(page, STUDENT1).locator('.fb-pill-danger')).toHaveCount(0);
    await expect(levelCard.getByRole('button', { name: 'Start: Bewertung 2 von 3' })).toHaveAttribute('aria-pressed', 'true');
    await expect(controlSheetCard(page).getByRole('button', { name: 'Übungshang 1/18', exact: true })).toBeVisible();
    await expect(page.locator('.fb-exam-row', { hasText: 'Theorie bestanden am' })).toContainText('15.10.2026');
  });

  await test.step('archived (in the database): appointments no longer shown to the student', async () => {
    psql(`update data.student set "isArchived" = true where user_id = ${studentUser(STUDENT1.email)}`);
    await open(page, '/students');
    await expect(detailName(page)).toHaveText(name(STUDENT2)); // the first active student now
    await page.getByRole('tab', { name: /Archiviert/ }).click();
    await expect(detailName(page)).toHaveText(name(STUDENT1));
    const appointments = page.getByRole('switch', { name: 'Termine weiterhin ersichtlich?' });
    await expect(appointments).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: 'Tandem' })).toBeDisabled();
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/appointment-access$/.test(r.url()));
    await appointments.click();
    expect((await saved).ok()).toBe(true);
    await expect(appointments).toHaveAttribute('aria-checked', 'false');
    await expect.poll(student).toBe('true|false');
    await page.mouse.move(0, 0);
    await shot('5-archived-appointments');
  });

  expect(consoleErrors).toEqual([]);
});

test('student: theory and altitude ratings, practical exam, validate all, cancelled note and archiving', async ({ page, consoleErrors }) => {
  test.setTimeout(90_000);
  const shot = (n: string) => expectScreen(page, `student--more--${n}`);
  const studentUser = `(select id from data.app_user where email = '${STUDENT1.email}')`;
  const sheet = (column: string, table: string, join: string) =>
    psql(`select coalesce(t.${column}::text, '') from data.control_sheet c join data.${table} t on t.id = c."${join}" where c.user_id = ${studentUser}`);
  const isControlSheetPost = (r: { request(): { method(): string }; url(): string }) => r.request().method() === 'POST' && /\/control-sheet/.test(r.url());

  await test.step('rate a theory subject', async () => {
    await openStudents(page);
    await addControlSheet(page, STUDENT1.email);
    await controlSheetCard(page).getByRole('button', { name: 'Theorie 0/5', exact: true }).click();
    const star = controlSheetCard(page).getByRole('button', { name: 'Wetterkunde: Bewertung 2 von 3' });
    const saved = page.waitForResponse(isControlSheetPost);
    await star.click();
    expect((await saved).ok()).toBe(true);
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(controlSheetCard(page).getByRole('button', { name: 'Theorie 1/5', exact: true })).toBeVisible();
    await expect.poll(() => sheet('wetterkunde', 'theory', 'theoryId')).toBe('2');
  });

  await test.step('rate an altitude flight exercise', async () => {
    await controlSheetCard(page).getByRole('button', { name: 'Höhenflüge 0/30', exact: true }).click();
    const star = controlSheetCard(page).getByRole('button', { name: 'Enge Kreise: Bewertung 3 von 3' });
    const saved = page.waitForResponse(isControlSheetPost);
    await star.click();
    expect((await saved).ok()).toBe(true);
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(controlSheetCard(page).getByRole('button', { name: 'Höhenflüge 1/30', exact: true })).toBeVisible();
    await expect.poll(() => sheet('engekreise', 'altitude_flight', 'altitudeFlightId')).toBe('3');
    await page.mouse.move(0, 0);
    await shot('1-ratings');
  });

  await test.step('set the practical exam date', async () => {
    const exam = page.locator('.fb-exam-row', { hasText: 'Praxis bestanden am' });
    await expect(exam).toContainText('Nicht gesetzt');
    await exam.getByRole('button', { name: 'Datum setzen' }).click();
    const calendar = page.locator('mat-calendar');
    await expect(calendar).toBeVisible();
    const saved = page.waitForResponse(isControlSheetPost);
    await calendar.locator('.mat-calendar-body-cell-content', { hasText: /^\s*20\s*$/ }).click();
    expect((await saved).ok()).toBe(true);
    await expect(calendar).toBeHidden();
    await expect(exam).toContainText('20.10.2026');
    await expect(exam.getByRole('button', { name: 'Ändern' })).toBeVisible();
    await expect.poll(() => psql(`select pass_practice_exam from data.control_sheet where user_id = ${studentUser}`)).toBe('2026-10-20');
  });

  await test.step('validate all flights at once', async () => {
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/flights\/validate-all$/.test(r.url()));
    await page.getByRole('button', { name: 'Alle validieren' }).click();
    expect((await saved).ok()).toBe(true);
    for (const f of flightsOf(0)) await expect(flightRow(page, f.description).locator('.fb-state-pill')).toHaveText('Validiert');
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(/^3\s*\/ 50$/);
    await expect(listRow(page, STUDENT1)).toContainText('3 Flüge');
    await expect(listRow(page, STUDENT1).locator('.fb-pill-danger')).toHaveCount(0);
    await expectSnackbar(page, 'Änderung gespeichert');
    for (const f of flightsOf(0)) expect(dbFlight(f.description).state).toBe('VALIDATED');
    await page.mouse.move(0, 0);
    await shot('2-all-validated');
  });

  await test.step('a note started, then cancelled: nothing is stored', async () => {
    await notesCard(page).getByRole('button', { name: 'Notiz hinzufügen' }).click();
    const form = notesCard(page).locator('.fb-note-row--editing');
    await form.locator('input[formcontrolname="title"]').fill(NOTE.title);
    await form.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(form).toBeHidden();
    await expect(notesCard(page).getByText('Noch keine Notizen')).toBeVisible();
    expect(notesOf(STUDENT1.email)).toBe('');
  });

  await test.step('archiving cancelled: the student stays active', async () => {
    await page.getByRole('button', { name: 'Schüler*in archivieren' }).click();
    const dialog = page.locator('mat-dialog-container');
    await expect(dialog.getByRole('heading', { name: `Möchtest du ${name(STUDENT1)} wirklich archivieren?` })).toBeVisible();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog).toBeHidden();
    await expect(listRow(page, STUDENT1)).toBeVisible();
    await expect(detailName(page)).toHaveText(name(STUDENT1));
    expect(psql(`select "isArchived" from data.student where user_id = ${studentUser}`)).toBe('f');
  });
  expect(consoleErrors).toEqual([]);
});

test('student with more flights and notes than fit on a page: paging', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `student--paging--${n}`);
  const student4 = `(select id from data.app_user where email = '${STUDENT4.email}')`;
  // Flown with Student01's glider between the seeded places, one a day: the newest first.
  psql(`insert into data.flight (user_id, glider_id, start_id, landing_id, date, time, km, description, shv_alone)
        select ${student4}, f.glider_id, f.start_id, f.landing_id, date '2026-07-01' + n, '00:10:00', 1, 'Übungsflug ' || lpad(n::text, 2, '0'), false
        from data.flight f, generate_series(1, ${MANY_FLIGHTS}) n where f.description = '${flightsOf(0)[0].description}'`);
  psql(`insert into data.note (date, title, text, timestamp, student_id)
        select date '2026-08-01' + n, 'Notiz ' || lpad(n::text, 2, '0'), 'Besprochen am Tag ' || n, now(), s.id
        from data.student s, generate_series(1, ${MANY_NOTES}) n where s.user_id = ${student4}`);
  const flightsCard = page.locator('mat-card', { has: page.getByRole('heading', { name: 'Flüge', exact: true }) });
  const flightPager = flightsCard.locator('mat-paginator');
  const notePager = notesCard(page).locator('mat-paginator');

  await test.step('the first page of each: the newest 20 flights, 5 notes', async () => {
    await openStudents(page);
    await listRow(page, STUDENT4).click();
    await expect(detailName(page)).toHaveText(name(STUDENT4));
    await expect(flightsCard.locator('tr.mat-mdc-row')).toHaveCount(20);
    await expect(flightRow(page, manyFlight(MANY_FLIGHTS))).toBeVisible();
    await expect(flightRow(page, manyFlight(1))).toHaveCount(0);
    await expect(flightPager).toContainText('1 - 20 von 21');
    await expect(notesCard(page).locator('.fb-note-row')).toHaveCount(5);
    await expect(notesCard(page).getByText(manyNote(MANY_NOTES), { exact: false })).toBeVisible();
    await expect(notePager).toContainText('1 - 5 von 6');
  });

  await test.step('the next page of flights: the oldest', async () => {
    const loaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/flights\?/.test(r.url()) && r.url().includes('offset=20'));
    await flightPager.getByRole('button', { name: 'Next page' }).click();
    expect((await loaded).ok()).toBe(true);
    await expect(flightsCard.locator('tr.mat-mdc-row')).toHaveCount(1);
    await expect(flightRow(page, manyFlight(1))).toBeVisible();
    await expect(flightPager).toContainText('21 - 21 von 21');
  });

  await test.step('the next page of notes: the oldest', async () => {
    const loaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/notes\?/.test(r.url()) && r.url().includes('offset=5'));
    await notePager.getByRole('button', { name: 'Next page' }).click();
    expect((await loaded).ok()).toBe(true);
    await expect(notesCard(page).locator('.fb-note-row')).toHaveCount(1);
    await expect(notesCard(page).getByText(manyNote(1), { exact: false })).toBeVisible();
    await expect(notePager).toContainText('6 - 6 von 6');
    await page.mouse.move(0, 0);
    await shot('1-last-pages');
  });

  await test.step('another student: back to the first page', async () => {
    await selectStudent(page, STUDENT2, flightsOf(1));
    await expect(flightPager).toContainText('1 - 2 von 2');
    await listRow(page, STUDENT4).click();
    await expect(detailName(page)).toHaveText(name(STUDENT4));
    await expect(flightsCard.locator('tr.mat-mdc-row')).toHaveCount(20);
    await expect(flightPager).toContainText('1 - 20 von 21');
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

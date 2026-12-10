// Use case: an instructor plans the school's appointments.
//
// - with appointment types (the usual way): three types with their own
//   defaults are set up in the configuration; an appointment takes them over
//   from its type, gets a max number of participants, two students and two
//   guests. Students subscribe through the student API (the mobile app's),
//   some with a comment, more than there are places: the registrations show
//   the waiting list, and when a subscriber leaves the first one waiting moves
//   up. The appointment is confirmed and its registration list printed. With
//   more appointments around (upcoming and past), the state and instructor
//   filters and the calendar (dates, type colours, a type dropped on a day).
// - without appointment types: the form without type, waiting list, edit,
//   print.
// - deleting an appointment.
// - the edit dialog's other ways out: participants removed and cancelled
//   (nothing changes), removed and saved, deleting called off; opening an
//   appointment from the calendar; more appointments than fit on a page.
//
// Every date is relative to today, so the use case runs on any day. Their
// screenshots show those dates: compare.sh records the baselines in the same
// run, a baseline from another day does not match.
// Every step's screen is compared with a screenshot baseline
// (appointment--<scenario>--<n>-<step>.png).
// Run with E2E_VIDEO=1 (npm run use-cases:video) to watch each scenario.
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, expectPdf, expectScreen, expectSnackbar, open, psql, schoolId, test, tokenFor } from '../fixtures';
import fs from 'node:fs';
import path from 'node:path';
import { API_URL, SEED } from '../seed-data.js';

const name = (u: { firstname: string; lastname: string }) => `${u.firstname} ${u.lastname}`;
const IVO = name(SEED.instructor);
const CORINNE = name(SEED.coInstructor);
const S = SEED.students; // S[0] = Student01 …

// --- dates: today (UTC, as the app's "upcoming"/"past" split) ± n days ------

const TODAY = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const day = (n: number) => new Date(TODAY.getTime() + n * 24 * 3600 * 1000);
const pad = (n: number) => String(n).padStart(2, '0');
/** As typed in and shown by the date fields. */
const dmy = (d: Date) => `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
/** As FullCalendar's day cells carry it (data-date). */
const ymd = (d: Date) => d.toISOString().slice(0, 10);

// --- the school's appointment types ------------------------------------------

type Type = { name: string; color: string; rgb: string; meetingPoint: string; time: string; deadlineDays: number; deadlineHours: number; maxPeople: number; instructor?: string };
const HOEHENFLUG: Type = { name: 'Höhenflüge', color: '#e4572e', rgb: 'rgb(228, 87, 46)', meetingPoint: 'Talstation Niederbauen', time: '08:30', deadlineDays: 1, deadlineHours: 0, maxPeople: 6, instructor: IVO };
const THEORIE: Type = { name: 'Theorie', color: '#2e86ab', rgb: 'rgb(46, 134, 171)', meetingPoint: 'Schulungsraum Emmetten', time: '19:00', deadlineDays: 0, deadlineHours: 4, maxPeople: 12, instructor: CORINNE };
const GROUNDHANDLING: Type = { name: 'Groundhandling', color: '#3bb273', rgb: 'rgb(59, 178, 115)', meetingPoint: 'Übungswiese Seelisberg', time: '14:00', deadlineDays: 2, deadlineHours: 0, maxPeople: 8 };
const TYPES = [HOEHENFLUG, THEORIE, GROUNDHANDLING];

// --- data ----------------------------------------------------------------

const appointments = () => `select id from data.appointment where school_id = ${schoolId()}`;

/** No appointments or types, comments on subscriptions off: as seeded. */
function cleanUp() {
  psql(`delete from data.subscription where appointment_id in (${appointments()})`);
  psql(`delete from data.guest_subscription where appointment_id in (${appointments()})`);
  psql(`delete from data.appointment where school_id = ${schoolId()}`);
  psql(`delete from data.appointment_type where school_id = ${schoolId()}`);
  psql(`update data.school set config = config #- '{schoolModule,commentsOnSubscription}' where id = ${schoolId()}`);
}
test.beforeEach(cleanUp); // a run that was interrupted may have left data behind
test.afterEach(cleanUp);

// --- baselines are only valid on the day they were recorded -----------------

/**
 * The screenshots show dates relative to today, so a baseline from another
 * day can't match (or matches by luck, under the pixel tolerance). A run that
 * records the baselines notes the day next to them; any other run on a
 * different day stops here with what to do, instead of a pixel diff.
 */
test.beforeAll(({}, testInfo) => {
  const marker = testInfo.snapshotPath('appointment.recorded-on');
  const today = ymd(TODAY);
  const dir = path.dirname(marker);
  const hasBaselines = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.startsWith('appointment--') && f.endsWith('.png'));
  const recording = testInfo.config.updateSnapshots === 'all' || testInfo.config.updateSnapshots === 'changed';
  if (recording || !hasBaselines) {
    // Recording now (--update-snapshots, or the first run records missing ones).
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(marker, today + '\n');
    return;
  }
  const recordedOn = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : 'an unknown day';
  if (recordedOn !== today) {
    throw new Error(
      `The appointment baselines are from ${recordedOn}, today is ${today}: their dates are relative to the day ` +
        `they were recorded, so they can't match. Re-record them: ./compare.sh, or ` +
        `npx playwright test tests/use-case/appointment.spec.ts --update-snapshots`,
    );
  }
});

const userId = (email: string) => `(select id from data.app_user where email = '${email}')`;
const typeId = (t: Type) => `(select id from data.appointment_type where school_id = ${schoolId()} and name = '${t.name}')`;
const appointmentAt = (meetingPoint: string) => Number(psql(`select id from data.appointment where meeting_point = '${meetingPoint}'`));

/** Another appointment, straight into the database: `days` from today at 08:00 UTC. */
function insertAppointment(a: { days: number; type: Type; state: string; meetingPoint: string; instructor?: string }) {
  psql(`insert into data.appointment (scheduling, meeting_point, max_people, state, school_id, instructor_id, appointment_type_id)
        values ('${ymd(day(a.days))} 08:00+00', '${a.meetingPoint}', ${a.type.maxPeople}, '${a.state}', ${schoolId()},
                ${a.instructor ? userId(a.instructor) : 'null'}, ${typeId(a.type)})`);
}

const studentApi = (schoolAppointment: number) => `${API_URL}/student/schools/${schoolId()}/appointments/${schoolAppointment}/subscriptions`;

/** The student subscribes in the mobile app (same API call). */
async function subscribe(request: APIRequestContext, appointmentId: number, email: string, comment?: string) {
  const response = await request.post(studentApi(appointmentId), {
    headers: { Authorization: `Bearer ${tokenFor(email)}` },
    data: comment ? { comment } : {},
  });
  expect(response.status(), `${email} subscribes`).toBe(201);
}

/** The student cancels the subscription in the mobile app. */
async function unsubscribe(request: APIRequestContext, appointmentId: number, email: string) {
  const response = await request.delete(studentApi(appointmentId), { headers: { Authorization: `Bearer ${tokenFor(email)}` } });
  expect(response.status(), `${email} unsubscribes`).toBe(204);
}

const dbAppointment = (id: number) => {
  const [state, maxPeople, subscriptions, guests] = psql(
    `select a.state, a.max_people,
            (select count(*) from data.subscription s where s.appointment_id = a.id),
            (select count(*) from data.guest_subscription g where g.appointment_id = a.id)
     from data.appointment a where a.id = ${id}`,
  ).split('|');
  return { state, maxPeople: Number(maxPeople), subscriptions: Number(subscriptions), guests: Number(guests) };
};

// --- screen --------------------------------------------------------------

const dialog = (page: Page) => page.locator('mat-dialog-container');
const row = (page: Page, meetingPoint: string) => page.locator('tr.mat-mdc-row', { hasText: meetingPoint });
const cell = (r: Locator, column: string) => r.locator(`.mat-column-${column}`);
const tab = (page: Page, label: 'Kommende' | 'Vergangene') => page.getByRole('tab', { name: new RegExp(`^${label}`) });
const stateChip = (page: Page, label: string) => page.locator('.fb-state-chips').getByRole('button', { name: label, exact: true });
const shownMeetingPoints = (page: Page) => page.locator('tr.mat-mdc-row .mat-column-meetingPoint');

async function openAppointments(page: Page) {
  await open(page, '/appointments');
  await expect(page.getByRole('heading', { name: 'Termine' })).toBeVisible();
  await expect(tab(page, 'Kommende')).toHaveAttribute('aria-selected', 'true');
}

/** The list again (the page does not poll), on the upcoming tab. */
async function reloadAppointments(page: Page, meetingPoint: string) {
  await page.reload();
  await expect(row(page, meetingPoint)).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
}

async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function addStudents(page: Page, students: { firstname: string; lastname: string }[]) {
  const rows = dialog(page).getByRole('combobox', { name: 'Schüler*in' });
  for (const s of students) {
    // Zoneless: the new row renders on the next frame, not before click() returns.
    const count = await rows.count();
    await dialog(page).getByRole('button', { name: 'Schüler*in anmelden', exact: true }).click();
    await expect(rows).toHaveCount(count + 1);
    await choose(page, rows.last(), name(s));
  }
}

async function addGuests(page: Page, guests: { firstname: string; lastname: string }[]) {
  const firstnames = dialog(page).locator('input[formcontrolname="firstname"]');
  for (const g of guests) {
    // Zoneless: the new row renders on the next frame, not before click() returns.
    const count = await firstnames.count();
    await dialog(page).getByRole('button', { name: 'Gastschüler*in anmelden', exact: true }).click();
    await expect(firstnames).toHaveCount(count + 1);
    await firstnames.last().fill(g.firstname);
    await dialog(page).locator('input[formcontrolname="lastname"]').last().fill(g.lastname);
  }
}

/**
 * Saves the appointment dialog and waits for the list to reload. An edited row
 * shows the edited values as soon as the dialog closes, but registrations and
 * waiting list come with the reload only.
 *
 * `whileSaving` runs once the dialog has closed, with the save request held
 * back: what it sees comes from the dialog, not from the reloaded list.
 */
async function save(page: Page, method: 'POST' | 'PUT', whileSaving?: () => Promise<void>) {
  const SAVE = /\/instructor\/schools\/\d+\/appointments(\/\d+)?$/;
  let release = () => {};
  if (whileSaving) {
    const held = new Promise<void>((r) => (release = r));
    await page.route(SAVE, async (route) => {
      if (route.request().method() === method) await held;
      await route.fallback();
    });
  }
  const saved = page.waitForResponse((r) => r.request().method() === method && SAVE.test(r.url()));
  const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/instructor\/schools\/\d+\/appointments\?/.test(r.url()));
  await dialog(page).getByRole('button', { name: 'Speichern' }).click();
  if (whileSaving) {
    await expect(dialog(page)).toBeHidden();
    try {
      await whileSaving();
    } finally {
      release();
      await page.unroute(SAVE);
    }
  }
  expect((await saved).status()).toBe(method === 'POST' ? 201 : 200);
  await expect(dialog(page)).toBeHidden();
  expect((await reloaded).status()).toBe(200);
}

/** The registrations dialog: who has a place, who waits, the guests. */
async function expectRegistrations(page: Page, r: Locator, expected: { title: string; subscribed: string[]; comments: string[]; waiting: string[]; guests: string[] }) {
  await r.getByRole('button', { name: 'Anmeldungen anzeigen' }).click();
  const d = dialog(page);
  await expect(d.getByRole('heading').first()).toHaveText(expected.title);
  const lists = d.locator('.subscription-list');
  await expect(lists.nth(0).locator('.subscription-title')).toHaveText(expected.subscribed);
  await expect(d.locator('.subscription-comment')).toHaveText(expected.comments);
  if (expected.waiting.length) {
    await expect(d.getByRole('heading', { name: 'Warteliste' })).toBeVisible();
    await expect(lists.nth(1).locator('.subscription-title')).toHaveText(expected.waiting);
  } else {
    await expect(d.getByRole('heading', { name: 'Warteliste' })).toHaveCount(0);
  }
  await expect(d.locator('.subscription-item')).toHaveText(expected.guests);
}

/**
 * Scrolls the form to its end. The app scrolls each added row into view
 * smoothly; setting the position ends that, so the screenshot doesn't catch
 * the form mid-scroll.
 */
async function toDialogBottom(page: Page) {
  const content = dialog(page).locator('mat-dialog-content');
  await expect.poll(() => content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollHeight - el.clientHeight - el.scrollTop;
  })).toBeLessThan(1);
}

/** The pointer rests on the last button clicked: move it away, so its tooltip goes. */
async function noTooltip(page: Page) {
  await page.mouse.move(0, 0);
  await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
}

async function closeDialog(page: Page) {
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
}

async function openEdit(page: Page, r: Locator) {
  await r.getByRole('button', { name: 'Termin bearbeiten' }).click();
  await expect(dialog(page).getByRole('heading', { name: 'Termin' })).toBeVisible();
}

// --- calendar ------------------------------------------------------------

const calendarDay = (page: Page, d: Date) => page.locator(`td.fc-daygrid-day[data-date="${ymd(d)}"]`);

/** Pages the calendar (from the current month) until the day's cell is shown. */
async function showDay(page: Page, d: Date) {
  const button = page.locator(d < TODAY ? '.fc-prev-button' : '.fc-next-button');
  for (let i = 0; i < 3 && !(await calendarDay(page, d).count()); i++) {
    await button.click();
  }
  await expect(calendarDay(page, d)).toBeVisible();
}

async function expectCalendarEvent(page: Page, d: Date, type: Type) {
  await page.locator('.fc-today-button').click({ force: true }); // disabled while on the current month
  await showDay(page, d);
  const event = calendarDay(page, d).locator('.fc-event', { hasText: type.name });
  await expect(event, `${type.name} on ${ymd(d)}`).toBeVisible();
  await expect(event).toHaveCSS('background-color', type.rgb);
}

// --- scenarios -----------------------------------------------------------

test('appointments with types: defaults, waiting list, confirm, print, filters, calendar', async ({ page, request, consoleErrors }) => {
  test.setTimeout(180_000);
  const shot = (n: string) => expectScreen(page, `appointment--types--${n}`);
  const MAIN = HOEHENFLUG.meetingPoint; // the appointment this use case follows
  const MAIN_DAY = day(7);
  const GUESTS = [{ firstname: 'Gina', lastname: 'Gast' }, { firstname: 'Gustav', lastname: 'Gast' }];
  const COMMENT_3 = 'Komme mit dem Zug, erst um 9 Uhr da.';
  const COMMENT_5 = 'Bringe meinen eigenen Schirm mit.';
  const COMMENT_6 = 'Falls ein Platz frei wird, gerne.';
  let mainId = 0;

  await test.step('configuration: three appointment types with their defaults', async () => {
    await open(page, '/configuration');
    const card = page.locator('fb-appointment-type');
    await expect(card.getByText('Keine Terminarten vorhanden.')).toBeVisible();

    for (const t of TYPES) {
      await card.getByRole('button', { name: 'Hinzufügen' }).click();
      const d = dialog(page);
      await expect(d.getByRole('heading', { name: 'Hinzufügen' })).toBeVisible();
      await d.locator('input[formcontrolname="name"]').fill(t.name);
      await d.locator('input[formcontrolname="color"]').fill(t.color);
      await d.locator('input[formcontrolname="meetingPoint"]').fill(t.meetingPoint);
      await d.locator('input[formcontrolname="time"]').fill(t.time);
      if (t.deadlineDays) await d.locator('input[formcontrolname="deadlineDays"]').fill(String(t.deadlineDays));
      if (t.deadlineHours) await d.locator('input[formcontrolname="deadlineHours"]').fill(String(t.deadlineHours));
      await d.locator('input[formcontrolname="maxPeople"]').fill(String(t.maxPeople));
      if (t.instructor) await choose(page, d.locator('mat-select[formcontrolname="instructor"]'), t.instructor);
      if (t === HOEHENFLUG) await shot('01-type-dialog');
      const created = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/appointment-types'));
      await d.getByRole('button', { name: 'Speichern' }).click();
      expect((await created).status()).toBe(201);
      await expect(d).toBeHidden();
      await expect(card.locator('tr.mat-mdc-row', { hasText: t.name })).toBeVisible();
    }
    expect(psql(`select name || ' ' || color || ' ' || meeting_point || ' ' || time || ' ' || coalesce(deadline_offset_hours, 0) || ' ' || max_people
                 from data.appointment_type where school_id = ${schoolId()} order by id`).split('\n')).toEqual(
      TYPES.map((t) => `${t.name} ${t.color} ${t.meetingPoint} ${t.time}:00 ${t.deadlineDays * 24 + t.deadlineHours} ${t.maxPeople}`),
    );

    // Students may leave a comment when they subscribe.
    const comments = page.getByRole('switch', { name: 'Kommentar bei Anmeldung' });
    await comments.click();
    await expect(comments).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => psql(`select config->'schoolModule'->>'commentsOnSubscription' from data.school where id = ${schoolId()}`)).toBe('true');
    await card.scrollIntoViewIfNeeded();
    await shot('02-types');
  });

  await test.step('new appointment: the type fills in its defaults', async () => {
    await page.getByRole('link', { name: 'Termine' }).first().click();
    await expect(tab(page, 'Kommende')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Keine Termine')).toBeVisible();
    await page.getByRole('button', { name: 'Neuer Termin' }).click();
    const d = dialog(page);
    await choose(page, d.locator('mat-select[formcontrolname="type"]'), HOEHENFLUG.name);
    await d.locator('input[formcontrolname="date"]').fill(dmy(MAIN_DAY));
    await d.locator('input[formcontrolname="date"]').blur();

    await expect(d.locator('mat-select[formcontrolname="state"]')).toHaveText('Angesagt');
    await expect(d.locator('input[formcontrolname="time"]')).toHaveValue(HOEHENFLUG.time);
    await expect(d.locator('input[formcontrolname="meetingPoint"]')).toHaveValue(HOEHENFLUG.meetingPoint);
    await expect(d.locator('input[formcontrolname="maxPeople"]')).toHaveValue(String(HOEHENFLUG.maxPeople));
    await expect(d.locator('mat-select[formcontrolname="instructor"]')).toHaveText(IVO);
    // Deadline: one day before.
    await expect(d.locator('input[formcontrolname="deadline"]')).toHaveValue(dmy(day(6)));
    await expect(d.locator('input[formcontrolname="deadlineTime"]')).toHaveValue(HOEHENFLUG.time);
    await shot('03-type-defaults');
  });

  await test.step('max 4 participants, two students and two guests, save', async () => {
    const d = dialog(page);
    await d.locator('input[formcontrolname="maxPeople"]').fill('4');
    await addStudents(page, [S[0], S[1]]);
    await addGuests(page, GUESTS);
    await toDialogBottom(page);
    await noTooltip(page);
    await shot('04-participants');
    await save(page, 'POST');

    const r = row(page, MAIN);
    await expect(r).toBeVisible();
    await expect(cell(r, 'scheduling')).toContainText(`${MAIN_DAY.getUTCDate()}`);
    await expect(cell(r, 'scheduling')).toContainText(HOEHENFLUG.time);
    await expect(cell(r, 'state')).toHaveText('Angesagt');
    await expect(cell(r, 'type')).toHaveText(HOEHENFLUG.name);
    await expect(cell(r, 'instructor')).toHaveText(IVO);
    await expect(cell(r, 'countSubscription')).toHaveText(/^2\s*\/4$/);
    await expect(cell(r, 'countGuestSubscription')).toHaveText('+2');
    await expect(cell(r, 'countWaitinglist')).toHaveText('-');
    mainId = appointmentAt(MAIN);
    expect(dbAppointment(mainId)).toEqual({ state: 'ANNOUNCED', maxPeople: 4, subscriptions: 2, guests: 2 });
    // Saved together, both subscriptions have the same timestamp, which is
    // what the API orders by: put them in the order they were added, so the
    // registrations (and their screenshots) don't swap between runs.
    psql(`update data.subscription set timestamp = timestamp - interval '1 second'
          where appointment_id = ${mainId} and user_id = ${userId(S[0].email)}`);
    expect(psql(`select to_char(scheduling at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' / ' || to_char(deadline at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
                 from data.appointment where id = ${mainId}`)).toBe(`${ymd(MAIN_DAY)} ${HOEHENFLUG.time} / ${ymd(day(6))} ${HOEHENFLUG.time}`);
    await shot('05-saved');
  });

  await test.step('more appointments, upcoming and past', async () => {
    insertAppointment({ days: 3, type: THEORIE, state: 'CONFIRMED', meetingPoint: 'Hotel Seeblick', instructor: SEED.coInstructor.email });
    insertAppointment({ days: 10, type: GROUNDHANDLING, state: 'ANNOUNCED', meetingPoint: GROUNDHANDLING.meetingPoint });
    insertAppointment({ days: 14, type: HOEHENFLUG, state: 'CANCELED', meetingPoint: 'Klewenalp', instructor: SEED.instructor.email });
    insertAppointment({ days: -5, type: THEORIE, state: 'CONFIRMED', meetingPoint: 'Restaurant Post', instructor: SEED.coInstructor.email });
    insertAppointment({ days: -12, type: HOEHENFLUG, state: 'CONFIRMED', meetingPoint: 'Fronalpstock', instructor: SEED.instructor.email });
    insertAppointment({ days: -20, type: GROUNDHANDLING, state: 'CANCELED', meetingPoint: 'Wiese Beckenried' });
  });

  await test.step('students subscribe in the app, more than there are places', async () => {
    await subscribe(request, mainId, S[2].email, COMMENT_3);
    await subscribe(request, mainId, S[3].email);
    await subscribe(request, mainId, S[4].email, COMMENT_5);
    await subscribe(request, mainId, S[5].email, COMMENT_6);

    await reloadAppointments(page, MAIN);
    await expect(shownMeetingPoints(page)).toHaveText(['Hotel Seeblick', MAIN, GROUNDHANDLING.meetingPoint, 'Klewenalp']);
    await expect(tab(page, 'Kommende')).toContainText('4');
    await expect(tab(page, 'Vergangene')).toContainText('3');
    const r = row(page, MAIN);
    await expect(cell(r, 'countSubscription')).toHaveText(/^4\s*\/4$/);
    await expect(cell(r, 'countWaitinglist')).toHaveText('2');
    await shot('06-list-full');
  });

  await test.step('registrations: four with a place, two waiting, two guests', async () => {
    await expectRegistrations(page, row(page, MAIN), {
      title: '4/4 Anmeldungen',
      subscribed: [S[0], S[1], S[2], S[3]].map(name),
      comments: [COMMENT_3, COMMENT_5, COMMENT_6],
      waiting: [S[4], S[5]].map(name),
      guests: GUESTS.map(name),
    });
    await shot('07-registrations');
    await closeDialog(page);
  });

  await test.step('a student leaves: the first one waiting gets the place', async () => {
    await unsubscribe(request, mainId, S[2].email);
    await reloadAppointments(page, MAIN);
    await expect(cell(row(page, MAIN), 'countWaitinglist')).toHaveText('1');
    await expectRegistrations(page, row(page, MAIN), {
      title: '4/4 Anmeldungen',
      subscribed: [S[0], S[1], S[3], S[4]].map(name),
      comments: [COMMENT_5, COMMENT_6],
      waiting: [S[5]].map(name),
      guests: GUESTS.map(name),
    });
    await shot('08-registrations-moved-up');
    await closeDialog(page);
  });

  await test.step('edit: confirm the appointment', async () => {
    await openEdit(page, row(page, MAIN));
    const d = dialog(page);
    for (const s of [S[0], S[1], S[3], S[4], S[5]]) await expect(d.getByText(name(s), { exact: true })).toBeVisible();
    await choose(page, d.locator('mat-select[formcontrolname="state"]'), 'Bestätigt');
    await shot('09-edit-confirm');
    await save(page, 'PUT');
    await expect(cell(row(page, MAIN), 'state')).toHaveText('Bestätigt');
    expect(dbAppointment(mainId)).toEqual({ state: 'CONFIRMED', maxPeople: 4, subscriptions: 5, guests: 2 });
    await shot('10-confirmed');
  });

  await test.step('print the registration list (no waiting list, with the guests)', async () => {
    await expectPdf(page, row(page, MAIN).getByRole('button', { name: 'Anmeldeliste drucken' }), 'appointment--types--11-print');
  });

  await test.step('filter by state', async () => {
    await stateChip(page, 'Bestätigt').click();
    await expect(shownMeetingPoints(page)).toHaveText(['Hotel Seeblick', MAIN]);
    await shot('12-filter-confirmed');
    await stateChip(page, 'Angesagt').click(); // replaces the other state
    await expect(shownMeetingPoints(page)).toHaveText([GROUNDHANDLING.meetingPoint]);
    await stateChip(page, 'Abgesagt').click();
    await expect(shownMeetingPoints(page)).toHaveText(['Klewenalp']);
    await tab(page, 'Vergangene').click();
    await expect(shownMeetingPoints(page)).toHaveText(['Wiese Beckenried']);
    await stateChip(page, 'Abgesagt').click(); // off again
    await expect(shownMeetingPoints(page)).toHaveText(['Restaurant Post', 'Fronalpstock', 'Wiese Beckenried']); // newest first
    await shot('13-past');
  });

  await test.step('filter by instructor', async () => {
    const instructor = page.locator('.fb-instructor-select mat-select');
    await choose(page, instructor, CORINNE);
    await expect(shownMeetingPoints(page)).toHaveText(['Restaurant Post']);
    await expect(tab(page, 'Vergangene')).toContainText('1');
    await expect(tab(page, 'Kommende')).toContainText('1');
    await tab(page, 'Kommende').click();
    await expect(shownMeetingPoints(page)).toHaveText(['Hotel Seeblick']);
    await shot('14-filter-instructor');
    await choose(page, instructor, IVO);
    await expect(shownMeetingPoints(page)).toHaveText([MAIN, 'Klewenalp']);
    await choose(page, instructor, 'Alle');
    await expect(shownMeetingPoints(page)).toHaveText(['Hotel Seeblick', MAIN, GROUNDHANDLING.meetingPoint, 'Klewenalp']);
  });

  await test.step('calendar: every appointment on its day, in its type colour', async () => {
    await page.getByRole('button', { name: 'Kalender' }).click();
    await expect(page.locator('full-calendar')).toBeVisible();
    // The types (by name) can be dragged onto a day.
    await expect(page.locator('#draggable-events .draggable-event-item')).toHaveText(TYPES.map((t) => t.name).sort());
    for (const [n, type] of [[3, THEORIE], [7, HOEHENFLUG], [10, GROUNDHANDLING], [14, HOEHENFLUG], [-5, THEORIE], [-12, HOEHENFLUG], [-20, GROUNDHANDLING]] as const) {
      await expectCalendarEvent(page, day(n), type);
    }
    await page.locator('.fc-today-button').click({ force: true });
    await expect(calendarDay(page, TODAY)).toHaveClass(/fc-day-today/);
    await page.mouse.move(0, 0);
    await shot('15-calendar');
  });

  let dropDay = TODAY;
  await test.step('calendar: drop a type on a day creates an appointment', async () => {
    // The last day shown is always after today (the month view ends with the
    // week after the month's last day).
    const target = page.locator('td.fc-daygrid-day').last();
    dropDay = new Date(`${await target.getAttribute('data-date')}T00:00:00Z`);
    const source = page.locator('#draggable-events .draggable-event-item', { hasText: THEORIE.name });
    const created = page.waitForResponse((r) => r.request().method() === 'POST' && /\/appointments$/.test(r.url()));
    const from = (await source.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + 20, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await page.mouse.up();
    expect((await created).status()).toBe(201);
    await expect(calendarDay(page, dropDay).locator('.fc-event', { hasText: THEORIE.name })).toHaveCSS('background-color', THEORIE.rgb);
    // The type's defaults: time, meeting point, max, instructor, deadline 4 hours before.
    expect(psql(`select to_char(a.scheduling at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' / ' || to_char(a.deadline at time zone 'UTC', 'HH24:MI')
                   || ' / ' || a.meeting_point || ' / ' || a.max_people || ' / ' || a.state || ' / ' || u.lastname
                 from data.appointment a join data.app_user u on u.id = a.instructor_id where a.meeting_point = '${THEORIE.meetingPoint}'`))
      .toBe(`${ymd(dropDay)} 19:00 / 15:00 / ${THEORIE.meetingPoint} / ${THEORIE.maxPeople} / ANNOUNCED / ${SEED.coInstructor.lastname}`);
    await page.mouse.move(0, 0);
    await shot('16-calendar-dropped');
  });

  await test.step('back to the list: the dropped appointment is there', async () => {
    await page.getByRole('button', { name: 'Kalender' }).click();
    await expect(tab(page, 'Kommende')).toHaveAttribute('aria-selected', 'true');
    const r = row(page, THEORIE.meetingPoint);
    await expect(r).toBeVisible();
    await expect(cell(r, 'scheduling')).toContainText(`${dropDay.getUTCDate()}`);
    await expect(cell(r, 'scheduling')).toContainText(THEORIE.time);
    await expect(cell(r, 'type')).toHaveText(THEORIE.name);
    await expect(cell(r, 'instructor')).toHaveText(CORINNE);
    await expect(cell(r, 'countSubscription')).toHaveText(/^0\s*\/12$/);
    await expect(shownMeetingPoints(page)).toHaveCount(5);
    await shot('17-list-dropped');
  });
  expect(consoleErrors).toEqual([]);
});

test('appointment without types: waiting list, edit, print', async ({ page, request, consoleErrors }) => {
  test.setTimeout(90_000);
  const shot = (n: string) => expectScreen(page, `appointment--no-type--${n}`);
  const MEETING = 'Bergstation Klewenalp';
  const THE_DAY = day(5);
  let id = 0;

  await test.step('new appointment: no type to choose, everything by hand', async () => {
    await openAppointments(page);
    await expect(page.getByRole('columnheader', { name: 'Terminart' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Neuer Termin' }).click();
    const d = dialog(page);
    await expect(d.locator('mat-select[formcontrolname="type"]')).toHaveCount(0);
    await d.locator('input[formcontrolname="date"]').fill(dmy(THE_DAY));
    await d.locator('input[formcontrolname="time"]').fill('18:00');
    await d.locator('input[formcontrolname="meetingPoint"]').fill(MEETING);
    await choose(page, d.locator('mat-select[formcontrolname="instructor"]'), CORINNE);
    await d.locator('input[formcontrolname="takeOffCoordinatorText"]').fill('Sepp Starthelfer');
    await d.locator('input[formcontrolname="maxPeople"]').fill('2');
    await d.locator('textarea[formcontrolname="description"]').fill('Abendflug bei Bise.');
    // Without a type the deadline is the appointment itself.
    await expect(d.locator('input[formcontrolname="deadline"]')).toHaveValue(dmy(THE_DAY));
    await expect(d.locator('input[formcontrolname="deadlineTime"]')).toHaveValue('18:00');
    await addStudents(page, [S[6]]);
    await toDialogBottom(page);
    await noTooltip(page);
    await shot('1-form');
    await save(page, 'POST');
    const r = row(page, MEETING);
    await expect(cell(r, 'state')).toHaveText('Angesagt');
    await expect(cell(r, 'takeOffCoordinator')).toHaveText('Sepp Starthelfer');
    await expect(cell(r, 'countSubscription')).toHaveText(/^1\s*\/2$/);
    id = appointmentAt(MEETING);
    expect(psql(`select appointment_type_id is null from data.appointment where id = ${id}`)).toBe('t');
  });

  await test.step('two students subscribe in the app: one waits', async () => {
    await subscribe(request, id, S[7].email);
    await subscribe(request, id, S[8].email);
    await reloadAppointments(page, MEETING);
    await expect(cell(row(page, MEETING), 'countWaitinglist')).toHaveText('1');
    await expectRegistrations(page, row(page, MEETING), {
      title: '2/2 Anmeldungen',
      subscribed: [S[6], S[7]].map(name),
      comments: [],
      waiting: [S[8]].map(name),
      guests: [],
    });
    await shot('2-registrations');
    await closeDialog(page);
  });

  await test.step('edit: one more place, nobody waits', async () => {
    await openEdit(page, row(page, MEETING));
    await expect(dialog(page).locator('input[formcontrolname="meetingPoint"]')).toHaveValue(MEETING);
    await dialog(page).locator('input[formcontrolname="maxPeople"]').fill('3');
    await shot('3-edit');
    const r = row(page, MEETING);
    // The new maximum shows at once; who has a place changes with the reload.
    await save(page, 'PUT', () => expect(cell(r, 'countSubscription')).toHaveText(/^2\s*\/3$/));
    await expect(cell(r, 'countSubscription')).toHaveText(/^3\s*\/3$/);
    await expect(cell(r, 'countWaitinglist')).toHaveText('-');
    expect(dbAppointment(id)).toEqual({ state: 'ANNOUNCED', maxPeople: 3, subscriptions: 3, guests: 0 });
    await expectRegistrations(page, r, { title: '3/3 Anmeldungen', subscribed: [S[6], S[7], S[8]].map(name), comments: [], waiting: [], guests: [] });
    await closeDialog(page);
    await shot('4-list');
  });

  await test.step('print the registration list', async () => {
    await expectPdf(page, row(page, MEETING).getByRole('button', { name: 'Anmeldeliste drucken' }), 'appointment--no-type--5-print');
  });
  expect(consoleErrors).toEqual([]);
});

test('delete an appointment', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `appointment--delete--${n}`);
  const MEETING = 'Treffpunkt Parkplatz';
  const THE_DAY = day(4);

  await test.step('add an appointment', async () => {
    await openAppointments(page);
    await page.getByRole('button', { name: 'Neuer Termin' }).click();
    await dialog(page).locator('input[formcontrolname="date"]').fill(dmy(THE_DAY));
    await dialog(page).locator('input[formcontrolname="time"]').fill('09:00');
    await dialog(page).locator('input[formcontrolname="meetingPoint"]').fill(MEETING);
    await save(page, 'POST');
    await expect(row(page, MEETING)).toBeVisible();
    await expect(tab(page, 'Kommende')).toContainText('1');
    await shot('1-list');
  });

  await test.step('delete it: confirm in the dialog', async () => {
    await openEdit(page, row(page, MEETING));
    await dialog(page).getByRole('button', { name: 'Löschen' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(`Termin vom ${dmy(THE_DAY)} um 09:00 löschen?`);
    await expect(confirm).toContainText('Es ist niemand angemeldet, daher wird niemand benachrichtigt.');
    await shot('2-confirm');
    await confirm.getByRole('button', { name: 'Termin löschen' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  await test.step('gone from the list and the database', async () => {
    await expectSnackbar(page, 'Termin gelöscht');
    await expect(row(page, MEETING)).toHaveCount(0);
    await expect(page.getByText('Keine Termine')).toBeVisible();
    await expect(tab(page, 'Kommende')).toContainText('0');
    expect(psql(`select count(*) from data.appointment where school_id = ${schoolId()}`)).toBe('0');
    await shot('3-deleted');
  });
  expect(consoleErrors).toEqual([]);
});

test('edit dialog: remove participants (cancelled, then saved), keep instead of delete, open from the calendar, paging', async ({ page, consoleErrors }) => {
  test.setTimeout(90_000);
  const shot = (n: string) => expectScreen(page, `appointment--edit--${n}`);
  const MEETING = 'Landeplatz Emmetten';
  const THE_DAY = day(3);
  // Rows of the two sections; a saved subscriber shows as a name, not a choice.
  const students = () => dialog(page).locator('.fb-subscription-section').nth(0).locator('.fb-subscription-row');
  const guests = () => dialog(page).locator('.fb-subscription-section').nth(1).locator('.fb-subscription-row');
  const remove = (rows: Locator, n: number) => rows.nth(n).getByRole('button', { name: 'Anmeldung entfernen' });
  let id = 0;

  await test.step('an appointment with two students and two guests', async () => {
    await openAppointments(page);
    await page.getByRole('button', { name: 'Neuer Termin' }).click();
    const d = dialog(page);
    await d.locator('input[formcontrolname="date"]').fill(dmy(THE_DAY));
    await d.locator('input[formcontrolname="time"]').fill('10:00');
    await d.locator('input[formcontrolname="meetingPoint"]').fill(MEETING);
    await d.locator('input[formcontrolname="maxPeople"]').fill('6');
    await addStudents(page, [S[0], S[1]]);
    await addGuests(page, [{ firstname: 'Gabi', lastname: 'Gast' }, { firstname: 'Gerd', lastname: 'Gast' }]);
    await save(page, 'POST');
    id = appointmentAt(MEETING);
    expect(dbAppointment(id)).toMatchObject({ subscriptions: 2, guests: 2 });
  });

  await test.step('remove a student and a guest, then cancel: nothing changes', async () => {
    await openEdit(page, row(page, MEETING));
    await expect(students()).toHaveCount(2);
    await expect(guests()).toHaveCount(2);
    await remove(students(), 0).click();
    await expect(students()).toHaveCount(1);
    await remove(guests(), 0).click();
    await expect(guests()).toHaveCount(1);
    await dialog(page).locator('input[formcontrolname="maxPeople"]').fill('3');
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(cell(row(page, MEETING), 'countSubscription')).toHaveText(/^2\s*\/6$/);
    expect(dbAppointment(id)).toMatchObject({ maxPeople: 6, subscriptions: 2, guests: 2 });

    // Opened again: as stored, not as left in the cancelled dialog.
    await openEdit(page, row(page, MEETING));
    await expect(students()).toHaveCount(2);
    await expect(guests()).toHaveCount(2);
    await expect(dialog(page).locator('input[formcontrolname="maxPeople"]')).toHaveValue('6');
  });

  await test.step('remove a student and a guest, then save', async () => {
    await remove(students(), 1).click();
    await expect(students()).toHaveCount(1);
    await remove(guests(), 1).click();
    await expect(guests()).toHaveCount(1);
    await expect(students().first()).toContainText(name(S[0]));
    await expect(guests().first().locator('input[formcontrolname="firstname"]')).toHaveValue('Gabi');
    await toDialogBottom(page);
    await noTooltip(page);
    await shot('1-removed');
    await save(page, 'PUT');
    await expect(cell(row(page, MEETING), 'countSubscription')).toHaveText(/^1\s*\/6$/);
    expect(dbAppointment(id)).toMatchObject({ maxPeople: 6, subscriptions: 1, guests: 1 });
    expect(psql(`select firstname from data.guest_subscription where appointment_id = ${id}`)).toBe('Gabi');
  });

  await test.step('delete, then keep it: back to the form, nothing deleted', async () => {
    await openEdit(page, row(page, MEETING));
    await dialog(page).getByRole('button', { name: 'Löschen' }).click();
    const keep = dialog(page).getByRole('button', { name: 'Termin behalten' });
    await expect(keep).toBeFocused(); // the safe choice
    await keep.click();
    await expect(keep).toBeHidden();
    await expect(dialog(page).locator('input[formcontrolname="meetingPoint"]')).toHaveValue(MEETING);
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(psql(`select count(*) from data.appointment where id = ${id}`)).toBe('1');
  });

  await test.step('calendar: a click on the appointment opens it', async () => {
    await page.getByRole('button', { name: 'Kalender' }).click();
    await expect(page.locator('full-calendar')).toBeVisible();
    await showDay(page, THE_DAY);
    await calendarDay(page, THE_DAY).locator('.fc-event').click();
    await expect(dialog(page).getByRole('heading', { name: 'Termin' })).toBeVisible();
    await expect(dialog(page).locator('input[formcontrolname="meetingPoint"]')).toHaveValue(MEETING);
    await expect(students()).toHaveCount(1);
    await closeDialog(page);
    await page.getByRole('button', { name: 'Kalender' }).click();
    await expect(row(page, MEETING)).toBeVisible();
  });

  await test.step('more than a page: 20 per page', async () => {
    // Twenty more, all after the first one (the list is by date).
    psql(`insert into data.appointment (scheduling, meeting_point, max_people, state, school_id)
          select '${ymd(day(4))} 08:00+00'::timestamptz + n * interval '1 day', 'Treffpunkt ' || lpad(n::text, 2, '0'), 4, 'ANNOUNCED', ${schoolId()}
          from generate_series(1, 20) n`);
    await reloadAppointments(page, MEETING);
    const pager = page.locator('mat-paginator');
    await expect(shownMeetingPoints(page)).toHaveCount(20);
    await expect(pager).toContainText('1 - 20 von 21');
    await expect(tab(page, 'Kommende')).toContainText('21');
    const loaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/appointments\?/.test(r.url()) && r.url().includes('offset=20'));
    await pager.getByRole('button', { name: 'Next page' }).click();
    expect((await loaded).ok()).toBe(true);
    await expect(shownMeetingPoints(page)).toHaveText(['Treffpunkt 20']);
    await expect(pager).toContainText('21 - 21 von 21');
    await noTooltip(page);
    await shot('2-second-page');
  });
  expect(consoleErrors).toEqual([]);
});

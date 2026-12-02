// Use case: an instructor exports data.
//
// - the instructor's training days (header → download icon): the month's
//   appointments as a PDF, and a filter that finds nothing.
// - the tandem pilots' flights and passenger confirmations as Excel files:
//   one pilot (from the pilot's page) and all pilots, for a date range.
//
// The browser clock is fixed (22.10.2026): both dialogs start with the
// current month. The data is in the database with fixed dates: October 2026,
// and one of each in September, outside the month. The Excel files are read
// back and compared cell by cell; the PDF is screenshotted.
import { createRequire } from 'node:module';
import type { Download, Page } from '@playwright/test';
import { expect, expectPdf, expectScreen, open, psql, schoolId, test } from '../fixtures';
import { SEED } from '../seed-data.js';

// The app's own xlsx package reads the files it wrote.
const XLSX = createRequire(import.meta.url)('../../../node_modules/xlsx');

const PILOT = SEED.tandemPilot;
const PILOT_NAME = `${PILOT.firstname} ${PILOT.lastname}`;
const TODAY = new Date('2026-10-22T10:00:00+02:00');

// --- appointments of the instructor ----------------------------------------

const TYPE = 'Höhenflugtag';
// The PDF lists who registered: appointments without registrations are left
// out of it.
const [S1, S2, S3] = SEED.students;
const APPOINTMENTS = [
  { at: '2026-10-10 08:00+00', meetingPoint: 'Export: Talstation Niederbauen', state: 'CONFIRMED', students: [S1, S2] },
  { at: '2026-10-24 08:00+00', meetingPoint: 'Export: Parkplatz Emmetten', state: 'ANNOUNCED', students: [S3] },
  // Not in October: not exported.
  { at: '2026-09-26 08:00+00', meetingPoint: 'Export: Talstation September', state: 'CONFIRMED', students: [S1] },
];

// --- tandem flights and passengers -------------------------------------------

const TICKET = { key: 'e2e-ticket', label: 'Ticketnummer', type: 'text', required: false, disabled: false };
const FLIGHTS = [
  { date: '2026-10-03', time: '00:18:00', description: 'Export: Abendflug mit Passagier.', ticket: 'T-1003', paid: 180 },
  { date: '2026-10-17', time: '00:25:00', description: 'Export: Thermikflug.', ticket: 'T-1017' },
  { date: '2026-09-27', time: '00:12:00', description: 'Export: Flug im September.', ticket: 'T-0927' },
];
const PASSENGERS = [
  { date: '2026-10-03', firstname: 'Paula', lastname: 'Passagier', email: 'paula.passagier@local.test', phone: '+41 79 123 45 67', place: 'Emmetten', canUseData: true },
  { date: '2026-09-27', firstname: 'Peter', lastname: 'Plausch', email: 'peter.plausch@local.test', phone: '+41 78 765 43 21', place: 'Emmetten', canUseData: false },
];
const OCTOBER = (d: { date: string }) => d.date.startsWith('2026-10');

// --- data ----------------------------------------------------------------

const instructor = `(select id from data.app_user where email = '${SEED.instructor.email}')`;
const pilot = `(select id from data.app_user where email = '${PILOT.email}')`;

function cleanUp() {
  psql(`delete from data.subscription where appointment_id in (select id from data.appointment where meeting_point like 'Export: %')`);
  psql(`delete from data.appointment where meeting_point like 'Export: %'`);
  psql(`delete from data.appointment_type where school_id = ${schoolId()} and name = '${TYPE}'`);
  psql(`delete from data.passenger_confirmation where user_id = ${pilot}`);
  psql(`delete from data.flight where user_id = ${pilot}`);
  psql(`delete from data.glider where user_id = ${pilot}`);
  psql(`delete from data.place where user_id = ${pilot}`);
  psql(`update data.school set config = config #- '{tandemModule,flightConfig}' where id = ${schoolId()}`);
}

function seed() {
  psql(`insert into data.appointment_type (name, school_id, color) values ('${TYPE}', ${schoolId()}, '#1976d2')`);
  for (const a of APPOINTMENTS) {
    psql(`insert into data.appointment (scheduling, meeting_point, max_people, state, school_id, instructor_id, appointment_type_id)
          values ('${a.at}', '${a.meetingPoint}', 8, '${a.state}', ${schoolId()}, ${instructor},
                  (select id from data.appointment_type where school_id = ${schoolId()} and name = '${TYPE}'))`);
    for (const student of a.students) {
      psql(`insert into data.subscription (appointment_id, user_id)
            values ((select id from data.appointment where meeting_point = '${a.meetingPoint}'), (select id from data.app_user where email = '${student.email}'))`);
    }
  }

  psql(`update data.school set config = jsonb_set(config, '{tandemModule,flightConfig}', '${JSON.stringify({ customFields: [TICKET] })}')
        where id = ${schoolId()}`);
  const glider = psql(`insert into data.glider (user_id, brand, name, tandem) values (${pilot}, 'Advance', 'Bi Beta 6', true) returning id`);
  const start = psql(`insert into data.place (user_id, name, altitude, country) values (${pilot}, 'Niederbauen', 1590, 'ch') returning id`);
  const landing = psql(`insert into data.place (user_id, name, altitude, country) values (${pilot}, 'Emmetten', 780, 'ch') returning id`);
  for (const f of FLIGHTS) {
    const values = JSON.stringify([{ key: TICKET.key, value: f.ticket }]);
    psql(`insert into data.flight (user_id, glider_id, start_id, landing_id, date, time, km, description, tandem_school_id,
            tandem_school_custom_values, tandem_school_payment_state, tandem_school_payment_amount)
          values (${pilot}, ${glider}, ${start}, ${landing}, '${f.date}', '${f.time}', 3, '${f.description}', ${schoolId()},
                  '${values}', ${f.paid ? "'PAID'" : 'null'}, ${f.paid ?? 'null'})`);
  }
  for (const p of PASSENGERS) {
    psql(`insert into data.passenger_confirmation (firstname, lastname, email, phone, place, date, signature, signature_mime_type,
            can_use_data, timestamp, user_id, tandem_school_id, validated)
          values ('${p.firstname}', '${p.lastname}', '${p.email}', '${p.phone}', '${p.place}', '${p.date}', 'e2e', 'image/png',
                  ${p.canUseData}, now(), ${pilot}, ${schoolId()}, true)`);
  }
}

test.beforeEach(async ({ page }) => {
  cleanUp(); // a run that was interrupted may have left changes behind
  seed();
  await page.clock.setFixedTime(TODAY);
});
test.afterEach(cleanUp);

// --- screen --------------------------------------------------------------

const dialog = (page: Page) => page.locator('mat-dialog-container');
const dmy = (iso: string) => iso.split('-').reverse().join('.');

/** Reads every sheet of a downloaded .xlsx as rows of cells. */
async function sheets(download: Download): Promise<Record<string, unknown[][]>> {
  const book = XLSX.read(await download.createReadStream().then(async (s) => {
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }));
  return Object.fromEntries(book.SheetNames.map((n: string) => [n, XLSX.utils.sheet_to_json(book.Sheets[n], { header: 1, defval: '' })]));
}

const byDate = (rows: unknown[][], dateColumn: number) =>
  [...rows].sort((a, b) => String(a[dateColumn]).split('.').reverse().join().localeCompare(String(b[dateColumn]).split('.').reverse().join()));

const flightRow = (f: (typeof FLIGHTS)[number], withPilot: boolean) => [
  ...(withPilot ? [PILOT_NAME] : []), dmy(f.date), 'Niederbauen', 'Emmetten', f.time.slice(0, 5), f.description,
  f.paid ? 'Ausbezahlt' : 'Angefragt', f.paid ?? '', f.ticket,
];
const passengerRow = (p: (typeof PASSENGERS)[number], withPilot: boolean) => [
  ...(withPilot ? [PILOT_NAME] : []), dmy(p.date), `${p.firstname} ${p.lastname}`, p.place, p.phone, p.email, p.canUseData ? 'Ja' : 'Nein',
];

async function exportDialog(page: Page, title: string) {
  await expect(dialog(page).getByRole('heading', { name: title })).toBeVisible();
  // The current month, by default.
  await expect(dialog(page).getByLabel('Startdatum')).toHaveValue('01.10.2026');
  await expect(dialog(page).getByLabel('Enddatum')).toHaveValue('31.10.2026');
}

async function download(page: Page) {
  const file = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Exportieren' }).click();
  const d = await file;
  await expect(dialog(page)).toBeHidden();
  return d;
}

// --- scenarios -----------------------------------------------------------

test("the instructor's training days: the month as PDF, a filter without results", async ({ page, consoleErrors }) => {
  await open(page, '/students');

  await test.step('the dialog: this month, all schools and states', async () => {
    await page.getByRole('button', { name: 'Exportieren' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Schulungstage Exportieren' })).toBeVisible();
    await expect(dialog(page).getByLabel('Von')).toHaveValue('01.10.2026');
    await expect(dialog(page).getByLabel('Bis')).toHaveValue('31.10.2026');
    await page.mouse.move(0, 0);
    await expectScreen(page, 'export--training-days--1-dialog');
  });

  await test.step('cancelled appointments only: there are none', async () => {
    await dialog(page).getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Abgesagt' }).click();
    const loaded = page.waitForResponse((r) => /\/instructor\/appointments\?/.test(r.url()));
    await dialog(page).getByRole('button', { name: 'Exportieren' }).click();
    const url = new URL((await loaded).url());
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ from: '2026-10-01', to: '2026-10-31', state: 'CANCELED' });
    await expect(page.locator('.mat-mdc-snack-bar-container')).toContainText('Keine Termine in diesem Zeitraum');
    await expect(dialog(page)).toBeVisible(); // stays open to change the filter
  });

  await test.step('all states: the PDF with the two October appointments', async () => {
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await page.getByRole('button', { name: 'Exportieren' }).click();
    const loaded = page.waitForResponse((r) => /\/instructor\/appointments\?/.test(r.url()));
    await expectPdf(page, dialog(page).getByRole('button', { name: 'Exportieren' }), 'export--training-days--2-pdf');
    const body = await (await loaded).json();
    expect(body.entity.map((a: { meetingPoint: string }) => a.meetingPoint).sort()).toEqual(APPOINTMENTS.filter((a) => a.at.startsWith('2026-10')).map((a) => a.meetingPoint).sort());
    await expect(dialog(page)).toBeHidden();
  });
  expect(consoleErrors).toEqual([]);
});

test('tandem pilots: one pilot and all pilots as Excel files, for a date range', async ({ page, consoleErrors }) => {
  const octoberFlights = FLIGHTS.filter(OCTOBER);
  const octoberPassengers = PASSENGERS.filter(OCTOBER);
  const flightHeader = ['Datum', 'Start', 'Landung', 'Dauer', 'Beschreibung', 'Zahlungsstatus', 'Betrag', TICKET.label];
  const passengerHeader = ['Datum', 'Name', 'Ort', 'Telefon', 'E-Mail', 'Werbung'];

  await test.step("one pilot: this month's flights and passengers", async () => {
    await open(page, '/tandem-pilots');
    await page.locator('.fb-tandem-row', { hasText: PILOT_NAME }).click();
    await expect(page.locator('.fb-detail-header h1')).toHaveText(PILOT_NAME);
    await page.getByRole('button', { name: 'Pilotdaten exportieren', exact: true }).click();
    await exportDialog(page, 'Pilotdaten exportieren');
    await page.mouse.move(0, 0);
    await expectScreen(page, 'export--tandem--1-pilot-dialog');

    const file = await download(page);
    expect(file.suggestedFilename()).toBe(`tandem-pilot-${PILOT.firstname}-${PILOT.lastname}-2026-10-22.xlsx`);
    const book = await sheets(file);
    expect(Object.keys(book)).toEqual(['Flugdaten', 'Passagierbestätigungen']);
    const [flightHead, ...flights] = book['Flugdaten'];
    expect(flightHead).toEqual(['Pilotname', ...flightHeader]);
    expect(byDate(flights, 1)).toEqual(octoberFlights.map((f) => flightRow(f, true)));
    const [passengerHead, ...passengers] = book['Passagierbestätigungen'];
    expect(passengerHead).toEqual(['Pilotname', ...passengerHeader]);
    expect(passengers).toEqual(octoberPassengers.map((p) => passengerRow(p, true)));
  });

  await test.step('all pilots, from September: the September flight and passenger too', async () => {
    await page.getByRole('button', { name: 'Alle Pilotdaten exportieren' }).click();
    await exportDialog(page, 'Alle Pilotdaten exportieren');
    await dialog(page).getByLabel('Startdatum').fill('01.09.2026');
    await dialog(page).getByLabel('Startdatum').blur();
    await expect(dialog(page).getByLabel('Startdatum')).toHaveValue('01.09.2026');

    const file = await download(page);
    expect(file.suggestedFilename()).toBe('all-tandem-pilots-2026-10-22.xlsx');
    const book = await sheets(file);
    const [flightHead, ...flights] = book['Flugdaten'];
    expect(flightHead).toEqual(['Pilotname', ...flightHeader]);
    expect(byDate(flights, 1)).toEqual(byDate(FLIGHTS.map((f) => flightRow(f, true)), 1));
    const [, ...passengers] = book['Passagierbestätigungen'];
    expect(byDate(passengers, 1)).toEqual(byDate(PASSENGERS.map((p) => passengerRow(p, true)), 1));
  });
  expect(consoleErrors).toEqual([]);
});

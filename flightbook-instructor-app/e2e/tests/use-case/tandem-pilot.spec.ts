// Use case: a tandem school works with its tandem pilots.
//
// - adding a tandem pilot: the e-mail form sends an invitation (what the
//   invited pilot does next is enrollment.spec.ts).
// - additional flight fields: the school sets up one additional field of each
//   type in the configuration. The tandem pilot then logs flights with a
//   tandem glider and the school as tandem provider, filling in the fields
//   (the required ones must be there, the API refuses the flight otherwise),
//   and has passengers sign a confirmation for the school. On the pilot's
//   page the school sees the passenger confirmations and the flights with
//   the additional fields, marks one flight as paid out with the amount and
//   rejects another with a comment.
// - the pilots: sorting the list, archiving a pilot (cancelled first), the
//   archived tab (by keyboard), more flights and passengers than fit on a
//   page, and the payment and export dialogs cancelled.
//
// The tandem pilot's part happens in the mobile app; here it goes through the
// same API calls, signed in as the pilot (tokenFor). Every date is fixed (in
// the past), so the screens stay the same on any day.
// Every step's screen is compared with a screenshot baseline
// (tandem-pilot--<scenario>--<n>-<step>.png).
// Run with E2E_VIDEO=1 (npm run use-cases:video) to watch each scenario.
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { expect, expectScreen, expectSnackbar, open, psql, schoolId, test, tokenFor } from '../fixtures';
import { API_URL, SEED } from '../seed-data.js';

const PILOT = SEED.tandemPilot;
const PILOT_NAME = `${PILOT.firstname} ${PILOT.lastname}`;
const INVITED = 'invited.tandem@local.test';

// --- the school's additional fields: one of each type ------------------------

type Field = { label: string; type: 'Zahl' | 'Text' | 'Auswahl' | 'Ja/Nein' | 'Datum'; required: boolean; options?: string[] };
const WEIGHT: Field = { label: 'Gewicht Passagier (kg)', type: 'Zahl', required: true };
const TICKET: Field = { label: 'Ticketnummer', type: 'Text', required: true };
const OFFER: Field = { label: 'Angebot', type: 'Auswahl', required: true, options: ['Klassisch', 'Thermikflug', 'Fotoflug'] };
const VOUCHER: Field = { label: 'Gutschein', type: 'Ja/Nein', required: false };
const BOOKED: Field = { label: 'Buchungsdatum', type: 'Datum', required: false };
const FIELDS = [WEIGHT, TICKET, OFFER, VOUCHER, BOOKED];

// --- what the tandem pilot logs ------------------------------------------------

const GLIDER = { brand: 'Advance', name: 'Bi Beta 6', tandem: true };
type Values = Partial<Record<string, string | number | boolean>>; // by field label
type TandemFlight = { date: string; time: string; start: string; landing: string; description: string; school: boolean; values?: Values };
const PAID: TandemFlight = {
  date: '2026-09-20', time: '00:18', start: 'Niederbauen', landing: 'Emmetten', description: 'Ruhiger Abendflug mit Passagier.', school: true,
  values: { [WEIGHT.label]: 72, [TICKET.label]: 'T-2026-0417', [OFFER.label]: 'Klassisch', [VOUCHER.label]: true, [BOOKED.label]: '2026-09-01' },
};
// Only the required fields.
const REJECTED: TandemFlight = {
  date: '2026-09-21', time: '00:25', start: 'Niederbauen', landing: 'Emmetten', description: 'Thermikflug am Nachmittag.', school: true,
  values: { [WEIGHT.label]: 85, [TICKET.label]: 'T-2026-0422', [OFFER.label]: 'Thermikflug' },
};
const OPEN: TandemFlight = {
  date: '2026-09-27', time: '00:12', start: 'Klewenalp', landing: 'Beckenried', description: 'Fotoflug über dem See.', school: true,
  values: { [WEIGHT.label]: 64, [TICKET.label]: 'T-2026-0451', [OFFER.label]: 'Fotoflug', [VOUCHER.label]: false },
};
// No tandem provider: the pilot's own business, the school doesn't see it.
const PRIVATE: TandemFlight = { date: '2026-09-28', time: '00:20', start: 'Klewenalp', landing: 'Beckenried', description: 'Privater Flug mit einer Freundin.', school: false };
const SCHOOL_FLIGHTS = [PAID, REJECTED, OPEN];

type Passenger = { date: string; firstname: string; lastname: string; email: string; phone: string; place: string; canUseData: boolean; school: boolean };
const PASSENGERS: Passenger[] = [
  { date: '2026-09-20', firstname: 'Paula', lastname: 'Passagier', email: 'paula.passagier@local.test', phone: '+41 79 123 45 67', place: 'Emmetten', canUseData: true, school: true },
  { date: '2026-09-21', firstname: 'Peter', lastname: 'Plausch', email: 'peter.plausch@local.test', phone: '+41 78 765 43 21', place: 'Emmetten', canUseData: false, school: true },
  // Flown privately: not the school's.
  { date: '2026-09-28', firstname: 'Franziska', lastname: 'Freundin', email: 'franziska@local.test', phone: '+41 76 555 00 11', place: 'Beckenried', canUseData: true, school: false },
];
const SCHOOL_PASSENGERS = PASSENGERS.filter((p) => p.school);

/** Two more pilots, so the list has something to sort; one of them gets archived. */
const AXEL = { email: 'axel.zuber@local.test', firstname: 'Axel', lastname: 'Zuber' };
const ZOE = { email: 'zoe.ammann@local.test', firstname: 'Zoe', lastname: 'Ammann' };
const OTHER_PILOTS = [AXEL, ZOE];
const name = (u: { firstname: string; lastname: string }) => `${u.firstname} ${u.lastname}`;

const PAID_AMOUNT = '180';
const REJECT_COMMENT = 'Der Passagier hat den Flug direkt beim Piloten bezahlt.';

// --- data ----------------------------------------------------------------

const pilotUser = `(select id from data.app_user where email = '${PILOT.email}')`;

/** As seeded: the pilot has no glider, places, flights or passengers; the school no additional fields. */
function cleanUp() {
  psql(`delete from data.passenger_confirmation where user_id = ${pilotUser}`);
  psql(`delete from data.flight where user_id = ${pilotUser}`);
  psql(`delete from data.glider where user_id = ${pilotUser}`);
  psql(`delete from data.place where user_id = ${pilotUser}`);
  psql(`update data.school set config = config #- '{tandemModule,flightConfig}' where id = ${schoolId()}`);
  psql(`delete from data.enrollment where email = '${INVITED}'`);
  const others = OTHER_PILOTS.map((p) => `'${p.email}'`).join(',');
  psql(`delete from data.tandem_pilot where user_id in (select id from data.app_user where email in (${others}))`);
  psql(`delete from data.app_user where email in (${others})`);
}
test.beforeEach(cleanUp); // a run that was interrupted may have left data behind
test.afterEach(cleanUp);

/** The school's additional fields as stored, keyed by label. */
function storedFields(): Record<string, { key: string; type: string; required: boolean; disabled: boolean; options?: string[] }> {
  const fields = JSON.parse(psql(`select config->'tandemModule'->'flightConfig'->'customFields' from data.school where id = ${schoolId()}`) || '[]');
  return Object.fromEntries(fields.map((f: { label: string }) => [f.label, f]));
}

const dbFlight = (description: string) => {
  const [state, amount, comment, payer] = psql(
    `select coalesce(f.tandem_school_payment_state, ''), coalesce(f.tandem_school_payment_amount::text, ''),
            coalesce(f.tandem_school_payment_comment, ''), coalesce(u.email, '')
     from data.flight f left join data.app_user u on u.id = f.tandem_school_payment_user_id
     where f.description = '${description}'`,
  ).split('|');
  return { state, amount: amount ? Number(amount) : null, comment, payer };
};

// --- the tandem pilot, through the mobile app's API calls -------------------

/** A request as the tandem pilot (the mobile app sends the same). */
async function asPilot(request: APIRequestContext, method: 'get' | 'post', path: string, data?: object) {
  return request[method](`${API_URL}${path}`, { headers: { Authorization: `Bearer ${tokenFor(PILOT.email)}` }, data });
}

/** A school as GET /tandem-pilot/schools returns it: the provider choice in the flight form. */
type Provider = { id: number; name: string; configuration?: { tandemModule?: { flightConfig?: { customFields: { key: string; label: string; required: boolean }[] } } } };

/**
 * The flight form's body. Like the app, it sends the chosen provider as
 * returned by the API and the custom values by the provider's field keys.
 */
function flightBody(f: TandemFlight, gliderId: number, provider: Provider, values: Values | undefined = f.values) {
  const fields = provider.configuration?.tandemModule?.flightConfig?.customFields ?? [];
  const key = (label: string) => fields.find((field) => field.label === label)!.key;
  return {
    date: f.date, time: f.time, km: 0, description: f.description, shvAlone: false,
    start: { name: f.start }, landing: { name: f.landing }, glider: { id: gliderId },
    tandemSchoolData: f.school
      ? { tandemSchool: provider, schoolCustomValues: Object.entries(values ?? {}).map(([label, value]) => ({ key: key(label), value })) }
      : undefined,
  };
}

// A tiny PNG: the signature pad sends the drawing as a data URL.
const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

// --- screen --------------------------------------------------------------

const dialog = (page: Page) => page.locator('mat-dialog-container');
const flightRow = (page: Page, f: TandemFlight) => page.locator('.fb-card--flights tr.mat-mdc-row', { hasText: f.description });
const passengerRows = (page: Page) => page.locator('.fb-card--passengers tr.mat-mdc-row');
const tile = (page: Page, label: string) => page.locator('.fb-stat-tile', { hasText: label }).locator('.fb-stat-tile__value');

async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
}

/** The mouse goes out of the way: a tooltip from the last click must not end up in a screenshot. */
const noTooltip = async (page: Page) => {
  await page.mouse.move(0, 0);
  await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
};

async function addField(page: Page, field: Field, shot?: () => Promise<void>) {
  await page.getByRole('button', { name: 'Feld hinzufügen' }).click();
  const d = dialog(page);
  await expect(d.getByRole('heading', { name: 'Feld hinzufügen' })).toBeVisible();
  await d.locator('input[formcontrolname="label"]').fill(field.label);
  await choose(page, d.locator('mat-select[formcontrolname="type"]'), field.type);
  if (field.required) await d.getByRole('switch', { name: 'Erforderlich' }).click();
  for (const [i, option] of (field.options ?? []).entries()) {
    if (i > 0) await d.getByRole('button', { name: 'Option hinzufügen' }).click();
    await d.locator(".fb-option-item input").nth(i).fill(option);
  }
  await noTooltip(page);
  if (shot) await shot();
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/configuration'));
  await d.getByRole('button', { name: 'Speichern' }).click();
  expect((await saved).ok(), `${field.label} saved`).toBe(true);
  await expect(d).toBeHidden();
}

/**
 * The flights table is wider than the pane: the additional fields and the
 * payment come after the flight's own columns. Scrolls it to one end (polled:
 * a reload resets it).
 */
async function scrollFlights(page: Page, to: 'start' | 'end') {
  const scroller = page.locator('.fb-card--flights .fb-table-scroll');
  await expect.poll(() => scroller.evaluate((el, to) => {
    el.scrollLeft = to === 'end' ? el.scrollWidth : 0;
    return to === 'end' ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
  }, to)).toBe(0);
}

async function openPilot(page: Page) {
  await open(page, '/tandem-pilots');
  await page.locator('.fb-tandem-row', { hasText: PILOT_NAME }).click();
  await expect(page.locator('.fb-detail-header h1')).toHaveText(PILOT_NAME);
}

/** Pays out or rejects `f` in the payment dialog; the table reloads. */
async function payment(page: Page, f: TandemFlight, button: 'Als ausbezahlt markieren' | 'Zahlung ablehnen', input: { amount?: string; comment?: string }, shot: () => Promise<void>) {
  await flightRow(page, f).getByRole('button', { name: button }).click();
  const d = dialog(page);
  await expect(d.getByRole('heading', { name: 'Zahlungsstatus' })).toBeVisible();
  await expect(d.getByLabel('Betrag')).toHaveCount(input.amount === undefined ? 0 : 1);
  if (input.amount !== undefined) await d.getByLabel('Betrag').fill(input.amount);
  if (input.comment !== undefined) await d.getByLabel('Kommentar').fill(input.comment);
  await noTooltip(page);
  await shot();
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/tandem-pilots\/\d+\/flights\/\d+$/.test(r.url()));
  const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/tandem-pilots\/\d+\/flights\?/.test(r.url()));
  await d.getByRole('button', { name: 'Speichern' }).click();
  expect((await saved).ok(), `${f.description}: payment saved`).toBe(true);
  await reloaded;
  await expect(d).toBeHidden();
}

// --- the use cases -------------------------------------------------------

test('add a tandem pilot: the e-mail form sends an invitation', async ({ page, consoleErrors }) => {
  await open(page, '/tandem-pilots');

  await test.step('enter the e-mail', async () => {
    await page.getByRole('button', { name: 'Tandempilot hinzufügen' }).click();
    const d = dialog(page);
    await expect(d.getByRole('heading', { name: 'Tandempilot hinzufügen' })).toBeVisible();
    await d.locator('input[formcontrolname="email"]').fill(INVITED);
    await expectScreen(page, 'tandem-pilot--add--1-email-form');
    await d.getByRole('button', { name: 'Senden' }).click();
    await expect(d).toBeHidden();
  });

  await test.step('the request is sent: a notification says so', async () => {
    await expect(page.locator('.mat-mdc-snack-bar-container')).toContainText('Die Anfrage wurde gesendet');
    // Taken at once: the notification closes by itself after 2 s.
    await expectScreen(page, 'tandem-pilot--add--2-request-sent', { timeout: 1500 });
    await expect.poll(() => psql(`select type from data.enrollment where email = '${INVITED}'`), 'tandem pilot invitation stored').toBe('TANDEM_PILOT');
    await expectSnackbar(page, 'Die Anfrage wurde gesendet');
  });
  expect(consoleErrors).toEqual([]);
});

test('tandem flights with additional fields: configure, log, confirm passengers, pay out and reject', async ({ page, request, consoleErrors }) => {
  test.setTimeout(120_000);
  const shot = (n: string) => expectScreen(page, `tandem-pilot--flights--${n}`);

  await test.step('configuration: one additional field of each type', async () => {
    await open(page, '/configuration');
    await expect(page.getByRole('heading', { name: 'Tandem Zusatzfelder' })).toBeVisible();
    await expect(page.getByText('Keine Zusatzfelder vorhanden.')).toBeVisible();
    for (const field of FIELDS) {
      await addField(page, field, field === OFFER ? () => shot('01-field-dialog') : undefined);
    }
    const card = page.locator('fb-tandem-config');
    await expect(card.locator('tr.mat-mdc-row .mat-column-label')).toHaveText(FIELDS.map((f) => f.label));
    await expect(card.locator('tr.mat-mdc-row .mat-column-type')).toHaveText(FIELDS.map((f) => f.type));
    await card.scrollIntoViewIfNeeded();
    await shot('02-fields');

    const stored = storedFields();
    expect(Object.keys(stored)).toEqual(FIELDS.map((f) => f.label));
    for (const f of FIELDS) {
      expect(stored[f.label], f.label).toMatchObject({ required: f.required, disabled: false });
    }
    expect(stored[OFFER.label].options).toEqual(OFFER.options);
  });

  const provider = await test.step('tandem pilot: the school is offered as tandem provider, with its fields', async () => {
    const response = await asPilot(request, 'get', '/tandem-pilot/schools');
    expect(response.ok()).toBe(true);
    const schools: Provider[] = await response.json();
    const school = schools.find((s) => s.id === schoolId());
    expect(school?.name).toBe(SEED.school.name);
    // What the flight form shows once the school is chosen.
    expect(school?.configuration?.tandemModule?.flightConfig?.customFields.map((f) => [f.label, f.required])).toEqual(FIELDS.map((f) => [f.label, f.required]));
    return school!;
  });

  const glider = await test.step('tandem pilot: a tandem glider', async () => {
    const response = await asPilot(request, 'post', '/gliders', GLIDER);
    expect(response.ok(), 'tandem glider created').toBe(true);
    return (await response.json()).id as number;
  });

  await test.step('tandem pilot: a flight without the required fields is refused', async () => {
    const { [TICKET.label]: _, ...noTicket } = PAID.values!;
    const missing = await asPilot(request, 'post', '/flights', flightBody(PAID, glider, provider, noTicket));
    expect(missing.status()).toBe(400);
    expect((await missing.json()).message).toBe(`Required custom field '${storedFields()[TICKET.label].key}' is missing`);

    const wrongOption = await asPilot(request, 'post', '/flights', flightBody(PAID, glider, provider, { ...PAID.values, [OFFER.label]: 'Akro' }));
    expect(wrongOption.status()).toBe(400);
    expect((await wrongOption.json()).message).toContain('is not in allowed options: Klassisch, Thermikflug, Fotoflug');

    const wrongType = await asPilot(request, 'post', '/flights', flightBody(PAID, glider, provider, { ...PAID.values, [WEIGHT.label]: '72' }));
    expect(wrongType.status()).toBe(400);
    expect((await wrongType.json()).message).toContain("expects type 'number'");

    expect(psql(`select count(*) from data.flight where user_id = ${pilotUser}`)).toBe('0');
  });

  await test.step('tandem pilot: flights with the school as provider, and a private one', async () => {
    for (const f of [...SCHOOL_FLIGHTS, PRIVATE]) {
      const response = await asPilot(request, 'post', '/flights', flightBody(f, glider, provider));
      expect(response.ok(), `${f.description} logged`).toBe(true);
    }
  });

  await test.step('tandem pilot: passengers confirm, two for the school', async () => {
    for (const p of PASSENGERS) {
      const { school, ...fields } = p;
      const response = await asPilot(request, 'post', '/passenger-confirmations', {
        ...fields, signature: SIGNATURE, signatureMimeType: 'image/png', validated: true,
        ...(school ? { tandemSchool: provider } : {}), // the app leaves it out when none is chosen
      });
      expect(response.ok(), `${p.firstname} confirmed: ${await response.text()}`).toBe(true);
    }
  });

  await test.step("school: the pilot's passenger confirmations and flights, with the additional fields", async () => {
    await openPilot(page);
    await expect(tile(page, 'Anzahl Flüge')).toHaveText(String(SCHOOL_FLIGHTS.length));
    await expect(tile(page, 'Passagiere')).toHaveText(String(SCHOOL_PASSENGERS.length));

    await expect(passengerRows(page)).toHaveCount(SCHOOL_PASSENGERS.length);
    for (const p of SCHOOL_PASSENGERS) {
      const r = passengerRows(page).filter({ hasText: p.email });
      await expect(r.locator('.mat-column-name')).toHaveText(`${p.firstname} ${p.lastname}`);
      await expect(r.locator('.mat-column-phone')).toHaveText(p.phone);
      await expect(r.locator('.mat-column-place')).toHaveText(p.place);
      await expect(r.locator('.mat-column-canUseData')).toHaveText(p.canUseData ? 'Ja' : 'Nein');
    }

    const headers = page.locator('.fb-card--flights th.fb-custom-field-header');
    await expect(headers).toHaveText(FIELDS.map((f) => f.label));
    await expect(page.locator('.fb-card--flights tr.mat-mdc-row')).toHaveCount(SCHOOL_FLIGHTS.length);
    await expect(flightRow(page, PRIVATE)).toHaveCount(0);
    const stored = storedFields();
    const shown: Record<Field['type'], (v: unknown) => string> = {
      Zahl: String, Text: String, Auswahl: String,
      'Ja/Nein': (v) => (v ? 'Ja' : 'Nein'),
      Datum: (v) => (v as string).split('-').reverse().join('.'),
    };
    for (const f of SCHOOL_FLIGHTS) {
      const r = flightRow(page, f);
      await expect(r.locator('.mat-column-glider')).toHaveText(`${GLIDER.brand} ${GLIDER.name}`);
      await expect(r.locator('.mat-column-time')).toHaveText(f.time);
      await expect(r.locator('.mat-column-paymentState')).toHaveText('Angefragt');
      for (const field of FIELDS) {
        const value = f.values?.[field.label];
        await expect(r.locator(`.mat-column-${stored[field.label].key}`), `${f.description}: ${field.label}`).toHaveText(value === undefined ? '' : shown[field.type](value));
      }
    }
    await shot('03-pilot');
    await scrollFlights(page, 'end');
    await shot('04-pilot-fields');
    await scrollFlights(page, 'start');
  });

  await test.step('pay out a flight with the amount', async () => {
    await payment(page, PAID, 'Als ausbezahlt markieren', { amount: PAID_AMOUNT }, () => shot('05-pay-dialog'));
    const r = flightRow(page, PAID);
    await expect(r.locator('.mat-column-paymentState')).toHaveText('Ausbezahlt');
    await expect(r.locator('.mat-column-paymentAmount')).toHaveText(PAID_AMOUNT);
    await expect(r.locator('.mat-column-editor')).toHaveText(`${SEED.instructor.firstname[0]}. ${SEED.instructor.lastname}`);
    expect(dbFlight(PAID.description)).toEqual({ state: 'PAID', amount: Number(PAID_AMOUNT), comment: '', payer: SEED.instructor.email });
  });

  await test.step('reject a flight with a comment', async () => {
    await payment(page, REJECTED, 'Zahlung ablehnen', { comment: REJECT_COMMENT }, () => shot('06-reject-dialog'));
    const r = flightRow(page, REJECTED);
    await expect(r.locator('.mat-column-paymentState')).toHaveText('Abgelehnt');
    await expect(r.locator('.mat-column-paymentAmount')).toHaveText('');
    expect(dbFlight(REJECTED.description)).toEqual({ state: 'REJECTED', amount: null, comment: REJECT_COMMENT, payer: SEED.instructor.email });
    await expect(flightRow(page, OPEN).locator('.mat-column-paymentState')).toHaveText('Angefragt');
    expect(dbFlight(OPEN.description).state).toBe('');
    await noTooltip(page);
    await scrollFlights(page, 'end');
    await shot('07-paid-and-rejected');
  });

  await test.step("the rejection's comment shows on its state", async () => {
    await flightRow(page, REJECTED).locator('.mat-column-paymentState .fb-state-pill').hover();
    await expect(page.locator('.mat-mdc-tooltip')).toHaveText(REJECT_COMMENT);
    await shot('08-reject-comment');
  });
  expect(consoleErrors).toEqual([]);
});

test('tandem pilots: sort, archive (cancelled first), archived tab, paging, cancelled payment and export', async ({ page, request, consoleErrors }) => {
  test.setTimeout(90_000);
  const shot = (n: string) => expectScreen(page, `tandem-pilot--pilots--${n}`);
  for (const p of OTHER_PILOTS) {
    psql(`insert into data.app_user (email, firstname, lastname, enabled, created_at, validated_at, payment_exempted)
          values ('${p.email}', '${p.firstname}', '${p.lastname}', true, now(), now(), true)`);
    psql(`insert into data.tandem_pilot (user_id, school_id) values ((select id from data.app_user where email = '${p.email}'), ${schoolId()})`);
  }
  // Six school flights and six passengers: one more than a page (5) of each.
  const response = await asPilot(request, 'get', '/tandem-pilot/schools');
  const provider = ((await response.json()) as Provider[]).find((s) => s.id === schoolId())!;
  const glider = (await (await asPilot(request, 'post', '/gliders', GLIDER)).json()).id as number;
  const flights: TandemFlight[] = Array.from({ length: 6 }, (_, i) => ({
    date: `2026-09-${String(i + 1).padStart(2, '0')}`, time: '00:15', start: 'Niederbauen', landing: 'Emmetten', description: `Passagierflug ${i + 1}`, school: true,
  }));
  for (const f of flights) expect((await asPilot(request, 'post', '/flights', flightBody(f, glider, provider))).ok()).toBe(true);
  for (let i = 1; i <= 6; i++) {
    const r = await asPilot(request, 'post', '/passenger-confirmations', {
      date: `2026-09-${String(i).padStart(2, '0')}`, firstname: `Passagier${i}`, lastname: 'Gast', email: `passagier${i}@local.test`, phone: '+41 79 000 00 0' + i,
      place: 'Emmetten', canUseData: true, signature: SIGNATURE, signatureMimeType: 'image/png', validated: true, tandemSchool: provider,
    });
    expect(r.ok()).toBe(true);
  }
  const rows = page.locator('.fb-tandem-row:not(.fb-tandem-row--skeleton)');
  const sortBy = page.getByRole('combobox', { name: 'Sortieren nach' });
  const flightRows = page.locator('.fb-card--flights tr.mat-mdc-row');
  const flightPager = page.locator('.fb-card--flights mat-paginator');
  const passengerPager = page.locator('.fb-card--passengers mat-paginator');

  await test.step('the list: by first name, then by last name', async () => {
    await open(page, '/tandem-pilots');
    await expect(rows).toHaveCount(3);
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([name(AXEL), PILOT_NAME, name(ZOE)]);
    await choose(page, sortBy, 'Nachname');
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([name(ZOE), PILOT_NAME, name(AXEL)]);
    await choose(page, sortBy, 'Vorname');
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([name(AXEL), PILOT_NAME, name(ZOE)]);
  });

  await test.step("a pilot's flights and passengers: five of six each", async () => {
    await rows.filter({ hasText: PILOT_NAME }).click();
    await expect(page.locator('.fb-detail-header h1')).toHaveText(PILOT_NAME);
    await expect(flightRows).toHaveCount(5);
    await expect(flightPager).toContainText('1 - 5 von 6');
    await expect(passengerRows(page)).toHaveCount(5);
    await expect(passengerPager).toContainText('1 - 5 von 6');
    await noTooltip(page);
    await shot('1-pilot');
  });

  await test.step('the next page of each', async () => {
    const flightsLoaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/tandem-pilots\/\d+\/flights\?/.test(r.url()) && r.url().includes('offset=5'));
    await flightPager.getByRole('button', { name: 'Next page' }).click();
    expect((await flightsLoaded).ok()).toBe(true);
    await expect(flightRows).toHaveCount(1);
    await expect(flightPager).toContainText('6 - 6 von 6');
    const passengersLoaded = page.waitForResponse((r) => r.request().method() === 'GET' && /passenger-confirmations\?/.test(r.url()) && r.url().includes('offset=5'));
    await passengerPager.getByRole('button', { name: 'Next page' }).click();
    expect((await passengersLoaded).ok()).toBe(true);
    await expect(passengerRows(page)).toHaveCount(1);
    await expect(passengerPager).toContainText('6 - 6 von 6');
  });

  await test.step('a payment started, then cancelled: nothing changes', async () => {
    const f = flightRows.first();
    await f.getByRole('button', { name: 'Als ausbezahlt markieren' }).click();
    await expect(dialog(page).getByRole('heading', { name: 'Zahlungsstatus' })).toBeVisible();
    await dialog(page).getByLabel('Betrag').fill(PAID_AMOUNT);
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(f.locator('.mat-column-paymentState')).toHaveText('Angefragt');
    expect(psql(`select count(*) from data.flight where user_id = ${pilotUser} and tandem_school_payment_state is not null`)).toBe('0');
  });

  await test.step('the export dialog, cancelled', async () => {
    await page.getByRole('button', { name: 'Pilotdaten exportieren', exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog(page)).toBeHidden();
  });

  await test.step('archive a pilot: cancelled first, then confirmed', async () => {
    await rows.filter({ hasText: name(AXEL) }).click();
    await expect(page.locator('.fb-detail-header h1')).toHaveText(name(AXEL));
    const archive = page.getByRole('button', { name: 'Tandempilot archivieren' });
    const archived = () => psql(`select "isArchived" from data.tandem_pilot where user_id = (select id from data.app_user where email = '${AXEL.email}')`);

    page.once('dialog', (d) => { expect(d.message()).toBe(`Möchtest du ${name(AXEL)} wirklich archivieren?`); void d.dismiss(); });
    await archive.click();
    await expect(rows).toHaveCount(3);
    expect(archived()).toBe('f');

    page.once('dialog', (d) => void d.accept());
    const reloaded = page.waitForResponse((r) => r.request().method() === 'GET' && /\/tandem-pilots\?archived=false/.test(r.url()));
    await archive.click();
    await reloaded;
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([PILOT_NAME, name(ZOE)]);
    await expect(page.locator('.fb-detail-header h1')).toHaveText(PILOT_NAME);
    expect(archived()).toBe('t');
  });

  await test.step('the archived tab, by keyboard: the archived pilot, read-only', async () => {
    await page.getByRole('tab', { name: /Aktiv/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /Archiviert/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: /Archiviert/ })).toBeFocused();
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([name(AXEL)]);
    await expect(page.locator('.fb-detail-header h1')).toHaveText(name(AXEL));
    await expect(page.getByRole('button', { name: 'Tandempilot archivieren' })).toHaveCount(0);
    await noTooltip(page);
    await shot('2-archived');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: /Aktiv/ })).toHaveAttribute('aria-selected', 'true');
    await expect(rows.locator('.fb-tandem-row__name')).toHaveText([PILOT_NAME, name(ZOE)]);
  });
  expect(consoleErrors).toEqual([]);
});

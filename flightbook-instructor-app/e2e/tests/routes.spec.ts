// Every screen: loads without console errors, stays on its URL, shows its
// data, and matches a screenshot baseline (recorded from the base ref by
// compare.sh). Also screenshots the screen scrolled to the bottom and with its
// first mat-select open.
import { expect, open, psql, schoolId, settle, test } from './fixtures';
import { SEED } from './seed-data.js';

type Route = {
  name: string;
  path: string;
  /** Text that proves the screen rendered its data, not just its shell. */
  shows?: string;
  /** Reach the screen by clicking these, in order (text, or a `css=` selector), after loading `path`. */
  via?: string | string[];
  /** The screen is a dialog over `path`: skip the open-a-select step behind it. */
  modal?: boolean;
  /** Where the app should end up (defaults to `path`). */
  lands?: RegExp;
  loggedOut?: boolean;
  /** Console errors that are known, pre-existing bugs — not regressions. */
  knownErrors?: RegExp[];
};

const [student] = SEED.students;
const studentName = `${student.firstname} ${student.lastname}`;
const tandemName = `${SEED.tandemPilot.firstname} ${SEED.tandemPilot.lastname}`;

const routes: Route[] = [
  { name: 'students', path: '/students', shows: studentName },
  { name: 'appointments', path: '/appointments', shows: 'Talstation' },
  {
    name: 'appointment-edit',
    path: '/appointments',
    via: 'css=button[aria-label="Termin bearbeiten"]',
    shows: studentName,
    modal: true,
  },
  { name: 'tandem-pilots', path: '/tandem-pilots', shows: tandemName },
  { name: 'configuration', path: '/configuration', shows: SEED.school.name },
  { name: 'login', path: '/login', loggedOut: true },
  { name: 'school-register', path: '/school/register', loggedOut: true },
];

// One upcoming appointment with a few subscribers, so the appointment screens
// show data. Created per run (and removed after) rather than seeded, because
// the bug-fix specs pick "the first appointment" and expect only their own.
let appointmentId: number;
test.beforeAll(() => {
  appointmentId = Number(
    psql(`insert into data.appointment (scheduling, deadline, meeting_point, max_people, description, state, school_id, instructor_id)
          select date_trunc('day', now()) + interval '3 days 8 hours', date_trunc('day', now()) + interval '2 days 18 hours',
                 'Talstation', 8, 'Screenshot appointment', 'CONFIRMED', ${schoolId()},
                 (select id from data.app_user where email = '${SEED.instructor.email}')
          returning id`),
  );
  psql(`insert into data.subscription (appointment_id, user_id, timestamp)
        select ${appointmentId}, u.id, date_trunc('day', now()) + make_interval(mins => row_number() over (order by u.email)::int)
        from data.app_user u where u.email in ('${SEED.students.slice(0, 3).map((s) => s.email).join("','")}')`);
});
test.afterAll(() => {
  psql(`delete from data.subscription where appointment_id = ${appointmentId}`);
  psql(`delete from data.appointment where id = ${appointmentId}`);
});

for (const r of routes) {
  test.describe(r.name, () => {
    if (r.loggedOut) test.use({ loggedIn: false });

    test('renders without errors and matches the baseline', async ({ page, consoleErrors }) => {
      await open(page, r.path);
      for (const via of [r.via ?? []].flat()) {
        const target = via.startsWith('css=') ? page.locator(via.slice(4)) : page.getByText(via, { exact: true });
        await target.first().click();
        await settle(page);
      }

      const lands = r.lands ?? new RegExp(`${r.path.replace(/\//g, '\\/')}$`);
      expect(new URL(page.url()).pathname, 'stayed on the screen (no redirect to login)').toMatch(lands);
      if (r.shows) await expect(page.getByText(r.shows, { exact: false }).filter({ visible: true }).first()).toBeVisible();

      await expect(page).toHaveScreenshot(`${r.name}.png`);

      // Dialog content scrolls inside mat-dialog-content and long pages may
      // scroll their own container: scroll whatever scrolls to its bottom and
      // take a second shot.
      const scrolled = await page.evaluate((modal) => {
        const root = modal ? document.querySelector('mat-dialog-container') : document.body;
        const candidates = [document.scrollingElement, ...Array.from(root?.querySelectorAll('*') ?? [])];
        let did = false;
        for (const el of candidates) {
          if (!(el instanceof HTMLElement) || el.scrollHeight <= el.clientHeight + 1) continue;
          const overflow = getComputedStyle(el).overflowY;
          if (el !== document.scrollingElement && overflow !== 'auto' && overflow !== 'scroll') continue;
          el.scrollTop = el.scrollHeight;
          did = true;
        }
        return did;
      }, !!r.modal);
      if (scrolled) {
        await settle(page);
        await expect(page).toHaveScreenshot(`${r.name}--bottom.png`);
      }

      // The first select on the screen, opened: covers the Material overlay.
      const select = page.locator('mat-select:visible').first();
      if (!r.modal && (await select.count())) {
        await select.click();
        await page.locator('.mat-mdc-select-panel').waitFor();
        await settle(page);
        await expect(page).toHaveScreenshot(`${r.name}--select-open.png`);
      }

      const unexpected = consoleErrors.filter((e) => !(r.knownErrors ?? []).some((k) => k.test(e)));
      expect(unexpected, 'console errors').toEqual([]);
    });
  });
}

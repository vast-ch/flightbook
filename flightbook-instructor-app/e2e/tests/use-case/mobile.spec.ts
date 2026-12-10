// Use case: an instructor on a phone (the layout for 768 px and less).
//
// - the menu: opened from the toolbar, it closes once a page is chosen;
// - students and tandem pilots: the list first, a tap shows the details, "back
//   to the list" returns; the list's tabs by keyboard;
// - appointments: the instructor filter hides behind "more filters"; the
//   upcoming/past tabs by keyboard.
//
// Every step's screen is compared with a screenshot baseline
// (mobile--<n>-<step>.png).
import type { Page } from '@playwright/test';
import { expect, expectScreen, open, test } from '../fixtures';
import { SEED } from '../seed-data.js';

test.use({ viewport: { width: 390, height: 844 } });

const name = (u: { firstname: string; lastname: string }) => `${u.firstname} ${u.lastname}`;
const [STUDENT1, STUDENT2] = SEED.students;
const PILOT = name(SEED.tandemPilot);

const detailName = (page: Page) => page.locator('.fb-detail-header h1');
const back = (page: Page) => page.getByRole('button', { name: 'Zurück zur Liste' });

/** The pointer rests on the last button tapped: move it away, so its tooltip goes. */
async function noTooltip(page: Page) {
  await page.mouse.move(0, 0);
  await expect(page.locator('.mat-mdc-tooltip')).toHaveCount(0);
}

test('on a phone: the menu, list and details, filters, tabs by keyboard', async ({ page, consoleErrors }) => {
  const shot = (n: string) => expectScreen(page, `mobile--${n}`);
  const studentRow = (s: { firstname: string; lastname: string }) => page.locator('.fb-student-row', { hasText: name(s) });

  await test.step('students: the list first', async () => {
    await open(page, '/students');
    await expect(studentRow(STUDENT1)).toBeVisible();
    await expect(studentRow(STUDENT2)).toBeVisible();
    await shot('1-students-list');
  });

  await test.step('a tap shows the student, "back to the list" returns', async () => {
    await studentRow(STUDENT2).click();
    await expect(detailName(page)).toHaveText(name(STUDENT2));
    await expect(studentRow(STUDENT2)).toBeHidden();
    await expect(back(page)).toBeVisible();
    await noTooltip(page);
    await shot('2-student');
    await back(page).click();
    await expect(studentRow(STUDENT2)).toBeVisible();
  });

  await test.step("the students' tabs by keyboard", async () => {
    const active = page.getByRole('tab', { name: /Aktiv/ });
    const archived = page.getByRole('tab', { name: /Archiviert/ });
    await active.focus();
    await page.keyboard.press('ArrowRight');
    await expect(archived).toHaveAttribute('aria-selected', 'true');
    await expect(archived).toBeFocused();
    await expect(studentRow(STUDENT1)).toHaveCount(0);
    await page.keyboard.press('Home');
    await expect(active).toHaveAttribute('aria-selected', 'true');
    await expect(studentRow(STUDENT1)).toBeVisible();
  });

  await test.step('the menu: opened from the toolbar, closed by choosing a page', async () => {
    const link = page.locator('.fb-drawer__link', { hasText: 'Tandempiloten' });
    await expect(link).toBeHidden();
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(link).toBeVisible();
    await noTooltip(page);
    await shot('3-menu');
    await link.click();
    await expect(page).toHaveURL(/\/tandem-pilots$/);
    await expect(link).toBeHidden();
  });

  await test.step('tandem pilots: a tap shows the pilot, "back to the list" returns', async () => {
    const pilotRow = page.locator('.fb-tandem-row', { hasText: PILOT });
    await expect(pilotRow).toBeVisible();
    await pilotRow.click();
    await expect(detailName(page)).toHaveText(PILOT);
    await expect(pilotRow).toBeHidden();
    await back(page).click();
    await expect(pilotRow).toBeVisible();
  });

  await test.step('appointments: the instructor filter behind "more filters"', async () => {
    await open(page, '/appointments');
    const more = page.getByRole('button', { name: 'Weitere Filter' });
    const instructor = page.locator('.fb-instructor-select');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await expect(instructor).toBeHidden();
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(instructor).toBeVisible();
    await noTooltip(page);
    await shot('4-appointment-filters');
    await more.click();
    await expect(instructor).toBeHidden();
  });

  await test.step("the appointments' tabs by keyboard", async () => {
    const upcoming = page.getByRole('tab', { name: /^Kommende/ });
    const past = page.getByRole('tab', { name: /^Vergangene/ });
    await upcoming.focus();
    await page.keyboard.press('ArrowRight');
    await expect(past).toHaveAttribute('aria-selected', 'true');
    await expect(past).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(upcoming).toHaveAttribute('aria-selected', 'true');
  });
  expect(consoleErrors).toEqual([]);
});

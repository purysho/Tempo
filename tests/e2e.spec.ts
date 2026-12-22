import { expect, test } from '@playwright/test';

// Every test runs against the production build served at /Tempo/ by
// scripts/serve-dist.mjs — the same base path GitHub Pages uses.

test.use({ locale: 'en-GB' });

test('quick timer: preset, start, pause, resume and reset confirmation', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.brand-name')).toHaveText('Tempo');
  // Home names the page with a single top-level heading (used by screen readers and the desktop smoke check).
  await expect(page.locator('h1')).toHaveCount(1);

  await page.getByRole('button', { name: '1 min', exact: true }).click();
  await page.getByRole('button', { name: /Start quick timer/ }).click();

  const timer = page.getByRole('timer');
  await expect(timer).toBeVisible();
  await expect(timer).toHaveText(/^0[01]:00$/);

  // A new quick timer opens ready; start it.
  const start = page.getByRole('button', { name: 'Start', exact: true });
  if (await start.count()) await start.first().click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  const paused = await timer.textContent();

  // Reset while a run is in progress asks for confirmation first.
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(timer).toHaveText(paused ?? '');

  // Keyboard shortcut: Space resumes when focus is not in a field or control.
  await page.locator('.clock-value').click();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('lesson run: stages, private notes and a read-only projector that never receives them', async ({ page, context }) => {
  // Use a small, deterministic lesson so the projector shows our canary note.
  await page.goto('./');
  await page.evaluate(() => {
    window.localStorage.setItem('tempo.locale', 'en-GB');
  });
  await page.reload();

  const card = page.locator('.template-card', { hasText: 'Oral English · 40-minute lesson' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /^Start/ }).click();

  await expect(page.getByRole('heading', { name: 'Oral English · 40-minute lesson' })).toBeVisible();
  await expect(page.getByText('Warm-up', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Model one answer, then invite two volunteers.').first()).toBeVisible();

  const popupPromise = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open projector' }).click();
  const projector = await popupPromise;
  await projector.waitForLoadState('domcontentloaded');
  expect(projector.url()).toContain('projector');

  // The projector eventually receives a validated snapshot and renders the stage.
  await expect(projector.locator('.projector-clock')).toBeVisible({ timeout: 10_000 });
  await expect(projector.locator('.projector')).not.toHaveClass(/projector-stale/, { timeout: 10_000 });
  await expect(projector.locator('.projector-frame')).toContainText('Warm-up');

  // Private teacher notes never reach the projector document (text, markup or URL).
  const popupHtml = await projector.content();
  expect(popupHtml).not.toContain('Model one answer, then invite two volunteers.');
  expect(popupHtml).not.toContain('Partners take turns; swap roles halfway through.');
  expect(decodeURIComponent(projector.url())).not.toContain('Model one answer');
  // The projector has no timer controls.
  expect(await projector.getByRole('button').count()).toBe(0);

  // The teacher's "Close projector" control ends the session and closes the
  // read-only window (a lost connection while it stays open is what shows the
  // 3-second stale overlay; that is covered by the projector protocol tests).
  await page.getByRole('button', { name: /Close projector/ }).click();
  await expect.poll(() => projector.isClosed(), { timeout: 8_000 }).toBe(true);
  await expect(page.getByRole('button', { name: 'Open projector' })).toBeVisible();
});

test('language switch updates the interface and lessons in Simplified Chinese', async ({ page }) => {
  const nav = page.locator('.app-nav');
  await page.goto('./');
  await page.getByRole('button', { name: '1 min', exact: true }).waitFor();
  await nav.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: '简体中文', exact: true }).click();
  await nav.getByRole('button', { name: '计时与课程' }).click();
  await expect(page.getByRole('heading', { name: '英语口语 · 40分钟课程' })).toBeVisible();
  await expect(page.getByText('热身', { exact: true }).first()).toBeVisible();
  const html = await page.locator('html').getAttribute('lang');
  expect(html).toBe('zh-Hans');
  await expect(page.getByRole('button', { name: '打开投影' })).toHaveCount(0);
  await nav.getByRole('button', { name: '设置' }).click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await nav.getByRole('button', { name: 'Timer & lessons' }).click();
  await expect(page.getByRole('heading', { name: 'Oral English · 40-minute lesson' })).toBeVisible();
});

test('desktop smoke path: home renders its shell, a quick timer starts and the projector connects', async ({ page, context }) => {
  // Mirrors electron/main.cjs --smoke: the app shell and an h1 must exist before
  // the smoke script clicks anything, then Start quick timer and Open projector.
  await page.goto('./');
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Start quick timer/ })).toBeVisible();

  const popupPromise = context.waitForEvent('page');
  await page.getByRole('button', { name: /^Start quick timer/ }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quick timer', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open projector', exact: true }).click();
  const projector = await popupPromise;
  await expect(page.getByRole('button', { name: /Projector connected/ })).toBeVisible({ timeout: 10_000 });
  await expect(projector.locator('.projector-clock')).toBeVisible({ timeout: 10_000 });
  await expect(projector.locator('.projector-frame')).toContainText('Quick timer');
});

test('clock chain: named clocks hand over automatically and stop at the last clock', async ({ page }) => {
  await page.goto('./');
  const chain = page.locator('.chain-card');
  await expect(chain).toBeVisible();

  await chain.getByLabel('Chain name (optional)').fill('Morning routine');
  const rows = chain.locator('.chain-row');
  await expect(rows).toHaveCount(2);
  // First clock: 1 second, named Warm-up. Second clock: 30 seconds, named Reading.
  await rows.nth(0).getByLabel('Clock name 1').fill('Warm-up');
  await rows.nth(0).getByLabel('Minutes').fill('0');
  await rows.nth(0).getByLabel('Seconds').fill('1');
  await rows.nth(1).getByLabel('Clock name 2').fill('Reading');
  await rows.nth(1).getByLabel('Minutes').fill('0');
  await rows.nth(1).getByLabel('Seconds').fill('30');

  await chain.getByRole('button', { name: /Start chain/ }).click();
  await expect(page.getByRole('heading', { name: 'Morning routine' })).toBeVisible();
  await expect(page.locator('.stage-title')).toHaveText('Warm-up');
  await expect(page.getByText('Clock 1 of 2').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();

  const start = page.getByRole('button', { name: 'Start', exact: true });
  if (await start.count()) await start.first().click();

  // After the first clock expires the next one starts by itself and says so.
  await expect(page.locator('.stage-title')).toHaveText('Reading', { timeout: 6_000 });
  await expect(page.getByText('Next clock started.')).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText(/^00:(29|30)$/);
  await expect(page.getByText('Clock 2 of 2').first()).toBeVisible();
  const overview = page.locator('.stage-overview');
  await expect(overview).toContainText('Warm-up');
  await expect(overview).toContainText('Reading');

  // End the chain and land on the chain summary.
  await page.getByRole('button', { name: 'End chain', exact: true }).last().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'End chain', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: 'Clock chain summary' })).toBeVisible();
});

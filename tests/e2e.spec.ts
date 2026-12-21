import { expect, test } from '@playwright/test';

// Every test runs against the production build served at /Tempo/ by
// scripts/serve-dist.mjs — the same base path GitHub Pages uses.

test.use({ locale: 'en-GB' });

test('quick timer: preset, start, pause, resume and reset confirmation', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.brand-name')).toHaveText('Tempo');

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

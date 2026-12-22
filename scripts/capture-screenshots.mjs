#!/usr/bin/env node
// Captures real screenshots of the production build for docs/screenshots/.
// Requires Chromium for Playwright: `npx playwright install chromium`.
// Usage: npm run build && npm run capture:screenshots
// The script starts scripts/serve-dist.mjs itself, so nothing else needs to run.
// Files are written as JPEG into docs/screenshots/ and embedded in README.md.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'screenshots');
const base = 'http://127.0.0.1:4173/Tempo/';
const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));

fs.mkdirSync(outDir, { recursive: true });

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', 'serve-dist.mjs')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => reject(new Error('serve-dist did not start within 15s')), 15_000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('served at')) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`serve-dist exited with ${code}`));
    });
  });
}

async function settle(page, ms = 400) {
  await page.waitForTimeout(ms);
}

async function shoot(page, name) {
  if (only.length > 0 && !only.some((prefix) => name.startsWith(prefix))) return;
  const target = path.join(outDir, `${name}.jpg`);
  await page.screenshot({ path: target, type: 'jpeg', quality: 84 });
  console.log(`Captured docs/screenshots/${name}.jpg`);
}

/** Clicks a button inside the open confirmation dialog, if one is showing. */
async function confirmDialog(page, label) {
  const dialog = page.getByRole('dialog');
  if (await dialog.count()) {
    // The dialog's close icon shares the title as its label; the confirm
    // button is the last match.
    await dialog.getByRole('button', { name: label, exact: true }).last().click();
    await settle(page);
  }
}

async function seed(page, { locale, theme }) {
  await page.goto(base);
  await page.evaluate(
    ({ locale: l, theme: t }) => {
      localStorage.clear();
      localStorage.setItem('tempo.locale', l);
      localStorage.setItem('tempo.theme', t);
    },
    { locale, theme },
  );
  await page.reload();
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch();
  try {
    // ---------- Desktop, light theme ----------
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB', colorScheme: 'light' });
    const page = await context.newPage();
    const nav = page.locator('.app-nav');

    await seed(page, { locale: 'en-GB', theme: 'light' });
    await page.getByRole('heading', { name: 'Quick timer' }).waitFor();
    await page.getByRole('button', { name: '5 min', exact: true }).click();
    await settle(page);
    await shoot(page, '01-home-light');

    // Quick timer running
    await page.getByRole('button', { name: /Start quick timer/ }).click();
    await page.getByRole('timer').waitFor();
    const startQuick = page.getByRole('button', { name: 'Start', exact: true });
    if (await startQuick.count()) await startQuick.first().click();
    await settle(page, 1_300);
    await shoot(page, '02-quick-timer-running');

    // Leave the quick run: pause, end it, then return to the lesson list.
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'End lesson', exact: true }).last().click();
    await confirmDialog(page, 'End lesson');
    await page.getByRole('heading', { name: 'Lesson summary' }).waitFor();
    await page.getByRole('button', { name: 'Back to lessons' }).click();
    await settle(page);

    // Demo lesson running (teacher screen)
    const card = page.locator('.template-card', { hasText: 'Oral English · 40-minute lesson' });
    await card.getByRole('button', { name: /^Start/ }).click();
    await page.getByRole('timer').waitFor();
    const startLesson = page.getByRole('button', { name: 'Start', exact: true });
    if (await startLesson.count()) await startLesson.first().click();
    await settle(page, 1_600);
    await shoot(page, '03-lesson-running');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await settle(page);

    // Read-only projector window (separate 16:9 page)
    const popupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Open projector' }).click();
    const projector = await popupPromise;
    await projector.waitForLoadState('domcontentloaded');
    await projector.setViewportSize({ width: 1280, height: 720 });
    await projector.locator('.projector-clock').waitFor({ timeout: 10_000 });
    await projector.locator('.projector').waitFor();
    await settle(projector, 1_100);
    await shoot(projector, '04-projector');

    // Close the projector from the teacher screen, then end the lesson.
    await page.getByRole('button', { name: /Close projector/ }).click();
    await settle(page);
    await page.getByRole('button', { name: 'End lesson', exact: true }).last().click();
    await confirmDialog(page, 'End lesson');
    await page.getByRole('heading', { name: 'Lesson summary' }).waitFor({ timeout: 8_000 });
    await settle(page);
    await shoot(page, '05-summary');
    await page.getByRole('button', { name: /Back to lessons/ }).click();
    await settle(page);

    // Lesson editor
    await card.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('heading', { name: /Edit lesson/ }).waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page);
    await shoot(page, '06-editor');
    await page.getByRole('button', { name: 'Cancel', exact: true }).first().click();
    const discard = page.getByRole('dialog');
    if (await discard.count()) await discard.getByRole('button', { name: /Discard/ }).click();
    await settle(page);

    // History and Settings
    await nav.getByRole('button', { name: 'History' }).click();
    await settle(page);
    await shoot(page, '07-history');
    await nav.getByRole('button', { name: 'Settings' }).click();
    await settle(page);
    await shoot(page, '08-settings');

    // Dark and high-contrast themes on the home screen
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await nav.getByRole('button', { name: 'Timer & lessons' }).click();
    await settle(page);
    await shoot(page, '09-home-dark');
    await nav.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'High contrast', exact: true }).click();
    await nav.getByRole('button', { name: 'Timer & lessons' }).click();
    await settle(page);
    await shoot(page, '10-home-high-contrast');
    await context.close();

    // ---------- Simplified Chinese, desktop ----------
    const zh = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
    const zhPage = await zh.newPage();
    await seed(zhPage, { locale: 'zh-Hans', theme: 'light' });
    await zhPage.getByRole('heading', { name: '快速计时' }).waitFor();
    await settle(zhPage);
    await shoot(zhPage, '11-home-zh-hans');
    await zh.close();

    // ---------- Phone, light theme ----------
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-GB' });
    const phonePage = await phone.newPage();
    await seed(phonePage, { locale: 'en-GB', theme: 'light' });
    await phonePage.getByRole('heading', { name: 'Quick timer' }).waitFor();
    await settle(phonePage);
    await shoot(phonePage, '12-phone-home');
    const phoneCard = phonePage.locator('.template-card').first();
    await phoneCard.scrollIntoViewIfNeeded();
    await phoneCard.getByRole('button', { name: /^Start/ }).click();
    await phonePage.getByRole('timer').waitFor();
    await settle(phonePage);
    await shoot(phonePage, '13-phone-lesson');
    await phone.close();
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

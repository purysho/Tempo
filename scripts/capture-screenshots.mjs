#!/usr/bin/env node
// Captures real screenshots of the production build for docs/screenshots/.
// Requires Chromium for Playwright: `npx playwright install chromium`.
// Usage: npm run build && npm run capture:screenshots
// The script starts scripts/serve-dist.mjs itself, so nothing else needs to run.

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

async function settle(page, ms = 450) {
  await page.waitForTimeout(ms);
}

async function shoot(page, name, options = {}) {
  if (only.length > 0 && !only.some((prefix) => name.startsWith(prefix))) return;
  const target = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: target, ...options });
  console.log(`Captured docs/screenshots/${name}.png`);
}

async function main() {
  const server = await startServer();
  const browser = await chromium.launch();
  try {
    // ---------- Desktop, light theme ----------
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB', colorScheme: 'light' });
    const page = await context.newPage();
    await page.goto(base);
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('tempo.locale', 'en-GB');
      localStorage.setItem('tempo.theme', 'light');
    });
    await page.reload();
    await page.getByRole('heading', { name: 'Quick timer' }).waitFor();
    await page.getByRole('button', { name: '5 min', exact: true }).click();
    await settle(page);
    await shoot(page, '01-home-light');
    await shoot(page, '01-home-light-full', { fullPage: true });

    // Quick timer running
    await page.getByRole('button', { name: /Start quick timer/ }).click();
    await page.getByRole('timer').waitFor();
    const start = page.getByRole('button', { name: 'Start', exact: true });
    if (await start.count()) await start.first().click();
    await settle(page, 1_400);
    await shoot(page, '02-quick-timer-running');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    // Reset to leave the quick run, then open the demo lesson
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    const dialog = page.getByRole('dialog');
    if (await dialog.count()) await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
    await settle(page);
    await page.getByRole('button', { name: 'End lesson' }).first().click();
    const endDialog = page.getByRole('dialog');
    if (await endDialog.count()) await endDialog.getByRole('button', { name: 'End lesson', exact: true }).click();
    await settle(page);

    const card = page.locator('.template-card', { hasText: 'Oral English · 40-minute lesson' });
    await card.getByRole('button', { name: /^Start/ }).click();
    await page.getByRole('timer').waitFor();
    const startLesson = page.getByRole('button', { name: 'Start', exact: true });
    if (await startLesson.count()) await startLesson.first().click();
    await settle(page, 1_500);
    await shoot(page, '03-lesson-running');
    await shoot(page, '03-lesson-running-full', { fullPage: true });
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    // Projector window (separate 16:9 page)
    const popupPromise = context.waitForEvent('page');
    await page.getByRole('button', { name: 'Open projector' }).click();
    const projector = await popupPromise;
    await projector.waitForLoadState('domcontentloaded');
    await projector.setViewportSize({ width: 1280, height: 720 });
    await projector.locator('.projector-clock').waitFor({ timeout: 10_000 });
    await settle(projector, 1_000);
    await shoot(projector, '04-projector');
    await projector.close();

    // End the lesson and capture the summary
    await page.getByRole('button', { name: 'End lesson' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'End lesson', exact: true }).click();
    await page.getByRole('heading', { name: 'Lesson summary' }).waitFor({ timeout: 8_000 });
    await settle(page);
    await shoot(page, '05-summary');
    await page.getByRole('button', { name: /Back to lessons/ }).click();
    await settle(page);

    // Editor
    await card.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('heading', { name: /Edit lesson/ }).waitFor();
    await settle(page);
    await shoot(page, '06-editor');
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    const discard = page.getByRole('dialog');
    if (await discard.count()) await discard.getByRole('button', { name: /Discard/ }).click();
    await settle(page);

    // History and Settings
    await page.getByRole('button', { name: 'History' }).click();
    await settle(page);
    await shoot(page, '07-history');
    await page.getByRole('button', { name: 'Settings' }).click();
    await settle(page);
    await shoot(page, '08-settings');
    await shoot(page, '08-settings-full', { fullPage: true });

    // Dark and high-contrast themes on the home screen
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await page.getByRole('button', { name: 'Timer & lessons' }).click();
    await settle(page);
    await shoot(page, '09-home-dark');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'High contrast', exact: true }).click();
    await page.getByRole('button', { name: 'Timer & lessons' }).click();
    await settle(page);
    await shoot(page, '10-home-high-contrast');
    await context.close();

    // ---------- Simplified Chinese, desktop ----------
    const zh = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
    const zhPage = await zh.newPage();
    await zhPage.goto(base);
    await zhPage.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('tempo.locale', 'zh-Hans');
      localStorage.setItem('tempo.theme', 'light');
    });
    await zhPage.reload();
    await zhPage.getByRole('heading', { name: '快速计时' }).waitFor();
    await settle(zhPage);
    await shoot(zhPage, '11-home-zh-hans');
    await zh.close();

    // ---------- Phone, light theme ----------
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'en-GB' });
    const phonePage = await phone.newPage();
    await phonePage.goto(base);
    await phonePage.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('tempo.locale', 'en-GB');
      localStorage.setItem('tempo.theme', 'light');
    });
    await phonePage.reload();
    await phonePage.getByRole('heading', { name: 'Quick timer' }).waitFor();
    await settle(phonePage);
    await shoot(phonePage, '12-phone-home');
    await phonePage.locator('.template-card').first().getByRole('button', { name: /^Start/ }).scrollIntoViewIfNeeded();
    await phonePage.locator('.template-card').first().getByRole('button', { name: /^Start/ }).click();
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

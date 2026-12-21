#!/usr/bin/env node
// Generates every Tempo image asset from code: brand mark, PWA icons,
// desktop packaging icon and the 1600x900 marketing hero. Re-run with
// `npm run generate:assets`. Nothing here is downloaded.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (...parts) => {
  const target = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  return target;
};

const INK = '#182C3B';
const PAPER = '#F7F5EF';
const TEAL = '#187D78';
const TEAL_LIGHT = '#2AA69F';
const AMBER = '#E9B44C';

/** Segmented circular dial mark, centred in a 64x64 viewBox. */
function dialMark({ ring = PAPER, track = '#33566B', hand = PAPER, showHand = true, rot = 0 } = {}) {
  return `
  <g transform="rotate(${rot} 32 32)">
    <circle cx="32" cy="32" r="21" fill="none" stroke="${track}" stroke-width="6"/>
    <g fill="none" stroke-width="6" stroke-linecap="butt">
      <circle cx="32" cy="32" r="21" stroke="${ring}" stroke-dasharray="30 102" stroke-dashoffset="0"/>
      <circle cx="32" cy="32" r="21" stroke="${TEAL_LIGHT}" stroke-dasharray="24 102" stroke-dashoffset="-34"/>
      <circle cx="32" cy="32" r="21" stroke="${AMBER}" stroke-dasharray="16 102" stroke-dashoffset="-62"/>
    </g>
    ${showHand ? `<line x1="32" y1="32" x2="32" y2="15" stroke="${hand}" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="32" r="3.6" fill="${hand}"/>` : ''}
  </g>`;
}

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Tempo">
  <rect width="64" height="64" rx="15" fill="${INK}"/>
  ${dialMark({ hand: PAPER })}
</svg>
`;

const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Tempo app icon">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1E3A4D"/><stop offset="1" stop-color="#122230"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <g transform="translate(64 64) scale(6)">
    <circle cx="32" cy="32" r="21" fill="none" stroke="#2C4A5E" stroke-width="6"/>
    <g fill="none" stroke-width="6">
      <circle cx="32" cy="32" r="21" stroke="${PAPER}" stroke-dasharray="30 102" stroke-dashoffset="0"/>
      <circle cx="32" cy="32" r="21" stroke="${TEAL_LIGHT}" stroke-dasharray="24 102" stroke-dashoffset="-34"/>
      <circle cx="32" cy="32" r="21" stroke="${AMBER}" stroke-dasharray="16 102" stroke-dashoffset="-62"/>
    </g>
    <line x1="32" y1="32" x2="32" y2="15" stroke="${PAPER}" stroke-width="4" stroke-linecap="round"/>
    <circle cx="32" cy="32" r="3.6" fill="${PAPER}"/>
  </g>
</svg>
`;

// Maskable variant: artwork kept inside the central safe zone (80% circle).
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Tempo">
  <rect width="512" height="512" fill="${INK}"/>
  <g transform="translate(128 128) scale(4)">
    <circle cx="32" cy="32" r="21" fill="none" stroke="#2C4A5E" stroke-width="6"/>
    <g fill="none" stroke-width="6">
      <circle cx="32" cy="32" r="21" stroke="${PAPER}" stroke-dasharray="30 102" stroke-dashoffset="0"/>
      <circle cx="32" cy="32" r="21" stroke="${TEAL_LIGHT}" stroke-dasharray="24 102" stroke-dashoffset="-34"/>
      <circle cx="32" cy="32" r="21" stroke="${AMBER}" stroke-dasharray="16 102" stroke-dashoffset="-62"/>
    </g>
    <line x1="32" y1="32" x2="32" y2="15" stroke="${PAPER}" stroke-width="4" stroke-linecap="round"/>
    <circle cx="32" cy="32" r="3.6" fill="${PAPER}"/>
  </g>
</svg>
`;

const heroSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <defs>
    <radialGradient id="glowA" cx="0.9" cy="0.05" r="0.7"><stop offset="0" stop-color="#EFE4C8"/><stop offset="1" stop-color="${PAPER}" stop-opacity="0"/></radialGradient>
    <radialGradient id="glowB" cx="0.02" cy="0.9" r="0.6"><stop offset="0" stop-color="#DDEEEB"/><stop offset="1" stop-color="${PAPER}" stop-opacity="0"/></radialGradient>
    <linearGradient id="panel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1E3A4D"/><stop offset="1" stop-color="#10212E"/></linearGradient>
    <linearGradient id="arc" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${TEAL}"/><stop offset="0.6" stop-color="${TEAL_LIGHT}"/><stop offset="1" stop-color="${AMBER}"/></linearGradient>
  </defs>
  <rect width="1600" height="900" fill="${PAPER}"/>
  <rect width="1600" height="900" fill="url(#glowA)"/>
  <rect width="1600" height="900" fill="url(#glowB)"/>

  <!-- Brand lockup -->
  <g transform="translate(96 92)">
    <rect width="64" height="64" rx="16" fill="${INK}"/>
    <g transform="translate(0 0)">${dialMark({ hand: PAPER })}</g>
    <text x="84" y="43" font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" font-size="40" font-weight="700" fill="${INK}">Tempo</text>
  </g>

  <!-- Headline -->
  <text x="96" y="330" font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" font-size="112" font-weight="700" fill="${INK}" letter-spacing="-3">Less clock-watching.</text>
  <text x="96" y="452" font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" font-size="112" font-weight="700" fill="${TEAL}" letter-spacing="-3">More teaching.</text>
  <rect x="100" y="500" width="112" height="8" rx="4" fill="${AMBER}"/>
  <text x="96" y="568" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="30" fill="#4B6072">A calm classroom timer and lesson sequencer.</text>
  <text x="96" y="612" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="30" fill="#4B6072">Quick timers, timed stages, a private teacher screen</text>
  <text x="96" y="656" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="30" fill="#4B6072">and a read-only projector. Works offline.</text>

  <!-- Preset chips -->
  <g font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="25" font-weight="700" text-anchor="middle">
    <rect x="96" y="730" width="104" height="58" rx="29" fill="${INK}"/><text x="148" y="767" fill="${PAPER}">30s</text>
    <rect x="214" y="730" width="104" height="58" rx="29" fill="#FFFFFF" stroke="#B9B09D" stroke-width="2"/><text x="266" y="767" fill="${INK}">1m</text>
    <rect x="332" y="730" width="104" height="58" rx="29" fill="#FFFFFF" stroke="#B9B09D" stroke-width="2"/><text x="384" y="767" fill="${INK}">5m</text>
    <rect x="450" y="730" width="120" height="58" rx="29" fill="#FFFFFF" stroke="#B9B09D" stroke-width="2"/><text x="510" y="767" fill="${INK}">10m</text>
  </g>

  <!-- Clock panel -->
  <g transform="translate(960 120)">
    <rect width="548" height="660" rx="48" fill="url(#panel)"/>
    <rect x="0" y="0" width="548" height="10" rx="5" fill="url(#arc)"/>
    <text x="48" y="78" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="22" font-weight="700" fill="#E9B44C" letter-spacing="4">STAGE 3 OF 6 · PAIR SPEAKING</text>

    <!-- Dial -->
    <g transform="translate(152 118) scale(3.8)">
      <circle cx="32" cy="32" r="21" fill="none" stroke="#2C4A5E" stroke-width="6"/>
      <circle cx="32" cy="32" r="21" fill="none" stroke="${AMBER}" stroke-width="6" stroke-dasharray="132 132" stroke-dashoffset="-132"/>
      <g transform="rotate(-90 32 32)">
        <circle cx="32" cy="32" r="21" fill="none" stroke="url(#arc)" stroke-width="6" stroke-dasharray="74 132" stroke-linecap="round"/>
      </g>
    </g>
    <text x="274" y="312" text-anchor="middle" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="98" font-weight="800" fill="${PAPER}" letter-spacing="-4">05:42</text>
    <text x="274" y="380" text-anchor="middle" font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" font-size="42" font-weight="700" fill="${PAPER}">Pair speaking</text>
    <rect x="104" y="408" width="340" height="60" rx="16" fill="#1C3648"/>
    <text x="274" y="446" text-anchor="middle" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="26" fill="#E8EEF2">Ask and answer.</text>

    <!-- Progress -->
    <rect x="48" y="512" width="452" height="14" rx="7" fill="#24404F"/>
    <rect x="48" y="512" width="286" height="14" rx="7" fill="url(#arc)"/>
    <text x="48" y="576" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="23" fill="#B8C7D2">Next up</text>
    <text x="500" y="576" text-anchor="end" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="23" font-weight="700" fill="${PAPER}">Class challenge</text>
    <rect x="48" y="606" width="200" height="40" rx="20" fill="#3A2F18"/>
    <text x="148" y="633" text-anchor="middle" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="19" font-weight="700" fill="#F6D79A">PRIVATE TEACHER NOTE</text>
  </g>

  <!-- Footer -->
  <text x="96" y="850" font-family="'DejaVu Sans', 'Segoe UI', Helvetica, Arial, sans-serif" font-size="22" fill="#6A7A88">Web · Windows · macOS · Linux     ·     No accounts. No tracking. No network needed.</text>
</svg>
`;

async function png(svg, size, target) {
  await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(target);
}

async function main() {
  fs.writeFileSync(out('public', 'favicon.svg'), faviconSvg);
  fs.writeFileSync(out('public', 'icons', 'icon.svg'), iconSvg);
  await png(iconSvg, 192, out('public', 'icons', 'icon-192.png'));
  await png(iconSvg, 512, out('public', 'icons', 'icon-512.png'));
  await png(maskableSvg, 512, out('public', 'icons', 'icon-maskable-512.png'));
  await png(iconSvg, 180, out('public', 'icons', 'apple-touch-icon.png'));
  await png(iconSvg, 1024, out('desktop-assets', 'icon.png'));
  await sharp(Buffer.from(heroSvg), { density: 96 }).resize(1600, 900).png({ compressionLevel: 9 }).toFile(out('marketing', 'hero.png'));
  console.log('Generated icons (192, 512, maskable, apple-touch, 1024 in desktop-assets/) + favicon.svg + icon.svg + marketing/hero.png (1600x900).');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

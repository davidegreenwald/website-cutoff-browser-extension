// screenshots.mjs — generate store-listing screenshots (Chrome Web Store + AMO).
//
// Loads the unpacked Chrome build as a real extension, seeds curated sample data
// into the live extension's storage, and captures each UI surface at exactly
// 1280×800 PNG (the size BOTH stores recommend). One set serves both listings —
// the UI is one codebase and renders identically in Firefox and Chrome.
//
// Usage:
//   npm run package:chrome && npm run screenshots
//   CHROME_PATH="/path/to/Chrome" npm run screenshots   # override the binary
//
// Dev tooling only — never shipped (scripts/ is in web-ext-config.cjs ignoreFiles).

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import puppeteer from 'puppeteer-core';
import { buildSampleData } from './sample-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_BUILD = path.join(ROOT, 'web-ext-artifacts', 'chrome');
const OUT_DIR = path.join(ROOT, 'store-assets');

// deviceScaleFactor 1 → the screenshot is exactly 1280×800 (CWS hard-caps there).
const VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1 };

const DEFAULT_CHROME =
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function resolveChrome() {
  const p = process.env.CHROME_PATH || DEFAULT_CHROME;
  if (!fs.existsSync(p)) {
    throw new Error(
      `Chrome not found at "${p}". Set CHROME_PATH to your Chrome binary.`,
    );
  }
  return p;
}

function assertBuild() {
  if (!fs.existsSync(path.join(CHROME_BUILD, 'manifest.json'))) {
    throw new Error(
      `Chrome build missing at ${CHROME_BUILD}. Run: npm run package:chrome`,
    );
  }
}

// Fresh page forced to light theme at the fixed capture viewport.
async function newShotPage(browser) {
  const page = await browser.newPage();
  await page.emulateMediaFeatures([
    { name: 'prefers-color-scheme', value: 'light' },
  ]);
  await page.setViewport(VIEWPORT);
  return page;
}

async function shoot(page, name) {
  // Viewport-only (not fullPage) → exactly 1280×800.
  await page.screenshot({ path: path.join(OUT_DIR, name) });
  console.log(`  ✓ ${name}`);
}

async function main() {
  assertBuild();
  const executablePath = resolveChrome();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-shots-'));

  // Chrome 137+ blocks the --load-extension switch under automation, so use
  // Puppeteer's supported path: pipe transport + --enable-unsafe-extension-
  // debugging (both required by browser.installExtension → CDP
  // Extensions.loadUnpacked). enableExtensions also drops the default
  // --disable-extensions arg that would otherwise nuke the load.
  const browser = await puppeteer.launch({
    executablePath,
    headless: false, // extensions load most reliably headful
    pipe: true,
    enableExtensions: true,
    userDataDir,
    defaultViewport: VIEWPORT,
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars', // keep store shots free of scrollbar chrome
    ],
  });

  try {
    // Load the unpacked build and derive its id.
    const extId = await browser.installExtension(CHROME_BUILD);
    const base = `chrome-extension://${extId}`;
    console.log(`Extension id: ${extId}`);

    // Seed storage from a throwaway extension page (its main-world `chrome`
    // exposes storage). Do this BEFORE opening any surface so every page reads
    // seeded data on its first render. The blocked page reads only URL params,
    // so seeding from it can't race its own render.
    const seed = await browser.newPage();
    await seed.goto(`${base}/blocked/blocked.html`, {
      waitUntil: 'domcontentloaded',
    });
    await seed.evaluate(async (d) => {
      await chrome.storage.local.set(d);
    }, buildSampleData(new Date()));
    await seed.close();
    console.log('Seeded sample data.');

    // 1) Dashboard — overview (summary cards + per-site bar charts), 7-day default.
    const dash = await newShotPage(browser);
    await dash.goto(`${base}/dashboard/dashboard.html`, { waitUntil: 'load' });
    await dash.waitForSelector('#chart-visits svg');
    await dash.waitForSelector('#chart-time svg');
    await shoot(dash, '01-dashboard-overview.png');

    // 2) Dashboard — trends (daily trend line + visits-by-hour heatmap).
    await dash.waitForSelector('#chart-trend svg');
    await dash.waitForSelector('#chart-hours svg');
    // Keep only the Daily-trend + Visits-by-hour cards and center them with
    // flex — deterministic framing (no scroll math, no overlap with shot #1,
    // no trailing whitespace band).
    await dash.evaluate(() => {
      const keep = new Set(['Daily trend', 'Visits by hour']);
      for (const sec of document.querySelectorAll('#content > section')) {
        const h2 = sec.querySelector('h2');
        if (!h2 || !keep.has(h2.textContent.trim())) sec.remove();
      }
      document.querySelector('.masthead')?.remove();
      const wrap = document.querySelector('.wrap');
      Object.assign(wrap.style, {
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        marginTop: '0',
      });
      window.scrollTo(0, 0);
    });
    await shoot(dash, '02-dashboard-trends.png');
    await dash.close();

    // 3) Blocked page — URL params only, no seeding needed.
    const blocked = await newShotPage(browser);
    await blocked.goto(
      `${base}/blocked/blocked.html?domain=reddit.com&count=4&limit=3`,
      { waitUntil: 'load' },
    );
    await blocked.waitForFunction(
      () =>
        (document.querySelector('#reset')?.textContent.trim().length || 0) > 0,
    );
    await shoot(blocked, '03-blocked.png');
    await blocked.close();

    // 4) Options — tracked-sites table + add form + Visit Statistics toggles.
    const options = await newShotPage(browser);
    await options.goto(`${base}/options/options.html`, { waitUntil: 'load' });
    await options.waitForSelector('#sites-body tr');
    // The page is taller than 800px; a slight zoom-out fits the sites table,
    // add form, and all three Visit Statistics toggles in one frame.
    await options.addStyleTag({ content: 'html { zoom: 0.82; }' });
    await shoot(options, '04-options.png');
    await options.close();

    // 5) Popup — the real 280px popup, framed centered on a themed backdrop
    //    (it's far narrower than 1280, so we present it on a light gradient).
    const popup = await newShotPage(browser);
    await popup.goto(`${base}/popup/popup.html`, { waitUntil: 'load' });
    await popup.waitForSelector('#sites-list .site-list__item');
    await popup.addStyleTag({
      content: `
        html {
          min-height: 100vh;
          display: grid;
          place-items: center;
          background: radial-gradient(circle at 30% 18%, #ffffff 0%, #f7f4ef 55%, #ece8df 100%);
        }
        body {
          zoom: 1.7;
          border: 1px solid #e5e1d8;
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 24px 70px rgba(43, 42, 40, 0.22);
        }
      `,
    });
    await shoot(popup, '05-popup.png');
    await popup.close();

    console.log(`\nDone → ${OUT_DIR}`);
  } finally {
    await browser.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

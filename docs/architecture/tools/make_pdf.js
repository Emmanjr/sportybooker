#!/usr/bin/env node
/*
 * Render the documentation site to one PDF: docs/architecture/booker-architecture.pdf
 *
 * Opens index.html?print (a static layout of every interactive part: all three architecture levels,
 * every sequence step, every module and table card, the full API table) in headless Chromium and prints
 * it. Citations stay clickable; headings become PDF bookmarks.
 *
 * Needs Node and Playwright with Chromium:  node docs/architecture/tools/make_pdf.js
 */
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const out = process.argv[2] || path.join(root, 'booker-architecture.pdf');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) });
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href + '?print');
  await page.waitForSelector('html[data-ready="1"]');
  await page.evaluate(() => document.fonts.ready);
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1 }
  const foot = 'font: 8px Helvetica, Arial, sans-serif; color: #8a8680; width: 100%; padding: 0 13mm; display: flex; justify-content: space-between;';
  await page.pdf({
    path: out, format: 'A4', printBackground: true, outline: true, tagged: true,
    margin: { top: '14mm', right: '13mm', bottom: '16mm', left: '13mm' },
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: `<div style="${foot}"><span>booker · technical documentation and system architecture</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  });
  await browser.close();
  console.log('wrote', out);
})();

// Click-to-visible timing in the Paseo web client, on the Tinylink demo card and its session.
import { appendFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { launch, openTinylink, LAYOUTS } from './nav.mjs';

const [version, reps] = [process.argv[2], Number(process.argv[3])];
const SESSION = 'Haiku · Add rate limiting to POST /shorten';

/** Starts watching; times are milliseconds from the next pointerdown. */
async function watch(page, names) {
  await page.evaluate((names) => {
    const drawer = () => document.querySelector('[data-testid="task-drawer-motion"]')?.textContent ?? '';
    const tests = {
      title: () => drawer().includes('Add rate limiting to POST /shorten'),
      sessionRow: () => drawer().includes('Haiku · Add rate limiting'),
      archived: () => drawer().includes('Archived · 1'),
      usage: () => { const d = drawer(); return d.includes('Usage') && !d.includes('Counting…') && /No token data|tokens/.test(d); },
      message: () => (document.querySelector('[data-testid="session-output"]')?.textContent ?? '').includes('You are working on the Tinylink repo'),
    };
    const seen = (window.__seen = {});
    let t0 = 0;
    window.addEventListener('pointerdown', () => { t0 = performance.now(); }, { capture: true, once: true });
    const tick = () => {
      if (window.__seen !== seen) return;
      if (t0) for (const name of names) if (seen[name] === undefined && tests[name]()) seen[name] = Math.round(performance.now() - t0);
      if (names.some((n) => seen[n] === undefined)) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, names);
}
const seen = async (page, names) => {
  await page.waitForFunction((names) => names.every((n) => window.__seen[n] !== undefined), names, { timeout: 90000 });
  return page.evaluate(() => ({ ...window.__seen }));
};

/** A fresh page load on the Tinylink board (no query cache), left alone for 8 s before the click. */
async function board(page, layout) {
  await page.setViewportSize(LAYOUTS.wide);
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
  const card = page.locator('[aria-label^="Open task Add rate limiting"]').filter({ visible: true }).first();
  const entry = page.getByTestId('plugin-sidebar-flowly-board').filter({ visible: true });
  await entry.or(card).first().waitFor({ timeout: 60000 });
  if (!(await card.count())) await entry.click();
  const chooser = page.locator('button[aria-label^="All projects"], button[aria-label^="Project:"]').filter({ visible: true }).first();
  await chooser.waitFor({ timeout: 45000 });
  if (!(await card.count())) {
    await chooser.click();
    await page.getByRole('button', { name: 'Tinylink', exact: true }).last().click({ timeout: 15000 });
  }
  await card.waitFor({ state: 'visible', timeout: 45000 });
  await page.setViewportSize(LAYOUTS[layout]);
  if (layout === 'compact') {
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Choose task status' }).click();
    await page.getByRole('button', { name: 'In review', exact: true }).last().click();
  }
  await page.waitForTimeout(8000);
  return card;
}

const browser = await launch();
for (const layout of ['wide', 'compact']) {
  const s = await openTinylink(browser, 'wide');
  for (let i = 0; i < reps; i++) {
    const row = { version, layout, load: Math.round(loadavg()[0]) };
    const row_ = () => s.page.getByTestId('task-drawer-motion').first().getByText(SESSION).first();
    // A: the card sidebar in full, then the session once the sidebar is complete.
    let card = await board(s.page, layout);
    const sidebar = ['title', 'sessionRow', 'archived', 'usage'];
    await watch(s.page, sidebar);
    await card.click();
    Object.assign(row, await seen(s.page, sidebar));
    await s.page.waitForTimeout(2000);
    await watch(s.page, ['message']);
    await row_().click();
    row.messageSettled = (await seen(s.page, ['message'])).message;
    // B: the session opened one second after it appears, while the sidebar may still be loading.
    card = await board(s.page, layout);
    await card.click();
    await row_().waitFor({ timeout: 90000 });
    await s.page.waitForTimeout(1000);
    await watch(s.page, ['message']);
    await row_().click();
    row.messageQuick = (await seen(s.page, ['message'])).message;
    console.log(JSON.stringify(row));
    appendFileSync(new URL('./results.jsonl', import.meta.url), JSON.stringify(row) + '\n');
  }
  await s.context.close();
}
await browser.close();

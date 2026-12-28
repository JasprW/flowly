// Read-only: opens a Tinylink card that has acceptance criteria and checks that Progress shows Target.
// Usage: node shots.mjs <name> <width> <height> <card title>
import { launch, open, openCard, shot, pageText } from '../../promo/shot-lib.mjs';
const [name, w, h, title] = process.argv.slice(2);
const dir = new URL('./', import.meta.url).pathname;
const browser = await launch();
// Paseo 0.22 asks once per plugin in a fresh browser. The answers stay in this throwaway profile: allow Flowly only.
async function answerPluginPrompts(page) {
  const allow = page.getByTestId('plugin-execution-approval-allow');
  await allow.waitFor({ state: 'visible', timeout: 15000 });
  for (let quiet = 0, last = ''; quiet < 15; await page.waitForTimeout(100)) {
    if (!(await allow.isVisible())) { quiet++; continue; }
    quiet = 0;
    const text = await page.getByTestId('plugin-execution-approval').first().innerText();
    if (text === last) continue;
    last = text;
    await page.getByTestId(`plugin-execution-approval-${text.includes('(flowly)') ? 'allow' : 'decline'}`).click({ timeout: 3000 });
  }
}
let current;
const newContext = browser.newContext.bind(browser);
browser.newContext = async (options) => {
  const context = await newContext(options);
  context.on('page', (page) => {
    current = page;
    const goto = page.goto.bind(page);
    page.goto = async (...args) => { const r = await goto(...args); await answerPluginPrompts(page); return r; };
  });
  return context;
};
try {
  const s = await open(browser, { w: +w, h: +h });
  const picker = s.page.getByLabel('Choose task status', { exact: true }).first(); // compact boards show one lane at a time
  if (await picker.isVisible().catch(() => false)) {
    await picker.click();
    await s.page.getByText('In review', { exact: true }).last().click({ timeout: 5000 });
    await s.page.waitForTimeout(1000);
  }
  await openCard(s, title);
  await s.page.getByText('Recap', { exact: true }).first().waitFor({ timeout: 15000 });
  await s.page.waitForTimeout(800);
  await shot(s, `${dir}${name}-collapsed.png`);
  await s.page.getByText('Show more', { exact: true }).first().click({ timeout: 5000 }).catch((e) => console.log('no Show more', String(e).split('\n')[0]));
  await s.page.waitForTimeout(700);
  await shot(s, `${dir}${name}-expanded.png`);
  const lines = (await pageText(s)).split('\n');
  const at = lines.indexOf('Progress');
  console.log(JSON.stringify({ name, target: lines.includes('Target'), recap: lines.includes('Recap'), next: lines.includes('Next'), acceptance: lines.includes('Acceptance'), errors: s.errors, progress: lines.slice(at, at + 14) }, null, 1));
} catch (e) {
  console.log(String(e).split('\n')[0]);
  console.log(JSON.stringify(await current?.evaluate(() => ({ url: location.pathname, labels: [...document.querySelectorAll('[aria-label],[data-testid]')].filter((n) => n.getBoundingClientRect().x >= 320).slice(0, 40).map((n) => n.getAttribute('aria-label') || n.dataset.testid) }))));
  process.exitCode = 1;
} finally { await browser.close(); }

// Live check of the full-screen image viewer (IMAGE-VIEWER-SPEC §6) on Tinylink. Usage: node verify.mjs
// Creates one card, one Haiku session and one PNG in the Tinylink directory; removes all three at the end.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { DaemonClient } from '@getpaseo/client/internal/daemon-client';
import { createPaseoApi } from '@getpaseo/client';
import { localDaemonOptions } from '../../../scripts/local-daemon-options.mjs';
import { launch, open, openCard, shot } from '../../promo/shot-lib.mjs';

const out = new URL('./', import.meta.url).pathname;
const ids = JSON.parse(await readFile(new URL('../../promo/ids.json', import.meta.url), 'utf8'));
const TITLE = 'Image viewer check (temporary)';
const client = new DaemonClient({ ...localDaemonOptions(`${homedir()}/.paseo`), clientId: `verify-${randomUUID()}`, clientType: 'cli', appVersion: '0.16.0', connectTimeoutMs: 10000, reconnect: { enabled: false } });
const api = createPaseoApi(client);
const rpc = (m, i) => client.invokePluginRpc('flowly', m, i);
const task = async (id) => (await rpc('board.overview-changed', {})).value.tasks.find((t) => t.id === id);
let failures = 0;
const check = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

const browser = await launch();
// Paseo asks once per plugin in a fresh browser. The answers stay in this throwaway profile: allow Flowly only.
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
const newContext = browser.newContext.bind(browser);
browser.newContext = async (options) => {
  const context = await newContext(options);
  context.on('page', (page) => {
    const goto = page.goto.bind(page);
    page.goto = async (...args) => { const r = await goto(...args); await answerPluginPrompts(page); return r; };
  });
  return context;
};

// Everything this run writes sits in a directory it creates; cleanup removes only that.
let card, s, dir;
try {
  await client.connect();
  dir = await mkdtemp(`${ids.directory}/image-viewer-check-`);
  const png = `${dir}/picture.png`, link = `${dir}/link`, folder = `${dir}/folder.png`;
  const draw = await browser.newPage({ viewport: { width: 2400, height: 1600 } });
  await draw.setContent('<body style="margin:0;height:1600px;background:repeating-linear-gradient(0deg,#0003 0 2px,transparent 2px 100px),repeating-linear-gradient(90deg,#0003 0 2px,transparent 2px 100px),linear-gradient(135deg,#1565c0,#2e7d32);font:bold 200px sans-serif;color:#fff;display:flex;align-items:center;justify-content:center">LARGE 2400</body>');
  await draw.screenshot({ path: png });
  await draw.setViewportSize({ width: 300, height: 200 });
  const small = await draw.screenshot();
  await draw.close();
  card = await rpc('tasks.create', { projectId: ids.project.id, operationId: `verify-${randomUUID()}`, title: TITLE, description: 'Temporary card.', status: 'todo', priority: 'normal', type: 'chore', mode: 'directory' });
  let revision = card.revision;
  for (const [name, data] of [['large.png', await readFile(png)], ['small.png', small]])
    revision = (await rpc('card-images.add', { taskId: card.id, expectedRevision: revision, image: { name, mimeType: 'image/png', data: data.toString('base64') } })).task.revision;
  await rpc('artifacts.create', { taskId: card.id, role: 'output', target: png, title: 'Artifact picture', note: '' });
  await symlink(png, link);
  await mkdir(`${folder}/inside`, { recursive: true });
  await rpc('artifacts.create', { taskId: card.id, role: 'output', target: link, title: 'Link without extension', note: '' });
  await rpc('artifacts.create', { taskId: card.id, role: 'output', target: folder, title: 'Folder named png', note: '' });
  const prep = await rpc('tools.prepare-session', { id: card.id, operationId: `verify-${randomUUID()}` });
  await api.workspaces.ref(card.workspaceId).agents.create({
    agentId: prep.agentId, idempotencyKey: `verify:${prep.agentId}`, title: 'Image reply', labels: { 'flowly-task': card.id },
    config: { provider: 'claude/claude-haiku-5-5', modeId: 'bypassPermissions' },
    prompt: `Reply with exactly this one line and nothing else. Use no tools: ![Session picture](${png})`,
  });

  s = await open(browser, { w: 1700, h: 1000, project: 'Tinylink' });
  const { page } = s;
  page.setDefaultTimeout(10000);
  const viewer = page.locator('[aria-modal="true"]');
  const picture = (name) => viewer.locator(`[aria-label="${name}"]`).first();
  const box = async (name) => { await page.waitForTimeout(260); return picture(name).boundingBox(); };
  const button = (name) => viewer.getByRole('button', { name, exact: true });
  const shut = async (name) => { await viewer.waitFor({ state: 'detached', timeout: 3000 }).then(() => check(name, true), () => check(name, false)); };
  const show = async (name) => { await page.getByRole('button', { name, exact: true }).first().click(); await picture(name).waitFor(); await page.waitForTimeout(700); };
  const near = (a, b, tolerance = 2) => Math.abs(a - b) <= tolerance;

  await openCard(s, TITLE);
  await show('large.png');
  const fit = await box('large.png');
  check('opens fitted', near(fit.width, 1500) && near(fit.height, 1000), JSON.stringify(fit));
  await shot(s, `${out}01-fitted.png`);
  const at = { x: 600, y: 300 };
  await page.mouse.move(at.x, at.y);
  // Past the window's width first: a narrower image stays centred instead of following the pointer.
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  const wide = await box('large.png');
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -100);
  const wheel = await box('large.png');
  check('wheel zooms at the pointer', wheel.width > wide.width * 1.15 && near((at.x - wheel.x) / wheel.width, (at.x - wide.x) / wide.width, 0.002) && near((at.y - wheel.y) / wheel.height, (at.y - wide.y) / wide.height, 0.002), JSON.stringify(wheel));
  await page.mouse.down(); await page.mouse.move(at.x - 100, at.y - 60, { steps: 5 }); await page.mouse.up();
  const dragged = await box('large.png');
  check('drag moves by the pointer', near(dragged.x, wheel.x - 100, 8) && near(dragged.y, wheel.y - 60, 8), JSON.stringify(dragged));
  await shot(s, `${out}02-zoomed.png`);
  await page.mouse.down(); await page.mouse.move(1690, 990, { steps: 5 }); await page.mouse.up();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(1690, 990, { steps: 5 }); await page.mouse.up();
  const edge = await box('large.png');
  check('drag stops at the image edge', near(edge.x, 0) && near(edge.y, 0), JSON.stringify(edge));
  await page.mouse.dblclick(850, 500);
  check('double click returns to fit', near((await box('large.png')).width, 1500));
  await page.waitForTimeout(350);
  await page.mouse.dblclick(850, 500);
  check('double click zooms in', (await box('large.png')).width > 2300);
  await button('Zoom out').click();
  const less = await box('large.png');
  await button('Zoom in').click();
  check('zoom buttons', (await box('large.png')).width > less.width * 1.4);
  await button('Next image').click();
  await picture('small.png').waitFor();
  check('next image, small stays at its size', near((await box('small.png')).width, 300));
  await shot(s, `${out}03-small.png`);
  await page.keyboard.press('ArrowLeft');
  check('arrow key pages', await picture('large.png').waitFor({ timeout: 3000 }).then(() => true, () => false));
  await page.keyboard.press('Escape');
  await shut('Esc closes');
  check('Esc kept the card open', await page.getByRole('button', { name: 'small.png', exact: true }).isVisible());
  await show('small.png');
  await page.mouse.click(400, 200);
  await shut('backdrop closes');
  await show('small.png');
  await button('Close').click();
  await shut('Close button closes');

  // Two fingers through the browser's touch input: the same gesture code phones run.
  await show('large.png');
  const before = await box('large.png');
  const cdp = await s.context.newCDPSession(page);
  const touch = (type, spread) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 850 - spread, y: 500, id: 0 }, { x: 850 + spread, y: 500, id: 1 }] });
  await touch('touchStart', 100);
  for (const d of [120, 150, 180, 200]) await touch('touchMove', d);
  await touch('touchEnd');
  const pinched = await box('large.png');
  check('two-finger pinch doubles', near(pinched.width / before.width, 2, 0.1), `${before.width} -> ${pinched.width}`);
  check('pinch did not close', await viewer.isVisible());
  await page.keyboard.press('Escape');
  await shut('Esc closes after pinch');

  await show('small.png');
  await button('Remove').click();
  await shut('Remove closes');
  check('Remove removed the image', (await task(card.id)).images.map((i) => i.name).join() === 'large.png');

  const row = page.getByText('Artifact picture', { exact: true }).first();
  await row.scrollIntoViewIfNeeded(); await row.click();
  await picture('Artifact picture').waitFor({ timeout: 8000 });
  await page.waitForTimeout(700);
  check('image artifact uses the viewer', near((await box('Artifact picture')).width, 1500));
  await shot(s, `${out}04-artifact.png`);
  await button('Close').click();
  await shut('artifact closes');
  const openRow = async (title) => { const r = page.getByText(title, { exact: true }).first(); await r.scrollIntoViewIfNeeded(); await r.click(); };
  await openRow('Link without extension');
  check('extensionless link to a PNG uses the viewer', await picture('Link without extension').waitFor().then(() => true, () => false));
  await page.waitForTimeout(700);
  await button('Close').click();
  await shut('link viewer closes');
  await openRow('Folder named png');
  check('folder named .png lists its entries', await page.getByText('inside', { exact: true }).waitFor().then(() => true, () => false));
  check('folder is not in the viewer', !(await button('Zoom in').isVisible()));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);

  await page.getByText('Image reply').last().click();
  const reply = page.getByLabel('Session picture. Open larger').first();
  await reply.waitFor({ timeout: 30000 });
  // A tap before the thumbnail has loaded does nothing.
  await reply.locator('img').waitFor({ state: 'attached', timeout: 15000 });
  await page.waitForTimeout(800);
  await reply.click();
  await picture('Session picture').waitFor({ timeout: 5000 });
  await page.waitForTimeout(700);
  check('session image uses the viewer', near((await box('Session picture')).width, 1500));
  await shot(s, `${out}05-session.png`);
  await page.keyboard.press('Escape');
  await shut('session image closes');

  await page.setViewportSize({ width: 400, height: 860 });
  await page.waitForTimeout(1500);
  // The layout switch may leave the session for the card; either image will do.
  const thumb = page.getByRole('button', { name: 'large.png', exact: true });
  let name = '';
  for (let i = 0; i < 20 && !name; i++, await page.waitForTimeout(250)) name = (await reply.isVisible()) ? 'Session picture' : (await thumb.first().isVisible()) ? 'large.png' : '';
  await (name === 'large.png' ? thumb.first() : reply).click();
  await page.waitForTimeout(900);
  const compact = await box(name || 'Session picture');
  check('compact window fits the width', near(compact.width, 400), JSON.stringify(compact));
  await shot(s, `${out}06-compact.png`);
  check('page errors', !s.errors.length, s.errors.join(' | '));
} catch (e) {
  failures++;
  console.log('ERROR', String(e).slice(0, 600));
  if (s) await shot(s, '/tmp/iv-error.png').catch(() => {});
} finally {
  await browser.close().catch(() => {});
  try {
    if (card) {
      // A run that failed early may still have its session answering, which blocks the delete.
      let gone;
      for (let i = 0; ; i++) {
        const t = await task(card.id);
        if (!t) break;
        try { gone = await rpc('tasks.delete', { id: t.id, revision: t.revision, archive: true, acknowledgedWarnings: [] }); break; }
        catch (e) { if (i === 30) throw e; await new Promise((done) => setTimeout(done, 2000)); }
      }
      const left = !!(await task(card.id));
      check('cleanup', !left, `${JSON.stringify(gone?.archived)} card left: ${left} ${card.id} ${card.workspaceId}`);
    }
  } catch (e) {
    check('cleanup', false, `${card.id} ${String(e).slice(0, 300)}`);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
    await api.dispose().catch(() => {}); await client.close().catch(() => {});
  }
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);

// Live check of session rewind (SESSION-PANE-SPEC §8) on Tinylink. Usage: node verify.mjs
// Creates one card, one Claude Haiku and one Codex session and one directory; removes them at the end.
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { DaemonClient } from '@getpaseo/client/internal/daemon-client';
import { createPaseoApi } from '@getpaseo/client';
import { localDaemonOptions } from '../../../scripts/local-daemon-options.mjs';
import { launch, open, openCard, shot } from '../../promo/shot-lib.mjs';

const out = new URL('./', import.meta.url).pathname;
const ids = JSON.parse(await readFile(new URL('../../promo/ids.json', import.meta.url), 'utf8'));
const TITLE = 'Rewind check (temporary)';
const client = new DaemonClient({ ...localDaemonOptions(`${homedir()}/.paseo`), clientId: `verify-${randomUUID()}`, clientType: 'cli', appVersion: '0.16.0', connectTimeoutMs: 10000, reconnect: { enabled: false } });
const api = createPaseoApi(client);
const rpc = (m, i) => client.invokePluginRpc('flowly', m, i);
const task = async (id) => (await rpc('board.overview-changed', {})).value.tasks.find((t) => t.id === id);
let failures = 0;
const check = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const until = async (what, test, timeout = 60000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((done) => setTimeout(done, 300))) { const v = await test(); if (v) return v; }
  throw new Error(`Timed out: ${what}`);
};
const agentOf = async (id) => (await api.agents.ref(id).refresh())?.agent;
const texts = async (id) => (await api.agents.ref(id).timeline.refetch({ direction: 'tail', limit: 100, projection: 'projected' })).entries.map((e) => `${e.item.type}: ${e.item.text ?? ''}`);
const replied = (id, word) => until(`reply ${word}`, async () => (await agentOf(id))?.status === 'idle' && (await texts(id)).some((t) => t.startsWith('assistant') && t.includes(word)), 40000);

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
  dir = await mkdtemp(`${ids.directory}/rewind-check-`);
  const file = `${dir}/note.txt`;
  card = await rpc('tasks.create', { projectId: ids.project.id, operationId: `verify-${randomUUID()}`, title: TITLE, description: 'Temporary card.', status: 'todo', priority: 'normal', type: 'chore', mode: 'directory' });
  const start = (title, config, prompt) => api.workspaces.ref(card.workspaceId).agents.create({ title, labels: { 'flowly-task': card.id }, config, prompt });
  const [claude, codex] = await Promise.all([
    start('Claude rewind', { provider: 'claude/claude-haiku-5-5', modeId: 'bypassPermissions' }, `Use the Write tool to create ${file} with the content ONE. Do nothing else. Then reply only ALPHA-DONE.`),
    start('Codex rewind', { provider: 'codex/gpt-6.2-sol', modeId: 'full-access' }, 'Use no tools. Reply only CODEX-DONE.'),
  ]);
  const ready = (async () => {
    await replied(claude.id, 'ALPHA-DONE');
    await api.agents.ref(claude.id).send(`Use the Edit tool to change ONE to TWO in ${file}. Do nothing else. Then reply only BETA-DONE.`);
    await replied(claude.id, 'BETA-DONE');
    await api.agents.ref(claude.id).send('Use no tools. Reply only GAMMA-DONE.');
    await replied(claude.id, 'GAMMA-DONE');
  })();
  [s] = await Promise.all([open(browser, { w: 1700, h: 1000, project: 'Tinylink' }), ready]);
  check('fixture file edited', (await readFile(file, 'utf8')).trim() === 'TWO');
  const { page } = s;
  page.setDefaultTimeout(10000);
  const input = page.getByLabel('Follow-up instruction');
  const output = page.getByTestId('session-output');
  const dialogButton = (name) => page.getByRole('button', { name, exact: true });
  const ask = async (word) => {
    const message = output.getByLabel('You', { exact: true }).filter({ hasText: word }).last();
    await message.hover();
    const arrow = message.locator('xpath=..').getByRole('button', { name: 'Rewind to this message' });
    await page.waitForTimeout(150);
    const opacity = await arrow.evaluate((el) => getComputedStyle(el.parentElement).opacity);
    return { arrow, opacity };
  };

  await openCard(s, TITLE);
  await page.getByText('Claude rewind').last().click();
  await output.getByText('GAMMA-DONE').last().waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);
  await page.mouse.move(400, 500);
  await page.waitForTimeout(150);
  const hidden = await output.getByRole('button', { name: 'Rewind to this message' }).first().evaluate((el) => getComputedStyle(el.parentElement).opacity);
  await dialogButton('Load earlier').click();
  await output.getByText('ALPHA-DONE').last().waitFor();
  const beta = await ask('BETA-DONE');
  check('arrow shows only while pointing', hidden === '0' && beta.opacity === '1', `${hidden} -> ${beta.opacity}`);
  await shot(s, `${out}01-arrow.png`);
  await beta.arrow.click();
  await page.getByText('Rewind to this message?').waitFor();
  await page.waitForTimeout(400);
  check('Claude offers three modes', (await Promise.all(['Conversation', 'Files', 'Both'].map((n) => dialogButton(n).isVisible()))).every(Boolean));
  await shot(s, `${out}02-dialog.png`);

  await dialogButton('Files').click();
  await until('file restored', async () => (await readFile(file, 'utf8')).trim() === 'ONE', 20000).then(() => check('files rewind restores the file', true), (e) => check('files rewind restores the file', false, String(e)));
  await page.getByText('Session rewound').first().waitFor();
  check('files rewind keeps conversation and box', (await texts(claude.id)).some((t) => t.includes('GAMMA-DONE')) && (await input.inputValue()) === '');

  await (await ask('GAMMA-DONE')).arrow.click();
  await dialogButton('Conversation').click();
  await until('text restored', async () => (await input.inputValue()).includes('GAMMA-DONE'), 20000);
  await until('output removed', async () => (await output.getByText('GAMMA-DONE').count()) === 0, 10000).then(() => check('conversation rewind removes the turn', true), () => check('conversation rewind removes the turn', false));
  check('message text is back in the box', (await input.inputValue()) === 'Use no tools. Reply only GAMMA-DONE.');
  check('session timeline lost the turn, kept the earlier one', await (async () => { const all = await texts(claude.id); return !all.some((t) => t.includes('GAMMA-DONE')) && all.some((t) => t.includes('BETA-DONE')); })());
  await shot(s, `${out}03-rewound.png`);

  // While a turn runs: the dialog says so, the turn stops, and typed text is kept.
  await input.fill('Use the Bash tool to run: sleep 45. Then reply only DELTA-DONE.');
  await input.press('Enter');
  await until('running', async () => (await agentOf(claude.id))?.status === 'running', 15000);
  // Paseo refuses a rewind until the provider has taken the prompt; its first output proves that.
  await until('first output', async () => (await texts(claude.id)).some((t, i, all) => i > all.findLastIndex((x) => x.startsWith('user_message')) && all.at(-1).startsWith('tool_call')), 30000);
  await input.fill('typed meanwhile');
  await (await ask('DELTA-DONE')).arrow.click();
  check('dialog says the turn stops', await page.getByText('This stops the current turn and cannot be undone.').isVisible());
  await dialogButton('Conversation').click();
  await until('stopped', async () => (await agentOf(claude.id))?.status === 'idle' && !(await texts(claude.id)).some((t) => t.includes('DELTA-DONE')), 20000).then(() => check('running turn stopped and removed', true), (e) => check('running turn stopped and removed', false, String(e)));
  check('typed text is kept', (await input.inputValue()) === 'typed meanwhile', await input.inputValue());
  await input.fill('');

  // Blank lines around the cut make the clipped text shorter than the limit.
  const long = `Use no tools. Ignore the filler and reply only LONG-DONE. ${'x'.repeat(11900)}${'\n'.repeat(100)}the end`;
  await api.agents.ref(claude.id).send(long);
  await replied(claude.id, 'LONG-DONE');
  await output.getByText('LONG-DONE', { exact: true }).waitFor();
  await (await ask('LONG-DONE')).arrow.click();
  await dialogButton('Conversation').click();
  await until('long text restored', async () => (await input.inputValue()).length > 0, 20000);
  check('a clipped message comes back whole', (await input.inputValue()) === long, `${(await input.inputValue()).length} of ${long.length}`);
  await input.fill('');

  await dialogButton('Back to task').click();
  await page.getByText('Codex rewind').last().click();
  // Its message is enough for the dialog; the reply depends on the provider account.
  const c = await agentOf(codex.id);
  console.log('INFO codex', c?.status, c?.lastError ?? '', JSON.stringify((await texts(codex.id)).slice(-2)).slice(0, 300));
  await output.getByLabel('You', { exact: true }).filter({ hasText: 'CODEX-DONE' }).last().waitFor({ timeout: 15000 });
  await page.waitForTimeout(700);
  await (await ask('CODEX-DONE')).arrow.click();
  await page.getByText('Rewind to this message?').waitFor();
  check('Codex offers the conversation only', (await dialogButton('Conversation').isVisible()) && !(await dialogButton('Files').isVisible()) && !(await dialogButton('Both').isVisible()));
  await dialogButton('Cancel').click();
  check('cancel changes nothing', (await texts(codex.id)).some((t) => t.includes('CODEX-DONE')));

  await (await ask('CODEX-DONE')).arrow.click();
  await dialogButton('Conversation').click();
  const done = await until('codex result', async () => (await input.inputValue()).includes('CODEX-DONE') ? 'rewound' : (await page.getByTestId('session-composer').innerText()).split('\n')[0], 15000).catch(String);
  await page.waitForTimeout(1500);
  console.log('INFO codex rewind:', (await input.inputValue()) ? 'rewound' : done, JSON.stringify((await page.getByTestId('session-composer').innerText()).slice(0, 200)), JSON.stringify((await texts(codex.id)).slice(-2)).slice(0, 200));

  await page.setViewportSize({ width: 400, height: 860 });
  await page.waitForTimeout(1500);
  if (!(await output.isVisible())) await page.getByText('Claude rewind').last().click();
  else { await dialogButton('Back to task').click(); await page.getByText('Claude rewind').last().click(); }
  await output.getByText('BETA-DONE').last().waitFor();
  await page.waitForTimeout(900);
  await (await ask('BETA-DONE')).arrow.click();
  await page.waitForTimeout(700);
  check('compact dialog', (await Promise.all(['Conversation', 'Files', 'Both'].map((n) => dialogButton(n).isVisible()))).every(Boolean));
  await shot(s, `${out}04-compact.png`);
  check('page errors', !s.errors.length, s.errors.join(' | '));
} catch (e) {
  failures++;
  console.log('ERROR', String(e).slice(0, 600));
  if (s) await shot(s, '/tmp/rewind-error.png').catch(() => {});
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

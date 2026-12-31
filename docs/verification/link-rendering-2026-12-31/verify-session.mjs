// Clicks links inside a session transcript in the card sidebar, on Tinylink. Usage: node verify-session.mjs
// Creates one card and one Claude Haiku session; deletes both at the end.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { DaemonClient } from '@getpaseo/client/internal/daemon-client';
import { createPaseoApi } from '@getpaseo/client';
import { localDaemonOptions } from '../../../scripts/local-daemon-options.mjs';
import { launch, open, openCard, shot, pageText } from '../../promo/shot-lib.mjs';

const out = new URL('./', import.meta.url).pathname;
const ids = JSON.parse(await readFile(new URL('../../promo/ids.json', import.meta.url), 'utf8'));
const TITLE = 'Temp: session link check';
const SESSION = 'Link check session';
const REPLY = [
  '见 **[`limiter.js:9`](src/limiter.js#L9)**',
  '然后 [server ref](src/server.js:4)',
  '以及 **see https://example.com/search?q=foo*bar now**',
  '*see https://example.com/wiki/foo*中文 now*',
  '**https://example.com/guide**的说明，另见 https://example.com/src/**/index',
  '**https://example.com/docs**的说明，另见 https://example.com/中文?q=a**b&x=**index',
  '(see https://example.com/wiki/Foo_(bar))',
  '(see https://example.com/wiki/Foo_(bar_(baz)))',
].join('\n\n');
const client = new DaemonClient({ ...localDaemonOptions(`${homedir()}/.paseo`), clientId: `verify-${randomUUID()}`, clientType: 'cli', appVersion: '0.23.1', connectTimeoutMs: 10000, reconnect: { enabled: false } });
const api = createPaseoApi(client);
const rpc = (m, i) => client.invokePluginRpc('flowly', m, i);
const task = async (id) => (await rpc('board.overview-changed', {})).value.tasks.find((t) => t.id === id);
let failures = 0;
const check = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

// Paseo asks once per plugin in a fresh browser. The answers stay in this throwaway profile: allow Flowly only.
async function answerPluginPrompts(page) {
  const allow = page.getByTestId('plugin-execution-approval-allow');
  if (!(await allow.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false))) return;
  for (let quiet = 0, last = ''; quiet < 15; await page.waitForTimeout(100)) {
    if (!(await allow.isVisible())) { quiet++; continue; }
    quiet = 0;
    const text = await page.getByTestId('plugin-execution-approval').first().innerText();
    if (text === last) continue;
    last = text;
    await page.getByTestId(`plugin-execution-approval-${text.includes('(flowly)') ? 'allow' : 'decline'}`).click({ timeout: 3000 });
  }
}

let card, session, browser;
try {
  await client.connect();
  card = await rpc('tasks.create', { projectId: ids.project.id, operationId: `verify-${randomUUID()}`, title: TITLE, description: 'Temporary card.', status: 'todo', priority: 'normal', type: 'chore', mode: 'directory' });
  session = await api.workspaces.ref(card.workspaceId).agents.create({
    title: SESSION, labels: { 'flowly-task': card.id }, config: { provider: 'claude/claude-haiku-5-5', modeId: 'bypassPermissions' },
    prompt: `Use no tools. Reply with exactly the Markdown below, unchanged, and nothing else:\n\n${REPLY}`,
  });
  console.log('card', card.id, 'workspace', card.workspaceId, 'session', session.id);
  let reply = '';
  for (const end = Date.now() + 120000; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) {
    const idle = (await api.agents.ref(session.id).refresh())?.agent?.status === 'idle';
    reply = (await api.agents.ref(session.id).timeline.refetch({ direction: 'tail', limit: 20, projection: 'projected' })).entries.filter((e) => e.item.type === 'assistant_message').map((e) => e.item.text).join('');
    if (idle && reply.includes('Foo_(bar_(baz)))')) break;
  }
  check('session replied with the links', reply.includes('limiter.js#L9') && reply.includes('foo*bar'), JSON.stringify(reply));

  browser = await launch();
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (options) => {
    const context = await newContext(options);
    // The web link is answered here; nothing leaves the machine.
    await context.route('https://example.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' }));
    context.on('page', (page) => {
      const goto = page.goto.bind(page);
      page.goto = async (...args) => { const r = await goto(...args); await answerPluginPrompts(page); return r; };
    });
    return context;
  };
  const transcript = async () => {
    const s = await open(browser, { w: 1700, h: 1000, project: 'Tinylink' });
    await openCard(s, TITLE);
    await s.page.getByText(SESSION).last().click();
    const output = s.page.getByTestId('session-output');
    await output.getByRole('link', { name: 'server ref', exact: true }).waitFor({ timeout: 20000 });
    return { s, output };
  };
  for (const [label, file, line] of [['limiter.js:9', 'limiter.js', 9], ['server ref', 'server.js', 4]]) {
    const { s, output } = await transcript();
    if (line === 9) await shot(s, `${out}session-transcript.png`);
    await output.getByRole('link', { name: label, exact: true }).click();
    await s.page.waitForTimeout(5000);
    const tab = (await pageText(s)).split('\n').some((l) => l.trim() === file);
    const cursor = await s.page.getByText(`Ln ${line}, Col 1`).isVisible();
    check(`transcript link ${label}`, tab && cursor, `-> ${file} tab ${tab}, cursor on line ${line} ${cursor}; errors ${s.errors.length}`);
    await shot(s, `${out}session-opened-${file.replace(/\W/g, '-')}.png`);
    await s.context.close();
  }
  for (const url of ['https://example.com/search?q=foo*bar', 'https://example.com/wiki/foo*中文', 'https://example.com/guide', 'https://example.com/src/**/index', 'https://example.com/docs', 'https://example.com/中文?q=a**b&x=**index', 'https://example.com/wiki/Foo_(bar)', 'https://example.com/wiki/Foo_(bar_(baz))']) {
    const { s, output } = await transcript();
    const popup = s.context.waitForEvent('page', { timeout: 10000 });
    await output.getByRole('link', { name: url, exact: true }).click();
    const opened = await popup;
    await opened.waitForURL(/example\.com/, { timeout: 10000 }).catch(() => {});
    check('transcript bare URL', decodeURIComponent(opened.url()) === url, decodeURIComponent(opened.url()));
    await s.context.close();
  }
} catch (e) {
  check('run', false, String(e).split('\n')[0]);
} finally {
  await browser?.close().catch(() => {});
  try {
    // First: a running session would block the card's wrap-up.
    if (session) await client.deleteAgent(session.id).then(() => check('session deleted', true, session.id), (e) => check('session deleted', false, String(e).slice(0, 200)));
    if (card) {
      let gone;
      for (let i = 0; ; i++) {
        const t = await task(card.id);
        if (!t) break;
        try { gone = await rpc('tasks.delete', { id: t.id, revision: t.revision, archive: true, acknowledgedWarnings: [] }); break; }
        catch (e) { if (i === 30) throw e; await new Promise((r) => setTimeout(r, 2000)); }
      }
      check('card deleted', !(await task(card.id)), JSON.stringify(gone?.archived));
    }
  } finally {
    await api.dispose().catch(() => {}); await client.close().catch(() => {});
  }
}
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);

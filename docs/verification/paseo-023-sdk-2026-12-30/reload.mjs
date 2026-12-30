// A plugin reload while a temporary session runs: the next start must delete it through the SDK (PASEO-0.23-SPEC).
// Starts a summary on a Tinylink demo card, reloads Flowly under it. Usage: node reload.mjs <plugin root>
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
const root = process.argv[2];
const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
const { DaemonClient } = await import(join(root, "node_modules/@getpaseo/client/dist/daemon-client.js"));
const { localDaemonOptions } = await import(join(root, "scripts/local-daemon-options.mjs"));
const client = new DaemonClient({ ...localDaemonOptions(home), clientId: "reload-check", clientType: "cli", reconnect: { enabled: false }, connectTimeoutMs: 5000 });
await client.connect();
const { cards } = JSON.parse(readFileSync(join(root, "docs/promo/ids.json"), "utf8"));
const left = join(home, "plugin-data/flowly/left-sessions.txt");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const temporary = async (taskId) =>
  (await client.fetchAgents({ includeBackground: true, page: { limit: 200 } })).entries.map((e) => e.agent)
    .filter((a) => a.labels?.flowly === "summarizer" && a.labels?.["flowly-task"] === taskId && !a.archivedAt);
let failed = false;
const check = (ok, what) => { console.log(ok ? "PASS" : "FAIL", what); if (!ok) failed = true; };
let agent;
try {
  for (const card of cards) {
    // Only a session this check started may be reloaded under and deleted: leave a card alone that already has one.
    if ((await temporary(card.id)).length) { console.log("skip", card.title, "a summary is already running"); continue; }
    const started = Date.now();
    if (await client.invokePluginRpc("flowly", "summaries.refresh", { taskId: card.id }).then(() => true, (e) => (console.log("skip", card.title, e.message), false))) {
      for (let i = 0; i < 60 && !agent; i++) { agent = (await temporary(card.id)).find((a) => Date.parse(a.createdAt) >= started); if (!agent) await sleep(100); }
      // Paseo refuses a child of a session it has not loaded: try the next card.
      if (agent) break;
    }
  }
  if (!agent) throw new Error("No temporary session of this check found; nothing was reloaded or deleted.");
  check(true, `temporary session running: ${agent?.id} background ${agent?.background}`);
  const reload = Date.now();
  execFileSync("paseo", ["plugin", "reload", "flowly"], { stdio: "ignore" });
  console.log(`reloaded in ${Date.now() - reload} ms; left-sessions.txt now:`, existsSync(left) ? readFileSync(left, "utf8").trim() : "(none)");
  let now = true;
  for (let i = 0; i < 40 && now; i++) { await sleep(500); now = await client.fetchAgent(agent.id).catch(() => null); }
  check(!now, "session is gone after the plugin started again");
  check(!existsSync(left), "left-sessions.txt is empty and removed");
} finally {
  if (agent) await client.deleteAgent(agent.id).catch(() => undefined);
  await client.close();
}
process.exit(failed ? 1 : 0);

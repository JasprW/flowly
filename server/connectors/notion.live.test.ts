import { afterEach, describe, expect, test } from "vitest";
import { fixtures } from "./fake";
import { notionPageId } from "../../shared/connectors";

/**
 * Live check against a real Notion workspace (CONNECTORS-SPEC §16 acceptance).
 * Skipped unless NOTION_API_TOKEN is set, so CI and the normal suite never call out:
 *
 *   NOTION_API_TOKEN=… npx vitest run server/connectors/notion.live.test.ts
 *
 * The title-search check also needs a page shared with the integration and its exact title:
 *
 *   NOTION_API_TOKEN=… NOTION_LIVE_PAGE_ID=… NOTION_LIVE_PAGE_TITLE=… \
 *     npx vitest run server/connectors/notion.live.test.ts
 */

const token = process.env.NOTION_API_TOKEN || "";
const fixturePageId = notionPageId(process.env.NOTION_LIVE_PAGE_ID) || "";
const fixtureTitle = process.env.NOTION_LIVE_PAGE_TITLE || "";
const base = "https://www.notion.so";

const env = fixtures();
afterEach(() => env.cleanup());

describe.skipIf(!token)("Notion live workspace", () => {
  const connect = async () => {
    const service = await env.service(fetch);
    const connection = await service.save({ provider: "notion", baseUrl: base, secret: token });
    return { service, connection };
  };

  test("the token verifies and returns a connected account without failing auth", async () => {
    const { connection } = await connect();
    expect(connection.account.length).toBeGreaterThan(0);
    expect(connection.authFailed).toBe(false);
  });

  test("recent pages, URL recognition, and full Markdown detail work end to end", async () => {
    const { service, connection } = await connect();
    const recent = await service.search({ connectionId: connection.id, query: "" });
    expect(recent.results.length).toBeGreaterThan(0);
    const sample = recent.results[0]!;
    expect(sample.itemType).toBe("page");
    expect(sample.key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    const recognized = await service.recognize(sample.url);
    expect(recognized).not.toBeNull();
    expect(recognized!.external.key).toBe(sample.key);

    const detail = await service.detail({ connectionId: connection.id, key: sample.key, itemType: "page" }, true);
    expect(detail.markdown).toContain(`# ${sample.summary}`);
    expect(detail.markdown).toContain("## Content");
    expect(detail.fingerprint).toBeTruthy();
    expect((await service.list())[0]!.authFailed).toBe(false);
    console.log(
      JSON.stringify({
        recentCount: recent.results.length,
        withContainer: recent.results.filter((r) => Boolean(r.container)).length,
        withStatus: recent.results.filter((r) => Boolean(r.status)).length,
        sampleUrlHost: new URL(sample.url).host,
        markdownBytes: Buffer.byteLength(detail.markdown),
        truncated: detail.truncated,
      }),
    );
  });

  test.skipIf(!fixturePageId || !fixtureTitle)("a named shared page is found by its exact title", async () => {
    const { service, connection } = await connect();
    const searched = await service.search({ connectionId: connection.id, query: fixtureTitle });
    expect(searched.results.map((r) => r.key)).toContain(fixturePageId);
  });
});

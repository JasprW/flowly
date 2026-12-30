import { afterEach, describe, expect, test, vi } from "vitest";
import { rm } from "node:fs/promises";
import type { PaseoApi } from "@getpaseo/client";
import { artifactContextLines } from "../../shared/artifacts";
import { parseSessionInline } from "../../client/session-markdown";
import { agentFixture } from "../agent-fixture";
import { ArtifactService } from "../artifacts";
import { BoardService } from "../service";
import { fakeService, fixtures, type Route } from "./fake";
import { fingerprintChanged } from "./fingerprint";
import { notionSummary, type NotionBlock } from "./notion";

const env = fixtures();
afterEach(() => env.cleanup());

const base = "https://www.notion.so";
const DB_ID = "11111111-2222-3333-4444-555555555555";
const DATA_SOURCE_ID = "99999999-aaaa-bbbb-cccc-dddddddddddd";
const PAGE_1 = "aaaaaaaa-1111-2222-3333-444444444444";
const PAGE_2 = "bbbbbbbb-1111-2222-3333-444444444444";
const PAGE_3 = "cccccccc-1111-2222-3333-444444444444";

type FakePage = {
  id: string;
  title: string;
  status?: string;
  priority?: string;
  assignee?: string;
  reviewers?: string[];
  summaryText?: string;
  summaryHref?: string;
  extraProperties?: Record<string, unknown>;
  updated?: string;
  archived?: boolean;
  databaseId?: string;
  dataSourceId?: string;
  url?: string;
  blocks?: NotionBlock[];
  childBlocks?: Record<string, NotionBlock[]>;
};

type FakeComment = { id: string; text: string; created: string; author?: string; href?: string };
type Options = {
  authStatus?: number;
  searchStatus?: number;
  pageStatus?: Record<string, number>;
  commentsStatus?: number;
  commentPageSize?: number;
  databaseStatus?: number;
  dataSourceTitle?: string;
  headers?: Record<string, string>;
  blockPageSize?: number;
  searchPageSize?: number;
};

const rt = (text: string, opts?: { bold?: boolean; code?: boolean; href?: string }) => [
  {
    plain_text: text,
    ...(opts?.href ? { href: opts.href } : {}),
    annotations: { bold: !!opts?.bold, code: !!opts?.code },
  },
];

function notion(pages: FakePage[], comments: Record<string, FakeComment[]> = {}, options: Options = {}) {
  const toPage = (p: FakePage) => ({
    object: "page",
    id: p.id,
    url: p.url || `https://app.notion.com/${p.title.replace(/\s+/g, "-")}-${p.id.replace(/-/g, "")}`,
    archived: !!p.archived,
    in_trash: false,
    last_edited_time: p.updated || "2026-11-20T09:00:00.000Z",
    parent:
      p.dataSourceId || p.databaseId
        ? { type: "data_source_id", data_source_id: p.dataSourceId || DATA_SOURCE_ID }
        : { type: "workspace", workspace: true },
    properties: {
      Name: { id: "title", type: "title", title: rt(p.title) },
      ...(p.status !== undefined ? { Status: { id: "st", type: "status", status: { name: p.status } } } : {}),
      ...(p.priority !== undefined ? { Priority: { id: "pr", type: "select", select: { name: p.priority } } } : {}),
      ...(p.assignee !== undefined ? { Assignee: { id: "as", type: "people", people: [{ name: p.assignee }] } } : {}),
      ...(p.reviewers !== undefined ? { Reviewers: { id: "rv", type: "people", people: p.reviewers.map((name) => ({ name })) } } : {}),
      ...(p.summaryText !== undefined
        ? { Notes: { id: "nt", type: "rich_text", rich_text: rt(p.summaryText, p.summaryHref ? { href: p.summaryHref } : undefined) } }
        : {}),
      ...(p.extraProperties || {}),
    },
  });

  const route: Route = (url, raw) => {
    if (url.pathname === "/v1/users/me") {
      if (options.authStatus) return { status: options.authStatus, headers: options.headers, body: { message: "API token is invalid." } };
      return { body: { object: "user", id: "bot-1", type: "bot", name: "Flowly Bot", bot: { workspace_name: "Acme Workspace" } } };
    }
    if (url.pathname === "/v1/search") {
      if (options.searchStatus) return { status: options.searchStatus, headers: options.headers, body: { message: "Rate limited" } };
      const body = raw ? (JSON.parse(raw) as { query?: string; start_cursor?: string }) : {};
      const term = (body.query || "").toLowerCase();
      const matched = pages
        .filter((p) => !term || p.title.toLowerCase().includes(term))
        .sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
      const pageSize = options.searchPageSize || 100;
      const offset = body.start_cursor ? Number(body.start_cursor) : 0;
      const slice = matched.slice(offset, offset + pageSize);
      const next = offset + pageSize < matched.length ? String(offset + pageSize) : null;
      return { body: { object: "list", results: slice.map(toPage), has_more: !!next, next_cursor: next } };
    }
    const pageMatch = /^\/v1\/pages\/([0-9a-f-]+)$/.exec(url.pathname);
    if (pageMatch) {
      const id = pageMatch[1]!;
      const forced = options.pageStatus?.[id];
      if (forced) return { status: forced, headers: options.headers, body: { message: "Restricted or missing" } };
      const found = pages.find((p) => p.id === id);
      if (!found) return { status: 404, body: { message: "Could not find page" } };
      return { body: toPage(found) };
    }
    const sourceMatch = /^\/v1\/data_sources\/([0-9a-f-]+)$/.exec(url.pathname);
    if (sourceMatch) {
      if (sourceMatch[1] === DATA_SOURCE_ID)
        return {
          body: {
            object: "data_source",
            id: DATA_SOURCE_ID,
            ...(options.dataSourceTitle ? { title: rt(options.dataSourceTitle) } : {}),
            parent: { type: "database_id", database_id: DB_ID },
          },
        };
      return { status: 404, body: { message: "Not found" } };
    }
    const dbMatch = /^\/v1\/databases\/([0-9a-f-]+)$/.exec(url.pathname);
    if (dbMatch) {
      if (options.databaseStatus) return { status: options.databaseStatus, body: { message: "Database unavailable" } };
      if (dbMatch[1] === DB_ID) return { body: { object: "database", id: DB_ID, title: rt("Product Specs") } };
      return { status: 404, body: { message: "Not found" } };
    }
    const blockMatch = /^\/v1\/blocks\/([0-9a-f-]+)\/children$/.exec(url.pathname);
    if (blockMatch) {
      const blockId = blockMatch[1]!;
      let list: NotionBlock[] = [];
      const owner = pages.find((p) => p.id === blockId);
      if (owner) list = owner.blocks || [];
      else {
        for (const p of pages) {
          if (p.childBlocks?.[blockId]) {
            list = p.childBlocks[blockId]!;
            break;
          }
        }
      }
      const pageSize = options.blockPageSize || 100;
      const offset = Number(url.searchParams.get("start_cursor") || "0");
      const slice = list.slice(offset, offset + pageSize);
      const next = offset + pageSize < list.length ? String(offset + pageSize) : null;
      return { body: { object: "list", results: slice, has_more: !!next, next_cursor: next } };
    }
    if (url.pathname === "/v1/comments") {
      if (options.commentsStatus) return { status: options.commentsStatus, body: { message: "Integration lacks Read comments capability" } };
      const id = url.searchParams.get("block_id") || "";
      const list = (comments[id] || []).map((c) => ({
        id: c.id,
        created_time: c.created,
        rich_text: rt(c.text, c.href ? { href: c.href } : undefined),
        created_by: { id: "u1", name: c.author || "Ada" },
      }));
      const pageSize = options.commentPageSize || list.length || 100;
      const offset = Number(url.searchParams.get("start_cursor") || "0");
      const slice = list.slice(offset, offset + pageSize);
      const next = offset + pageSize < list.length ? String(offset + pageSize) : null;
      return { body: { object: "list", results: slice, has_more: !!next, next_cursor: next } };
    }
    return undefined;
  };
  return fakeService(route);
}

async function connected(pages: FakePage[], comments: Record<string, FakeComment[]> = {}, options: Options = {}) {
  const fake = notion(pages, comments, options);
  const service = await env.service(fake.fetchImpl);
  const connection = await service.save({ provider: "notion", baseUrl: base, secret: "ntn_secret_token" });
  return { service, connection, ...fake };
}

const refOf = (connectionId: string, key: string) => ({ connectionId, provider: "notion" as const, itemType: "page" as const, key, remoteId: key });

describe("Notion (CONNECTORS-SPEC §16)", () => {
  test("connecting verifies via /v1/users/me with Bearer + Notion-Version; invalid tokens and non-Notion hosts fail", async () => {
    const x = await connected([]);
    expect(x.connection).toMatchObject({ provider: "notion", baseUrl: base, account: "Acme Workspace (Flowly Bot)" });
    expect(x.calls[0]!.url.href).toBe("https://api.notion.com/v1/users/me");
    expect(x.calls[0]!.headers.Authorization).toBe("Bearer ntn_secret_token");
    expect(x.calls[0]!.headers["Notion-Version"]).toBe("2025-09-03");
    expect(JSON.stringify(await x.service.list())).not.toContain("ntn_secret_token");

    const refused = await env.service(notion([], {}, { authStatus: 401 }).fetchImpl);
    await expect(refused.save({ provider: "notion", baseUrl: base, secret: "bad" })).rejects.toThrow(/refused the token/);

    const fake = notion([]);
    const service = await env.service(fake.fetchImpl);
    await expect(service.save({ provider: "notion", baseUrl: "https://example.com", secret: "ntn_secret" })).rejects.toThrow(/Notion address/);
    expect(fake.calls).toHaveLength(0);
  });

  test("recognizes Notion URLs across hosts, database ?p= peeks, and bare compact/dashed UUID keys", async () => {
    const x = await connected([{ id: PAGE_1, title: "Launch Plan", databaseId: DB_ID }]);
    expect(await x.service.recognize(`https://app.notion.com/Launch-Plan-${PAGE_1.replace(/-/g, "")}`)).toMatchObject({
      external: { provider: "notion", itemType: "page", key: PAGE_1, remoteId: PAGE_1 },
      title: "Launch Plan",
    });
    expect(await x.service.recognize(`https://www.notion.so/acme/00000000000000000000000000000000?v=1&p=${PAGE_1.replace(/-/g, "")}`)).toMatchObject({
      external: { key: PAGE_1 },
    });
    expect(await x.service.recognize(PAGE_1.replace(/-/g, ""))).toMatchObject({ external: { key: PAGE_1 } });
    await expect(x.service.recognize(`https://www.notion.so/${PAGE_2.replace(/-/g, "")}`)).rejects.toMatchObject({ code: "EXTERNAL_NOT_FOUND" });
  });

  test("picker paginates search results, skips archived pages, and resolves database containers", async () => {
    const x = await connected(
      [
        { id: PAGE_1, title: "Archived Draft", updated: "2026-11-22T10:00:00.000Z", archived: true },
        { id: PAGE_2, title: "API Spec", updated: "2026-11-21T10:00:00.000Z", status: "In Progress", priority: "High", assignee: "Ada", databaseId: DB_ID },
        { id: PAGE_3, title: "Release Notes", updated: "2026-11-20T10:00:00.000Z", status: "Done" },
      ],
      {},
      { searchPageSize: 1 },
    );
    const recent = await x.service.search({ connectionId: x.connection.id, query: "" });
    expect(recent.results.map((r) => r.key)).toEqual([PAGE_2, PAGE_3]);
    expect(recent.results[0]).toMatchObject({
      summary: "API Spec",
      status: "In Progress",
      statusCategory: "indeterminate",
      priority: "High",
      assignee: "Ada",
      container: "Product Specs",
    });
    expect(recent.results[1]).toMatchObject({ statusCategory: "done" });

    const byTitle = await x.service.search({ connectionId: x.connection.id, query: "release" });
    expect(byTitle.results.map((r) => r.key)).toEqual([PAGE_3]);
  });

  test("full read paginates nested blocks, renders Markdown + tables + comments, and handles comment 403 gracefully", async () => {
    const toggleId = "dddddddd-1111-2222-3333-444444444444";
    const tableId = "eeeeeeee-1111-2222-3333-444444444444";
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Search Architecture",
        status: "In Progress",
        priority: "P1",
        assignee: "Ada",
        summaryText: "Target latency < 50ms",
        databaseId: DB_ID,
        blocks: [
          { id: "b1", type: "heading_1", heading_1: { rich_text: rt("Overview") } },
          { id: "b2", type: "paragraph", paragraph: { rich_text: rt("Use cursor pagination.", { bold: true }) } },
          { id: "b3", type: "to_do", to_do: { checked: true, rich_text: rt("Paginate children") } },
          { id: "b4", type: "code", code: { language: "typescript", rich_text: rt("const ok = true;") } },
          { id: toggleId, type: "toggle", has_children: true, toggle: { rich_text: rt("Details") } },
          { id: tableId, type: "table", has_children: true, table: { table_width: 2 } },
        ],
        childBlocks: {
          [toggleId]: [{ id: "c1", type: "bulleted_list_item", bulleted_list_item: { rich_text: rt("Nested note") } }],
          [tableId]: [
            { id: "r1", type: "table_row", table_row: { cells: [rt("Key"), rt("Value")] } },
            { id: "r2", type: "table_row", table_row: { cells: [rt("Limit"), rt("64 KB")] } },
          ],
        },
      },
    ];
    const comments: Record<string, FakeComment[]> = {
      [PAGE_1]: [
        { id: "cm2", text: "Looks good.", created: "2026-11-21T10:00:00.000Z" },
        { id: "cm1", text: "Please check pagination.", created: "2026-11-20T10:00:00.000Z" },
      ],
    };
    const x = await connected(pages, comments, { blockPageSize: 2 });
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref);
    for (const part of [
      "# Search Architecture",
      "- Database: Product Specs",
      "- Status: In Progress",
      "- Priority: P1",
      "- Assignee: Ada",
      "- Notes: Target latency < 50ms",
      "## Overview",
      "**Use cursor pagination.**",
      "- [x] Paginate children",
      "```typescript",
      "- **Details**",
      "  - Nested note",
      "| Key | Value |",
      "| Limit | 64 KB |",
      "## Comments (latest 2 of 2)",
    ]) {
      expect(first.markdown).toContain(part);
    }
    expect(first.markdown.indexOf("Please check pagination.")).toBeLessThan(first.markdown.indexOf("Looks good."));

    // Status or assignee changes do not alter the content fingerprint; body and comment changes do.
    pages[0]!.status = "Done";
    pages[0]!.assignee = "Grace";
    expect((await x.service.detail(ref, true)).fingerprint).toBe(first.fingerprint);

    pages[0]!.blocks![1] = { id: "b2", type: "paragraph", paragraph: { rich_text: rt("Updated body.") } };
    const edited = await x.service.detail(ref, true);
    expect(edited.fingerprint).not.toBe(first.fingerprint);
    expect(fingerprintChanged("output", first.fingerprint, edited.fingerprint)).toBe(false);

    comments[PAGE_1]!.push({ id: "cm3", text: "Ship it.", created: "2026-11-22T10:00:00.000Z" });
    expect(fingerprintChanged("output", edited.fingerprint, (await x.service.detail(ref, true)).fingerprint)).toBe(true);

    // 403 on comments (integration lacks Read comments) still returns the page without marking authFailed.
    const noComments = await connected(pages, {}, { commentsStatus: 403 });
    const readable = await noComments.service.detail(refOf(noComments.connection.id, PAGE_1));
    expect(readable.markdown).toContain("# Search Architecture");
    expect(readable.markdown).toContain("## Comments (not read)");
    expect(readable.markdown).toContain("does not have permission to read them");
    expect(readable.truncated).toBe(true);
    expect((await noComments.service.list())[0]!.authFailed).toBe(false);
  });

  test("only allowlisted read endpoints are called; 403 on a single page does not brick the connection; 429 carries Retry-After", async () => {
    const options: Options = { pageStatus: { [PAGE_2]: 403 } };
    const x = await connected([{ id: PAGE_1, title: "Visible" }], {}, options);
    await x.service.search({ connectionId: x.connection.id, query: "" });
    await x.service.detail(refOf(x.connection.id, PAGE_1));
    for (const call of x.calls) {
      expect(call.url.origin).toBe("https://api.notion.com");
      if (call.method === "POST") expect(call.url.pathname).toBe("/v1/search");
      else expect(call.method).toBe("GET");
    }

    await expect(x.service.detail(refOf(x.connection.id, PAGE_2))).rejects.toMatchObject({ code: "EXTERNAL_NOT_FOUND" });
    expect((await x.service.list())[0]!.authFailed).toBe(false);

    options.searchStatus = 429;
    options.headers = { "retry-after": "15" };
    await expect(x.service.search({ connectionId: x.connection.id, query: "visible" })).rejects.toMatchObject({
      code: "EXTERNAL_UNAVAILABLE",
      retryAfter: 15,
    });
  });

  test("Notion inputs create with a card, link to an existing card, and remain scoped to that card for agents", async () => {
    const x = await agentFixture();
    try {
      const pages: FakePage[] = [
        { id: PAGE_1, title: "Feature Brief", blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("Build the parser.") } }] },
        { id: PAGE_2, title: "Follow-up Doc" },
      ];
      const connector = await connected(pages);
      const service = new BoardService(x.store);
      service.connectors = connector.service;
      const create = vi.fn(async () => ({ id: "w2" }));
      const paseo = {
        workspaces: {
          create,
          ref: () => ({ refresh: async () => ({ id: "w2", projectId: "native", workspaceDirectory: x.a, workspaceKind: "directory", status: "done" }) }),
        },
      } as unknown as PaseoApi;
      const card = await service.createTask(
        {
          projectId: "p",
          operationId: "notion-create",
          title: "From Notion",
          description: "",
          status: "todo",
          priority: "normal",
          mode: "directory",
          baseRef: "",
          externals: [{ connectionId: connector.connection.id, key: PAGE_2, itemType: "page" }],
        },
        paseo,
      );
      const saved = await x.store.read();
      const created = saved.artifacts.find((a) => a.taskId === card.id)!;
      expect(created).toMatchObject({ role: "input", createdBy: "human", external: { provider: "notion", itemType: "page", key: PAGE_2 } });
      expect(artifactContextLines([created]).join("\n")).toContain("Notion page; read it with flowly_read_external");

      const artifacts = new ArtifactService(x.store, connector.service);
      const linked = await artifacts.create({ taskId: "t", role: "input", target: `https://www.notion.so/Feature-Brief-${PAGE_1.replace(/-/g, "")}` }, x.paseo);
      x.service.connectors = connector.service;
      const context = await x.service.get(x.identity);
      expect(context.artifacts[0]).toMatchObject({ external: { provider: "notion", key: PAGE_1 } });
      expect(await x.service.readExternal(x.identity, { artifactId: linked.id })).toMatchObject({
        key: PAGE_1,
        markdown: expect.stringContaining("Build the parser."),
      });
      await expect(x.service.readExternal(x.identity, { artifactId: created.id })).rejects.toMatchObject({ code: "EXTERNAL_NOT_FOUND" });
    } finally {
      await x.store.close();
      await rm(x.root, { recursive: true, force: true });
    }
  });

  test("pasted page links fall back across matching Notion integrations after page-level access failure", async () => {
    const pages: FakePage[] = [{ id: PAGE_1, title: "Shared With Second", blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("From integration two.") } }] }];
    const byToken = (auth: string | undefined) => {
      if (auth === "Bearer ntn_one") return notion(pages, {}, { pageStatus: { [PAGE_1]: 403 } });
      if (auth === "Bearer ntn_two") return notion(pages);
      return notion([], {}, { authStatus: 401 });
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      return byToken(headers.get("Authorization") ?? undefined).fetchImpl(input, init);
    };
    const x = await agentFixture();
    try {
      const service = await env.service(fetchImpl);
      const first = await service.save({ provider: "notion", name: "First", baseUrl: base, secret: "ntn_one" });
      const second = await service.save({ provider: "notion", name: "Second", baseUrl: base, secret: "ntn_two" });
      const link = `https://www.notion.so/Shared-With-Second-${PAGE_1.replace(/-/g, "")}`;

      const found = await service.recognize(link);
      expect(found).toMatchObject({
        external: { connectionId: second.id, provider: "notion", itemType: "page", key: PAGE_1 },
        title: "Shared With Second",
      });

      const artifacts = new ArtifactService(x.store, service);
      const linked = await artifacts.create({ taskId: "t", role: "input", target: link }, x.paseo);
      expect(linked.external?.connectionId).toBe(second.id);
      x.service.connectors = service;
      expect(await x.service.readExternal(x.identity, { artifactId: linked.id })).toMatchObject({
        markdown: expect.stringContaining("From integration two."),
      });

      // Neither integration has access: fails with EXTERNAL_NOT_FOUND without bricking either connection.
      await expect(service.recognize(`https://www.notion.so/${PAGE_2.replace(/-/g, "")}`)).rejects.toMatchObject({ code: "EXTERNAL_NOT_FOUND" });
      const list = await service.list();
      expect(list.find((c) => c.id === first.id)?.authFailed).toBe(false);
      expect(list.find((c) => c.id === second.id)?.authFailed).toBe(false);
    } finally {
      await x.store.close();
      await rm(x.root, { recursive: true, force: true });
    }
  });

  test("recovers a removed connection through the accessible replacement among several matching integrations", async () => {
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Recovered Page",
        blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("Recovered body.") } }],
      },
    ];
    const byToken = (auth: string | undefined) => {
      if (auth === "Bearer ntn_one") return notion(pages, {}, { pageStatus: { [PAGE_1]: 403 } });
      if (auth === "Bearer ntn_two" || auth === "Bearer ntn_three") return notion(pages);
      return notion([], {}, { authStatus: 401 });
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      return byToken(headers.get("Authorization") ?? undefined).fetchImpl(input, init);
    };
    const x = await agentFixture();
    try {
      const service = await env.service(fetchImpl);
      await service.save({ provider: "notion", name: "First", baseUrl: base, secret: "ntn_one" });
      const second = await service.save({ provider: "notion", name: "Second", baseUrl: base, secret: "ntn_two" });
      const link = `https://www.notion.so/Recovered-Page-${PAGE_1.replace(/-/g, "")}`;
      expect((await service.recognize(link))?.external.connectionId).toBe(second.id);

      const artifacts = new ArtifactService(x.store, service);
      const linked = await artifacts.create({ taskId: "t", role: "input", target: link }, x.paseo);
      x.service.connectors = service;

      await service.remove(second.id);
      const third = await service.save({ provider: "notion", name: "Third", baseUrl: base, secret: "ntn_three" });
      expect((await service.locate([linked])).get(linked.id)?.connectionId).toBe(third.id);
      expect(await x.service.readExternal(x.identity, { artifactId: linked.id })).toMatchObject({
        markdown: expect.stringContaining("Recovered body."),
      });
    } finally {
      await x.store.close();
      await rm(x.root, { recursive: true, force: true });
    }
  });

  test("replacement access probes skip an unavailable connection and keep the cached full detail", async () => {
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Cached Page",
        blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("Cached body.") } }],
      },
    ];
    const good = notion(pages);
    const unavailable = notion(pages, {}, { pageStatus: { [PAGE_1]: 503 } });
    let available = true;
    const fetchImpl: typeof fetch = async (input, init) => {
      const auth = new Headers(init?.headers).get("Authorization");
      if (auth === "Bearer ntn_a") return (available ? good : unavailable).fetchImpl(input, init);
      if (auth === "Bearer ntn_b") return good.fetchImpl(input, init);
      return notion([], {}, { authStatus: 401 }).fetchImpl(input, init);
    };
    let now = 1_000_000;
    const service = await env.service(fetchImpl, () => now);
    const first = await service.save({ provider: "notion", name: "A", baseUrl: base, secret: "ntn_a" });
    const second = await service.save({ provider: "notion", name: "B", baseUrl: base, secret: "ntn_b" });
    const link = `https://www.notion.so/Cached-Page-${PAGE_1.replace(/-/g, "")}`;
    const artifact = {
      id: "artifact-1",
      target: link,
      external: {
        connectionId: "removed-connection",
        provider: "notion" as const,
        itemType: "page" as const,
        key: PAGE_1,
        remoteId: PAGE_1,
      },
    };

    const initial = await service.locate([artifact]);
    expect(initial.get(artifact.id)?.connectionId).toBe(first.id);
    const ref = initial.get(artifact.id)!;
    const complete = await service.detail(ref, true);
    expect(complete.markdown).toContain("Cached body.");
    expect(complete.stale).toBe(false);

    available = false;
    const relocated = await service.locate([artifact]);
    expect(relocated.get(artifact.id)?.connectionId).toBe(second.id);
    // locate must not turn the cached full entry into a summary-only entry.
    const cached = await service.detail(ref);
    expect(cached.stale).toBe(false);
    expect(cached.fingerprint).toBe(complete.fingerprint);
    now += 60_001;
    const fallback = await service.detail(ref);
    expect(fallback.stale).toBe(true);
    expect(fallback.markdown).toContain("Cached body.");
  });

  test("hosted attachment URL renewals keep fingerprint stable while preview shows fresh URL", async () => {
    const baseAttachment = "https://prod-files-secure.s3.us-west-2.amazonaws.com/ws-1/file-1/spec.pdf";
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Attachment Doc",
        blocks: [
          {
            id: "b1",
            type: "file",
            file: {
              caption: rt("Spec PDF"),
              file: { url: `${baseAttachment}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20261202T000000Z&X-Amz-Signature=sig1` },
            },
          },
          {
            id: "b2",
            type: "image",
            image: {
              caption: rt("Diagram"),
              external: { url: "https://cdn.example.com/diagram.png?v=1" },
            },
          },
        ],
      },
    ];
    const x = await connected(pages);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref);
    expect(first.markdown).toContain("X-Amz-Signature=sig1");

    // Renew only the hosted attachment's temporary signature: fingerprint stays identical, preview uses the fresh URL.
    pages[0]!.blocks![0] = {
      id: "b1",
      type: "file",
      file: {
        caption: rt("Spec PDF"),
        file: { url: `${baseAttachment}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=20261202T010000Z&X-Amz-Signature=sig2` },
      },
    };
    const renewed = await x.service.detail(ref, true);
    expect(renewed.fingerprint).toBe(first.fingerprint);
    expect(fingerprintChanged("input", first.fingerprint, renewed.fingerprint)).toBe(false);
    expect(renewed.markdown).toContain("X-Amz-Signature=sig2");
    expect(renewed.markdown).not.toContain("X-Amz-Signature=sig1");

    // Replacing the hosted file path or changing an external URL query changes the fingerprint.
    pages[0]!.blocks![1] = {
      id: "b2",
      type: "image",
      image: {
        caption: rt("Diagram"),
        external: { url: "https://cdn.example.com/diagram.png?v=2" },
      },
    };
    const externalChanged = await x.service.detail(ref, true);
    expect(externalChanged.fingerprint).not.toBe(first.fingerprint);
  });

  test("reports truncation in both markdown and response when block limit leaves unread content", async () => {
    const makeBlocks = (count: number): NotionBlock[] =>
      Array.from({ length: count }, (_, i) => ({
        id: `b-${i + 1}`,
        type: "paragraph",
        paragraph: { rich_text: rt(`Block ${i + 1}`) },
      }));
    const pages: FakePage[] = [
      { id: PAGE_1, title: "Long Spec", blocks: makeBlocks(250) },
      { id: PAGE_2, title: "Exact 200", blocks: makeBlocks(200) },
      {
        id: PAGE_3,
        title: "200 With Unread Children",
        blocks: [...makeBlocks(199), { id: "b-200", type: "toggle", has_children: true, toggle: { rich_text: rt("More inside") } }],
        childBlocks: { "b-200": [{ id: "c-1", type: "paragraph", paragraph: { rich_text: rt("Hidden child") } }] },
      },
    ];
    const x = await connected(pages, {}, { blockPageSize: 100 });

    const overLimit = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(overLimit.truncated).toBe(true);
    expect(overLimit.markdown).toContain("Block 200");
    expect(overLimit.markdown).not.toContain("Block 201");
    expect(overLimit.markdown).toContain("…(more blocks on Notion; read the rest at ");

    const exact = await x.service.detail(refOf(x.connection.id, PAGE_2));
    expect(exact.truncated).toBe(false);
    expect(exact.markdown).toContain("Block 200");
    expect(exact.markdown).not.toContain("…(more blocks on Notion");

    const unreadChild = await x.service.detail(refOf(x.connection.id, PAGE_3));
    expect(unreadChild.truncated).toBe(true);
    expect(unreadChild.markdown).toContain("…(more blocks on Notion; read the rest at ");
  });

  test("preserves people properties other than the assignee in preview and fingerprint", async () => {
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Review Doc",
        assignee: "Ada",
        reviewers: ["Grace", "Lin"],
        blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("Spec body.") } }],
      },
    ];
    const x = await connected(pages);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref);
    expect(first.markdown).toContain("- Assignee: Ada");
    expect(first.markdown).toContain("- Reviewers: Grace, Lin");

    // Changing Assignee still keeps the fingerprint unchanged.
    pages[0]!.assignee = "Sam";
    const assigneeChanged = await x.service.detail(ref, true);
    expect(assigneeChanged.fingerprint).toBe(first.fingerprint);
    expect(assigneeChanged.markdown).toContain("- Assignee: Sam");

    // Changing Reviewers updates both preview and fingerprint.
    pages[0]!.reviewers = ["Grace", "Bob"];
    const reviewerChanged = await x.service.detail(ref, true);
    expect(reviewerChanged.markdown).toContain("- Reviewers: Grace, Bob");
    expect(reviewerChanged.fingerprint).not.toBe(first.fingerprint);
    expect(fingerprintChanged("input", first.fingerprint, reviewerChanged.fingerprint)).toBe(true);
  });

  test("resolves the database title through the page's data source and retries after a failed lookup", async () => {
    const options: Options = { databaseStatus: 404, dataSourceTitle: "Source fallback" };
    const x = await connected([{ id: PAGE_1, title: "Data source page", databaseId: DB_ID }], {}, options);
    const ref = refOf(x.connection.id, PAGE_1);

    const inaccessible = await x.service.detail(ref, true);
    expect(inaccessible.summary.container).toBe("Source fallback");
    expect(inaccessible.markdown).toContain("# Data source page");

    delete options.databaseStatus;
    const recovered = await x.service.detail(ref, true);
    expect(recovered.summary.container).toBe("Product Specs");
    expect(recovered.markdown).toContain("- Database: Product Specs");
    expect(x.calls.some((call) => call.url.pathname === `/v1/data_sources/${DATA_SOURCE_ID}`)).toBe(true);
    expect(x.calls.every((call) => call.headers["Notion-Version"] === "2025-09-03")).toBe(true);
  });

  test("marks a capped comment scan as partial and changes the fingerprint when it becomes partial", async () => {
    const created = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    const many: FakeComment[] = Array.from({ length: 500 }, (_, i) => ({ id: `c-${i}`, text: `Comment ${i}`, created: created(i) }));
    const x = await connected([{ id: PAGE_1, title: "Many comments" }], { [PAGE_1]: many }, { commentPageSize: 100 });
    const ref = refOf(x.connection.id, PAGE_1);
    const complete = await x.service.detail(ref, true);
    expect(complete.truncated).toBe(false);
    expect(complete.markdown).toContain("## Comments (latest 20 of 500)");

    many.push({ id: "c-500", text: "Comment 500", created: created(500) });
    const partial = await x.service.detail(ref, true);
    expect(partial.truncated).toBe(true);
    expect(partial.markdown).toContain("## Comments (partial: showing 20 of 500 loaded)");
    expect(partial.markdown).not.toContain("## Comments (latest 20 of 500)");
    expect(partial.markdown).toContain("…(more comments on Notion; read the rest at ");
    expect(partial.fingerprint).not.toBe(complete.fingerprint);
  });

  test("uses an outer code fence longer than embedded backtick runs", async () => {
    const code = "before\n```\nconst answer = 42;\n```\nafter";
    const x = await connected([
      { id: PAGE_1, title: "Fenced doc", blocks: [{ id: "b1", type: "code", code: { language: "markdown", rich_text: rt(code) } }] },
    ]);
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(detail.markdown).toContain("````markdown\nbefore\n```\nconst answer = 42;\n```\nafter\n````");
  });

  test("includes comment link destinations in the discussion fingerprint", async () => {
    const comment: FakeComment = { id: "c1", text: "Spec", created: "2026-11-20T10:00:00.000Z", href: "https://example.com/a" };
    const comments = { [PAGE_1]: [comment] };
    const x = await connected([{ id: PAGE_1, title: "Linked comment" }], comments);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref, true);
    expect(first.markdown).toContain("[Spec](https://example.com/a)");

    comment.href = "https://example.com/b";
    const changed = await x.service.detail(ref, true);
    expect(changed.markdown).toContain("[Spec](https://example.com/b)");
    expect(changed.fingerprint).not.toBe(first.fingerprint);
  });

  test("does not treat a non-assignee people property as the assignee", async () => {
    const pages: FakePage[] = [{ id: PAGE_1, title: "Reviewer list", reviewers: ["Grace"] }];
    const x = await connected(pages);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref, true);
    expect(first.summary.assignee).toBe("");
    expect(first.markdown).not.toContain("- Assignee:");
    expect(first.markdown).toContain("- Reviewers: Grace");

    pages[0]!.reviewers = ["Grace", "Lin"];
    const changed = await x.service.detail(ref, true);
    expect(changed.fingerprint).not.toBe(first.fingerprint);
    expect(changed.markdown).toContain("- Reviewers: Grace, Lin");
  });

  test("fills the nested block budget in document order regardless of response timing", async () => {
    const firstParent = "f0000000-1111-2222-3333-444444444444";
    const secondParent = "f1111111-1111-2222-3333-444444444444";
    const paragraphs: NotionBlock[] = Array.from({ length: 196 }, (_, i) => ({
      id: `b-${i}`,
      type: "paragraph",
      paragraph: { rich_text: rt(`Paragraph ${i}`) },
    }));
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Document order",
        blocks: [
          ...paragraphs,
          { id: firstParent, type: "toggle", has_children: true, toggle: { rich_text: rt("First parent") } },
          { id: secondParent, type: "toggle", has_children: true, toggle: { rich_text: rt("Second parent") } },
        ],
        childBlocks: {
          [firstParent]: [
            { id: "a1", type: "paragraph", paragraph: { rich_text: rt("First child") } },
            { id: "a2", type: "paragraph", paragraph: { rich_text: rt("First child two") } },
          ],
          [secondParent]: [
            { id: "b1", type: "paragraph", paragraph: { rich_text: rt("Second child") } },
            { id: "b2", type: "paragraph", paragraph: { rich_text: rt("Second child two") } },
          ],
        },
      },
    ];
    const x = notion(pages, {}, { blockPageSize: 100 });
    const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).includes(`/v1/blocks/${firstParent}/children`))
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      return x.fetchImpl(input, init);
    }) as typeof fetch;
    const service = await env.service(fetchImpl);
    const connection = await service.save({ provider: "notion", baseUrl: base, secret: "ntn_secret_token" });
    const detail = await service.detail(refOf(connection.id, PAGE_1));
    expect(detail.markdown).toContain("First child");
    expect(detail.markdown).not.toContain("Second child");
    expect(detail.truncated).toBe(true);
  });

  test("uses a longer delimiter for inline code that contains backticks", async () => {
    const x = await connected([
      {
        id: PAGE_1,
        title: "Inline code",
        blocks: [
          {
            id: "b1",
            type: "paragraph",
            paragraph: { rich_text: [...rt("Read "), ...rt("`foo`", { code: true }), ...rt(" and "), ...rt("plain", { code: true })] },
          },
        ],
      },
    ]);
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(detail.markdown).toContain("Read `` `foo` `` and `plain`");
    expect(parseSessionInline(detail.markdown.split("## Content\n\n")[1]!)).toEqual([
      { kind: "text", text: "Read " },
      { kind: "code", text: "`foo`" },
      { kind: "text", text: " and " },
      { kind: "code", text: "plain" },
    ]);
  });

  test("escapes adjacent plain-text backticks so they cannot merge with a code delimiter", async () => {
    const x = await connected([
      {
        id: PAGE_1,
        title: "Adjacent ticks",
        blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: [...rt("a`"), ...rt("b", { code: true })] } }],
      },
    ]);
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(detail.markdown).toContain("a\\`" + "`b`");
    expect(parseSessionInline(detail.markdown.split("## Content\n\n")[1]!)).toEqual([
      { kind: "text", text: "a`" },
      { kind: "code", text: "b" },
    ]);
  });

  test("previews an escaped single plain-text backtick without showing a slash", async () => {
    const x = await connected([
      {
        id: PAGE_1,
        title: "Plain tick",
        blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("before`after") } }],
      },
    ]);
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(detail.markdown).toContain("before\\`after");
    expect(parseSessionInline(detail.markdown.split("## Content\n\n")[1]!)).toEqual([
      { kind: "text", text: "before`after" },
    ]);
  });

  test("renders rich-text properties as Markdown and fingerprints link destinations", async () => {
    const pages: FakePage[] = [{ id: PAGE_1, title: "Rich text link", summaryText: "Spec", summaryHref: "https://example.com/a" }];
    const x = await connected(pages);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref, true);
    expect(first.markdown).toContain("- Notes: [Spec](https://example.com/a)");

    pages[0]!.summaryHref = "https://example.com/b";
    const changed = await x.service.detail(ref, true);
    expect(changed.markdown).toContain("- Notes: [Spec](https://example.com/b)");
    expect(changed.fingerprint).not.toBe(first.fingerprint);
  });

  test("keeps files, relation and rollup property values with stable hosted attachment fingerprints", async () => {
    const hosted = { name: "Spec.pdf", type: "file", file: { url: "https://files.example.com/spec.pdf?X-Amz-Signature=sig1" } };
    const external = { name: "Website", type: "external", external: { url: "https://example.com/doc?v=1" } };
    const extraProperties: Record<string, unknown> = {
      Attachments: { id: "at", type: "files", files: [hosted, external] },
      Related: { id: "re", type: "relation", relation: [{ id: PAGE_2 }, { id: PAGE_3 }], has_more: true },
      Estimate: { id: "es", type: "rollup", rollup: { type: "number", number: 8, function: "sum" } },
      RollupArray: {
        id: "ra",
        type: "rollup",
        rollup: { type: "array", array: [{ type: "number", number: 8 }, { type: "number", number: 5 }], function: "show_original" },
      },
    };
    const x = await connected([{ id: PAGE_1, title: "Property values", extraProperties }]);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref, true);
    expect(first.markdown).toContain(
      "- Attachments: [Spec.pdf](https://files.example.com/spec.pdf?X-Amz-Signature=sig1), [Website](https://example.com/doc?v=1)",
    );
    expect(first.markdown).toContain(`- Related: ${PAGE_2}, ${PAGE_3}, …`);
    expect(first.markdown).toContain("- Estimate: 8");
    expect(first.markdown).toContain("- RollupArray: 8, 5");

    hosted.file.url = "https://files.example.com/spec.pdf?X-Amz-Signature=sig2";
    const renewed = await x.service.detail(ref, true);
    expect(renewed.markdown).toContain("X-Amz-Signature=sig2");
    expect(renewed.fingerprint).toBe(first.fingerprint);

    external.external.url = "https://example.com/doc?v=2";
    const externalChanged = await x.service.detail(ref, true);
    expect(externalChanged.fingerprint).not.toBe(first.fingerprint);
  });

  test("classifies only explicit known status names and leaves Incomplete unknown", () => {
    const summaryOf = (name: string) =>
      notionSummary(
        { id: "notion-test", baseUrl: base },
        { id: PAGE_1, properties: { Status: { type: "status", status: { name } } } },
      );
    expect(summaryOf("To-do").statusCategory).toBe("new");
    expect(summaryOf("In Progress").statusCategory).toBe("indeterminate");
    expect(summaryOf("Done").statusCategory).toBe("done");
    expect(summaryOf("Incomplete").statusCategory).toBe("");
    expect(summaryOf("Waiting on someone").statusCategory).toBe("");
  });

  test("does not treat Homeowners or other arbitrary people properties as the assignee", async () => {
    const homeowners = { id: "ho", type: "people", people: [{ name: "Grace" }] };
    const x = await connected([{ id: PAGE_1, title: "Homeowners", extraProperties: { Homeowners: homeowners } }]);
    const ref = refOf(x.connection.id, PAGE_1);
    const first = await x.service.detail(ref, true);
    expect(first.summary.assignee).toBe("");
    expect(first.markdown).toContain("- Homeowners: Grace");
    expect(first.markdown).not.toContain("- Assignee:");

    homeowners.people = [{ name: "Lin" }];
    const changed = await x.service.detail(ref, true);
    expect(changed.fingerprint).not.toBe(first.fingerprint);
  });

  test("separates paragraph blocks with a blank line in Markdown and fingerprint", async () => {
    const pages: FakePage[] = [
      {
        id: PAGE_1,
        title: "Paragraphs",
        blocks: [
          { id: "p1", type: "paragraph", paragraph: { rich_text: rt("Alpha") } },
          { id: "p2", type: "paragraph", paragraph: { rich_text: rt("Beta") } },
        ],
      },
    ];
    const two = await connected(pages);
    const split = await two.service.detail(refOf(two.connection.id, PAGE_1), true);
    expect(split.markdown).toContain("## Content\n\nAlpha\n\nBeta");

    const one = await connected([{ id: PAGE_1, title: "Paragraphs", blocks: [{ id: "p1", type: "paragraph", paragraph: { rich_text: rt("Alpha\nBeta") } }] }]);
    const joined = await one.service.detail(refOf(one.connection.id, PAGE_1), true);
    expect(split.fingerprint).not.toBe(joined.fingerprint);
  });

  test("prefixes every nested code line with its container indent", async () => {
    const quoteId = "c0000000-1111-2222-3333-444444444444";
    const x = await connected(
      [
        {
          id: PAGE_1,
          title: "Nested code",
          blocks: [{ id: quoteId, type: "quote", has_children: true, quote: { rich_text: rt("See:") } }],
          childBlocks: {
            [quoteId]: [{ id: "code-1", type: "code", code: { language: "ts", rich_text: rt("const a = 1;\nconst b = 2;") } }],
          },
        },
      ],
      {},
      { blockPageSize: 100 },
    );
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1));
    expect(detail.markdown).toContain("> ```ts\n> const a = 1;\n> const b = 2;\n> ```");
  });

  test("keeps the comments-not-read notice when the body forces Markdown truncation", async () => {
    const x = await connected(
      [
        {
          id: PAGE_1,
          title: "Huge page",
          blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("x".repeat(70_000)) } }],
        },
      ],
      {},
      { commentsStatus: 403 },
    );
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1), true);
    expect(detail.truncated).toBe(true);
    expect(detail.markdown).toContain("…(truncated; read the rest at ");
    expect(detail.markdown).toContain("## Comments (not read)");
    expect(detail.markdown).toContain("does not have permission to read them");
    expect(Buffer.byteLength(detail.markdown)).toBeLessThanOrEqual(64 * 1024);
  });

  test("keeps the partial-comments notice when the body forces Markdown truncation", async () => {
    const created = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    const many: FakeComment[] = Array.from({ length: 501 }, (_, i) => ({
      id: `c-${i}`,
      text: `Comment ${i}`,
      created: created(i),
    }));
    const x = await connected(
      [
        {
          id: PAGE_1,
          title: "Huge page with comments",
          blocks: [{ id: "b1", type: "paragraph", paragraph: { rich_text: rt("x".repeat(70_000)) } }],
        },
      ],
      { [PAGE_1]: many },
      { commentPageSize: 100 },
    );
    const detail = await x.service.detail(refOf(x.connection.id, PAGE_1), true);
    expect(detail.truncated).toBe(true);
    expect(detail.markdown).toContain("…(truncated; read the rest at ");
    expect(detail.markdown).toContain("## Comments (partial: showing 20 of 500 loaded)");
    expect(detail.markdown).toContain("…(more comments on Notion; read the rest at ");
    expect(Buffer.byteLength(detail.markdown)).toBeLessThanOrEqual(64 * 1024);
  });
});

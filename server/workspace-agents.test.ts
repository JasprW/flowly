import { expect, test } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { workspaceAgents } from "./workspace-agents";

type Agent = { id: string; workspaceId?: string };
type Options = { filter?: { workspaceId?: string; includeArchived?: boolean }; page: { limit: number; cursor?: string } };

/** A host with two agents per page; `filters` says whether it knows `filter.workspaceId` (Paseo 0.23). */
function host(agents: Agent[], filters: boolean) {
  const calls: Options[] = [];
  const paseo = {
    agents: {
      list: async (options: Options) => {
        calls.push(options);
        const id = filters ? options.filter?.workspaceId : undefined;
        const listed = agents.filter((a) => !id || a.workspaceId === id);
        const from = Number(options.page.cursor ?? 0);
        return {
          entries: listed.slice(from, from + 2).map((agent) => ({ agent })),
          pageInfo: { nextCursor: from + 2 < listed.length ? String(from + 2) : null },
        };
      },
    },
  } as unknown as PaseoApi;
  return { paseo, calls };
}

const agents: Agent[] = [
  { id: "a1", workspaceId: "a" },
  { id: "x1", workspaceId: "x" },
  { id: "b1", workspaceId: "b" },
  { id: "a2", workspaceId: "a" },
  { id: "none" },
  { id: "a3", workspaceId: "a" },
];
const ids = (found: { id: string }[]) => found.map((a) => a.id).sort();

test("asks a filtering host for each workspace, archived included, and follows its pages", async () => {
  const { paseo, calls } = host(agents, true);
  expect(ids(await workspaceAgents(paseo, ["a", "b", "empty"]))).toEqual(["a1", "a2", "a3", "b1"]);
  expect(calls.map((c) => [c.filter?.workspaceId, c.page.cursor])).toEqual([
    ["a", undefined],
    ["a", "2"],
    ["b", undefined],
    ["empty", undefined],
  ]);
  expect(calls.every((c) => c.filter?.includeArchived)).toBe(true);
});

test("reads a host that ignores the filter once, not once per workspace", async () => {
  const { paseo, calls } = host(agents, false);
  expect(ids(await workspaceAgents(paseo, ["a", "b", "empty"]))).toEqual(["a1", "a2", "a3", "b1"]);
  expect(calls).toHaveLength(3);
});

test("reads nothing without a workspace", async () => {
  const { paseo, calls } = host(agents, true);
  expect(await workspaceAgents(paseo, [])).toEqual([]);
  expect(calls).toHaveLength(0);
});

test("hands over the sessions read before a later page fails", async () => {
  const { paseo } = host(agents, true);
  const list = paseo.agents.list.bind(paseo.agents);
  paseo.agents.list = (async (options: Options) => {
    if (options.page.cursor) throw new Error("boom");
    return list(options as never);
  }) as never;
  const read: { id: string }[] = [];
  await expect(workspaceAgents(paseo, ["a"], (agent) => read.push(agent))).rejects.toThrow("boom");
  expect(ids(read)).toEqual(["a1", "a2"]);
});

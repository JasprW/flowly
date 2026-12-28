import { expect, test } from "vitest";
import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { currentCheck } from "./wrapup-check";

test("a preflight that fails to refresh is not usable, cached warnings included, until a refresh succeeds", async () => {
  const answers: (() => Promise<{ warnings: string[] }>)[] = [
    async () => ({ warnings: ["1 uncommitted change"] }),
    async () => Promise.reject(new Error("offline")),
    async () => ({ warnings: ["2 uncommitted changes"] }),
  ];
  const observer = new QueryObserver(new QueryClient(), { queryKey: ["check"], queryFn: () => answers.shift()!(), retry: false, staleTime: 0, enabled: false });
  expect(currentCheck(await observer.refetch())?.warnings).toEqual(["1 uncommitted change"]);
  const failed = await observer.refetch();
  // The query itself still holds the old answer.
  expect(failed.data?.warnings).toEqual(["1 uncommitted change"]);
  expect(currentCheck(failed)).toBeUndefined();
  expect(currentCheck(await observer.refetch())?.warnings).toEqual(["2 uncommitted changes"]);
});

test("a refresh paused offline does not leave the cached preflight usable", async () => {
  const observer = new QueryObserver(new QueryClient(), { queryKey: ["check"], queryFn: async () => ({ warnings: [] }), enabled: false });
  await observer.refetch();
  const stop = observer.subscribe(() => undefined);
  try {
    onlineManager.setOnline(false);
    void observer.refetch();
    const paused = observer.getCurrentResult();
    expect(paused).toMatchObject({ isPaused: true, isFetching: false, data: { warnings: [] } });
    expect(currentCheck(paused)).toBeUndefined();
  } finally {
    onlineManager.setOnline(true);
    stop();
  }
});

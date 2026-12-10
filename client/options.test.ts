import { expect, test } from "vitest";
import { currentModel, filterOptions, findModel, modelOptions, providerOptions, summaryModelLabel } from "./options";

test("summary model labels distinguish matching models across providers", () => {
  expect(summaryModelLabel("claude/claude-haiku-5-5")).toBe("Haiku 5.5 · claude");
  expect(summaryModelLabel("claude-work/claude-haiku-5-5")).toBe("Haiku 5.5 · claude-work");
  expect(summaryModelLabel("relay/anthropic/haiku", "Haiku")).toBe("Haiku · relay");
  expect(summaryModelLabel("claude-haiku-5-5")).toBe("Haiku 5.5");
});

test("filter matches label, detail and id case-insensitively", () => {
  const options = [
    { value: "claude-opus-5-5", label: "Opus 5.5", detail: "Latest release" },
    { value: "claude-haiku-5-5", label: "Haiku 5.5", detail: "Fastest" },
  ];
  expect(filterOptions(options, "opus").map((o) => o.value)).toEqual(["claude-opus-5-5"]);
  expect(filterOptions(options, "FAST").map((o) => o.value)).toEqual(["claude-haiku-5-5"]);
  expect(filterOptions(options, "haiku-5").map((o) => o.value)).toEqual(["claude-haiku-5-5"]);
  expect(filterOptions(options, "  ")).toHaveLength(2);
});

test("models drop unselectable entries and mark the default", () => {
  expect(modelOptions([
    { id: "a", label: "A", description: "A · Latest", isDefault: true },
    { id: "b", label: "B", isSelectable: false },
    { id: "c-1", label: "C" },
  ])).toEqual([
    { value: "a", label: "A", detail: "Latest", badge: "Default" },
    { value: "c-1", label: "C", detail: "c-1", badge: undefined },
  ]);
});

test("providers keep only available ones and use snapshot labels", () => {
  expect(providerOptions(
    [{ provider: "claude", available: true }, { provider: "x", available: false }, { provider: "codex", available: true }],
    [{ provider: "claude", label: "Claude Code", description: "Anthropic" }],
  )).toEqual([
    { value: "claude", label: "Claude Code", detail: "Anthropic" },
    { value: "codex", label: "codex", detail: undefined },
  ]);
});

test("a session's model is found by id first, then by alias", () => {
  const models = [
    { id: "opus", label: "Opus", aliases: ["default"] },
    { id: "default", label: "Exact" },
  ];
  expect(findModel(models, "default")?.label).toBe("Exact");
  expect(findModel([models[0]], "default")?.id).toBe("opus");
  expect(findModel(models, "missing")).toBeUndefined();
  expect(findModel(models, null)).toBeUndefined();
  expect(findModel(undefined, "opus")).toBeUndefined();
});

test("the current model is the composer's, then runtime, then stored, else the provider default", () => {
  const models = [
    { id: "haiku", label: "Haiku", aliases: ["fast"] },
    { id: "sonnet", label: "Sonnet", isDefault: true },
  ];
  expect(currentModel(models, ["haiku", "sonnet", null])).toEqual({ id: "haiku", model: models[0] });
  expect(currentModel(models, [null, "fast", "sonnet"])).toEqual({ id: "haiku", model: models[0] });
  expect(currentModel(models, [null, undefined, ""])).toEqual({ id: "sonnet", model: models[1] });
  expect(currentModel(models, ["custom-x"])).toEqual({ id: "custom-x", model: undefined });
  expect(currentModel(undefined, [null])).toEqual({ id: "", model: undefined });
});

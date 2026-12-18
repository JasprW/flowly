import { expect, test, vi } from "vitest";
import { localFileLink, workspaceFileLinks, type FileLayout } from "./file-links";
import { parseSessionInline } from "./session-markdown";

test.each([
  ["[spec](</work/Flowly files/spec.md:12:4>)", "", { path: "/work/Flowly files/spec.md", lineStart: 12 }],
  ["[spec](file://localhost/work/my%20spec.md#L8-L12)", "", { path: "/work/my spec.md", lineStart: 8, lineEnd: 12 }],
  ["[file](file:///C:/work/main.ts)", "", { path: "C:/work/main.ts" }],
  ["[file](README.md:2-4)", "./docs/", { path: "./docs/README.md", lineStart: 2, lineEnd: 4 }],
  ["[file](../client/main.ts#L9)", "./docs/", { path: "./docs/../client/main.ts", lineStart: 9 }],
  ["[file](src/main.ts)", "", { path: "src/main.ts" }],
  ["[file](LICENSE:12)", "", { path: "LICENSE", lineStart: 12 }],
  ["[file](guide.md#setup)", "./docs/", { path: "./docs/guide.md" }],
  ["[file](~/notes.md)", "", { path: "~/notes.md" }],
  ["[file](/tmp/a%23L2.md)", "", { path: "/tmp/a#L2.md" }],
])("resolves a Markdown file destination: %s", (markdown, directory, target) => {
  const [link] = parseSessionInline(markdown);
  expect(localFileLink(link.url!, directory)?.target).toEqual(target);
});

test("copies decoded filesystem paths without a file opener and avoids opening non-file destinations", () => {
  expect(localFileLink("file:///tmp/my%20file.md#L3")).toEqual({ copyPath: "/tmp/my file.md#L3" });
  expect(localFileLink("file://localhost/tmp/a.md#L3")).toEqual({ copyPath: "/tmp/a.md#L3" });
  expect(localFileLink("file:///C:/work/main.ts")).toEqual({ copyPath: "C:/work/main.ts" });
  expect(localFileLink("/tmp/a.md:9-4", "")).toEqual({ copyPath: "/tmp/a.md:9-4" });
  expect(localFileLink("docs/spec.md")).toBeNull();
  expect(localFileLink("https://example.com/README.md#L8", "")).toBeNull();
  expect(localFileLink("mailto:user@example.com", "")).toBeNull();
  expect(localFileLink("tel:5550100", "")).toBeNull();
  expect(localFileLink("custom:thing#L4", "")).toBeNull();
  expect(localFileLink("#section", "")).toBeNull();
});

test("opens the file panel then navigates to the card workspace on its host", () => {
  const open = vi.fn();
  const layout = vi.fn<FileLayout>(() => ({ open }));
  const navigation = { openAgent: vi.fn(), openWorkspace: vi.fn() };
  const target = { path: "./docs/spec.md", lineStart: 8, lineEnd: 12 };
  expect(workspaceFileLinks(layout, navigation, "remote-host", "card-worktree")?.open(target)).toBe(true);
  expect(layout).toHaveBeenCalledExactlyOnceWith("card-worktree");
  expect(open).toHaveBeenCalledExactlyOnceWith({ panelId: "paseo/file", params: target });
  expect(navigation.openWorkspace).toHaveBeenCalledExactlyOnceWith({ workspaceId: "card-worktree", serverId: "remote-host" });
  expect(open).toHaveBeenCalledBefore(navigation.openWorkspace);
});

test("missing or rejected file-panel access leaves the copy fallback available", () => {
  const navigation = { openAgent: vi.fn(), openWorkspace: vi.fn() };
  const unsupported = vi.fn<FileLayout>(() => {
    throw new Error("Workspace unavailable");
  });
  expect(workspaceFileLinks(undefined, navigation, "host", "workspace")).toBeNull();
  expect(workspaceFileLinks(unsupported, navigation, "host", "workspace")?.open({ path: "/tmp/a.md" })).toBe(false);
  expect(navigation.openWorkspace).not.toHaveBeenCalled();
});

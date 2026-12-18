import { createContext, useMemo, type ReactNode } from "react";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";

type FileTarget = { path: string; lineStart?: number; lineEnd?: number };
export type FileLayout = (workspaceId: string) => {
  open(target: { panelId: "paseo/file"; params: FileTarget }): unknown;
};
type Navigation = PluginSurfaceProps["navigation"];
export type FileLinkScope = { open(target: FileTarget): boolean; directory?: string };

export const FileLinkContext = createContext<FileLinkScope | null>(null);

/** The app supplies this public SDK method from 0.19. Older apps use the clipboard. */
export function fileLayoutOf(client: PluginClientContext): FileLayout | undefined {
  const { workspaceLayout } = client as PluginClientContext & { workspaceLayout?: FileLayout };
  return typeof workspaceLayout === "function" ? workspaceLayout.bind(client) : undefined;
}

export function workspaceFileLinks(
  layout: FileLayout | undefined,
  navigation: Navigation,
  hostId: string,
  workspaceId: string,
): FileLinkScope | null {
  if (!layout || typeof navigation?.openWorkspace !== "function") return null;
  return {
    open(target) {
      try {
        layout(workspaceId).open({ panelId: "paseo/file", params: target });
        navigation.openWorkspace({ workspaceId, serverId: hostId });
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function WorkspaceFileLinks({ layout, navigation, hostId, workspaceId, children }: {
  layout: FileLayout | undefined;
  navigation: Navigation;
  hostId: string;
  workspaceId: string;
  children: ReactNode;
}) {
  const scope = useMemo(() => workspaceFileLinks(layout, navigation, hostId, workspaceId), [layout, navigation, hostId, workspaceId]);
  return <FileLinkContext.Provider value={scope}>{children}</FileLinkContext.Provider>;
}

const absolute = /^(?:\/|~\/|[a-z]:[\\/])/i;

function decodePath(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Interpret an authored Markdown destination. An absent directory keeps the legacy copy action. */
export function localFileLink(href: string, directory?: string): { copyPath: string; target?: FileTarget } | null {
  const fileUrl = /^file:\/\//i.test(href);
  const raw = fileUrl ? href.slice("file://".length) : href;
  const copyPath = fileUrl ? decodePath(raw) : absolute.test(raw) ? raw : null;
  const copyOnly = copyPath ? { copyPath } : null;
  if (directory === undefined) return copyOnly;

  const pathWithLocation = fileUrl
    ? raw.replace(/^localhost(?=\/)/i, "").replace(/^\/(?=[a-z]:\/)/i, "")
    : raw;
  const fragment = /#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(pathWithLocation);
  const location = fragment ?? /:(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?$/.exec(pathWithLocation);
  const path = pathWithLocation.slice(0, location?.index);
  if (!path || path.startsWith("#") || path.startsWith("//")) return copyOnly;
  const isAbsolute = absolute.test(path);
  if (fileUrl && !isAbsolute) return copyOnly;
  // A bare filename with a line suffix (README.md:12) can look like a URL scheme.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const filenameWithLine = !!location && path.includes(".") && !path.includes(":");
  if (!isAbsolute && hasScheme && !filenameWithLine) return null;

  const decoded = decodePath(path);
  const target: FileTarget = { path: isAbsolute ? decoded : directory + decoded };
  if (location) {
    const start = Number(location[1]);
    const end = location[2] === undefined ? undefined : Number(location[2]);
    const validEnd = end === undefined || (Number.isSafeInteger(end) && end >= start);
    if (!Number.isSafeInteger(start) || start < 1 || !validEnd) return copyOnly;
    target.lineStart = start;
    if (end !== undefined) target.lineEnd = end;
  }
  return { copyPath: copyPath ?? target.path, target };
}

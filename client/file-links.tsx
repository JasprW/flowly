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
// These URI schemes can have a numeric body, which resembles a filename and line.
const opaqueUri = /^(?:https?|tel|sms|mailto|callto|facetime(?:-audio)?|geo|urn|javascript|vbscript|data|blob|about|file|paseo):/i;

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
  const pathWithLocation = fileUrl
    ? raw.replace(/^localhost(?=\/)/i, "").replace(/^\/(?=[a-z]:\/)/i, "")
    : raw;
  const copyPath = fileUrl ? decodePath(pathWithLocation) : absolute.test(raw) ? raw : null;
  const copyOnly = copyPath ? { copyPath } : null;
  if (directory === undefined) return copyOnly;

  const fragmentAt = pathWithLocation.indexOf("#");
  const withoutFragment = fragmentAt === -1 ? pathWithLocation : pathWithLocation.slice(0, fragmentAt);
  const fragment = fragmentAt === -1 ? "" : pathWithLocation.slice(fragmentAt + 1);
  const colonLocation = /:(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?$/.exec(withoutFragment);
  const location = /^L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i.exec(fragment) ?? colonLocation;
  const path = withoutFragment.slice(0, colonLocation?.index);
  if (!path || path.startsWith("//")) return copyOnly;
  const isAbsolute = absolute.test(path);
  if (fileUrl && !isAbsolute) return copyOnly;
  if (!isAbsolute && (opaqueUri.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(path))) return null;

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


import { t } from "../shared/i18n";
import { modelLabel } from "../shared/summary";

export type PickerOption = {
  value: string;
  label: string;
  detail?: string;
  badge?: string;
  disabled?: boolean;
};

/** Identify the provider even when its catalog entry is unavailable. */
export function summaryModelLabel(id: string, label = modelLabel(id)): string {
  const separator = id.indexOf("/");
  return separator > 0 ? `${label} · ${id.slice(0, separator)}` : label;
}

/** Case-insensitive match on label, detail and value. */
export function filterOptions(options: readonly PickerOption[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  return options.filter((o) =>
    [o.label, o.detail || "", o.value].some((text) => text.toLowerCase().includes(q)),
  );
}

/** Model rows: label, description, a Default tag; unselectable models are dropped. */
export function modelOptions(
  models: readonly { id: string; label: string; description?: string; isDefault?: boolean; isSelectable?: boolean }[],
): PickerOption[] {
  return models
    .filter((m) => m.isSelectable !== false)
    .map((m) => {
      const label = m.label || m.id;
      // Catalog descriptions often repeat the name ("Opus 5.5 · Latest release").
      const description = m.description?.startsWith(`${label} · `)
        ? m.description.slice(label.length + 3)
        : m.description;
      return {
      value: m.id,
      label,
      detail: description && description !== label ? description : m.id !== label ? m.id : undefined,
      badge: m.isDefault ? t("Default") : undefined,
      };
    });
}

/** The catalog entry a session's model id names, by id or alias (a session may store an alias such as "default"). */
export function findModel<M extends { id: string; aliases?: readonly string[] }>(models: readonly M[] | undefined, id: string | null | undefined): M | undefined {
  if (!id || !models) return undefined;
  return models.find((m) => m.id === id) ?? models.find((m) => m.aliases?.includes(id));
}

/**
 * The model a session actually runs (PASEO-0.16-SPEC §3.4a): the first non-empty id of `ids` (composer, runtime,
 * stored config, in that order), resolved through the catalog; with no id at all, the provider's default model.
 */
export function currentModel<M extends { id: string; aliases?: readonly string[]; isDefault?: boolean }>(
  models: readonly M[] | undefined,
  ids: readonly (string | null | undefined)[],
): { id: string; model: M | undefined } {
  const id = ids.find((v): v is string => !!v);
  if (id) {
    const model = findModel(models, id);
    return { id: model?.id || id, model };
  }
  const fallback = models?.find((m) => m.isDefault);
  return { id: fallback?.id || "", model: fallback };
}

/** Provider rows: available providers only, labelled from the snapshot when present. */
export function providerOptions(
  available: readonly { provider: string; available: boolean }[],
  snapshot: readonly { provider: string; label?: string; description?: string }[] = [],
): PickerOption[] {
  return available
    .filter((p) => p.available)
    .map((p) => {
      const info = snapshot.find((s) => s.provider === p.provider);
      const label = info?.label || p.provider;
      return {
        value: p.provider,
        label,
        detail: info?.description || (label !== p.provider ? p.provider : undefined),
      };
    });
}

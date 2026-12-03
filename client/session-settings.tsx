import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Dimensions, Keyboard, PixelRatio, Platform, Pressable, ScrollView, View } from "react-native";
import { Icon, useToast } from "@getpaseo/plugin/client/react-native";
import { useComposers, usePaseo, useRpc, type PluginComposer } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import type { PaseoAgent } from "@getpaseo/client";
import * as rpc from "../shared/rpc";
import { Label, font, message, noFocusRing, radius, space, tint, touch, useTheme } from "./ui";
import { useMotionPresence, lerp } from "./motion";
import { t } from "../shared/i18n";
import { currentModel, modelOptions } from "./options";
import { menuMinHeight, textLineHeight, upwardMenuAnchor, upwardMenuHeight } from "./geometry";

type Feature = NonNullable<PaseoAgent["features"]>[number];
/** Composer popups; "subagents" is the Subagents chip (SUBAGENTS-SPEC). */
export type ChipMenuId = "model" | "thinking" | "mode" | "subagents";

const featureValue = (f: Feature) =>
  f.type === "toggle"
    ? f.value
      ? "On"
      : "Off"
    : f.options.find((o) => o.id === f.value)?.label || f.value || t("Default");

/**
 * The Paseo composer of `agentId` (PASEO-0.16-SPEC §3.4a), or null on a host without composer access (0.15) or for an
 * unknown agent. An empty id subscribes to nothing. The host does not change at run time, so calling the hook only when
 * it exists keeps the hook order stable.
 */
function useAgentComposer(agentId: string): PluginComposer | null {
  const selector = useMemo(() => ({ agentId }), [agentId]);
  if (typeof useComposers !== "function") return null;
  return useComposers(selector)[0] ?? null;
}

/**
 * Session configuration for the composer chips. Reasoning / permissions / stop
 * go through the plugin daemon (official CLI). The model switches through the
 * Paseo 0.16 composer API (same provider only); provider features stay
 * read-only because the plugin SDK has no API to change them.
 */
export function useSessionConfig(taskId: string, agent: PaseoAgent | undefined, enabled: boolean, onChanged: () => void) {
  const paseo = usePaseo(),
    configure = useRpc(rpc.configureSession),
    toast = useToast();
  const models = useQuery({
    queryKey: ["flowly", "models", agent?.provider, agent?.cwd],
    queryFn: async () => {
      const result = await paseo.providers.listModels(agent!.provider, { cwd: agent!.cwd });
      if (result.error) throw new Error(result.error);
      return result;
    },
    enabled: enabled && !!agent,
    staleTime: 60000,
  });
  const composer = useAgentComposer(enabled && agent && !agent.archivedAt ? agent.id : "");
  const current = currentModel(models.data?.models, [composer?.agent.model, agent?.runtimeInfo?.model, agent?.model]);
  const model = current.model;
  const [switching, setSwitching] = useState(false);
  const choices = modelOptions(models.data?.models || []);
  async function switchModel(id: string, label: string) {
    if (!composer || switching) return false;
    setSwitching(true);
    try {
      await composer.setModel(id);
      toast.show(t("Model: {modelLabel}", { modelLabel: label }), { variant: "success" });
      onChanged();
      return true;
    } catch (e) {
      toast.error(message(e));
      return false;
    } finally {
      setSwitching(false);
    }
  }
  const thinking = model?.thinkingOptions || [];
  const currentThinking = agent?.thinkingOptionId || model?.defaultThinkingOptionId || "";
  async function apply(change: { thinkingOptionId?: string; modeId?: string; stop?: boolean; title?: string }, done: string) {
    if (!agent) return false;
    try {
      await configure({ taskId, agentId: agent.id, ...change });
      toast.show(done, { variant: "success" });
      onChanged();
      return true;
    } catch (e) {
      toast.error(message(e));
      return false;
    }
  }
  return {
    modelLabel: model?.label || current.id || t("Default model"),
    /** The provider's models when this host can switch them (empty: read-only). */
    models: composer && !agent?.archivedAt ? choices : [],
    currentModel: current.id,
    switching,
    switchModel,
    features: agent?.features || [],
    thinking,
    currentThinking,
    thinkingLabel: thinking.find((t) => t.id === currentThinking)?.label || "",
    modes: agent?.availableModes || [],
    modeLabel: agent?.availableModes?.find((m) => m.id === agent.currentModeId)?.label || "",
    currentMode: agent?.currentModeId || "",
    defaultThinking: model?.defaultThinkingOptionId,
    apply,
  };
}
export type SessionConfig = ReturnType<typeof useSessionConfig>;

function Chip({ icon, text, open, disabled, onPress, label }: {
  icon: string;
  text: string;
  open: boolean;
  disabled?: boolean;
  onPress(): void;
  label: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={(state) => {
        const { pressed, hovered: hover, focused } = state as typeof state & { hovered?: boolean; focused?: boolean };
        return {
          ...noFocusRing,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          height: touch ? 32 : 26,
          maxWidth: 180,
          paddingHorizontal: space[2],
          borderRadius: radius.md,
          backgroundColor: open || hover || pressed ? colors.surface2 : "transparent",
          opacity: disabled ? 0.5 : 1,
        };
      }}
    >
      <Icon name={icon} size={13} color={colors.foregroundMuted} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Label size={font.sm} medium lines={1} selectable={false}>
          {text}
        </Label>
      </View>
      <Icon name="ChevronDown" size={12} color={colors.foregroundMuted} />
    </Pressable>
  );
}

/** A menu row shows one label line and at most this many detail lines, so its height has a known maximum. */
const DETAIL_LINES = 2;
/** The least room a floating chip menu needs: its tallest possible row whole, at the current font scale. */
const floatingMenuMin = () =>
  menuMinHeight({
    label: textLineHeight(font.md),
    detail: textLineHeight(font.xs),
    detailLines: DETAIL_LINES,
    rowMin: touch ? 44 : 40,
    fontScale: PixelRatio.getFontScale(),
    pixelRatio: PixelRatio.get(),
  });

type MenuItem = { id: string; label: string; detail?: string; badge?: string; selected?: boolean; disabled?: boolean; onPress?(): void };

/** Where a floating chip menu sits in the pane that holds it (upwardMenuAnchor) and how tall it may be. */
type MenuAnchor = { left: number; bottom: number; minWidth: number; maxWidth: number; maxHeight: number };

/**
 * Floating (desktop) or inline (sheet) menu with a short fade/rise. A floating menu sits at `anchor` in the session pane
 * (its touch area covers the whole menu); the footer scrolls with the items, so the list keeps all of the height.
 */
export function ChipMenu({ open, items, inline, footer, anchor }: { open: boolean; items: MenuItem[]; inline: boolean; footer?: ReactNode; anchor?: MenuAnchor }) {
  const { colors } = useTheme();
  const presence = useMotionPresence(open ? true : undefined, open ? "menu" : "");
  if (!presence.item) return null;
  return (
    <Animated.View
      pointerEvents={presence.active ? "auto" : "none"}
      style={[
        inline || !anchor ? { marginTop: space[1] } : { position: "absolute", ...anchor, zIndex: 30 },
        {
          padding: 4,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface0,
          shadowColor: "#000",
          shadowOpacity: inline ? 0 : 0.12,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
          opacity: presence.progress,
          transform: [{ translateY: lerp(presence.progress, [6, 0]) }],
        },
      ]}
    >
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
      {items.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={item.label}
          accessibilityState={{ selected: !!item.selected, disabled: !!item.disabled }}
          disabled={item.disabled || !item.onPress}
          onPress={item.onPress}
          style={(state) => {
            const { pressed, hovered: hover, focused } = state as typeof state & { hovered?: boolean; focused?: boolean };
            return {
              ...noFocusRing,
              flexDirection: "row",
              alignItems: "center",
              gap: space[2],
              minHeight: touch ? 44 : item.detail ? 40 : 30,
              paddingHorizontal: space[2] + 2,
              paddingVertical: 4,
              borderRadius: radius.md,
              backgroundColor: item.selected ? tint(colors.accent, 0.08) : hover || pressed ? colors.surface1 : "transparent",
              opacity: item.disabled ? 0.5 : 1,
            };
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space[1.5] }}>
              <Label size={font.md} medium={item.selected} lines={1} selectable={false}>{item.label}</Label>
              {!!item.badge && <Label muted size={font.xs} selectable={false}>{item.badge}</Label>}
            </View>
            {!!item.detail && <Label muted size={font.xs} lines={DETAIL_LINES} selectable={false}>{item.detail}</Label>}
          </View>
          {item.selected && <Icon name="Check" size={14} color={colors.accent} />}
        </Pressable>
      ))}
      {footer}
      </ScrollView>
    </Animated.View>
  );
}

type MenuFit = { menu: ChipMenuId; height: number | null; anchor?: MenuAnchor };

/**
 * Model · Reasoning · Permissions chips under the composer (Paseo layout). `row` goes under the composer; `layer` is the
 * last child of `area`, the session pane, so a floating menu stays inside the pane's touch bounds (Android hands a scroll
 * only to children inside their parent) while it sits at its chip.
 */
export function useComposerChips({
  config,
  menu,
  setMenu,
  inline,
  disabled,
  onOpenInPaseo,
  area,
  lift,
}: {
  config: SessionConfig;
  menu: ChipMenuId | null;
  setMenu(menu: ChipMenuId | null): void;
  inline: boolean;
  disabled: boolean;
  onOpenInPaseo?: () => void;
  /** The session pane: a floating menu is drawn in it, and its top bounds the menu's height. */
  area: RefObject<View | null>;
  /** The composer's settled keyboard lift; a change re-measures the room above the chips. */
  lift?: number;
}): { row: ReactNode; layer: ReactNode } {
  const { colors } = useTheme();
  const chips = useRef<Partial<Record<ChipMenuId, View | null>>>({});
  /** The open menu's measured room and place; undefined until measured (or while the keyboard closes). A null height: not even one row fits. */
  const [fit, setFit] = useState<MenuFit | undefined>(undefined);
  // Kept per menu so a closing menu fades out where it was.
  const placed = useRef<Partial<Record<ChipMenuId, MenuAnchor>>>({});
  if (fit?.anchor) placed.current[fit.menu] = fit.anchor;
  const floating = !inline && !!menu && menu !== "subagents";
  // Measured on open, when the keyboard lift settles (its animation has ended) and when the window changes while it is
  // open. The menu shows only once a measurement fits its tallest possible row whole. With less, the keyboard is what
  // lifted the chips there (the pane header and the message box sit above them): it closes, and the settled drop re-measures.
  useEffect(() => {
    if (!floating || !menu) {
      setFit(undefined);
      return;
    }
    let live = true;
    const measure = () =>
      chips.current[menu]?.measureInWindow((chipX, chipTop) =>
        area.current?.measureInWindow((x, y, width, height) => {
          if (!live) return;
          const room = upwardMenuHeight(chipTop, y, { min: floatingMenuMin() });
          if (room === null && Platform.OS !== "web" && Keyboard.isVisible()) {
            // Hidden until the keyboard has closed and the settled lift re-measures.
            Keyboard.dismiss();
            setFit(undefined);
          } else
            setFit({
              menu,
              height: room,
              anchor: room === null ? undefined : { ...upwardMenuAnchor({ x: chipX, top: chipTop }, { x, y, width, height }), maxHeight: room },
            });
        }),
      );
    measure();
    const later = setTimeout(measure, 300);
    const sub = Dimensions.addEventListener("change", measure);
    return () => {
      live = false;
      clearTimeout(later);
      sub.remove();
    };
  }, [floating, menu, area, lift]);
  const current = fit?.menu === menu ? fit : undefined;
  /** No room even with the keyboard closed: the open menu falls back to the inline list under the chips. */
  const below = inline || current?.height === null;
  const toggle = (id: ChipMenuId) => setMenu(menu === id ? null : id);
  const fast = config.features.filter((f) => f.type === "toggle" && f.value);
  const switchable = config.models.length > 0;
  const menuFor = (id: ChipMenuId, anchor?: MenuAnchor) => {
    const open = menu === id && (below || !!anchor);
    return id === "model" ? (
      <ChipMenu
        key={id}
        open={open}
        inline={below}
        anchor={anchor}
        items={[
          ...(switchable
            ? config.models.map((m) => ({
                id: `model:${m.value}`,
                label: m.label,
                detail: m.detail,
                badge: m.badge,
                selected: m.value === config.currentModel,
                disabled: config.switching,
                onPress: () => {
                  setMenu(null);
                  if (m.value !== config.currentModel) void config.switchModel(m.value, m.label);
                },
              }))
            : [{ id: "current", label: config.modelLabel, detail: t("Current model"), selected: true }]),
          ...config.features.map((f) => ({ id: f.id, label: f.label, detail: featureValue(f) })),
        ]}
        footer={
          switchable && (!config.features.length || !onOpenInPaseo) ? undefined : (
          <View style={{ padding: space[2], gap: space[1.5], borderTopWidth: 1, borderColor: colors.border, marginTop: 4 }}>
            {!switchable && <Label muted size={font.xs}>{t("Plugins cannot switch the model or features like Fast mode yet.")}</Label>}
            {onOpenInPaseo && (
              <Pressable accessibilityRole="button" onPress={onOpenInPaseo} style={{ ...noFocusRing, flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Icon name="ArrowUpRight" size={13} color={colors.accent} />
                <Label size={font.sm} medium color={colors.accent} selectable={false}>{t("Change in Paseo")}</Label>
              </Pressable>
            )}
          </View>
          )
        }
      />
    ) : id === "thinking" ? (
      <ChipMenu
        key={id}
        open={open}
        inline={below}
        anchor={anchor}
        items={config.thinking.map((level) => ({
          id: level.id,
          label: level.label,
          detail: level.description,
          badge: level.id === config.defaultThinking ? t("Default") : undefined,
          selected: level.id === config.currentThinking,
          onPress: () => {
            setMenu(null);
            if (level.id !== config.currentThinking) void config.apply({ thinkingOptionId: level.id }, t("Reasoning: {label}", { label: level.label }));
          },
        }))}
      />
    ) : (
      <ChipMenu
        key={id}
        open={open}
        inline={below}
        anchor={anchor}
        items={config.modes.map((m) => ({
          id: m.id,
          label: m.label,
          detail: m.description,
          selected: m.id === config.currentMode,
          onPress: () => {
            setMenu(null);
            if (m.id !== config.currentMode) void config.apply({ modeId: m.id }, t("Permissions: {label}", { label: m.label }));
          },
        }))}
      />
    );
  };
  const chip = (id: ChipMenuId, node: ReactNode) => (
    <View
      key={id}
      collapsable={false}
      ref={(view) => {
        chips.current[id] = view;
      }}
    >
      {node}
    </View>
  );
  const row = (
    <View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
        {chip("model", (
          <Chip icon="Cpu" text={`${config.modelLabel}${fast.length ? ` · ${fast.map((f) => f.label).join(", ")}` : ""}`} label={t("Model: {modelLabel}", { modelLabel: config.modelLabel })} open={menu === "model"} disabled={disabled} onPress={() => toggle("model")} />
        ))}
        {config.thinking.length > 0 &&
          chip("thinking", (
            <Chip icon="Brain" text={config.thinkingLabel || t("Reasoning")} label={t("Reasoning: {label}", { label: config.thinkingLabel || t("default") })} open={menu === "thinking"} disabled={disabled} onPress={() => toggle("thinking")} />
          ))}
        {config.modes.length > 0 &&
          chip("mode", (
            <Chip icon="ShieldCheck" text={config.modeLabel || t("Permissions")} label={t("Permissions: {label}", { label: config.modeLabel || t("default") })} open={menu === "mode"} disabled={disabled} onPress={() => toggle("mode")} />
          ))}
      </View>
      {below && menu && menu !== "subagents" && menuFor(menu)}
    </View>
  );
  const ids: ChipMenuId[] = ["model", "thinking", "mode"];
  const layer = below
    ? null
    : ids.map((id) => {
        const anchor = current?.menu === id ? current.anchor : menu === id ? undefined : placed.current[id];
        return anchor ? menuFor(id, anchor) : null;
      });
  return { row, layer };
}

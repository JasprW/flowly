import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Image,
  Modal as RNModal,
  PanResponder,
  PixelRatio,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeTouchEvent,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { IconButton, Label, Notice, font, radius, space, useTheme } from "./ui";
import { motionDuration, useReduceMotion } from "./motion";
import { useShortcutBlock } from "./shortcuts";
import { embeddedSize } from "./image-size";
import { clampZoom, fitScale, fullSizeUri, hasFullSize, insideImage, layoutScale, needsFullSize, toggleZoom, zoomAt, type Point, type Size, type Zoom } from "./image-zoom";
import { t } from "../shared/i18n";

type ViewerContent = {
  /** Missing while the image is still loading. */
  uri?: string;
  label: string;
  /** Shown instead of the image. */
  error?: string;
  /** Several images: position and stepping. */
  pages?: { index: number; count: number; onStep(by: number): void };
  onRemove?: () => void;
  removeDisabled?: boolean;
};

const buttonStep = 1.5;
const doubleTapMs = 300;
/** Movement below this is a tap, not a drag. */
const tapSlop = 6;

/** Touch browsers would otherwise zoom and scroll the page with the same fingers. */
const noPageGestures = { touchAction: "none" } as ViewStyle;

/** Full-screen image on a dimmed backdrop, with zoom and pan (IMAGE-VIEWER-SPEC). */
export function ImageViewer({ open, onClose, ...content }: ViewerContent & { open: boolean; onClose(): void }) {
  useShortcutBlock(open);
  const reduced = useReduceMotion();
  // The last content stays through the closing fade, then its bytes are let go: the render drops the closed body too.
  const held = useRef<ViewerContent | null>(null);
  const [, release] = useState(0);
  if (open) held.current = content;
  useEffect(() => {
    if (open || !held.current) return;
    const timer = setTimeout(() => {
      held.current = null;
      release((n) => n + 1);
    }, 500);
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <RNModal visible={open} transparent animationType={reduced ? "none" : "fade"} onRequestClose={onClose} statusBarTranslucent>
      {held.current && <ViewerBody {...held.current} onClose={onClose} />}
    </RNModal>
  );
}

function ViewerBody({ uri, label, error, pages, onRemove, removeDisabled, onClose }: ViewerContent & { onClose(): void }) {
  const { colors } = useTheme();
  const zoomBy = useRef<((factor: number) => void) | null>(null);
  const [view, setView] = useState<Size | null>(null);
  const keys = {
    onKeyDown: (event: { key: string }) => {
      if (event.key === "ArrowLeft") pages?.onStep(-1);
      else if (event.key === "ArrowRight") pages?.onStep(1);
      else if (event.key === "+" || event.key === "=") zoomBy.current?.(buttonStep);
      else if (event.key === "-") zoomBy.current?.(1 / buttonStep);
    },
  } as ViewProps;
  return (
    <View
      accessibilityViewIsModal
      style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.85)" }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setView((old) => (old?.width === width && old.height === height ? old : { width, height }));
      }}
      {...(Platform.OS === "web" ? keys : {})}
    >
      {view && <Stage key={uri ?? ""} uri={error ? undefined : uri} label={label} error={error} view={view} zoomBy={zoomBy} onClose={onClose} />}
      <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 32, alignItems: "center" }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: space[1],
            padding: space[1],
            borderRadius: radius.xl,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface0,
          }}
        >
          {pages && (
            <>
              <IconButton icon="ChevronLeft" label={t("Previous image")} onPress={() => pages.onStep(-1)} />
              <Label muted size={font.sm} selectable={false}>{`${pages.index + 1} / ${pages.count}`}</Label>
              <IconButton icon="ChevronRight" label={t("Next image")} onPress={() => pages.onStep(1)} />
            </>
          )}
          <IconButton icon="ZoomOut" label={t("Zoom out")} onPress={() => zoomBy.current?.(1 / buttonStep)} />
          <IconButton icon="ZoomIn" label={t("Zoom in")} onPress={() => zoomBy.current?.(buttonStep)} />
          {onRemove && <IconButton icon="Trash2" label={t("Remove")} disabled={removeDisabled} onPress={onRemove} />}
          <IconButton icon="X" label={t("Close")} onPress={onClose} />
        </View>
      </View>
    </View>
  );
}

/** The gesture surface and the image on it. Remounted per image, so each one opens fitted. */
function Stage({
  uri,
  label,
  error,
  view,
  zoomBy,
  onClose,
}: {
  uri?: string;
  label: string;
  error?: string;
  view: Size;
  zoomBy: { current: ((factor: number) => void) | null };
  onClose(): void;
}) {
  const reduced = useReduceMotion();
  const [image, setImage] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  // Android only: the size of the reduced copy it decodes first, and whether the full image is shown over it.
  const [decoded, setDecoded] = useState<Size | null>(null);
  const [full, setFull] = useState(false);
  const [motion] = useState(() => ({ scale: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0) }));
  const zoom = useRef<Zoom>({ scale: 1, x: 0, y: 0 });
  const [openedAt] = useState(() => Date.now());

  const measured = (width: number, height: number) => {
    if (!width || !height) return setFailed(true);
    setImage((old) => old ?? { width, height });
  };
  useEffect(() => {
    // RN-web's onLoad carries no size (see session-image.tsx); native reports it there.
    if (!uri || Platform.OS !== "web") return;
    let alive = true;
    Image.getSize(uri, (width, height) => alive && measured(width, height), () => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [uri]);
  const loaded = (shown: Size) => {
    if (Platform.OS !== "android" || !uri) return measured(shown.width, shown.height);
    // Android reports the size it decoded; the image's own size is in the file. EXIF may have turned what is shown.
    const own = embeddedSize(uri) ?? shown;
    const turned = own.width > own.height !== shown.width > shown.height;
    setDecoded(shown);
    measured(turned ? own.height : own.width, turned ? own.width : own.height);
  };

  const laidOut = image ? layoutScale(image) : 1;
  const apply = (next: Zoom, animate = false) => {
    zoom.current = next;
    if (image && decoded && hasFullSize(image, decoded) && needsFullSize(next.scale, image, decoded, PixelRatio.get())) setFull(true);
    const shown = { ...next, scale: next.scale / laidOut };
    for (const axis of ["scale", "x", "y"] as const) {
      if (animate && !reduced)
        Animated.timing(motion[axis], { toValue: shown[axis], duration: motionDuration.reverse, useNativeDriver: false, isInteraction: false }).start();
      else motion[axis].setValue(shown[axis]);
    }
  };
  useEffect(() => {
    if (image) apply({ scale: fitScale(image, view), x: 0, y: 0 });
  }, [image, view]);
  useEffect(
    () => () => {
      motion.scale.stopAnimation();
      motion.x.stopAnimation();
      motion.y.stopAnimation();
    },
    [motion],
  );

  const fromCentre = (x: number, y: number): Point => ({ x: x - view.width / 2, y: y - view.height / 2 });
  const zoomTo = (factor: number, at: Point, animate: boolean) => {
    if (image) apply(zoomAt(zoom.current, factor, at, image, view), animate);
  };
  useEffect(() => {
    zoomBy.current = (factor) => zoomTo(factor, { x: 0, y: 0 }, true);
    return () => {
      zoomBy.current = null;
    };
  });

  // One finger (or the mouse) drags, two fingers pinch around their midpoint. Steps are relative to the last event,
  // so lifting or adding a finger never makes the image jump.
  const gesture = useRef({ x: 0, y: 0, distance: 0, fingers: 0, travelled: 0, pinched: false, lastTap: 0 });
  const follow = (event: GestureResponderEvent) => {
    const g = gesture.current;
    const touches = event.nativeEvent.touches as NativeTouchEvent[] | undefined;
    const [a, b] = touches?.length ? touches : [event.nativeEvent];
    const x = b ? (a.pageX + b.pageX) / 2 : a.pageX;
    const y = b ? (a.pageY + b.pageY) / 2 : a.pageY;
    const distance = b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
    const fingers = b ? 2 : 1;
    if (g.fingers === fingers) {
      g.travelled += Math.abs(x - g.x) + Math.abs(y - g.y);
      if (image && (b || g.pinched || g.travelled > tapSlop)) {
        const moved = { ...zoom.current, x: zoom.current.x + x - g.x, y: zoom.current.y + y - g.y };
        apply(b && g.distance ? zoomAt(moved, distance / g.distance, fromCentre(x, y), image, view) : clampZoom(moved, image, view));
      }
    }
    if (b) g.pinched = true;
    Object.assign(g, { x, y, distance, fingers });
  };
  const tap = (event: GestureResponderEvent) => {
    const g = gesture.current;
    const now = Date.now();
    if (g.pinched || g.travelled > tapSlop || now - openedAt < doubleTapMs) return;
    const at = fromCentre(event.nativeEvent.pageX, event.nativeEvent.pageY);
    if (!image || !insideImage(zoom.current, at, image)) return onClose();
    if (now - g.lastTap < doubleTapMs) {
      g.lastTap = 0;
      apply(toggleZoom(zoom.current, at, image, view), true);
    } else g.lastTap = now;
  };
  const latest = useRef({ follow, tap });
  latest.current = { follow, tap };
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        Object.assign(gesture.current, { fingers: 0, travelled: 0, pinched: false });
      },
      // Runs for every finger put down, the first one included.
      onPanResponderStart: (event) => latest.current.follow(event),
      onPanResponderMove: (event) => latest.current.follow(event),
      onPanResponderRelease: (event) => latest.current.tap(event),
      onPanResponderTerminationRequest: () => false,
    }),
  );
  // RN-web passes `onWheel` through to React; a trackpad pinch arrives as a wheel event with ctrlKey.
  const wheel = {
    onWheel: ({ nativeEvent: e }: { nativeEvent: { deltaY: number; deltaMode: number; ctrlKey: boolean; clientX: number; clientY: number } }) => {
      const delta = Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 16 : 1)));
      zoomTo(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.002)), fromCentre(e.clientX, e.clientY), false);
    },
  } as ViewProps;

  const problem = error || (failed ? t("could not be displayed") : "");
  return (
    <View {...responder.panHandlers} {...(Platform.OS === "web" ? wheel : {})} style={[StyleSheet.absoluteFill, { overflow: "hidden" }, Platform.OS === "web" && noPageGestures]}>
      {!!uri && !failed && (
        <Animated.View
          pointerEvents="none"
          style={
            image
              ? {
                  position: "absolute",
                  width: image.width * laidOut,
                  height: image.height * laidOut,
                  left: (view.width - image.width * laidOut) / 2,
                  top: (view.height - image.height * laidOut) / 2,
                  transform: [{ translateX: motion.x }, { translateY: motion.y }, { scale: motion.scale }],
                }
              : [StyleSheet.absoluteFill, { opacity: 0 }]
          }
        >
          <Image
            source={{ uri }}
            resizeMode="contain"
            accessibilityLabel={label}
            style={{ width: "100%", height: "100%" }}
            onLoad={(event) => {
              const source = (event.nativeEvent as { source?: Size }).source;
              if (source && Platform.OS !== "web") loaded(source);
            }}
            onError={() => setFailed(true)}
          />
          {full && (
            <Image
              source={{ uri: fullSizeUri(uri) }}
              resizeMode="contain"
              resizeMethod="none"
              accessible={false}
              style={StyleSheet.absoluteFill}
              onError={() => {
                // The reduced copy stays; without its size the full image is not tried again.
                setFull(false);
                setDecoded(null);
              }}
            />
          )}
        </Animated.View>
      )}
      {(!!problem || !image) && (
        <View pointerEvents="none" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space[4] }}>
          {problem ? <Notice tone="warning">{problem}</Notice> : <Label color="#fff" selectable={false}>{t("Loading…")}</Label>}
        </View>
      )}
    </View>
  );
}

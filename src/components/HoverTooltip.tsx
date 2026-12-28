import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ParsedTooltip {
  label: string;
  shortcut: string;
}

const SHORTCUT_IN_PARENS_RE =
  /\s*\(((?:[^()]*[⌘⇧⌥⌃↵⌫↑↓←→][^()]*)|(?:Esc|Tab|Enter|Space|F(?:[1-9]|1[0-2])|\+|-|0|↑|↓|←|→))\)\s*$/;

export function parseTooltipContent(
  rawText: string,
  explicitShortcut?: string | null
): ParsedTooltip {
  const cleanText = rawText.trim();
  const cleanShortcut = (explicitShortcut || "").trim();
  if (cleanShortcut) {
    const suffix = `(${cleanShortcut})`;
    const label = cleanText.endsWith(suffix)
      ? cleanText.slice(0, -suffix.length).trim()
      : cleanText;
    return { label, shortcut: cleanShortcut };
  }

  const match = cleanText.match(SHORTCUT_IN_PARENS_RE);
  if (match && match.index !== undefined) {
    const label = cleanText.slice(0, match.index).trim();
    const shortcut = match[1].trim();
    if (label && shortcut) {
      return { label, shortcut };
    }
  }

  return { label: cleanText, shortcut: "" };
}

interface TooltipState {
  label: string;
  shortcut: string;
  anchorRect: DOMRect;
  gliding: boolean;
}

interface TooltipCoords {
  left: number;
  top: number;
  arrowLeft: number;
  placement: "bottom" | "top";
}

export function HoverTooltip() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const activeElRef = useRef<Element | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isShownRef = useRef(false);
  const lastHideAtRef = useRef<number>(0);

  useEffect(() => {
    const restoreNativeTitle = (el: Element | null) => {
      if (!el) return;
      const saved = el.getAttribute("data-tooltip-native");
      if (saved !== null) {
        el.setAttribute("title", saved);
        el.removeAttribute("data-tooltip-native");
      }
    };

    const clearTimers = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const hide = (immediate = false) => {
      if (
        !activeElRef.current &&
        !isShownRef.current &&
        showTimerRef.current === null &&
        hideTimerRef.current === null
      ) {
        return;
      }
      clearTimers();
      restoreNativeTitle(activeElRef.current);
      activeElRef.current = null;
      if (isShownRef.current) {
        lastHideAtRef.current = Date.now();
        isShownRef.current = false;
      }
      setVisible(false);
      if (immediate) {
        setTip(null);
        setCoords(null);
      } else {
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setTip(null);
          setCoords(null);
        }, 110);
      }
    };

    const findTooltipTarget = (start: EventTarget | null): Element | null => {
      let cur: Element | null =
        start instanceof Element
          ? start
          : start instanceof Node
            ? start.parentElement
            : null;
      while (cur) {
        if (
          cur.hasAttribute("data-tooltip") ||
          cur.hasAttribute("title") ||
          cur.hasAttribute("data-tooltip-native")
        ) {
          const text =
            cur.getAttribute("data-tooltip") ||
            cur.getAttribute("title") ||
            cur.getAttribute("data-tooltip-native") ||
            "";
          if (text.trim()) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const target = findTooltipTarget(e.target);
      if (target === activeElRef.current) return;

      clearTimers();
      restoreNativeTitle(activeElRef.current);
      activeElRef.current = target;

      if (!target) {
        hide(false);
        return;
      }

      const nativeTitle = target.getAttribute("title");
      if (nativeTitle !== null) {
        target.setAttribute("data-tooltip-native", nativeTitle);
        target.removeAttribute("title");
      }

      const rawText =
        target.getAttribute("data-tooltip") ||
        target.getAttribute("data-tooltip-native") ||
        "";
      const explicitShortcut = target.getAttribute("data-shortcut");
      const parsed = parseTooltipContent(rawText, explicitShortcut);
      if (!parsed.label && !parsed.shortcut) {
        hide(false);
        return;
      }

      const wasShown = isShownRef.current;
      const warm = wasShown || Date.now() - lastHideAtRef.current < 320;
      const delay = wasShown ? 20 : warm ? 55 : 180;

      showTimerRef.current = window.setTimeout(() => {
        if (activeElRef.current !== target || !document.contains(target)) return;
        const rect = target.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        isShownRef.current = true;
        setTip({
          label: parsed.label,
          shortcut: parsed.shortcut,
          anchorRect: rect,
          gliding: wasShown,
        });
        setVisible(true);
      }, delay);
    };

    const onPointerOut = (e: PointerEvent) => {
      if (!activeElRef.current) return;
      const related = e.relatedTarget as Node | null;
      if (related && activeElRef.current.contains(related)) return;
      const nextTarget = findTooltipTarget(related);
      if (nextTarget === activeElRef.current) return;
      hide(false);
    };

    const onImmediateHide = () => hide(true);

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onImmediateHide, true);
    document.addEventListener("keydown", onImmediateHide, true);
    document.addEventListener("scroll", onImmediateHide, { capture: true, passive: true });
    window.addEventListener("blur", onImmediateHide);

    return () => {
      clearTimers();
      restoreNativeTitle(activeElRef.current);
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onImmediateHide, true);
      document.removeEventListener("keydown", onImmediateHide, true);
      document.removeEventListener("scroll", onImmediateHide, { capture: true });
      window.removeEventListener("blur", onImmediateHide);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !tooltipRef.current) return;

    const el = tooltipRef.current;
    const tipRect = el.getBoundingClientRect();
    const { anchorRect } = tip;
    const margin = 8;
    const gap = 8;

    let placement: "bottom" | "top" = "bottom";
    let top = anchorRect.bottom + gap;
    if (top + tipRect.height > window.innerHeight - margin) {
      const aboveTop = anchorRect.top - tipRect.height - gap;
      if (aboveTop >= margin) {
        top = aboveTop;
        placement = "top";
      } else {
        top = Math.max(margin, window.innerHeight - tipRect.height - margin);
      }
    }

    const anchorCenterX = anchorRect.left + anchorRect.width / 2;
    let left = anchorCenterX - tipRect.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));

    const arrowLeft = Math.max(12, Math.min(tipRect.width - 12, anchorCenterX - left));

    setCoords({
      left: Math.round(left),
      top: Math.round(top),
      arrowLeft: Math.round(arrowLeft),
      placement,
    });
  }, [tip]);

  if (!tip) return null;

  return (
    <div
      ref={tooltipRef}
      role="tooltip"
      className={`hover-tooltip ${visible && coords ? "visible" : ""} ${
        tip.gliding ? "gliding" : ""
      } placement-${coords?.placement ?? "bottom"}`}
      style={
        coords
          ? ({
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              "--tooltip-arrow-x": `${coords.arrowLeft}px`,
            } as React.CSSProperties)
          : { left: "-9999px", top: "-9999px" }
      }
    >
      <span className="hover-tooltip-arrow" aria-hidden="true" />
      {tip.label && <span className="hover-tooltip-label">{tip.label}</span>}
      {tip.shortcut && <kbd className="hover-tooltip-kbd">{tip.shortcut}</kbd>}
    </div>
  );
}

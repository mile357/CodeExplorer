/**
 * Pure frame-rate-independent spring motion & staggered wire-reveal engine.
 * Preserves spatial object constancy as files unfold/collapse, folders reflow,
 * inactive elements fade into ghostly blueprints, and flow wires trace outward.
 * Zero DOM dependency.
 */

const RECT_SPEED = 14.5;
const ALPHA_SPEED = 12.0;
const EXPAND_SPEED = 14.0;
const WIRE_DURATION = 0.24;
const WIRE_HOP_STAGGER = 0.085;
const RIPPLE_DURATION = 0.42;

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function damp(curr, target, speed, dt) {
  const factor = 1 - Math.exp(-speed * dt);
  const next = curr + (target - curr) * factor;
  return Math.abs(target - next) < 0.002 ? target : next;
}

function dampRect(prev, target, dt) {
  if (!prev) return { ...target };
  const x = damp(prev.x, target.x, RECT_SPEED, dt);
  const y = damp(prev.y, target.y, RECT_SPEED, dt);
  const w = damp(prev.w, target.w, RECT_SPEED, dt);
  const h = damp(prev.h, target.h, RECT_SPEED, dt);
  return { x, y, w, h, cx: x + w * 0.5, cy: y + h * 0.5 };
}

function rectDiffers(a, b) {
  return (
    Math.abs(a.x - b.x) > 0.15 ||
    Math.abs(a.y - b.y) > 0.15 ||
    Math.abs(a.w - b.w) > 0.15 ||
    Math.abs(a.h - b.h) > 0.15
  );
}

export function createMotionState() {
  return {
    graphRef: null,
    rects: new Map(),
    alphas: new Map(),
    expands: new Map(),
    focusKey: "",
    focusElapsed: 0,
    rippleKey: "",
    rippleElapsed: RIPPLE_DURATION,
    rippleRect: null,
    rippleHigh: false,
  };
}

export function resetMotionState(motion, graphRef = null) {
  motion.graphRef = graphRef;
  motion.rects.clear();
  motion.alphas.clear();
  motion.expands.clear();
  motion.focusKey = "";
  motion.focusElapsed = 0;
  motion.rippleKey = "";
  motion.rippleElapsed = RIPPLE_DURATION;
  motion.rippleRect = null;
  motion.rippleHigh = false;
}

function makeAnchoredPlaced(orig, rect) {
  return {
    ...orig,
    rect,
    anchorLeft: { x: rect.x, y: rect.cy },
    anchorRight: { x: rect.x + rect.w, y: rect.cy },
  };
}

export function stepMotion(motion, layout, focusState, dt, reducedMotion = false) {
  if (!layout) {
    return { layout, animating: false, wireProgress: new Map(), originPulse: null };
  }
  if (motion.graphRef !== layout.graph) resetMotionState(motion, layout.graph);

  const hasFocus = Boolean(focusState?.activeFocusId || focusState?.activeFilePath);
  const connectedIds = focusState?.connectedNodeIds || new Set();
  const focusKey = `${focusState?.activeFocusId || ""}|${focusState?.activeFilePath || ""}|${focusState?.isHoverOnly ? "h" : "s"}`;
  const selKey = `${focusState?.selectedId || ""}|${focusState?.selectedFilePath || ""}`;

  if (focusKey !== motion.focusKey) {
    motion.focusKey = focusKey;
    motion.focusElapsed = reducedMotion ? 10 : 0;
  } else if (hasFocus && !reducedMotion) {
    motion.focusElapsed = Math.min(10, motion.focusElapsed + dt);
  }

  if (selKey !== motion.rippleKey) {
    motion.rippleKey = selKey;
    if (selKey !== "|" && !reducedMotion) {
      motion.rippleElapsed = 0;
      const selNode = focusState?.selectedId ? layout.placedNodes?.get(focusState.selectedId) : null;
      const selCard = focusState?.selectedFilePath
        ? (layout.fileCards || []).find((c) => c.file.path === focusState.selectedFilePath)
        : null;
      motion.rippleRect = selNode ? selNode.rect : selCard ? selCard.rect : null;
      motion.rippleHigh = Boolean(
        selNode?.fanOut?.severity === "high" || selCard?.file?.fanOutSeverity === "high"
      );
    } else {
      motion.rippleElapsed = RIPPLE_DURATION;
      motion.rippleRect = null;
    }
  } else if (motion.rippleElapsed < RIPPLE_DURATION && !reducedMotion) {
    motion.rippleElapsed = Math.min(RIPPLE_DURATION, motion.rippleElapsed + dt);
  }

  if (reducedMotion) {
    motion.rects.clear();
    motion.alphas.clear();
    motion.expands.clear();
    return { layout, animating: false, wireProgress: new Map(), originPulse: null };
  }

  let animating = false;
  const placedNodes = new Map(layout.placedNodes);

  // 1. Folder neighborhood boxes (smooth position, height, and ghost fade)
  const folderBoxes = (layout.folderBoxes || []).map((box) => {
    const fKey = `folder:${box.folder.id}`;
    const rect = dampRect(motion.rects.get(fKey), box.rect, dt);
    motion.rects.set(fKey, rect);
    if (rectDiffers(rect, box.rect)) animating = true;

    const active =
      !hasFocus ||
      (box.folder.files || []).some(
        (f) =>
          f.path === focusState?.activeFilePath ||
          (f.nodes || []).some((n) => connectedIds.has(n.id) || n.id === focusState?.activeFocusId)
      );
    const targetAlpha = active ? 1.0 : 0.28;
    const prevAlpha = motion.alphas.has(fKey) ? motion.alphas.get(fKey) : targetAlpha;
    const renderAlpha = damp(prevAlpha, targetAlpha, ALPHA_SPEED, dt);
    motion.alphas.set(fKey, renderAlpha);
    if (Math.abs(renderAlpha - targetAlpha) > 0.005) animating = true;

    const headerRect = {
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: box.headerRect.h,
      cx: rect.x + rect.w * 0.5,
      cy: rect.y + box.headerRect.h * 0.5,
    };
    return { ...box, rect, headerRect, renderAlpha };
  });

  // 2. File cards & expanding symbol rows (object constancy + smooth clip unfold)
  const fileCards = (layout.fileCards || []).map((card) => {
    const cKey = `file:${card.file.path}`;
    const rect = dampRect(motion.rects.get(cKey), card.rect, dt);
    motion.rects.set(cKey, rect);
    if (rectDiffers(rect, card.rect)) animating = true;

    const isFileSel = focusState?.selectedFilePath === card.file.path;
    const isActive =
      Boolean(card.activeInFocus) ||
      isFileSel ||
      focusState?.activeFilePath === card.file.path ||
      (card.file.nodes || []).some((n) => connectedIds.has(n.id) || n.id === focusState?.activeFocusId);
    const targetAlpha =
      hasFocus && !isActive ? 0.3 : card.file.isUntraced && !isActive ? 0.58 : card.file.isOrphan && !isActive ? 0.72 : 1.0;
    const prevAlpha = motion.alphas.has(cKey) ? motion.alphas.get(cKey) : targetAlpha;
    const renderAlpha = damp(prevAlpha, targetAlpha, ALPHA_SPEED, dt);
    motion.alphas.set(cKey, renderAlpha);
    if (Math.abs(renderAlpha - targetAlpha) > 0.005) animating = true;

    const targetExpand = card.expanded ? 1 : 0;
    const prevExpand = motion.expands.has(cKey) ? motion.expands.get(cKey) : targetExpand;
    const expandMix = damp(prevExpand, targetExpand, EXPAND_SPEED, dt);
    motion.expands.set(cKey, expandMix);
    if (Math.abs(expandMix - targetExpand) > 0.005) animating = true;

    const headerRect = {
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: card.headerRect.h,
      cx: rect.x + rect.w * 0.5,
      cy: rect.y + card.headerRect.h * 0.5,
    };

    const dy = rect.y - card.rect.y;
    const dx = rect.x - card.rect.x;
    const symbols = (card.symbols || []).map((sym) => {
      const sKey = `sym:${sym.node.id}`;
      const anchoredTarget = { ...sym.rect, x: sym.rect.x + dx, y: sym.rect.y + dy, cx: sym.rect.cx + dx, cy: sym.rect.cy + dy };
      const prevSym = motion.rects.get(sKey) || { ...anchoredTarget, y: headerRect.y + headerRect.h * 0.5, cy: headerRect.y + headerRect.h * 0.5 + anchoredTarget.h * 0.5 };
      const symRect = dampRect(prevSym, anchoredTarget, dt);
      motion.rects.set(sKey, symRect);
      if (rectDiffers(symRect, anchoredTarget)) animating = true;
      const origPlaced = placedNodes.get(sym.node.id);
      if (origPlaced) placedNodes.set(sym.node.id, makeAnchoredPlaced(origPlaced, symRect));
      return { ...sym, rect: symRect };
    });

    if (!card.expanded) {
      for (const n of card.file.nodes || []) {
        const origPlaced = placedNodes.get(n.id);
        if (origPlaced) placedNodes.set(n.id, makeAnchoredPlaced(origPlaced, rect));
      }
    }

    return { ...card, rect, headerRect, symbols, renderAlpha, expandMix };
  });

  // 3. Shared Foundation rail smooth slide
  let sharedRailRect = layout.sharedRailRect;
  if (sharedRailRect) {
    sharedRailRect = dampRect(motion.rects.get("shared:rail"), sharedRailRect, dt);
    motion.rects.set("shared:rail", sharedRailRect);
    if (rectDiffers(sharedRailRect, layout.sharedRailRect)) animating = true;
  }

  // 4. UI widget focus cross-fade
  const uiWidgetRects = new Map();
  for (const [id, item] of layout.uiWidgetRects || []) {
    const wKey = `ui:${id}`;
    const isLit = !hasFocus || connectedIds.has(id) || focusState?.selectedId === id || focusState?.hoveredId === id;
    const targetAlpha = isLit ? 1.0 : 0.36;
    const prevAlpha = motion.alphas.has(wKey) ? motion.alphas.get(wKey) : targetAlpha;
    const renderAlpha = damp(prevAlpha, targetAlpha, ALPHA_SPEED, dt);
    motion.alphas.set(wKey, renderAlpha);
    if (Math.abs(renderAlpha - targetAlpha) > 0.005) animating = true;
    uiWidgetRects.set(id, { ...item, renderAlpha });
  }

  // 5. Staggered progressive wire draw-on (0 -> 1 per hop)
  const wireProgress = new Map();
  if (hasFocus && focusState?.connectedEdgeIds?.size > 0) {
    const edgeHops = focusState.edgeHops || new Map();
    for (const eid of focusState.connectedEdgeIds) {
      const hop = edgeHops.get(eid) || 1;
      const delay = Math.min(0.28, (hop - 1) * WIRE_HOP_STAGGER);
      const rawT = clamp01((motion.focusElapsed - delay) / WIRE_DURATION);
      wireProgress.set(eid, easeOutCubic(rawT));
      if (rawT < 1) animating = true;
    }
  }

  // 6. Origin selection ripple ring
  let originPulse = null;
  if (motion.rippleRect && motion.rippleElapsed < RIPPLE_DURATION) {
    const t = clamp01(motion.rippleElapsed / RIPPLE_DURATION);
    originPulse = { rect: motion.rippleRect, progress: easeOutCubic(t), alpha: (1 - t) * 0.72, isHigh: motion.rippleHigh };
    animating = true;
  }

  return {
    layout: { ...layout, folderBoxes, fileCards, sharedRailRect, uiWidgetRects, placedNodes },
    animating,
    wireProgress,
    originPulse,
  };
}

// @title Peek at the collapsed sidebar
// @description Hovering the sidebar button while the sidebar is collapsed shows it floating over the page, without moving anything.
//
// Amp's desktop sidebar is a shadcn "offcanvas" sidebar: collapsed, its gap shrinks to 0 (the page
// takes its place) and its container slides off to the left, faded out and inert. While peeking,
// only the container comes back, above the page, so the page does not move. The peek lasts while
// the pointer is on the sidebar button, the sidebar, or a menu opened from it, and ends when it
// leaves, on Escape, or when the sidebar opens or closes for real (clicking the button pins it).
(() => {
  window.dispatchEvent(new Event('amp-tweaks:teardown:sidebar-peek'));
  const cleanups = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  on(window, 'amp-tweaks:teardown:sidebar-peek', () => {
    for (const cleanup of cleanups) cleanup();
    setPeek(false);
    document.documentElement.removeAttribute('data-amproved-sidebar-button-hover');
  });

  const OPEN_DELAY = 100; // so passing over the button on the way elsewhere does not flash it
  const CLOSE_DELAY = 250; // time to cross from the button to the sidebar
  const FADE_OUT = 80; // matches the closing animation below
  const GAP = 4; // between the panel and the edges of the card it floats in
  const BUTTON = '.app-title-bar-toggle';
  const KEEP = `${BUTTON}, [data-slot="sidebar-container"], [data-bits-floating-content-wrapper], [role="dialog"]`;

  const sidebar = () => document.querySelector('[data-slot="sidebar"][data-side="left"]:not([data-mobile])');
  const container = () => sidebar()?.querySelector(':scope > [data-slot="sidebar-container"]');
  const collapsed = () => {
    const el = sidebar();
    const box = container();
    return el?.dataset.state === 'collapsed' && el.dataset.collapsible === 'offcanvas' && box && getComputedStyle(box).display !== 'none';
  };

  let peeking = false;
  let timer = 0;
  const later = (fn, ms) => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };

  // Amp makes the collapsed sidebar inert, so it cannot be clicked; undo that while peeking.
  // With `fade`, the sidebar stays up as "closing" while it fades out, then goes.
  const inner = () => container()?.querySelector('[data-slot="sidebar-inner"]');
  let fadeTimer = 0;
  function setPeek(value, fade = false) {
    clearTimeout(timer);
    clearTimeout(fadeTimer);
    const html = document.documentElement;
    const wasShown = html.dataset.amprovedSidebarPeek !== undefined;
    peeking = value;
    if (value) {
      fitToCard();
      html.dataset.amprovedSidebarPeek = 'open';
    }
    else if (fade && wasShown) {
      html.dataset.amprovedSidebarPeek = 'closing';
      fadeTimer = setTimeout(() => delete html.dataset.amprovedSidebarPeek, FADE_OUT);
    } else delete html.dataset.amprovedSidebarPeek;
    const el = inner();
    if (el) el.inert = !value && sidebar()?.dataset.state === 'collapsed';
  }
  const close = () => setPeek(false, true);

  // The panel sits GAP inside the rounded card that holds the page, with its corners concentric to
  // the card's: the card's radius less the gap. The card is the innermost rounded element whose top
  // left corner is near the top left of the page area below the title bar.
  function fitToCard() {
    const box = container();
    const frame = box?.offsetParent;
    if (!frame) return;
    const area = frame.getBoundingClientRect();
    const titleBar = parseFloat(getComputedStyle(frame).getPropertyValue('--app-window-controls-title-bar-height')) || 36;
    const x = area.left + 24;
    const y = area.top + titleBar + 24;
    let card = null;
    const hit = document.elementsFromPoint(x, y).find((el) => !box.contains(el)); // the panel may still be fading out
    for (let el = hit; el && el !== frame; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (parseFloat(getComputedStyle(el).borderTopLeftRadius) > 0 && r.left <= x && r.top <= y && x - r.left < 48 && y - r.top < 48) {
        card = el;
        break;
      }
    }
    if (!card) {
      for (const name of ['left', 'top', 'bottom', 'radius']) box.style.removeProperty(`--amproved-peek-${name}`);
      return;
    }
    const r = card.getBoundingClientRect();
    box.style.setProperty('--amproved-peek-left', `${r.left - area.left + GAP}px`);
    box.style.setProperty('--amproved-peek-top', `${r.top - area.top + GAP}px`);
    box.style.setProperty('--amproved-peek-bottom', `${Math.max(0, area.bottom - r.bottom) + GAP}px`);
    box.style.setProperty('--amproved-peek-radius', `${Math.max(0, parseFloat(getComputedStyle(card).borderTopLeftRadius) - GAP)}px`);
  }

  on(document, 'pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const target = e.target;
    // The peek replaces the button's "Show sidebar" tooltip.
    document.documentElement.toggleAttribute('data-amproved-sidebar-button-hover', !!target.closest?.(BUTTON) && collapsed());
    if (!peeking) {
      if (target.closest?.(BUTTON) && collapsed()) later(() => collapsed() && setPeek(true), OPEN_DELAY);
      else clearTimeout(timer);
    } else if (target.closest?.(KEEP)) clearTimeout(timer);
    else later(close, CLOSE_DELAY);
  });
  on(document, 'pointerout', (e) => {
    if (peeking && !e.relatedTarget) later(close, CLOSE_DELAY); // left the window
  });
  on(document, 'keydown', (e) => {
    if (peeking && e.key === 'Escape' && !document.querySelector('[data-bits-floating-content-wrapper], [role="dialog"]')) close();
  });

  // Opening or closing the sidebar for real ends the peek; Amp re-marks it inert, so undo that too.
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.attributeName === 'data-state' && r.target.matches('[data-slot="sidebar"]')) return setPeek(false);
      if (peeking && r.attributeName === 'inert' && r.target.inert) r.target.inert = false;
    }
  });
  const observe = () =>
    document.body && observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-state', 'inert'] });
  observe();
  cleanups.push(() => observer.disconnect());

  // A card just below the title bar (which holds the tabs and the sidebar button), inset from the
  // edges, that fades and grows in from its top left corner. Its own toolbar no longer sits
  // beside the window controls, so it needs neither their left padding nor to drag the window.
  const PEEK = 'html[data-amproved-sidebar-peek] [data-slot="sidebar"][data-side="left"][data-state="collapsed"]';
  const style = document.createElement('style');
  style.textContent = `
    html[data-amproved-sidebar-button-hover] :is([role="tooltip"], [data-tooltip-content]) { display: none !important; }
    ${PEEK} > [data-slot="sidebar-container"] {
      inset-inline-start: var(--amproved-peek-left, ${GAP}px) !important;
      top: var(--amproved-peek-top, calc(var(--app-window-controls-title-bar-height, 2.25rem) + ${GAP}px)) !important;
      /* As tall as its contents, scrolling once it would pass the card's bottom edge. */
      bottom: auto !important;
      height: auto !important;
      max-height: calc(100% - var(--amproved-peek-top, calc(var(--app-window-controls-title-bar-height, 2.25rem) + ${GAP}px)) - var(--amproved-peek-bottom, ${GAP}px));
      /* The theme's page color, opaque even where the sidebar's own color is see-through. */
      background-color: var(--background) !important;
      width: var(--sidebar-width) !important;
      visibility: visible !important;
      z-index: 50 !important;
      overflow: hidden;
      border: 0 !important;
      border-radius: var(--amproved-peek-radius, calc(var(--radius-lg, 8px) - ${GAP}px));
      /* Amp's outline for its tabs and cards, with a deeper shadow since this floats over them. */
      box-shadow: 0 0 0 1px light-dark(#0000000f, #ffffff12), 0 1px 2px light-dark(#0000000a, #0003), 0 12px 32px -4px light-dark(#0000001f, #00000073);
      transform-origin: top left;
    }
    ${PEEK} > [data-slot="sidebar-container"] { flex-direction: column; }
    /* The thread list ends in 96px of empty room for scrolling; here it only needs a little. */
    ${PEEK} [data-sidebar-list-end-space] { padding-bottom: 0.5rem !important; }
    ${PEEK} [data-slot="sidebar-inner"] { opacity: 1 !important; height: auto !important; flex: 0 1 auto; min-height: 0; }
    ${PEEK} .sidebar-toolbar { padding-left: 0.5rem !important; -webkit-app-region: no-drag; app-region: no-drag; }
    @media (prefers-reduced-motion: no-preference) {
      html[data-amproved-sidebar-peek="open"] [data-slot="sidebar"][data-state="collapsed"] > [data-slot="sidebar-container"] {
        animation: amproved-sidebar-peek-in 100ms ease-out;
      }
    }
    html[data-amproved-sidebar-peek="closing"] [data-slot="sidebar"][data-state="collapsed"] > [data-slot="sidebar-container"] {
      animation: amproved-sidebar-peek-out ${FADE_OUT}ms ease-in forwards;
      pointer-events: none;
    }
    @keyframes amproved-sidebar-peek-in { from { opacity: 0; transform: translate(-4px, -4px) scale(0.97); } }
    @keyframes amproved-sidebar-peek-out { to { opacity: 0; transform: translate(-4px, -4px) scale(0.97); } }
  `;
  const ensureStyle = () => style.isConnected || (document.head ?? document.documentElement)?.append(style);
  ensureStyle();
  on(document, 'DOMContentLoaded', () => (ensureStyle(), observe()));
  cleanups.push(() => style.remove());
})();

// @title Puck threads stay in the thread list
// @description Opening a Puck conversation from the thread list keeps the thread list, instead of switching to Puck.
//
// Amp switches the sidebar to its Puck dock whenever the open thread is a Puck conversation, and
// keeps the normal thread list rendered but hidden. A plain click on a Puck thread in the thread
// list marks this browser tab; while marked, the dock is hidden and the thread list shown. Opening
// Puck itself (its rail button or a conversation in the dock) clears the mark.
(() => {
  window.dispatchEvent(new Event('amp-tweaks:teardown:puck-threads'));
  const cleanups = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  on(window, 'amp-tweaks:teardown:puck-threads', () => {
    for (const cleanup of cleanups) cleanup();
    delete document.documentElement?.dataset.ampPuckAsThread;
    for (const el of document.querySelectorAll('[data-amp-puck-list]')) {
      delete el.dataset.ampPuckList;
      el.style.removeProperty('display');
    }
  });

  const KEY = 'amproved:puck-as-thread';
  const set = (on) => {
    if (on) sessionStorage.setItem(KEY, '1');
    else sessionStorage.removeItem(KEY);
    apply();
  };
  // Tailwind hides [hidden] with an !important rule in a cascade layer, which beats any !important
  // in a stylesheet without one; an inline !important beats both.
  const LIST = '[data-slot="sidebar-content"] > [hidden]:has([data-testid="sidebar-thread-list"])';
  const apply = () => {
    const html = document.documentElement;
    if (!html) return;
    const on = !!sessionStorage.getItem(KEY);
    if (on) html.dataset.ampPuckAsThread = '';
    else delete html.dataset.ampPuckAsThread;
    for (const el of document.querySelectorAll(on ? LIST : '[data-amp-puck-list]')) {
      if (on && !el.dataset.ampPuckList) {
        el.dataset.ampPuckList = '1';
        el.style.setProperty('display', 'contents', 'important');
      } else if (!on) {
        delete el.dataset.ampPuckList;
        el.style.removeProperty('display');
      }
    }
  };
  apply();
  // The sidebar re-renders as you navigate; apply again once per frame after it changes.
  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => ((queued = false), apply()));
  });
  const observe = () => document.body && observer.observe(document.body, { childList: true, subtree: true });
  observe();
  cleanups.push(() => observer.disconnect());

  // Amp's sidebar acts on pointerdown, so watch that as well as click (keyboard).
  const onPress = (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a');
    if (!a) return;
    if (a.matches('[data-puck-trigger], [data-puck-dock-conversation]')) set(false);
    else if (a.matches('a[data-sidebar-thread-id]') && a.querySelector('[data-thread-row-puck-icon]')) set(true);
  };
  on(window, 'pointerdown', onPress, true);
  on(window, 'click', onPress, true);

  const style = document.createElement('style');
  style.textContent = `
    html[data-amp-puck-as-thread] nav[data-testid="sidebar-puck-dock"] { display: none !important; }
  `;
  const ensureStyle = () => style.isConnected || (document.head ?? document.documentElement)?.append(style);
  ensureStyle();
  on(document, 'DOMContentLoaded', () => (ensureStyle(), observe(), apply()));
  cleanups.push(() => style.remove());
})();

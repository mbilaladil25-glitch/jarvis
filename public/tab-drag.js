'use strict';

// Reorder any tab strip with a mouse, trackpad, pen or touch. The runtime is
// intentionally framework-free: it works on the static F1 page and on React
// tab rows that opt in with data-drag-tabs. Order is stored per strip so a
// reload (or reopening a modal) keeps the layout the host chose.
(() => {
  const STORE_KEY = 'rex_tab_order_v1';
  const CONTAINER_SELECTOR = '[data-drag-tabs], .web-mode-tabs, .f1-tabs, [role="tablist"]';
  const TAB_SELECTOR = '[data-drag-tab], [role="tab"], .f1-tab, .web-mode-tab';
  const START_DISTANCE = 6;
  const TOUCH_START_DISTANCE = 9;
  const CLICK_GUARD_MS = 350;

  let drag = null;
  let applying = false;
  let clickGuardUntil = 0;
  let scanFrame = 0;

  const orderStore = (() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  })();

  const persistOrder = () => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(orderStore)); } catch { /* storage may be full */ }
  };

  function keyFor(container) {
    const explicit = container.getAttribute('data-drag-tabs');
    if (explicit) return explicit;
    const label = container.getAttribute('aria-label');
    if (label) return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const classes = Array.from(container.classList).filter((name) => name && name !== 'is-tab-dragging');
    return classes[0] || 'tabs';
  }

  function tabsOf(container) {
    return Array.from(container.children).filter((child) => {
      if (!(child instanceof HTMLElement)) return false;
      // Close controls sit in the strip but are not reorderable tabs.
      if (child.hasAttribute('data-tab-close')) return false;
      if (child.matches(TAB_SELECTOR)) return true;
      return container.hasAttribute('data-drag-tabs') && child.tagName === 'BUTTON';
    });
  }

  function idOf(tab, index, used) {
    let id = tab.getAttribute('data-drag-id')
      || tab.getAttribute('data-f1-tab')
      || tab.getAttribute('href')
      || '';
    if (!id) {
      const text = String(tab.textContent || '').replace(/\s+/g, ' ').trim();
      id = (text.split(' ')[0] || `tab-${index}`).toLowerCase();
    }
    id = id.replace(/^#/, '');
    let unique = id;
    let suffix = 2;
    while (used.has(unique)) unique = `${id}-${suffix++}`;
    used.add(unique);
    return unique;
  }

  function applyOrder(container) {
    if (drag && drag.active && drag.container === container) return;
    const saved = orderStore[keyFor(container)];
    if (!Array.isArray(saved) || saved.length < 2) return;

    const tabs = tabsOf(container);
    if (tabs.length < 2) return;

    const used = new Set();
    const decorated = tabs.map((tab, index) => ({ tab, index, id: idOf(tab, index, used) }));
    const rank = new Map(saved.map((id, index) => [id, index]));
    const ordered = decorated
      .slice()
      .sort((a, b) => {
        const ar = rank.has(a.id) ? rank.get(a.id) : saved.length + a.index;
        const br = rank.has(b.id) ? rank.get(b.id) : saved.length + b.index;
        return ar - br || a.index - b.index;
      })
      .map((entry) => entry.tab);

    // Keep non-tab children (counters, spacer labels) in their existing slots.
    const tabSet = new Set(tabs);
    let nextTab = 0;
    const desired = Array.from(container.children).map((child) => (
      tabSet.has(child) ? ordered[nextTab++] : child
    ));
    const current = Array.from(container.children);
    if (desired.length === current.length && desired.every((child, index) => child === current[index])) return;

    applying = true;
    desired.forEach((child) => container.appendChild(child));
    applying = false;
  }

  function saveOrder(container) {
    const used = new Set();
    orderStore[keyFor(container)] = tabsOf(container).map((tab, index) => idOf(tab, index, used));
    persistOrder();
  }

  function scan() {
    scanFrame = 0;
    if (applying || (drag && drag.active)) return;
    document.querySelectorAll(CONTAINER_SELECTOR).forEach((container) => {
      applyOrder(container);
      tabsOf(container).forEach((tab) => tab.setAttribute('draggable', 'false'));
    });
  }

  function scheduleScan() {
    if (scanFrame) return;
    scanFrame = requestAnimationFrame(scan);
  }

  function startDrag(event) {
    drag.active = true;
    drag.tab.classList.add('is-tab-drag-source');
    drag.container.classList.add('is-tab-dragging');
    document.body.classList.add('is-tab-dragging');
    drag.tab.setAttribute('aria-grabbed', 'true');
    try { navigator.vibrate?.(8); } catch { /* optional */ }
  }

  function moveDrag(event) {
    const { container, tab } = drag;
    const rect = container.getBoundingClientRect();
    if (container.scrollWidth > container.clientWidth) {
      const edge = 30;
      if (event.clientX < rect.left + edge) container.scrollLeft -= 14;
      else if (event.clientX > rect.right - edge) container.scrollLeft += 14;
    }

    const hit = document.elementFromPoint(event.clientX, event.clientY);
    if (!hit || hit === container || !container.contains(hit)) return;
    let other = hit;
    while (other && other.parentElement !== container) other = other.parentElement;
    if (!other || other === tab || other === container) return;

    const box = other.getBoundingClientRect();
    const sameRow = event.clientY >= box.top && event.clientY <= box.bottom;
    const after = sameRow
      ? event.clientX > box.left + box.width / 2
      : event.clientY > box.top + box.height / 2;
    if ((after && other.nextElementSibling === tab) || (!after && other.previousElementSibling === tab)) return;

    const reference = after ? other.nextElementSibling : other;
    if (reference === tab) return;
    applying = true;
    container.insertBefore(tab, reference);
    applying = false;
  }

  function finishDrag(event, cancelled) {
    if (!drag) return;
    const current = drag;
    const wasActive = current.active;
    drag = null;

    if (wasActive) {
      current.tab.classList.remove('is-tab-drag-source');
      current.container.classList.remove('is-tab-dragging');
      document.body.classList.remove('is-tab-dragging');
      current.tab.removeAttribute('aria-grabbed');
      if (!cancelled) {
        saveOrder(current.container);
        clickGuardUntil = Date.now() + CLICK_GUARD_MS;
      }
      scheduleScan();
    }
    try {
      if (event && current.tab.hasPointerCapture?.(event.pointerId)) {
        current.tab.releasePointerCapture(event.pointerId);
      }
    } catch { /* capture may already be gone */ }
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const container = event.target.closest?.(CONTAINER_SELECTOR);
    if (!container) return;
    const tab = tabsOf(container).find((candidate) => candidate === event.target || candidate.contains(event.target));
    if (!tab) return;

    drag = {
      container,
      tab,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
    try { tab.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const limit = drag.pointerType === 'touch' ? TOUCH_START_DISTANCE : START_DISTANCE;
      if (Math.abs(dx) < limit && Math.abs(dy) < limit) return;
      // Let the page scroll freely on a vertical touch swipe.
      if (drag.pointerType === 'touch' && Math.abs(dy) > Math.abs(dx)) {
        finishDrag(event, true);
        return;
      }
      startDrag(event);
    }

    event.preventDefault();
    moveDrag(event);
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(event, false);
  }

  function onPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(event, true);
  }

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerCancel, true);

  // A drag that ends over a tab must not navigate or switch views. Native click
  // fires after pointerup, so intercept it once.
  document.addEventListener('click', (event) => {
    if (Date.now() >= clickGuardUntil) return;
    clickGuardUntil = 0;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  const start = () => {
    scan();
    new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  };

  // At the end of the F1 document the strip already exists, so restore it
  // synchronously before f1.js snapshots the tab list. In the main document
  // this script lives in <head>, so wait for the body.
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();

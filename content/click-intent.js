// TabShield — enhanced link detection (only runs if you enable it in Settings).
// Reports genuine user gestures that open a link in a new tab or window:
// Ctrl/Cmd+click, Shift+click, middle-click and the link context menu.
// It sends only the link's address to the extension; nothing leaves your computer.
(() => {
  if (window.__tabShieldIntent) return;
  window.__tabShieldIntent = true;

  const linkFrom = (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const el of path) {
      if (el && el.tagName === 'A' && typeof el.href === 'string' && el.href) return el;
    }
    return null;
  };

  const report = (href, kind) => {
    try {
      chrome.runtime.sendMessage({ type: 'sg:intent', href, kind }).catch(() => {});
    } catch {
      // Extension was reloaded; this old content script is orphaned. Ignore.
    }
  };

  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || e.button !== 0 || !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
      const a = linkFrom(e);
      if (a) report(a.href, e.shiftKey && !(e.ctrlKey || e.metaKey) ? 'window' : 'tab');
    },
    true,
  );

  window.addEventListener(
    'auxclick',
    (e) => {
      if (!e.isTrusted || e.button !== 1) return;
      const a = linkFrom(e);
      if (a) report(a.href, 'tab');
    },
    true,
  );

  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!e.isTrusted) return;
      const a = linkFrom(e);
      if (a) report(a.href, 'menu');
    },
    true,
  );
})();

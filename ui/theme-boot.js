// Applies the cached theme before first paint (no light/dark flash).
// The real value lives in chrome.storage; ui.js keeps this cache in sync.
(() => {
  let pref = 'system';
  try {
    pref = localStorage.getItem('stg-theme') || 'system';
  } catch {
    /* ignore */
  }
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();

// Menu layout (sidebar or top bar) before first paint, so the page doesn't jump.
(() => {
  let layout = 'top';
  try {
    layout = localStorage.getItem('stg-layout') === 'side' ? 'side' : 'top';
  } catch {
    /* ignore */
  }
  if (matchMedia('(max-width: 860px)').matches) layout = 'top';
  document.documentElement.dataset.layout = layout;
})();

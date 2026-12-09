// TabShield UI components: own dropdown, time picker, number stepper,
// search field and tooltip, used on every page instead of the browser's
// built-in controls.
//
// Progressive enhancement: the original <select>/<input> stays in the page
// (hidden) and keeps being the source of truth. Page code keeps reading and
// writing `.value` and listening to `change`/`input` exactly as before; the
// custom control mirrors it both ways. New controls added later (re-rendered
// HTML) are enhanced automatically by a MutationObserver.

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;
const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-4.3-4.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Run `onSet` whenever code assigns el.value (the native control stays authoritative). */
function watchValue(el, onSet) {
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  Object.defineProperty(el, 'value', {
    configurable: true,
    get() {
      return desc.get.call(this);
    },
    set(v) {
      desc.set.call(this, v);
      onSet();
    },
  });
}

function fire(el, ...types) {
  for (const t of types) el.dispatchEvent(new Event(t, { bubbles: true }));
}

/** Accessible name source: <label for>, else aria-label. Returns an element id to reference. */
function labelIdFor(el, wrap) {
  const label = el.labels && el.labels[0];
  if (label) {
    if (!label.id) label.id = nextId('lbl');
    return label.id;
  }
  const text = el.getAttribute('aria-label');
  if (!text) return '';
  const span = document.createElement('span');
  span.className = 'sr-only';
  span.id = nextId('lbl');
  span.textContent = text;
  wrap.prepend(span);
  return span.id;
}

// ---- floating panel helper ----------------------------------------------------------

let openPanel = null; // { close }

/** Screen pixels per CSS pixel inside <body>, where lists live (1 normally; differs under CSS zoom). */
function pageScale() {
  const b = document.body;
  const w = b.offsetWidth;
  const s = w ? b.getBoundingClientRect().width / w : 1;
  return Number.isFinite(s) && s > 0 ? s : 1;
}

/**
 * Put the list right under (or, when there is no room, above) its control and keep
 * all of it inside the window, whatever the page zoom or scroll position.
 */
function placePanel(panel, anchor, minWidth = true) {
  const r = anchor.getBoundingClientRect();
  const k = pageScale();
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const gap = 6 * k;
  const edge = 8 * k;
  panel.style.minWidth = minWidth ? `${r.width / k}px` : '';
  panel.style.maxHeight = '';
  const full = panel.scrollHeight * k; // list height in screen pixels
  const below = vh - r.bottom - gap - edge;
  const above = r.top - gap - edge;
  const up = below < Math.min(full, 220 * k) && above > below;
  const room = Math.max(0, up ? above : below);
  const maxH = Math.max(Math.min(300 * k, room, full), Math.min(full, 96 * k));
  panel.style.maxHeight = `${maxH / k}px`;
  panel.classList.toggle('up', up);
  const width = panel.offsetWidth * k;
  const height = Math.min(full, maxH);
  const left = Math.max(edge, Math.min(r.left, vw - width - edge));
  let top = up ? r.top - gap - height : r.bottom + gap;
  top = Math.max(edge, Math.min(top, vh - height - edge)); // never outside the window
  panel.style.left = `${left / k}px`;
  panel.style.top = `${top / k}px`;
}

/** Scroll the list (only the list, never the page) so `item` is visible. */
function revealInList(list, item) {
  const top = item.offsetTop;
  const bottom = top + item.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top - 4;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
}

function trackPanel(panel, anchor, close) {
  const onDown = (e) => {
    if (!panel.contains(e.target) && !anchor.contains(e.target)) close(false);
  };
  const onMove = (e) => {
    if (e && e.target instanceof Node && panel.contains(e.target)) return; // scrolling inside the list
    placePanel(panel, anchor, panel.dataset.kind !== 'time');
  };
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('resize', onMove);
  window.addEventListener('scroll', onMove, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('resize', onMove);
    window.removeEventListener('scroll', onMove, true);
  };
}

function showPanel(panel) {
  document.body.appendChild(panel);
  requestAnimationFrame(() => panel.classList.add('open'));
}

function hidePanel(panel) {
  panel.classList.remove('open');
  if (reduceMotion()) panel.remove();
  else setTimeout(() => panel.remove(), 140);
}

// ---- Dropdown (replaces <select>) ----------------------------------------------------

function enhanceSelect(select) {
  const wrap = document.createElement('span');
  wrap.className = 'cs';
  select.before(wrap);
  const labelId = labelIdFor(select, wrap);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.id = nextId('cs');
  trigger.className = `${select.className || 'select'} cs-trigger`.replace(/\binput\b/, '');
  if (!/\bselect\b/.test(trigger.className)) trigger.classList.add('select');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const valueId = `${trigger.id}-v`;
  trigger.setAttribute('aria-labelledby', labelId ? `${labelId} ${valueId}` : valueId);
  trigger.innerHTML = `<span class="cs-face"><span class="cs-sizer" aria-hidden="true"></span><span class="cs-value" id="${valueId}"></span></span><span class="cs-chevron">${CHEVRON}</span>`;
  if (select.style.width) trigger.style.width = select.style.width;
  wrap.append(trigger, select);
  select.hidden = true;
  select.tabIndex = -1;
  const valueEl = trigger.querySelector('.cs-value');
  const sizer = trigger.querySelector('.cs-sizer');

  const options = () => Array.from(select.options);
  const sync = () => {
    const opt = select.selectedOptions[0];
    valueEl.textContent = opt ? opt.textContent : '';
    trigger.disabled = select.disabled;
    trigger.classList.toggle('placeholder', !opt);
  };
  const buildSizer = () => {
    sizer.innerHTML = '';
    for (const o of options()) {
      const s = document.createElement('span');
      s.textContent = o.textContent;
      sizer.appendChild(s);
    }
  };
  watchValue(select, sync);
  new MutationObserver(() => {
    buildSizer();
    sync();
  }).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] });
  buildSizer();
  sync();

  // Label click focuses our button (the native select is hidden).
  if (select.labels) for (const l of select.labels) l.addEventListener('click', (e) => { e.preventDefault(); trigger.focus(); });

  let panel = null;
  let active = -1;
  let untrack = null;
  let typed = '';
  let typedAt = 0;

  const setActive = (i) => {
    const items = panel ? Array.from(panel.querySelectorAll('[role=option]')) : [];
    if (!items.length) return;
    active = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((el, n) => el.classList.toggle('active', n === active));
    panel.setAttribute('aria-activedescendant', items[active].id);
    revealInList(panel, items[active]);
  };

  const choose = (i) => {
    const opt = options()[i];
    if (!opt || opt.disabled) return;
    const changed = select.selectedIndex !== i;
    select.selectedIndex = i;
    sync();
    close(true);
    if (changed) fire(select, 'input', 'change');
  };

  const open = () => {
    if (panel || select.disabled) return;
    if (openPanel) openPanel.close(false);
    panel = document.createElement('div');
    panel.className = 'cs-panel';
    panel.dataset.kind = 'select';
    panel.setAttribute('role', 'listbox');
    panel.id = `${trigger.id}-list`;
    panel.tabIndex = -1;
    if (labelId) panel.setAttribute('aria-labelledby', labelId);
    options().forEach((o, i) => {
      const item = document.createElement('div');
      item.setAttribute('role', 'option');
      item.id = `${panel.id}-${i}`;
      item.className = 'cs-option';
      item.setAttribute('aria-selected', String(o.selected));
      if (o.disabled) item.setAttribute('aria-disabled', 'true');
      item.innerHTML = `<span class="cs-opt-text"></span><span class="cs-check">${CHECK}</span>`;
      item.firstChild.textContent = o.textContent;
      item.addEventListener('pointermove', () => active !== i && setActive(i));
      item.addEventListener('click', () => choose(i));
      panel.appendChild(item);
    });
    panel.addEventListener('keydown', onListKey);
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', panel.id);
    wrap.classList.add('open');
    showPanel(panel);
    placePanel(panel, trigger);
    untrack = trackPanel(panel, trigger, close);
    openPanel = { close };
    setActive(Math.max(0, select.selectedIndex));
    panel.focus({ preventScroll: true });
  };

  function close(refocus) {
    if (!panel) return;
    untrack && untrack();
    hidePanel(panel);
    panel = null;
    openPanel = null;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    wrap.classList.remove('open');
    if (refocus) trigger.focus({ preventScroll: true });
  }

  const typeahead = (key) => {
    const now = Date.now();
    typed = now - typedAt > 700 ? key : typed + key;
    typedAt = now;
    const list = options();
    const start = panel ? active + (typed.length === 1 ? 1 : 0) : select.selectedIndex + 1;
    for (let k = 0; k < list.length; k++) {
      const i = (start + k) % list.length;
      if (list[i].textContent.trim().toLowerCase().startsWith(typed.toLowerCase())) return i;
    }
    return -1;
  };

  function onListKey(e) {
    const n = options().length;
    if (e.key === 'ArrowDown') setActive(active + 1);
    else if (e.key === 'ArrowUp') setActive(active - 1);
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(n - 1);
    else if (e.key === 'PageDown') setActive(active + 5);
    else if (e.key === 'PageUp') setActive(active - 5);
    else if (e.key === 'Enter' || e.key === ' ') choose(active);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') {
      close(false);
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const i = typeahead(e.key);
      if (i >= 0) setActive(i);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  trigger.addEventListener('click', () => (panel ? close(true) : open()));
  trigger.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault();
      open();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = typeahead(e.key);
      if (i >= 0 && i !== select.selectedIndex) {
        select.selectedIndex = i;
        sync();
        fire(select, 'input', 'change');
      }
    }
  });
  select.addEventListener('change', sync);
}

// ---- Time picker (replaces <input type="time">) --------------------------------------

const pad = (n) => String(n).padStart(2, '0');
function parseTime(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || '');
  return m ? { h: Math.min(23, Number(m[1])), m: Math.min(59, Number(m[2])) } : { h: 9, m: 0 };
}

function enhanceTime(input) {
  const wrap = document.createElement('span');
  wrap.className = 'tp';
  input.before(wrap);
  const labelId = labelIdFor(input, wrap);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.id = nextId('tp');
  trigger.className = 'input tp-trigger';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  const valueId = `${trigger.id}-v`;
  trigger.setAttribute('aria-labelledby', labelId ? `${labelId} ${valueId}` : valueId);
  trigger.innerHTML = `<span class="tp-icon">${CLOCK}</span><span class="tp-value" id="${valueId}"></span><span class="cs-chevron">${CHEVRON}</span>`;
  wrap.append(trigger, input);
  input.hidden = true;
  input.tabIndex = -1;
  const valueEl = trigger.querySelector('.tp-value');
  const sync = () => {
    const t = parseTime(input.value);
    valueEl.textContent = input.value ? `${pad(t.h)}:${pad(t.m)}` : '--:--';
    trigger.disabled = input.disabled;
  };
  watchValue(input, sync);
  sync();
  if (input.labels) for (const l of input.labels) l.addEventListener('click', (e) => { e.preventDefault(); trigger.focus(); });

  let panel = null;
  let untrack = null;
  let pending = null;

  const apply = () => {
    const v = `${pad(pending.h)}:${pad(pending.m)}`;
    const changed = input.value !== v;
    input.value = v;
    close(true);
    if (changed) fire(input, 'input', 'change');
  };

  const column = (kind, values, current) => {
    const col = document.createElement('div');
    col.className = 'tp-col';
    col.setAttribute('role', 'listbox');
    col.setAttribute('aria-label', kind === 'h' ? 'Hours' : 'Minutes');
    col.tabIndex = 0;
    values.forEach((v) => {
      const b = document.createElement('div');
      b.className = 'tp-cell';
      b.setAttribute('role', 'option');
      b.id = nextId('tpc');
      b.dataset.v = String(v);
      b.textContent = pad(v);
      b.setAttribute('aria-selected', String(v === current));
      b.addEventListener('click', () => {
        pending[kind] = v;
        mark(col, v);
        if (kind === 'm') apply();
        else col.nextElementSibling && col.nextElementSibling.focus({ preventScroll: true });
      });
      col.appendChild(b);
    });
    col.addEventListener('keydown', (e) => {
      const idx = values.indexOf(pending[kind]);
      let next = idx;
      if (e.key === 'ArrowDown') next = idx + 1;
      else if (e.key === 'ArrowUp') next = idx - 1;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = values.length - 1;
      else if (e.key === 'Enter') {
        e.preventDefault();
        apply();
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
        return;
      } else return;
      e.preventDefault();
      next = (next + values.length) % values.length;
      pending[kind] = values[next];
      mark(col, values[next]);
    });
    return col;
  };

  const mark = (col, v) => {
    for (const c of col.children) {
      const on = Number(c.dataset.v) === v;
      c.setAttribute('aria-selected', String(on));
      if (on) {
        col.setAttribute('aria-activedescendant', c.id);
        revealInList(col, c);
      }
    }
    trigger.querySelector('.tp-value').textContent = `${pad(pending.h)}:${pad(pending.m)}`;
  };

  const open = () => {
    if (panel || input.disabled) return;
    if (openPanel) openPanel.close(false);
    pending = parseTime(input.value);
    const minutes = Array.from({ length: 12 }, (_, i) => i * 5);
    if (!minutes.includes(pending.m)) minutes.push(pending.m), minutes.sort((a, b) => a - b);
    panel = document.createElement('div');
    panel.className = 'cs-panel tp-panel';
    panel.dataset.kind = 'time';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Choose a time');
    const cols = document.createElement('div');
    cols.className = 'tp-cols';
    const hc = column('h', Array.from({ length: 24 }, (_, i) => i), pending.h);
    const mc = column('m', minutes, pending.m);
    const sep = document.createElement('div');
    sep.className = 'tp-sep';
    sep.textContent = ':';
    cols.append(hc, sep, mc);
    const foot = document.createElement('div');
    foot.className = 'tp-foot';
    foot.innerHTML = '<button type="button" class="btn btn-sm btn-ghost" data-act="cancel">Cancel</button><button type="button" class="btn btn-sm btn-primary" data-act="ok">Done</button>';
    foot.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'ok') apply();
      else close(true);
    });
    // Keep only the cancel→done order reachable; Tab cycles inside the panel.
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
      }
    });
    panel.append(cols, foot);
    trigger.setAttribute('aria-expanded', 'true');
    wrap.classList.add('open');
    showPanel(panel);
    placePanel(panel, trigger, false);
    untrack = trackPanel(panel, trigger, close);
    openPanel = { close };
    mark(hc, pending.h);
    mark(mc, pending.m);
    hc.focus({ preventScroll: true });
  };

  function close(refocus) {
    if (!panel) return;
    untrack && untrack();
    hidePanel(panel);
    panel = null;
    openPanel = null;
    trigger.setAttribute('aria-expanded', 'false');
    wrap.classList.remove('open');
    sync();
    if (refocus) trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener('click', () => (panel ? close(true) : open()));
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
    }
  });
}

// ---- Number stepper (wraps <input type="number">) ------------------------------------

function enhanceNumber(input) {
  const wrap = document.createElement('span');
  wrap.className = 'stepper';
  if (input.style.width) {
    wrap.style.width = input.style.width;
    input.style.width = '';
  }
  input.before(wrap);
  const dec = document.createElement('button');
  const inc = document.createElement('button');
  dec.type = inc.type = 'button';
  dec.className = 'stepper-btn';
  inc.className = 'stepper-btn';
  dec.tabIndex = inc.tabIndex = -1; // the input keeps keyboard focus; ArrowUp/Down step it
  dec.setAttribute('aria-label', 'Decrease');
  inc.setAttribute('aria-label', 'Increase');
  dec.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  inc.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12 M6 12h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  wrap.append(dec, input, inc);
  const step = (dir) => {
    const min = input.min === '' ? -Infinity : Number(input.min);
    const max = input.max === '' ? Infinity : Number(input.max);
    const cur = input.value === '' ? (dir > 0 ? (Number.isFinite(min) ? min - 1 : 0) : Number.isFinite(min) ? min + 1 : 0) : Number(input.value);
    const next = Math.max(min, Math.min(max, cur + dir));
    input.value = String(next);
    fire(input, 'input', 'change');
    wrap.classList.remove('bump');
    void wrap.offsetWidth;
    wrap.classList.add('bump');
  };
  // Hold to repeat.
  for (const [btn, dir] of [[dec, -1], [inc, 1]]) {
    let timer = null;
    const stop = () => clearTimeout(timer);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      input.focus({ preventScroll: true });
      step(dir);
      const repeat = (delay) => {
        timer = setTimeout(() => {
          step(dir);
          repeat(Math.max(40, delay * 0.8));
        }, delay);
      };
      repeat(380);
    });
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('pointercancel', stop);
  }
}

// ---- Search field (wraps <input type="search">) --------------------------------------

function enhanceSearch(input) {
  const wrap = document.createElement('span');
  wrap.className = 'search-field';
  input.before(wrap);
  const ic = document.createElement('span');
  ic.className = 'search-icon';
  ic.innerHTML = SEARCH;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'search-clear';
  clear.setAttribute('aria-label', 'Clear search');
  clear.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10 M17 7L7 17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  wrap.append(ic, input, clear);
  const sync = () => wrap.classList.toggle('has-value', !!input.value);
  input.addEventListener('input', sync);
  watchValue(input, sync);
  clear.addEventListener('click', () => {
    input.value = '';
    fire(input, 'input', 'change');
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      clear.click();
    }
  });
  sync();
}

// ---- Tooltip (replaces native title bubbles) -----------------------------------------

let tipEl = null;
let tipFor = null;
let tipTimer = null;

function showTip(target) {
  const text = target.dataset.tip;
  if (!text) return;
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'tip-bubble';
    tipEl.setAttribute('role', 'tooltip');
    tipEl.id = 'stg-tooltip';
    document.body.appendChild(tipEl);
  }
  tipFor = target;
  tipEl.textContent = text;
  tipEl.classList.remove('show', 'below');
  const r = target.getBoundingClientRect();
  const k = pageScale();
  tipEl.style.left = '0px';
  tipEl.style.top = '0px';
  const w = tipEl.offsetWidth * k;
  const h = tipEl.offsetHeight * k;
  let top = r.top - h - 8 * k;
  if (top < 4) {
    top = r.bottom + 8 * k;
    tipEl.classList.add('below');
  }
  top = Math.min(top, window.innerHeight - h - 4);
  const left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 6));
  tipEl.style.left = `${left / k}px`;
  tipEl.style.top = `${top / k}px`;
  requestAnimationFrame(() => tipEl && tipEl.classList.add('show'));
}

function hideTip() {
  clearTimeout(tipTimer);
  tipFor = null;
  if (tipEl) tipEl.classList.remove('show');
}

function tipTarget(node) {
  const el = node && node.closest ? node.closest('[title], [data-tip]') : null;
  if (!el || el.closest('.cs-panel')) return null;
  const title = el.getAttribute('title');
  if (title) {
    // Move the (already translated) title into our own tooltip; keep a name for screen readers.
    el.dataset.tip = title;
    el.removeAttribute('title');
    if (!el.getAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', title);
  }
  return el.dataset.tip ? el : null;
}

function initTooltips() {
  document.addEventListener('pointerover', (e) => {
    const el = tipTarget(e.target);
    if (!el || el === tipFor) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(el), 350);
  });
  document.addEventListener('pointerout', (e) => {
    if (tipFor && !tipFor.contains(e.relatedTarget)) hideTip();
    else if (!tipFor) clearTimeout(tipTimer);
  });
  document.addEventListener('focusin', (e) => {
    const el = tipTarget(e.target);
    if (el && el.matches(':focus-visible')) showTip(el);
  });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && hideTip());
  window.addEventListener('scroll', hideTip, true);
}

// ---- Radio groups: arrow keys move between options -----------------------------------

function initRadioGroups() {
  document.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const radio = e.target.closest && e.target.closest('[role=radio]');
    const group = radio && radio.closest('[role=radiogroup]');
    if (!group) return;
    const items = Array.from(group.querySelectorAll('[role=radio]'));
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = items[(items.indexOf(radio) + dir + items.length) % items.length];
    e.preventDefault();
    next.focus();
    next.click();
  });
}

// ---- Auto-enhancement ----------------------------------------------------------------

const SELECTOR = 'select:not([data-native]), input[type=time]:not([data-native]), input[type=number]:not([data-native]), input[type=search]:not([data-native])';

function enhanceOne(el) {
  if (el.dataset.enhanced) return;
  el.dataset.enhanced = '1';
  if (el.tagName === 'SELECT') enhanceSelect(el);
  else if (el.type === 'time') enhanceTime(el);
  else if (el.type === 'number') enhanceNumber(el);
  else if (el.type === 'search') enhanceSearch(el);
}

export function enhance(root = document) {
  if (root.matches && root.matches(SELECTOR)) enhanceOne(root);
  if (root.querySelectorAll) root.querySelectorAll(SELECTOR).forEach(enhanceOne);
}

let started = false;
export function initComponents() {
  if (started || !document.body) return;
  started = true;
  enhance(document.body);
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) enhance(n);
  }).observe(document.body, { childList: true, subtree: true });
  // form.reset() changes values without the setter: re-sync our controls afterwards.
  document.addEventListener('reset', (e) => {
    setTimeout(() => {
      for (const el of e.target.querySelectorAll('[data-enhanced]')) el.dispatchEvent(new Event('change', { bubbles: false }));
    });
  }, true);
  initTooltips();
  initRadioGroups();
}

// First-run setup: three short steps after installing. Everything can be skipped and
// changed later in Settings. Nothing is saved until "Finish".

import { send, toast, icon, escapeHtml, tr, hydrateIcons } from './ui.js';
import { CATEGORIES, CATEGORY_IDS } from '../rules/site-blocks.js';

const WHO = [
  { id: 'me', icon: 'user', title: 'Just me', text: 'Keep my tabs tidy and stop pop-up tabs.' },
  { id: 'child', icon: 'shield', title: 'A child', text: 'Block adult sites and lock the settings with a PIN.' },
  { id: 'work', icon: 'target', title: 'Work or study', text: 'Fewer distractions while I work.' },
];
const LIMITS = [3, 5, 10, 15, 20, 0];
const PRESET = {
  me: { tabLimit: 5, categories: [] },
  child: { tabLimit: 5, categories: ['adult'] },
  work: { tabLimit: 10, categories: [] },
};

/** Show the setup dialog. Resolves when it is closed (finished or skipped). */
export function runWizard(state) {
  return new Promise((resolve) => {
    const choice = { who: 'me', tabLimit: state.settings.tabLimit, limitAction: state.settings.limitAction, categories: [...state.settings.blockCategories], pin: false };
    let step = 0;
    const dlg = document.createElement('dialog');
    dlg.className = 'confirm wizard';
    dlg.setAttribute('aria-labelledby', 'wiz-title');
    document.body.appendChild(dlg);

    const close = () => {
      dlg.close();
      dlg.remove();
      history.replaceState(null, '', 'dashboard.html');
      resolve();
    };

    function stepHtml() {
      if (step === 0) {
        return `<h3 id="wiz-title">Welcome! Who uses this computer?</h3>
          <p class="muted">Three quick questions to set up TabShield. You can change everything later in Settings.</p>
          <div class="wiz-options cols-3" role="radiogroup" aria-label="Who uses this computer">${WHO.map(
            (w) => `<button type="button" class="wiz-opt" role="radio" aria-checked="${choice.who === w.id}" data-who="${w.id}">${icon(w.icon)}<b>${escapeHtml(tr(w.title))}</b><span>${escapeHtml(tr(w.text))}</span></button>`,
          ).join('')}</div>`;
      }
      if (step === 1) {
        return `<h3 id="wiz-title">How many tabs at most?</h3>
          <p class="muted">Counts tabs in all windows. Tabs you already have are never closed.</p>
          <div class="chips wiz-chips" role="group" aria-label="Tab limit">${LIMITS.map(
            (n) => `<button type="button" class="chip" data-wlimit="${n}" aria-pressed="${choice.tabLimit === n}">${n === 0 ? escapeHtml(tr('Unlimited')) : n}</button>`,
          ).join('')}</div>
          <div class="wiz-label">When the limit is full</div>
          <div class="wiz-options cols-2" role="radiogroup" aria-label="When the limit is full">
            <button type="button" class="wiz-opt" role="radio" aria-checked="${choice.limitAction === 'block'}" data-action="block"><b>${escapeHtml(tr('Close the new tab'))}</b><span>${escapeHtml(tr('Best against sites that open tabs by themselves.'))}</span></button>
            <button type="button" class="wiz-opt" role="radio" aria-checked="${choice.limitAction === 'oldest'}" data-action="oldest"><b>${escapeHtml(tr('Close my oldest tab instead'))}</b><span>${escapeHtml(tr('Keep the new tab; the tab you used least goes to "Saved for later".'))}</span></button>
          </div>`;
      }
      return `<h3 id="wiz-title">Block any kinds of sites?</h3>
        <p class="muted">Optional. Blocked sites show a short explanation page instead.</p>
        <div class="wiz-options cols-3" role="group" aria-label="Categories to block">${CATEGORY_IDS.map(
          (id) => `<button type="button" class="wiz-opt" aria-pressed="${choice.categories.includes(id)}" data-wcat="${id}"><b>${escapeHtml(tr(CATEGORIES[id].label))}</b><span data-no-i18n>${escapeHtml(CATEGORIES[id].sites.slice(0, 3).join(', '))}…</span></button>`,
        ).join('')}</div>
        ${choice.who === 'child' ? `<label class="check" style="margin-top:16px"><input type="checkbox" id="wiz-pin" ${choice.pin ? 'checked' : ''}> ${escapeHtml(tr('Set a PIN next, so only you can change these settings'))}</label>` : ''}`;
    }

    function render() {
      dlg.innerHTML = `<div class="wiz-steps" aria-hidden="true">${[0, 1, 2].map((i) => `<span class="${i <= step ? 'done' : ''}"></span>`).join('')}</div>
        <div class="small muted">${escapeHtml(tr('Step {0} of {1}', step + 1, 3))}</div>
        <div class="wiz-step">${stepHtml()}</div>
        <div class="actions">
          <button type="button" class="btn btn-ghost" data-wiz="skip">${escapeHtml(tr(step === 0 ? 'Skip, keep the defaults' : 'Back'))}</button>
          <button type="button" class="btn btn-primary" data-wiz="next">${escapeHtml(tr(step === 2 ? 'Finish' : 'Next'))}</button>
        </div>`;
      hydrateIcons(dlg);
      const first = dlg.querySelector('[aria-checked="true"], [aria-pressed="true"], .wiz-opt, .chip');
      if (first) first.focus();
    }

    async function finish() {
      try {
        await send('setSettings', { tabLimit: choice.tabLimit, limitAction: choice.limitAction, blockCategories: choice.categories });
        toast('All set. TabShield is protecting your browser.');
      } catch (err) {
        toast(err.message, true);
      }
      const pin = choice.who === 'child' && choice.pin;
      close();
      if (pin) location.href = 'settings.html#lock';
    }

    dlg.addEventListener('click', (e) => {
      const who = e.target.closest('[data-who]');
      const lim = e.target.closest('[data-wlimit]');
      const act = e.target.closest('[data-action]');
      const cat = e.target.closest('[data-wcat]');
      const nav = e.target.closest('[data-wiz]');
      if (who) {
        choice.who = who.dataset.who;
        const p = PRESET[choice.who];
        choice.tabLimit = p.tabLimit;
        choice.categories = [...p.categories];
        choice.pin = choice.who === 'child';
        render();
      } else if (lim) {
        choice.tabLimit = Number(lim.dataset.wlimit);
        render();
      } else if (act) {
        choice.limitAction = act.dataset.action;
        render();
      } else if (cat) {
        const id = cat.dataset.wcat;
        choice.categories = choice.categories.includes(id) ? choice.categories.filter((x) => x !== id) : [...choice.categories, id];
        render();
      } else if (nav) {
        if (nav.dataset.wiz === 'next') {
          if (step === 2) return finish();
          step++;
          render();
        } else if (step === 0) close();
        else {
          step--;
          render();
        }
      }
    });
    dlg.addEventListener('change', (e) => {
      if (e.target.id === 'wiz-pin') choice.pin = e.target.checked;
    });
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close();
    });
    render();
    dlg.showModal();
  });
}

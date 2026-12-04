// Progressive enhancements. The site works without JavaScript; this adds
// confirm dialogs, mobile nav, booking slot picking, demo login fill, and live chat.
document.addEventListener('DOMContentLoaded', () => {
  // Confirmation for destructive actions
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-confirm]');
    if (el && el.tagName !== 'SELECT' && !confirm(el.dataset.confirm)) e.preventDefault();
  });
  document.querySelectorAll('select[data-autosubmit]').forEach(sel => {
    const original = sel.value;
    sel.addEventListener('change', () => {
      if (!sel.dataset.confirm || confirm(sel.dataset.confirm)) sel.form.submit();
      else sel.value = original;
    });
  });

  // Mobile navigation
  const toggle = document.querySelector('[data-nav-toggle]');
  if (toggle) toggle.addEventListener('click', () => {
    const nav = document.getElementById('main-nav');
    const open = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', open);
  });

  // Close account menu when clicking elsewhere
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.user-menu[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });

  // Demo account quick-fill on login page
  document.querySelectorAll('[data-demo]').forEach(btn => btn.addEventListener('click', () => {
    const form = document.querySelector('form[action="/login"]');
    form.email.value = btn.dataset.demo;
    form.password.value = 'Demo1234';
    form.password.focus();
  }));

  // Register: hide education level for mentors
  const roleRadios = document.querySelectorAll('input[name="role"]');
  const menteeOnly = document.querySelector('[data-mentee-only]');
  if (roleRadios.length && menteeOnly) {
    const sync = () => { menteeOnly.hidden = document.querySelector('input[name="role"]:checked').value === 'mentor'; };
    roleRadios.forEach(r => r.addEventListener('change', sync)); sync();
  }

  // Booking: clicking an open slot fills the form
  document.querySelectorAll('.slot').forEach(btn => btn.addEventListener('click', () => {
    const form = document.getElementById('book-form');
    form.date.value = btn.dataset.date;
    form.time.value = btn.dataset.time;
    document.querySelectorAll('.slot.selected').forEach(s => s.classList.remove('selected'));
    btn.classList.add('selected');
    form.topic.focus();
  }));

  // Live session chat (polls every 3 seconds; falls back to normal form posts without JS)
  const chat = document.querySelector('[data-chat]');
  if (chat) {
    const log = chat.querySelector('.chat-log');
    const form = chat.querySelector('.chat-form');
    const warn = chat.querySelector('.chat-warning');
    const id = chat.dataset.chat;
    const me = Number(chat.dataset.me);
    const csrf = form ? form._csrf.value : '';
    const lastId = () => { const b = log.querySelectorAll('[data-id]'); return b.length ? Number(b[b.length - 1].dataset.id) : 0; };
    const fmt = (s) => { const [h, m] = s.slice(11, 16).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
    const add = (m) => {
      if (log.querySelector(`[data-id="${m.id}"]`)) return;
      const empty = log.querySelector('.chat-empty'); if (empty) empty.remove();
      const div = document.createElement('div');
      div.className = 'bubble ' + (m.sender_id === me ? 'me' : 'them');
      div.dataset.id = m.id;
      const who = document.createElement('span'); who.className = 'who'; who.textContent = `${m.sender_name} · ${fmt(m.created_at)}`;
      div.append(who, document.createTextNode(m.body));
      log.append(div);
      log.scrollTop = log.scrollHeight;
    };
    const poll = async () => {
      try {
        const r = await fetch(`/sessions/${id}/messages.json?after=${lastId()}`, { headers: { accept: 'application/json' } });
        if (r.ok) (await r.json()).messages.forEach(add);
      } catch (_) { /* offline: try again next tick */ }
    };
    log.scrollTop = log.scrollHeight;
    setInterval(poll, 3000);
    if (form) form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = form.body.value.trim();
      if (!body) return;
      form.body.value = '';
      const r = await fetch(form.action, { method: 'POST', headers: { 'Content-Type': 'application/json', accept: 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ body }) });
      const data = await r.json().catch(() => ({}));
      warn.hidden = !data.warning; warn.textContent = data.warning || '';
      poll();
    });
  }

  // ---------- Redesign enhancements ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* storage blocked */ } },
  };
  const csrfToken = (document.querySelector('input[name="_csrf"]') || {}).value || '';

  // Dismissible announcement bar and coach marks (remembered per browser)
  document.querySelectorAll('[data-dismiss-key]').forEach(el => {
    if (store.get('dismiss:' + el.dataset.dismissKey)) { el.remove(); return; }
    el.querySelectorAll('[data-dismiss]').forEach(btn => btn.addEventListener('click', () => {
      store.set('dismiss:' + el.dataset.dismissKey, '1');
      el.remove();
    }));
  });

  // Modals
  let lastFocus = null;
  const openModal = (m) => { lastFocus = document.activeElement; m.hidden = false; document.body.style.overflow = 'hidden'; const f = m.querySelector('a, button, input'); if (f) f.focus(); };
  const closeModal = (m) => { m.hidden = true; document.body.style.overflow = ''; if (lastFocus) lastFocus.focus(); };
  document.querySelectorAll('[data-open-modal]').forEach(btn => btn.addEventListener('click', (e) => {
    const m = document.getElementById(btn.dataset.openModal);
    if (m) { e.preventDefault(); openModal(m); }
  }));
  document.querySelectorAll('.modal').forEach(m => {
    m.querySelectorAll('[data-close-modal], .modal-close').forEach(c => c.addEventListener('click', () => closeModal(m)));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('.modal:not([hidden])').forEach(closeModal);
    document.querySelectorAll('details.browse[open], details.user-menu[open]').forEach(d => d.removeAttribute('open'));
  });
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.browse[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });

  // Field marquee pause/play
  const mq = document.querySelector('[data-marquee-toggle]');
  if (mq) mq.addEventListener('click', () => {
    const strip = mq.closest('.field-strip');
    const paused = strip.classList.toggle('paused');
    mq.textContent = paused ? '▶' : '❚❚';
    mq.setAttribute('aria-label', paused ? 'Play scrolling' : 'Pause scrolling');
  });

  // Show/hide password
  document.querySelectorAll('[data-eye]').forEach(btn => btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.eye);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-pressed', show);
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  }));

  // Live password rules
  document.querySelectorAll('[data-pw-check]').forEach(input => {
    const box = document.getElementById(input.dataset.pwCheck);
    const rules = { len: v => v.length >= 8, letter: v => /[A-Za-z]/.test(v), num: v => /[0-9]/.test(v) };
    const check = () => box.querySelectorAll('[data-rule]').forEach(li => li.classList.toggle('ok', rules[li.dataset.rule](input.value)));
    input.addEventListener('input', check); check();
  });

  // Onboarding: pick at least N fields, add skill chips
  const pick = document.querySelector('[data-pick-form]');
  if (pick) {
    const min = Number(pick.dataset.min || 3);
    const submit = pick.querySelector('[data-pick-submit]');
    const sync = () => {
      const n = pick.querySelectorAll('input[name="fields"]:checked').length;
      submit.disabled = n < min;
      submit.textContent = n < min ? `Pick ${min - n} More to Continue` : 'Continue';
    };
    pick.addEventListener('change', sync); sync();
    const list = pick.querySelector('[data-chip-list]');
    const input = pick.querySelector('[data-chip-input]');
    const addChip = (val) => {
      val = val.trim().toLowerCase().slice(0, 40);
      if (!val || [...list.querySelectorAll('input')].some(i => i.value === val) || list.children.length >= 10) return;
      const chip = document.createElement('span'); chip.className = 'ob-chip';
      const hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.name = 'skills'; hidden.value = val;
      const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.setAttribute('aria-label', 'Remove ' + val);
      x.addEventListener('click', () => chip.remove());
      chip.append(document.createTextNode(val), hidden, x);
      list.append(chip);
    };
    if (input) {
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addChip(input.value); input.value = ''; } });
      input.addEventListener('change', () => { if (input.value) { addChip(input.value); input.value = ''; } });
    }
  }

  // Onboarding match: brief "matching" loader
  const loader = document.querySelector('[data-match-loader]');
  const results = document.querySelector('[data-match-results]');
  if (loader && results && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    loader.hidden = false; results.hidden = true;
    setTimeout(() => { loader.hidden = true; results.hidden = false; }, 1500);
  }

  // Tabs (dashboard chip tabs, session tabs)
  document.querySelectorAll('[data-tabs]').forEach(root => {
    const tabs = [...root.querySelectorAll('[data-tab]')];
    const title = root.querySelector('[data-tab-title]');
    const select = (tab) => {
      tabs.forEach(t => {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on);
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      });
      if (title && tab.dataset.title) title.textContent = tab.dataset.title;
      if (tab.dataset.name) history.replaceState(null, '', '#tab-' + tab.dataset.name);
    };
    tabs.forEach(t => t.addEventListener('click', () => select(t)));
    root._selectTab = (name) => { const t = tabs.find(x => x.dataset.name === name); if (t) select(t); };
    const hash = location.hash.replace('#tab-', '');
    if (hash && tabs.some(t => t.dataset.name === hash)) root._selectTab(hash);
    else if (location.hash === '#review' || location.hash === '#reviews') root._selectTab('reviews');
  });
  document.querySelectorAll('[data-tab-jump]').forEach(a => a.addEventListener('click', (e) => {
    const root = document.querySelector('[data-tabs]');
    if (!root || !root._selectTab) return;
    e.preventDefault();
    root._selectTab(a.dataset.tabJump);
    root.scrollIntoView({ behavior: 'smooth' });
  }));

  // Bookmark (save mentor) without a page reload
  document.querySelectorAll('[data-bookmark]').forEach(btn => {
    const form = btn.closest('form');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await fetch(form.action, { method: 'POST', headers: { accept: 'application/json', 'x-csrf-token': csrfToken || form._csrf.value } });
        if (!r.ok) throw new Error('save failed');
        const { saved } = await r.json();
        document.querySelectorAll(`form[action="${form.getAttribute('action')}"] [data-bookmark]`).forEach(b => {
          b.classList.toggle('is-saved', saved);
          b.setAttribute('aria-pressed', saved);
          b.setAttribute('aria-label', saved ? 'Remove from saved mentors' : 'Save mentor');
          const label = b.querySelector('span'); if (label) label.textContent = saved ? 'Saved' : 'Save';
          b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
        });
      } catch (_) { form.submit(); }
    });
  });

  // Share (copy link)
  document.querySelectorAll('[data-share]').forEach(btn => btn.addEventListener('click', async () => {
    const original = btn.innerHTML;
    try { await navigator.clipboard.writeText(location.href.split('#')[0]); btn.textContent = '✓ Link copied'; }
    catch (_) { btn.textContent = 'Copy the address bar link'; }
    setTimeout(() => { btn.innerHTML = original; }, 2000);
  }));

  // Sidebar: collapse (desktop, remembered) and slide-out (mobile)
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    const collapseBtn = document.querySelector('[data-sidebar-collapse]');
    const setCollapsed = (on) => {
      document.body.classList.toggle('sb-collapsed', on);
      if (collapseBtn) { collapseBtn.setAttribute('aria-pressed', on); collapseBtn.setAttribute('aria-label', on ? 'Expand sidebar' : 'Collapse sidebar'); }
    };
    setCollapsed(store.get('sidebar-collapsed') === '1');
    if (collapseBtn) collapseBtn.addEventListener('click', () => {
      const on = !document.body.classList.contains('sb-collapsed');
      setCollapsed(on); store.set('sidebar-collapsed', on ? '1' : '0');
    });
    const openBtn = document.querySelector('[data-sidebar-open]');
    const backdrop = document.querySelector('[data-sidebar-close]');
    const setOpen = (on) => { sidebar.classList.toggle('open', on); backdrop.hidden = !on; if (openBtn) openBtn.setAttribute('aria-expanded', on); };
    if (openBtn) openBtn.addEventListener('click', () => setOpen(true));
    if (backdrop) backdrop.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
    document.addEventListener('click', (e) => {
      document.querySelectorAll('details.user-menu.up[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); });
    });
  }

  // Back button: go back in history when we came from this site
  document.querySelectorAll('[data-back]').forEach(a => a.addEventListener('click', (e) => {
    if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) { e.preventDefault(); history.back(); }
  }));

  // Featured-mentor carousel: arrows, dots, gentle autoplay (paused on hover/focus or reduced motion)
  document.querySelectorAll('[data-carousel]').forEach(root => {
    const track = root.querySelector('[data-carousel-track]');
    const slides = [...track.children];
    const dots = [...root.querySelectorAll('[data-carousel-dot]')];
    if (slides.length < 2) return;
    const current = () => Math.round(track.scrollLeft / track.clientWidth);
    const go = (i) => track.scrollTo({ left: ((i + slides.length) % slides.length) * track.clientWidth });
    root.querySelector('[data-carousel-prev]').addEventListener('click', () => go(current() - 1));
    root.querySelector('[data-carousel-next]').addEventListener('click', () => go(current() + 1));
    dots.forEach(d => d.addEventListener('click', () => go(Number(d.dataset.carouselDot))));
    track.addEventListener('scroll', () => { const c = current(); dots.forEach((d, i) => d.setAttribute('aria-current', i === c)); }, { passive: true });
    let paused = false;
    root.addEventListener('mouseenter', () => { paused = true; }); root.addEventListener('mouseleave', () => { paused = false; });
    root.addEventListener('focusin', () => { paused = true; }); root.addEventListener('focusout', () => { paused = false; });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(() => { if (!paused && !document.hidden) go(current() + 1); }, 6000);
  });

  // Booking summary
  const sumOut = document.querySelector('[data-sum-out]');
  if (sumOut) {
    const f = document.getElementById('book-form');
    const update = () => {
      const d = f.date.value, t = f.time.value;
      if (!d || !t) { sumOut.textContent = 'Pick a time'; return; }
      const dt = new Date(`${d}T${t}`);
      sumOut.textContent = `${dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${f.duration.value} min`;
    };
    f.querySelectorAll('[data-sum]').forEach(i => i.addEventListener('input', update));
    f.querySelectorAll('.slot').forEach(s => s.addEventListener('click', update));
    update();
  }
});

// Em — the MentorshipMatch mascot. Eyes follow the cursor, blink, look around
// when idle, and the dock opens a chat with the AI guide.
(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Eyes ----------
  const allEms = () => [...document.querySelectorAll('svg.em')];
  function lookAt(x, y) {
    allEms().forEach(svg => {
      const box = svg.getBoundingClientRect();
      if (!box.width) return;
      const scale = box.width / 120;
      svg.querySelectorAll('.em-eye').forEach(eye => {
        const cx = box.left + Number(eye.dataset.cx) * scale;
        const cy = box.top + Number(eye.dataset.cy) * scale;
        const dx = x - cx, dy = y - cy;
        const d = Math.hypot(dx, dy) || 1;
        const r = Math.min(6, d / 30);
        eye.querySelector('.em-pupil').setAttribute('transform', `translate(${(dx / d) * r} ${(dy / d) * r})`);
      });
    });
  }
  function lookDir(dx, dy) {
    allEms().forEach(svg => svg.querySelectorAll('.em-pupil').forEach(p => p.setAttribute('transform', `translate(${dx} ${dy})`)));
  }
  let raf = 0, idleTimer = 0, lastMove = Date.now();
  window.addEventListener('pointermove', (e) => {
    lastMove = Date.now();
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; lookAt(e.clientX, e.clientY); });
  }, { passive: true });

  function blink() {
    allEms().forEach(svg => { svg.classList.add('blink'); setTimeout(() => svg.classList.remove('blink'), 170); });
    setTimeout(blink, 2200 + Math.random() * 4200);
  }
  if (!reduce) {
    setTimeout(blink, 1800);
    // Idle: glance around on its own.
    idleTimer = setInterval(() => {
      if (Date.now() - lastMove < 3500) return;
      const looks = [[-5, -2], [5, -2], [0, 4], [-4, 3], [4, 3], [0, 0]];
      const [dx, dy] = looks[Math.floor(Math.random() * looks.length)];
      lookDir(dx, dy);
    }, 1700);
  }

  // ---------- Chat dock ----------
  const dock = document.querySelector('[data-em]');
  if (!dock) return;
  const panel = dock.querySelector('.em-panel');
  const log = dock.querySelector('[data-em-log]');
  const form = dock.querySelector('[data-em-form]');
  const input = form.querySelector('input');
  const launch = dock.querySelector('.em-launch');
  const bubble = dock.querySelector('[data-em-bubble]');
  const csrf = dock.dataset.csrf;
  let busy = false;

  function setOpen(open) {
    panel.hidden = !open;
    dock.classList.toggle('open', open);
    launch.setAttribute('aria-expanded', String(open));
    if (bubble) bubble.hidden = true;
    if (open) { setTimeout(() => input.focus(), 50); dock.classList.add('hop'); setTimeout(() => dock.classList.remove('hop'), 500); }
    else launch.focus();
  }
  dock.querySelectorAll('[data-em-toggle]').forEach(b => b.addEventListener('click', () => setOpen(panel.hidden)));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });
  document.querySelectorAll('[data-em-open]').forEach(b => b.addEventListener('click', (e) => {
    e.preventDefault();
    setOpen(true);
    if (b.dataset.emOpen) send(b.dataset.emOpen);
  }));

  // Friendly nudge once per browser session.
  try {
    if (bubble && !sessionStorage.getItem('em-greeted')) {
      setTimeout(() => { if (panel.hidden) bubble.hidden = false; }, 2500);
      setTimeout(() => { bubble.hidden = true; }, 11000);
      sessionStorage.setItem('em-greeted', '1');
    }
  } catch (e) { /* storage blocked */ }

  // Render text safely; "--- draft ---" blocks become copyable cards.
  function renderReply(el, text) {
    const parts = text.split(/^-{3}\s*draft\s*-{3}\s*$|^-{3}\s*end\s*-{3}\s*$/im);
    parts.forEach((part, i) => {
      const t = part.replace(/^\n+|\n+$/g, '');
      if (!t) return;
      if (i % 2 === 1) {
        const card = document.createElement('div');
        card.className = 'em-draft';
        const pre = document.createElement('p');
        pre.textContent = t;
        const copy = document.createElement('button');
        copy.type = 'button'; copy.className = 'em-copy'; copy.textContent = 'Copy draft';
        copy.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(t); copy.textContent = 'Copied ✓'; }
          catch (e) { copy.textContent = 'Select and copy'; }
          setTimeout(() => { copy.textContent = 'Copy draft'; }, 1800);
        });
        card.append(pre, copy);
        el.append(card);
      } else {
        const p = document.createElement('p');
        p.textContent = t;
        el.append(p);
      }
    });
  }

  function addMsg(who, text, actions, source) {
    const m = document.createElement('div');
    m.className = 'em-msg ' + who;
    if (who === 'bot') renderReply(m, text); else m.textContent = text;
    if (actions && actions.length) {
      const row = document.createElement('div');
      row.className = 'em-actions';
      actions.forEach(a => {
        if (typeof a.href !== 'string' || !a.href.startsWith('/')) return;
        const link = document.createElement('a');
        link.href = a.href; link.textContent = a.label + ' →';
        row.append(link);
      });
      m.append(row);
    }
    if (source === 'ai') {
      const tag = document.createElement('span');
      tag.className = 'em-src'; tag.textContent = 'AI';
      m.append(tag);
    }
    log.append(m);
    log.scrollTop = log.scrollHeight;
    return m;
  }

  async function send(text) {
    text = (text || '').trim();
    if (!text || busy) return;
    busy = true;
    addMsg('me', text);
    input.value = '';
    const typing = document.createElement('div');
    typing.className = 'em-msg bot typing';
    typing.innerHTML = '<span></span><span></span><span></span>';
    typing.setAttribute('aria-label', 'Em is thinking');
    log.append(typing);
    log.scrollTop = log.scrollHeight;
    dock.classList.add('thinking');
    try {
      const res = await fetch('/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
      typing.remove();
      if (!data) addMsg('bot', 'Your page session expired. Refresh the page and ask me again.');
      else addMsg('bot', data.reply, data.actions, data.source);
    } catch (e) {
      typing.remove();
      addMsg('bot', 'I could not reach the server. Check your connection and try again.');
    } finally {
      busy = false;
      dock.classList.remove('thinking');
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
  dock.querySelectorAll('[data-em-prompt]').forEach(b => b.addEventListener('click', () => send(b.dataset.emPrompt)));
  dock.querySelector('[data-em-reset]').addEventListener('click', async () => {
    [...log.children].slice(1).forEach(c => c.remove());
    try { await fetch('/assistant/reset', { method: 'POST', headers: { 'x-csrf-token': csrf } }); } catch (e) { /* ignore */ }
    input.focus();
  });
})();

// Home page mini-widgets (Brilliant-style interactive hero).
(() => {
  const m = document.querySelector('[data-matcher]');
  if (m) {
    const face = m.querySelector('[data-m-face]'), name = m.querySelector('[data-m-name]');
    const title = m.querySelector('[data-m-title]'), score = m.querySelector('[data-m-score]');
    m.querySelectorAll('.b-chips button').forEach(b => b.addEventListener('click', () => {
      m.querySelectorAll('.b-chips button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      face.textContent = b.dataset.initials; face.style.background = b.dataset.color;
      name.textContent = b.dataset.name; title.textContent = b.dataset.title;
      m.classList.remove('pop'); void m.offsetWidth; m.classList.add('pop');
      let n = 60; const target = Number(b.dataset.score);
      const tick = () => { n = Math.min(target, n + 4); score.textContent = n; if (n < target) requestAnimationFrame(tick); };
      tick();
    }));
  }
  const s = document.querySelector('[data-slots]');
  if (s) s.querySelectorAll('button').forEach(b => b.addEventListener('click', () => s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b))));
})();

// Inner-page widgets: quick filter, countdown, level ring, resume checklist, profile strength.
(() => {
  const qf = document.querySelector('[data-quickfilter]');
  if (qf) {
    const cards = [...document.querySelectorAll('.mcard[data-industry]')];
    const count = qf.querySelector('[data-qf-count]');
    const show = (field) => {
      let n = 0;
      cards.forEach(c => { const on = !field || c.dataset.industry === field; c.hidden = !on; if (on) n++; });
      count.textContent = `· ${n} shown`;
    };
    qf.querySelectorAll('[data-qf]').forEach(b => b.addEventListener('click', () => {
      qf.querySelectorAll('[data-qf]').forEach(x => x.classList.toggle('on', x === b));
      show(b.dataset.qf);
    }));
    show('');
  }

  const cd = document.querySelector('[data-countdown]');
  if (cd) {
    const at = new Date(cd.dataset.countdown).getTime();
    const set = (k, v) => { const el = cd.querySelector(`[data-cd="${k}"]`); if (el) el.textContent = v; };
    const tick = () => {
      let s = Math.max(0, Math.floor((at - Date.now()) / 1000));
      set('d', Math.floor(s / 86400)); s %= 86400;
      set('h', Math.floor(s / 3600)); s %= 3600;
      set('m', Math.floor(s / 60)); set('s', s % 60);
    };
    tick(); setInterval(tick, 1000);
  }

  document.querySelectorAll('[data-ring]').forEach(r => {
    const target = Number(r.dataset.ring); let p = 0;
    const step = () => { p = Math.min(target, p + 2); r.style.setProperty('--p', p); if (p < target) requestAnimationFrame(step); };
    setTimeout(step, 200);
  });

  const rc = document.querySelector('[data-resume-check]');
  const ri = document.querySelector('[data-resume-input]');
  if (rc && ri) {
    const rules = {
      length: t => t.trim().length >= 100,
      verbs: t => /\b(led|built|created|organized|managed|designed|developed|launched|taught|founded|improved|won)\b/i.test(t),
      numbers: t => /\d/.test(t.replace(/\b(19|20)\d{2}\b/g, '')),
      private: t => t.trim().length > 0 && !/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(t) && !/\b\d{2,5}\s+\w+\s+(st|street|ave|avenue|rd|road|dr|drive|ln|lane)\b/i.test(t),
    };
    const run = () => rc.querySelectorAll('li').forEach(li => li.classList.toggle('ok', rules[li.dataset.rule](ri.value)));
    ri.addEventListener('input', run); run();
  }

  const st = document.querySelector('[data-strength]');
  if (st) {
    const form = st.parentElement.querySelector('form');
    const names = ['headline', 'bio', 'interests', 'career_goals', 'job_title', 'school', 'location'];
    const fields = names.map(n => form && form.querySelector(`[name="${n}"]`)).filter(Boolean);
    const bar = st.querySelector('i'), label = st.querySelector('[data-strength-label]');
    const run = () => {
      const filled = fields.filter(f => f.value.trim().length > (f.tagName === 'TEXTAREA' ? 30 : 2)).length;
      const pct = Math.round(filled / fields.length * 100);
      bar.style.width = pct + '%';
      label.textContent = `Profile strength: ${pct < 40 ? 'Getting started' : pct < 80 ? 'Looking good' : 'All-star'} (${pct}%)`;
    };
    fields.forEach(f => f.addEventListener('input', run)); run();
  }
})();

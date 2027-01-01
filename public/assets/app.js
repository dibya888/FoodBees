window.FoodBees = (() => {
  const I = () => window.FoodBeesI18n;

  const DHAKA_AREAS = [
    'Bashundhara R/A',
    'Banani',
    'Gulshan',
    'Uttara',
    'Dhanmondi',
    'Mirpur',
    'Mohammadpur',
    'Badda',
    'Baridhara',
    'Khilkhet / Nikunja',
    'Motijheel',
    'Old Dhaka',
    'Farmgate / Tejgaon',
    'Other (Dhaka)',
  ];

  let cachedNavState = { activePath: '/', me: null };

  function t(key, fallback) {
    return I() ? I().t(key, fallback) : (fallback || key);
  }

  function lang() {
    return I() ? I().getLang() : 'en';
  }

  function num(val) {
    return I() ? I().formatNumber(val) : String(val);
  }

  function digits(val) {
    return I() ? I().toDigits(val) : String(val);
  }

  function areaLabel(a) {
    return I() ? I().areaLabel(a) : a;
  }

  function catLabel(c) {
    return I() ? I().categoryLabel(c) : c;
  }

  function statusLabel(s) {
    return I() ? I().statusLabel(s) : s;
  }

  function roleLabel(r) {
    return I() ? I().roleLabel(r) : r;
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = 'success') {
    let stack = document.querySelector('.toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.className = 'toast-stack';
      document.body.appendChild(stack);
    }
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'error' : ''}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3500);
  }

  async function api(url, options = {}) {
    const opts = { credentials: 'same-origin', ...options };
    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
      opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      let msg = data.error || `Request failed (${res.status})`;
      if (lang() === 'bn' && /read-only showcase mode/i.test(msg)) {
        msg = 'রিড-অনলি প্রদর্শনী মোড চালু আছে। ডেটাবেসে কোনো পরিবর্তন, নতুন তথ্য যুক্ত করা বা স্ট্যাটাস পরিবর্তন বন্ধ রয়েছে।';
      }
      throw new Error(msg);
    }
    return data;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    let str = d.toLocaleString(lang() === 'bn' ? 'bn-BD' : undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    if (lang() === 'bn') {
      str = str.replace(/\bAM\b/gi, 'পূর্বাহ্ণ').replace(/\bPM\b/gi, 'অপরাহ্ণ');
    }
    return digits(str);
  }

  function timeUntil(iso) {
    if (!iso) return '';
    const diffMs = new Date(iso).getTime() - Date.now();
    const hours = Math.round(diffMs / 3600000);
    if (lang() === 'bn') {
      if (diffMs <= 0) return 'সময়সীমা অতিক্রান্ত';
      if (hours < 1) return '১ ঘণ্টার কম বাকি';
      if (hours < 24) return `${digits(hours)} ঘণ্টা বাকি`;
      return `${digits(Math.round(hours / 24))} দিন বাকি`;
    }
    if (diffMs <= 0) return 'Window elapsed';
    if (hours < 1) return '< 1h remaining';
    if (hours < 24) return `${hours}h remaining`;
    return `${Math.round(hours / 24)}d remaining`;
  }

  function renderProgressRail(status) {
    if (status === 'cancelled') {
      return `<div style="margin:12px 0;"><span class="status-pill status-cancelled">${esc(statusLabel('cancelled'))}</span></div>`;
    }
    const order = ['pending', 'claimed', 'picked_up', 'conserved', 'distributed'];
    const idx = order.indexOf(status);
    const steps = I() ? I().progressSteps() : [];
    return `
      <div class="progress-rail">
        ${steps.map((s, i) => {
          const cls = i < idx ? 'done' : i === idx ? 'current' : '';
          return `<div class="rail-node ${cls}"><span class="rail-dot"></span><span>${esc(s.label)}</span></div>`;
        }).join('')}
      </div>
    `;
  }

  function populateAreaSelect(selectEl, includeAll = false, selectedValue = '') {
    if (!selectEl) return;
    const prev = selectedValue || selectEl.value;
    const opts = [];
    if (includeAll) opts.push(`<option value="all">${esc(t('common.all_areas'))}</option>`);
    for (const a of DHAKA_AREAS) {
      const sel = a === prev ? 'selected' : '';
      opts.push(`<option value="${esc(a)}" ${sel}>${esc(areaLabel(a))}</option>`);
    }
    selectEl.innerHTML = opts.join('');
  }

  function renderNavbarMarkup() {
    const host = document.getElementById('site-nav');
    if (!host) return;
    const { activePath, me } = cachedNavState;
    const curLang = lang();

    const links = [
      { href: '/', key: 'nav.overview' },
      { href: '/how-it-works', key: 'nav.how' },
      { href: '/goals', key: 'nav.goals' },
      { href: '/team', key: 'nav.team' },
      { href: '/#contact', key: 'nav.contact' },
    ];

    let authHtml = `
      <a href="/login" class="btn btn-ghost-light btn-sm">${esc(t('nav.signin'))}</a>
      <a href="/register" class="btn btn-honey btn-sm">${esc(t('nav.join'))}</a>
    `;

    if (me && me.authenticated) {
      const dashHref = me.role === 'admin' ? '/admin' : me.role === 'donor' ? '/donor' : '/volunteer';
      const dashKey = me.role === 'admin' ? 'nav.admin' : me.role === 'donor' ? 'nav.donor' : 'nav.volunteer';
      authHtml = `
        <a href="${dashHref}" class="btn btn-honey btn-sm">${esc(t(dashKey))}</a>
        <button type="button" class="btn btn-ghost-light btn-sm" id="navLogoutBtn">${esc(t('nav.logout'))}</button>
      `;
    }

    const showcaseHtml =
      me && me.read_only
        ? `
      <div id="showcaseStrip" class="showcase-strip">
        <div class="container showcase-strip-inner">
          <span>${esc(t('showcase.msg'))}</span>
          <a href="/login">${esc(t('showcase.link'))}</a>
        </div>
      </div>`
        : '';

    host.innerHTML = `
      <header class="masthead">
        <div class="container masthead-inner">
          <a href="/" class="brand" aria-label="FoodBees Home">
            <img src="/image/logo.png" alt="FoodBees">
          </a>
          <button class="nav-toggle" id="navToggle" aria-label="Toggle Navigation">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>
          <div class="nav-wrap" id="navWrap">
            <nav class="nav-links">
              ${links
                .map(
                  (l) =>
                    `<a href="${l.href}" class="${activePath === l.href ? 'active' : ''}">${esc(t(l.key))}</a>`
                )
                .join('')}
            </nav>
            <div class="nav-actions">
              <label class="lang-dropdown" aria-label="Language Switch">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="2" y1="12" x2="22" y2="12"/>
                  <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                </svg>
                <select class="lang-select" id="navLangSelect" aria-label="Select Language">
                  <option value="en" ${curLang === 'en' ? 'selected' : ''}>En</option>
                  <option value="bn" ${curLang === 'bn' ? 'selected' : ''}>Ben</option>
                </select>
              </label>
              <div style="display:flex;align-items:center;gap:8px;" id="navAuthActions">
                ${authHtml}
              </div>
            </div>
          </div>
        </div>
      </header>
      ${showcaseHtml}
    `;

    const toggle = document.getElementById('navToggle');
    const wrap = document.getElementById('navWrap');
    toggle.addEventListener('click', () => wrap.classList.toggle('open'));

    const langSel = document.getElementById('navLangSelect');
    if (langSel) {
      langSel.addEventListener('change', (e) => {
        if (I()) I().setLang(e.target.value);
      });
    }

    const logoutBtn = document.getElementById('navLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        await api('/api/auth/logout', { method: 'POST' });
        window.location.href = '/';
      });
    }
  }

  async function initNavbar(activePath) {
    cachedNavState.activePath = activePath;
    renderNavbarMarkup();
    if (I()) I().applyDomTranslations();

    try {
      const me = await api('/api/auth/me');
      cachedNavState.me = me;
      window.__fbReadOnly = Boolean(me.read_only);
      renderNavbarMarkup();
      return me;
    } catch {
      return { authenticated: false };
    }
  }

  function initFooter() {
    const host = document.getElementById('site-footer');
    if (!host) return;
    host.innerHTML = `
      <footer class="site-footer">
        <div class="container">
          <div class="footer-grid">
            <div>
              <img src="/image/logo.png" alt="FoodBees" style="height:40px;margin-bottom:14px;">
              <p style="font-size:0.89rem;max-width:340px;margin:0;">${esc(t('footer.desc'))}</p>
            </div>
            <div>
              <h4>${esc(t('footer.nav'))}</h4>
              <a href="/how-it-works">${esc(t('nav.how'))}</a>
              <a href="/goals">${esc(t('footer.goals_link'))}</a>
              <a href="/team">${esc(t('footer.team_link'))}</a>
              <a href="/register?role=donor">${esc(t('footer.reg_donor'))}</a>
              <a href="/register?role=volunteer">${esc(t('footer.reg_vol'))}</a>
              <a href="/login">${esc(t('footer.portal_login'))}</a>
            </div>
            <div>
              <h4>${esc(t('footer.ops'))}</h4>
              <p style="font-size:0.88rem;margin:0 0 8px;">${esc(t('footer.addr'))}</p>
              <a href="mailto:info@foodbees.org">info@foodbees.org</a>
              <a href="tel:+8801755555555">${digits('+88 01755-555555')}</a>
              <a href="https://www.facebook.com/foodbees.info" target="_blank" rel="noopener">${esc(t('footer.fb'))}</a>
            </div>
          </div>
          <div class="footer-meta">
            <span>${esc(t('footer.meta_left'))}</span>
            <span>${esc(t('footer.meta_right'))}</span>
          </div>
        </div>
      </footer>
    `;
  }

  window.addEventListener('fb:langchange', () => {
    renderNavbarMarkup();
    initFooter();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
    }
  });

  async function openTimelineModal(donationId) {
    let backdrop = document.getElementById('fbTimelineModal');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'fbTimelineModal';
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `
        <div class="modal-dialog">
          <div class="modal-head">
            <h3 id="fbTimelineTitle">${esc(t('common.timeline'))}</h3>
            <button class="modal-close" type="button" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body" id="fbTimelineBody">${esc(t('common.loading_timeline'))}</div>
        </div>
      `;
      backdrop.querySelector('.modal-close').onclick = () => backdrop.classList.remove('open');
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
      document.body.appendChild(backdrop);
    }

    backdrop.classList.add('open');
    const body = document.getElementById('fbTimelineBody');
    body.innerHTML = `<p style="color:var(--ink-3);">${esc(t('common.loading_timeline'))}</p>`;

    try {
      const data = await api(`/api/donations/${donationId}/events`);
      document.getElementById('fbTimelineTitle').textContent = data.donation.title;
      body.innerHTML = `
        ${renderProgressRail(data.donation.status)}
        <ul class="timeline">
          ${data.events
            .map(
              (ev) => `
            <li>
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span class="status-pill status-${esc(ev.status)}">${esc(statusLabel(ev.status))}</span>
                <span class="mono" style="font-size:0.76rem;color:var(--ink-3);">${formatDate(ev.created_at)}</span>
              </div>
              <div style="font-size:0.82rem;color:var(--ink-2);margin-top:6px;">
                <strong>${esc(ev.actor_name)}</strong> &middot; ${esc(roleLabel(ev.actor_role))}
              </div>
              ${ev.note ? `<p style="margin:4px 0 0;font-size:0.89rem;color:var(--ink);">${esc(ev.note)}</p>` : ''}
            </li>
          `
            )
            .join('')}
        </ul>
      `;
    } catch (err) {
      body.innerHTML = `<p style="color:var(--rust);">${esc(err.message)}</p>`;
    }
  }

  return {
    DHAKA_AREAS,
    t,
    lang,
    num,
    digits,
    areaLabel,
    catLabel,
    statusLabel,
    roleLabel,
    esc,
    showToast,
    api,
    formatDate,
    timeUntil,
    renderProgressRail,
    populateAreaSelect,
    initNavbar,
    initFooter,
    openTimelineModal,
  };
})();

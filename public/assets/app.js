window.FoodBees = (() => {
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

  const CATEGORY_LABELS = {
    cooked_food: 'Cooked Food',
    dry_food: 'Dry Groceries',
    clothes: 'Clothes & Blankets',
    other: 'Other Essentials',
  };

  const STATUS_LABELS = {
    pending: 'Open',
    claimed: 'Claimed',
    picked_up: 'Picked Up',
    conserved: 'Conserved',
    distributed: 'Distributed',
    cancelled: 'Cancelled',
  };

  const STATUS_STEPS = [
    { key: 'pending', label: '01 Posted' },
    { key: 'claimed', label: '02 Claimed' },
    { key: 'picked_up', label: '03 Collected' },
    { key: 'conserved', label: '04 Conserved' },
    { key: 'distributed', label: '05 Distributed' },
  ];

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
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function timeUntil(iso) {
    if (!iso) return '';
    const diffMs = new Date(iso).getTime() - Date.now();
    const hours = Math.round(diffMs / 3600000);
    if (diffMs <= 0) return 'Window elapsed';
    if (hours < 1) return '< 1h remaining';
    if (hours < 24) return `${hours}h remaining`;
    return `${Math.round(hours / 24)}d remaining`;
  }

  function renderProgressRail(status) {
    if (status === 'cancelled') {
      return '<div style="margin:12px 0;"><span class="status-pill status-cancelled">Cancelled</span></div>';
    }
    const order = ['pending', 'claimed', 'picked_up', 'conserved', 'distributed'];
    const idx = order.indexOf(status);
    return `
      <div class="progress-rail">
        ${STATUS_STEPS.map((s, i) => {
          const cls = i < idx ? 'done' : i === idx ? 'current' : '';
          return `<div class="rail-node ${cls}"><span class="rail-dot"></span><span>${esc(s.label)}</span></div>`;
        }).join('')}
      </div>
    `;
  }

  function populateAreaSelect(selectEl, includeAll = false, selectedValue = '') {
    if (!selectEl) return;
    const opts = [];
    if (includeAll) opts.push('<option value="all">All Dhaka Areas</option>');
    for (const a of DHAKA_AREAS) {
      const sel = a === selectedValue ? 'selected' : '';
      opts.push(`<option value="${esc(a)}" ${sel}>${esc(a)}</option>`);
    }
    selectEl.innerHTML = opts.join('');
  }

  async function initNavbar(activePath) {
    const host = document.getElementById('site-nav');
    if (!host) return;

    const links = [
      { href: '/', label: 'Overview' },
      { href: '/how-it-works', label: 'How We Work' },
      { href: '/goals', label: 'Our Goals' },
      { href: '/team', label: 'Team' },
      { href: '/#contact', label: 'Contact' },
    ];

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
                    `<a href="${l.href}" class="${activePath === l.href ? 'active' : ''}">${l.label}</a>`
                )
                .join('')}
            </nav>
            <div class="nav-actions" id="navAuthActions">
              <a href="/login" class="btn btn-ghost-light btn-sm">Sign In</a>
              <a href="/register" class="btn btn-honey btn-sm">Join Network</a>
            </div>
          </div>
        </div>
      </header>
    `;

    const toggle = document.getElementById('navToggle');
    const wrap = document.getElementById('navWrap');
    toggle.addEventListener('click', () => wrap.classList.toggle('open'));

    try {
      const me = await api('/api/auth/me');
      window.__fbReadOnly = Boolean(me.read_only);
      if (me.read_only && !document.getElementById('showcaseStrip')) {
        const strip = document.createElement('div');
        strip.id = 'showcaseStrip';
        strip.className = 'showcase-strip';
        strip.innerHTML = `
          <div class="container showcase-strip-inner">
            <span>READ-ONLY SHOWCASE MODE &mdash; Database is locked; new entries &amp; status changes are disabled.</span>
            <a href="/login">Explore via Predefined Demo Accounts &rarr;</a>
          </div>
        `;
        host.appendChild(strip);
      }
      const authBox = document.getElementById('navAuthActions');
      if (me.authenticated) {
        const dashHref =
          me.role === 'admin' ? '/admin' : me.role === 'donor' ? '/donor' : '/volunteer';
        const dashLabel =
          me.role === 'admin'
            ? 'Admin Control'
            : me.role === 'donor'
              ? 'Donor Portal'
              : 'Volunteer Desk';
        authBox.innerHTML = `
          <a href="${dashHref}" class="btn btn-honey btn-sm">${dashLabel}</a>
          <button type="button" class="btn btn-ghost-light btn-sm" id="navLogoutBtn">Log Out</button>
        `;
        document.getElementById('navLogoutBtn').addEventListener('click', async () => {
          await api('/api/auth/logout', { method: 'POST' });
          window.location.href = '/';
        });
      }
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
              <img src="/image/logo.png" alt="FoodBees" style="height:36px;margin-bottom:14px;">
              <p style="font-size:0.89rem;max-width:340px;margin:0;">
                A Bangladesh-based non-profit web network bridging surplus food donors and NID-verified volunteers to curb waste and fight undernutrition.
              </p>
            </div>
            <div>
              <h4>Navigation</h4>
              <a href="/how-it-works">How We Work</a>
              <a href="/goals">Our Goals &amp; Research</a>
              <a href="/team">Team &amp; Supervision</a>
              <a href="/register?role=donor">Donor Registration</a>
              <a href="/register?role=volunteer">Volunteer Registration</a>
              <a href="/login">Portal Sign In</a>
            </div>
            <div>
              <h4>Dhaka Operations</h4>
              <p style="font-size:0.88rem;margin:0 0 8px;">Bashundhara Residential Area, Dhaka, Bangladesh</p>
              <a href="mailto:info@foodbees.org">info@foodbees.org</a>
              <a href="tel:+8801755555555">+88 01755-555555</a>
              <a href="https://www.facebook.com/foodbees.info" target="_blank" rel="noopener">Facebook Page</a>
            </div>
          </div>
          <div class="footer-meta">
            <span>FOODBEES &mdash; A WEB APPLICATION FOR DISTRIBUTING THE LEFTOVER FOOD TO UNDERPRIVILEGED PEOPLE OF DHAKA CITY</span>
            <span>COLLECTION &middot; CONSERVATION &middot; DISTRIBUTION</span>
          </div>
        </div>
      </footer>
    `;
  }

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
            <h3 id="fbTimelineTitle">Audit Timeline</h3>
            <button class="modal-close" type="button" aria-label="Close">&times;</button>
          </div>
          <div class="modal-body" id="fbTimelineBody">Loading...</div>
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
    body.innerHTML = '<p style="color:var(--ink-3);">Loading audit history...</p>';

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
                <span class="status-pill status-${esc(ev.status)}">${esc(STATUS_LABELS[ev.status] || ev.status)}</span>
                <span class="mono" style="font-size:0.76rem;color:var(--ink-3);">${formatDate(ev.created_at)}</span>
              </div>
              <div style="font-size:0.82rem;color:var(--ink-2);margin-top:6px;">
                <strong>${esc(ev.actor_name)}</strong> &middot; ${esc(ev.actor_role)}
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
    CATEGORY_LABELS,
    STATUS_LABELS,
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

// Shared header/footer content for static content pages. Home keeps its richer
// app.js bindings; this script keeps every other public page in sync with
// Admin -> Content & Theme -> Navbar / Footer / General.
(function(){
  const $ = s => document.querySelector(s);
  const T = (c, key, fallback) => {
    const v = c[key];
    if(v === undefined || v === null) return fallback;
    const s = String(v);
    return s.trim() === '' && fallback ? fallback : s;
  };
  const waLink = (num, msg) => 'https://wa.me/' + String(num || '').replace(/\D/g, '') + '?text=' + encodeURIComponent(msg || '');
  function setText(id, text){ const el = document.getElementById(id); if(el) el.textContent = text; }
  function setLink(scope, hrefs, label){
    if(!scope || !label) return;
    const list = Array.isArray(hrefs) ? hrefs : [hrefs];
    for(const href of list){
      const a = scope.querySelector('a[href="' + href + '"]');
      if(a){ a.textContent = label; return; }
    }
  }
  function bindDrawer(){
    const drawer = $('#drawer');
    const burger = $('#hamburger');
    const header = $('#header');
    if(header) window.addEventListener('scroll', () => header.classList.toggle('scrolled', window.scrollY > 16), { passive: true });
    if(!drawer) return;
    const setDrawer = open => {
      drawer.classList.toggle('open', open);
      burger?.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('drawer-open', open);
    };
    burger?.addEventListener('click', () => setDrawer(!drawer.classList.contains('open')));
    $('#drawer-close')?.addEventListener('click', () => setDrawer(false));
    drawer.addEventListener('click', e => { if(e.target === drawer) setDrawer(false); });
    document.addEventListener('keydown', e => { if(e.key === 'Escape') setDrawer(false); });
    drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setDrawer(false)));
  }
  function fillCurrency(rates, currencies){
    const els = [...document.querySelectorAll('#fx-select, #fx-select-drawer')];
    if(!els.length) return;
    const allowed = (currencies && currencies.length) ? currencies : ['USD'];
    let cur = 'USD';
    try{
      const q = new URLSearchParams(location.search).get('currency');
      const saved = localStorage.getItem('nx_currency');
      cur = String(q || saved || 'USD').toUpperCase();
    }catch{}
    if(!allowed.includes(cur)) cur = 'USD';
    els.forEach(el => {
      el.innerHTML = '';
      allowed.forEach(c => {
        const o = document.createElement('option');
        o.value = c; o.textContent = c;
        if(c === cur) o.selected = true;
        el.appendChild(o);
      });
      el.onchange = () => {
        const v = el.value;
        try{ localStorage.setItem('nx_currency', v); }catch{}
        els.forEach(x => x.value = v);
        document.dispatchEvent(new CustomEvent('nx:currency', { detail: { currency: v, rates } }));
      };
    });
  }
  async function run(){
    let c = {}, rates = null, currencies = ['USD'];
    try{
      const [cr, fr] = await Promise.all([
        fetch('/api/content', {cache:'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null),
        fetch('/api/fx/rates', {cache:'no-store'}).then(r => r.ok ? r.json() : null).catch(() => null),
      ]);
      if(cr) c = cr.content || {};
      if(fr && fr.rates){ rates = fr.rates; currencies = fr.currencies || ['USD']; }
    }catch{}
    const logo = $('.nx-site-logo') || $('.nx-logo');
    const textEl = document.getElementById('logo-text');
    if(logo && textEl){
      textEl.textContent = T(c, 'logo_text', T(c, 'site_name', 'NEXATECH'));
      const url = String(c.logo_url || '').trim();
      let img = logo.querySelector('.logo-img');
      if(url){
        if(!img){ img = document.createElement('img'); img.className = 'logo-img'; img.alt = T(c, 'site_name', 'Nexatech'); logo.insertBefore(img, textEl); }
        if(img.getAttribute('src') !== url) img.src = url;
      }
    }
    const nav = $('.nx-site-nav') || $('.nx-nav');
    if(nav){
      setLink(nav, ['/#portfolio', '#portfolio'], T(c, 'nav_link_portfolio', 'Work'));
      setLink(nav, '/pricing', T(c, 'nav_link_pricing', 'Pricing'));
      setLink(nav, '/themes', T(c, 'nav_link_themes', 'Themes'));
      setLink(nav, '/blog', T(c, 'nav_link_blog', 'Journal'));
      setLink(nav, '/why-nexatech', T(c, 'nav_link_about', 'About'));
    }
    const waNum = T(c, 'whatsapp_number', '447411200927');
    const waMsg = 'Hi Nexatech! Quick question about your store packages.';
    const wa = waLink(waNum, waMsg);
    ['nav-whatsapp', 'drawer-wa'].forEach(id => { const el = document.getElementById(id); if(el) el.href = wa; });
    setText('nav-book', T(c, 'nav_book_label', 'Start a Chat'));
    setText('drawer-book', T(c, 'nav_book_label', 'Start a Chat'));
    setText('nav-workspace', T(c, 'nav_workspace_label', 'Client Login'));
    setText('drawer-workspace', T(c, 'nav_workspace_label', 'Client Login'));
    const foot = $('.nx-foot-inner');
    if(foot){
      const copy = foot.querySelector('span');
      if(copy){
        const year = new Date().getFullYear();
        const base = T(c, 'footer_copyright', 'Nexatech Dropshipping Store. All rights reserved.');
        copy.textContent = '© ' + year + ' ' + base;
      }
      setLink(foot, '/privacy.html', T(c, 'privacy_link_label', 'Privacy'));
      setLink(foot, '/terms.html', T(c, 'terms_link_label', 'Terms'));
      setLink(foot, '/pricing', T(c, 'nav_link_pricing', 'Pricing'));
      setLink(foot, '/themes', T(c, 'nav_link_themes', 'Themes'));
      setLink(foot, '/faq', T(c, 'nav_link_faq', 'FAQ'));
      setLink(foot, '/blog', T(c, 'nav_link_blog', 'Journal'));
      setLink(foot, '/rss.xml', T(c, 'footer_rss_label', 'RSS'));
      if(!foot.querySelector('a[href="/services"]')){
        const services = document.createElement('a');
        services.href = '/services';
        services.textContent = 'Services';
        const anchor = foot.querySelector('a[href="/themes"]') || foot.querySelector('a[href="/pricing"]');
        if(anchor && anchor.parentNode) anchor.parentNode.insertBefore(services, anchor.nextSibling);
        else (foot.querySelector('span:last-child') || foot).appendChild(services);
      }
      if(!foot.querySelector('a[href="/tools"]')){
        const tools = document.createElement('a');
        tools.href = '/tools';
        tools.textContent = 'Free Tools';
        const anchor = foot.querySelector('a[href="/services"]') || foot.querySelector('a[href="/themes"]');
        if(anchor && anchor.parentNode) anchor.parentNode.insertBefore(tools, anchor.nextSibling);
        else (foot.querySelector('span:last-child') || foot).appendChild(tools);
      }
      if(!foot.querySelector('a[href="/blog/countries"]')){
        const rss = foot.querySelector('a[href="/rss.xml"]');
        if(rss && rss.parentNode){
          const country = document.createElement('a');
          country.href = '/blog/countries';
          country.textContent = 'Country guides';
          rss.parentNode.insertBefore(country, rss);
          rss.parentNode.insertBefore(document.createTextNode(' · '), rss);
        }
      }
      if(!foot.querySelector('a[href="/nexatech-message"]')){
        const appLink = document.createElement('a');
        appLink.href = '/nexatech-message';
        appLink.textContent = 'Windows App';
        const rss = foot.querySelector('a[href="/rss.xml"]');
        if(rss && rss.parentNode){
          rss.parentNode.insertBefore(appLink, rss);
          rss.parentNode.insertBefore(document.createTextNode(' · '), rss);
        } else {
          const target = foot.querySelector('span:last-child') || foot;
          target.appendChild(document.createTextNode(' · '));
          target.appendChild(appLink);
        }
      }
    }
    const favicon = String(c.favicon_url || '').trim();
    if(favicon){
      document.querySelectorAll('link[rel="icon"]').forEach(el => el.href = favicon);
      document.querySelectorAll('link[rel="apple-touch-icon"]').forEach(el => el.href = favicon);
    }
    const og = String(c.og_image || '').trim();
    if(og) document.querySelectorAll('meta[property="og:image"]').forEach(el => el.content = og);
    bindDrawer();
    fillCurrency(rates, currencies);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();

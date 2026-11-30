// ============================================================
// Nexatech 3D Frontend - business logic (APIs intact) + 3D engine
// Preserves ALL backend contracts: /api/content, /api/sections,
// /api/media, /api/team, /api/leads, /api/chat, /api/events
// 3D layer: Three.js hero + tilt + GSAP reveals + Lenis + cursor
// ============================================================
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let CONTENT={}, STATS={}, SCARCITY={}, SECTIONS=[];
let PORTFOLIO=[], MODAL_INDEX=0, MODAL_ITEMS=[];
function T(key, fb){ const v=CONTENT[key]; if(v===undefined||v===null) return fb; const s=String(v); return s.trim()===''&&typeof fb==='string'&&fb!=='' ? fb : s; }
// Storage can throw (blocked cookies, private-mode webviews, Brave shields).
// It must NEVER kill the whole script - otherwise every button (including the
// form's Continue) silently stops working on that device while the page looks
// fine. Fall back to an in-memory id.
let sessionId = '';
try{
  sessionId = localStorage.getItem('nexatech_sid') || '';
  if(!sessionId){
    sessionId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try{ localStorage.setItem('nexatech_sid', sessionId); }catch{}
  }
}catch{
  sessionId = 'mem-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function getUTM(){
  const p=new URLSearchParams(location.search);
  return {source:p.get('utm_source')||'',medium:p.get('utm_medium')||'',campaign:p.get('utm_campaign')||''};
}
function sanitize(t){const d=document.createElement('div');d.textContent=t;return d.innerHTML;}
function safeHttpUrl(url){try{const u=new URL(String(url||'').trim());return /^https?:$/.test(u.protocol)?u.href:'';}catch{return '';}}
function whatsappLink(num, msg){ const n=(num||'').replace(/\D/g,''); return `https://wa.me/${n}?text=${encodeURIComponent(msg||'')}`; }
// Accepts phone/WhatsApp numbers from ALL countries (E.164: max 15 digits):
// optional + / 00 prefix, spaces, dashes, dots, brackets, slashes.
function isValidPhone(v){
  const s = String(v || '').trim();
  if(!/^[+\d][\d\s\-()./]{5,30}$/.test(s)) return false;
  const d = s.replace(/\D/g, '').replace(/^00/, '');
  return d.length >= 7 && d.length <= 15;
}
function reducedMotion(){ return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('reduced'); }
// ---- Media helpers ----
function stripUrlParams(u){ return String(u||'').split('?')[0].split('#')[0]; }
function isVideoFile(u){ return /\.(mp4|webm|mov|m4v|ogg|ogv|avi|mkv|3gp)$/i.test(stripUrlParams(u).trim()); }
function youTubeId(u){
  try{
    const s=String(u||'').trim();
    let m=s.match(/(?:youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/i);
    if(m) return m[1];
  }catch{}
  return '';
}
function vimeoId(u){
  try{
    const m=String(u||'').match(/vimeo\.com\/(?:video\/)?(\d{5,})/i);
    if(m) return m[1];
  }catch{}
  return '';
}
function driveId(u){
  try{
    const m=String(u||'').match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/i);
    if(m) return m[1];
  }catch{}
  return '';
}
function mediaKind(u){
  if(!u) return 'image';
  if(youTubeId(u)) return 'youtube';
  if(vimeoId(u)) return 'vimeo';
  if(driveId(u)) return 'drive';
  if(isVideoFile(u)) return 'video';
  if(/video/i.test(String(u)) && /\.(mp4|webm|mov|m4v|ogg)/i.test(String(u))) return 'video';
  return 'image';
}
// ---- Fast video previews: still-picture poster captured from the first
// frame (canvas snapshot) + deferred video bytes until near viewport.
// Without this, video cards render as black boxes (poster="") and every
// video URL starts downloading on page load, slowing the whole section.
const POSTER_CACHE = new Map();
function capturePoster(url){
  if(!url) return Promise.resolve('');
  if(POSTER_CACHE.has(url)) return POSTER_CACHE.get(url);
  const p = new Promise((resolve)=>{
    try{
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      try{ v.crossOrigin = 'anonymous'; }catch{}
      const cleanup = ()=>{ try{ v.pause(); v.removeAttribute('src'); v.load(); }catch{} };
      const done = (dataUrl)=>{ cleanup(); resolve(dataUrl || ''); };
      const timer = setTimeout(()=>done(''), 8000);
      v.addEventListener('loadeddata', ()=>{
        try{
          const d = v.duration || 1;
          const t = Number.isFinite(d) && d > 0.6 ? Math.min(0.5, d / 4) : 0.1;
          try{ v.currentTime = t; }catch{ clearTimeout(timer); done(''); }
        }catch{ clearTimeout(timer); done(''); }
      }, { once:true });
      v.addEventListener('seeked', ()=>{
        clearTimeout(timer);
        try{
          const w = 320, h = Math.max(1, Math.round(w * (v.videoHeight || 9) / (v.videoWidth || 16)));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(v, 0, 0, w, h);
          done(c.toDataURL('image/jpeg', 0.7));
        }catch{ done(''); }
      }, { once:true });
      v.addEventListener('error', ()=>{ clearTimeout(timer); done(''); }, { once:true });
      v.src = url;
    }catch{ resolve(''); }
  });
  POSTER_CACHE.set(url, p);
  return p;
}
// Deferred video loader: card markup carries data-vsrc (no src), bytes only
// load when the card is ~300px from the viewport. Poster still-picture is
// captured at the same time so users see a preview + play badge instantly.
const LAZY_IO = ('IntersectionObserver' in window) ? new IntersectionObserver((entries)=>{
  entries.forEach(e=>{
    if(!e.isIntersecting) return;
    const el = e.target;
    try{ LAZY_IO.unobserve(el); }catch{}
    const src = el.dataset && el.dataset.vsrc;
    if(!src) return;
    if(!el.getAttribute('src')){ try{ el.src = src; el.preload = 'metadata'; }catch{} }
    capturePoster(src).then(p=>{ if(p && !el.poster) el.poster = p; });
  });
}, { rootMargin: '300px' }) : null;
function watchLazyVideo(scope){
  if(!scope) return;
  const vids = scope.querySelectorAll ? scope.querySelectorAll('video[data-vsrc]') : [];
  vids.forEach(v=>{
    if(!LAZY_IO){ // old browser fallback: load immediately
      try{ v.src = v.dataset.vsrc; v.preload = 'metadata'; }catch{}
      capturePoster(v.dataset.vsrc).then(p=>{ if(p) v.poster = p; });
    } else LAZY_IO.observe(v);
  });
}
function armVideo(v){
  // Ensure the video has its src before hover-play (mobile tap / desktop hover).
  try{
    if(v && v.dataset && v.dataset.vsrc && !v.getAttribute('src')){ v.src = v.dataset.vsrc; v.preload = 'metadata'; }
  }catch{}
}
function youTubeEmbed(u){ return 'https://www.youtube.com/embed/'+youTubeId(u)+'?rel=0'; }
function vimeoEmbed(u){ return 'https://player.vimeo.com/video/'+vimeoId(u); }
function driveEmbed(u){ return 'https://drive.google.com/file/d/'+driveId(u)+'/preview'; }
function track(event_type, element_id, metadata={}){
  const payload={event_type,element_id,session_id:sessionId,page_url:location.href,utm:getUTM(),metadata};
  try{
    if(navigator.sendBeacon){
      const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});
      if(navigator.sendBeacon('/api/events', blob)) return;
    }
  }catch{}
  fetch('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).catch(()=>{});
}

// ================= 3D CHROME: cursor / progress =================
function initCursor(){
  // Disabled: custom cursor ring ran a permanent rAF loop + transform on every
  // mousemove for little benefit. Native cursor is instant.
  try{ $('#cursor-dot')?.style.setProperty('display','none'); $('#cursor-ring')?.style.setProperty('display','none'); }catch{}
  return;
}
function initScrollProgress(){
  const fill=$('#scroll-progress-fill');
  if(!fill) return;
  let ticking=false;
  const onScroll=()=>{
    if(ticking) return;
    ticking=true;
    requestAnimationFrame(()=>{
      ticking=false;
      const h=document.documentElement;
      const max=h.scrollHeight-h.clientHeight;
      fill.style.width=(max>0? (h.scrollTop/max)*100 : 0)+'%';
    });
  };
  addEventListener('scroll', onScroll, {passive:true}); onScroll();
}
function initMagnetic(){
  // Disabled: magnetic buttons added motion on every mousemove. Native hover is faster.
  return;
}
// 3D tilt - disabled (cards no longer carry data-tilt; tilt caused repaint jank on scroll)
function initTilt(){
  return;
}
// Lenis smooth scroll - DISABLED by default for fast native scroll + less motion.
// Native scrolling is instant and cheaper. Keep function as no-op so init() stays safe.
function initSmoothScroll(){
  return;
}
function initGsapReveals(){
  // Lite reveals only: tiny fade-up, no 3D fly-through / scrub / blur.
  // Heavy version (z:-220, rotationX, blur 10px, departure scrub, inner parallax)
  // is what made sections feel spaced-out + janky - removed for speed.
  try{
    if(!window.gsap || !window.ScrollTrigger) return;
    window.gsap.registerPlugin(window.ScrollTrigger);
    if(reducedMotion()) return;
    $$('[data-reveal]').forEach(sec=>{
      window.gsap.fromTo(sec,
        {y:22, opacity:0},
        {y:0, opacity:1, duration:.55, ease:'power2.out',
         scrollTrigger:{trigger:sec, start:'top 92%', once:true},
         onComplete(){ try{ window.gsap.set(sec, {clearProps:'all'}); }catch{} }});
    });
    const pl=$('#progress-line');
    if(pl){ pl.style.transform='scaleX(1)'; pl.classList.add('on'); }
  }catch(e){ console.warn('gsap reveals off', e.message); }
}

// ================= THREE.JS HERO (lite, deferred, desktop-only) =================
// Was: 160-seg torus knot + 1400 particles + holos, loaded immediately on all
// devices. Now: skipped on mobile / save-data / reduced-motion, three.js only
// fetched after first paint via requestIdleCallback, geometry + particles cut ~70%.
async function initHeroWebGL(){
  const canvas=$('#hero-webgl');
  if(!canvas){ return; }
  try{
    if(reducedMotion()){ canvas.style.display='none'; return; }
    if(innerWidth<=768){ canvas.style.display='none'; return; }
    if(navigator.connection && (navigator.connection.saveData || /2g/.test(navigator.connection.effectiveType||''))){ canvas.style.display='none'; return; }
  }catch{}
  // Defer until browser is idle so content + portfolio paint first
  try{ await new Promise(res=>{ if('requestIdleCallback' in window) requestIdleCallback(res,{timeout:2500}); else setTimeout(res,1200); }); }catch{}
  if(document.hidden){ canvas.style.display='none'; return; }
  let THREE;
  try{ THREE=await import('three'); }
  catch(e){ console.warn('three.js unavailable, hero falls back to CSS/2D', e.message); canvas.style.display='none'; return; }
  try{
    const isMobile=false;
    const renderer=new THREE.WebGLRenderer({canvas, alpha:true, antialias:false, powerPreference:'low-power'});
    const DPR=Math.min(devicePixelRatio||1, 1);
    renderer.setPixelRatio(DPR);
    const scene=new THREE.Scene();
    scene.fog=new THREE.FogExp2(0x05070f, 0.055);
    const camera=new THREE.PerspectiveCamera(55, 1, .1, 100);
    camera.position.set(0, .4, 11);
    // Lights
    scene.add(new THREE.AmbientLight(0x8899ff, .7));
    const key=new THREE.DirectionalLight(0x00d1ff, 1.6); key.position.set(5,6,6); scene.add(key);
    const rim=new THREE.DirectionalLight(0x7c3aed, 1.4); rim.position.set(-6,-2,4); scene.add(rim);
    // Core group: torus knot (store "engine") + orbiting icosahedrons + particle field
    const group=new THREE.Group(); scene.add(group);
    const knot=new THREE.Mesh(
      new THREE.TorusKnotGeometry(2.1, .55, 48, 8),
      new THREE.MeshStandardMaterial({color:0x0e1a33, metalness:.85, roughness:.25, emissive:0x0a2540, emissiveIntensity:.6, wireframe:false})
    );
    group.add(knot);
    const wire=new THREE.Mesh(
      new THREE.TorusKnotGeometry(2.1, .55, 32, 6),
      new THREE.MeshBasicMaterial({color:0x00d1ff, wireframe:true, transparent:true, opacity:.22})
    );
    wire.scale.setScalar(1.002); group.add(wire);
    const satGeo=new THREE.IcosahedronGeometry(.5, 0);
    const sats=[];
    const satCols=[0x00d1ff,0x7c3aed,0x38bdf8,0x10b981];
    for(let i=0;i<4;i++){
      const m=new THREE.Mesh(satGeo, new THREE.MeshStandardMaterial({color:satCols[i%satCols.length], metalness:.7, roughness:.3, emissive:satCols[i%satCols.length], emissiveIntensity:.35}));
      const a=(i/4)*Math.PI*2;
      m.userData={a, r:3.6+Math.random()*1.4, s:.5+Math.random()*.9, y:(Math.random()-.5)*3};
      group.add(m); sats.push(m);
    }
    // Starfield particles (lite)
    const N=350;
    const pos=new Float32Array(N*3);
    for(let i=0;i<N;i++){ pos[i*3]=(Math.random()-.5)*30; pos[i*3+1]=(Math.random()-.5)*18; pos[i*3+2]=(Math.random()-.5)*20-2; }
    const pGeo=new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pos,3));
    const pts=new THREE.Points(pGeo, new THREE.PointsMaterial({color:0x7dd3fc,size:.045,transparent:true,opacity:.8}));
    scene.add(pts);
    // Tron-style 3D floor grid
    const grid=new THREE.GridHelper(46, 46, 0x00d1ff, 0x7c3aed);
    grid.position.y=-3.6;
    grid.material.transparent=true; grid.material.opacity=.22;
    scene.add(grid);
    // Floating holographic sale labels (canvas sprites orbiting the engine)
    function makeLabel(text, accent){
      const cv=document.createElement('canvas'); cv.width=512; cv.height=144;
      const g=cv.getContext('2d');
      g.fillStyle='rgba(6,12,26,.85)';
      if(g.roundRect){ g.beginPath(); g.roundRect(8,8,496,128,44); g.fill(); }
      else g.fillRect(8,8,496,128);
      g.strokeStyle=accent; g.lineWidth=6;
      if(g.roundRect){ g.beginPath(); g.roundRect(8,8,496,128,44); g.stroke(); }
      else g.strokeRect(8,8,496,128);
      g.fillStyle=accent; g.beginPath(); g.arc(52,72,16,0,Math.PI*2); g.fill();
      g.fillStyle='#fff'; g.font='700 46px Inter, sans-serif'; g.textBaseline='middle';
      g.fillText(text, 84, 76);
      const tex=new THREE.CanvasTexture(cv); tex.anisotropy=1; return tex;
    }
    const holos=[];
    [['$450 New Sale','#00d1ff'],['3.2% Conversion','#a78bfa']].forEach(([txt,col],i)=>{
      const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:makeLabel(txt,col), transparent:true, depthWrite:false}));
      sp.scale.set(3.2,.9,1);
      sp.userData={a:i*2.15, r:4.7+i*.55, y:.9-i*1.25, s:.5+i*.22};
      scene.add(sp); holos.push(sp);
    });
    group.position.x=isMobile?0:2.6;
    // Mouse parallax
    let tx=0, ty=0;
    addEventListener('pointermove', e=>{
      tx=(e.clientX/innerWidth-.5); ty=(e.clientY/innerHeight-.5);
    }, {passive:true});
    function resize(){
      const hero=$('#hero');
      const w=hero?.clientWidth||innerWidth, h=hero?.clientHeight||innerHeight*.8;
      renderer.setSize(w,h,false);
      camera.aspect=w/h; camera.updateProjectionMatrix();
    }
    resize(); addEventListener('resize', resize);
    // Render only while hero visible (perf best-practice)
    let visible=true, raf=0;
    new IntersectionObserver(es=>{ es.forEach(e=>{ visible=e.isIntersecting; if(visible) loop(); }); }, {threshold:.02}).observe($('#hero'));
    document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && visible) loop(); else cancelAnimationFrame(raf); });
    const clock=new THREE.Clock();
    let scrollY=0;
    addEventListener('scroll', ()=>{ scrollY=window.scrollY; }, {passive:true});
    function loop(){
      if(!visible || document.hidden) return;
      raf=requestAnimationFrame(loop);
      const t=clock.getElapsedTime();
      knot.rotation.x=t*.18; knot.rotation.y=t*.24;
      wire.rotation.x=t*.18; wire.rotation.y=t*.24;
      group.rotation.y+=((tx*.5 + scrollY*.0006)-group.rotation.y)*.04;
      group.rotation.x+=((ty*.35)-group.rotation.x)*.04;
      group.position.y=Math.sin(t*.6)*.25 - Math.min(scrollY*.002, 2.2);
      sats.forEach((m,i)=>{
        const u=m.userData; u.a+=.003*u.s;
        m.position.set(Math.cos(u.a)*u.r, u.y+Math.sin(t*u.s+i)*.5, Math.sin(u.a)*u.r*.6);
        m.rotation.x+=.01; m.rotation.y+=.012;
      });
      pts.rotation.y=t*.015;
      grid.position.z=(t*.15)%2;
      holos.forEach((sp,i)=>{
        const u=sp.userData; u.a+=.0024*u.s*3;
        sp.position.set(group.position.x+Math.cos(u.a)*u.r, u.y+Math.sin(t*.7+i*1.3)*.35, Math.sin(u.a)*u.r*.5);
      });
      camera.position.x+=(tx*1.2-camera.position.x)*.03;
      camera.position.y+=((.4-ty*.9)-camera.position.y)*.03;
      camera.position.z+=((11+Math.min(scrollY*.008,5.5))-camera.position.z)*.05;
      camera.lookAt(group.position.x*.6, 0, 0);
      renderer.render(scene,camera);
    }
    loop();
  }catch(e){ console.warn('hero webgl failed, CSS fallback active', e.message); canvas.style.display='none'; }
}
// Cheap ambient 2D drift fallback (used when WebGL/three is unavailable)
function initFixedBackground2D(){
  // Disabled with the ambient tunnel (canvas hidden in initAmbientWebGL).
  try{ $('#webgl-fixed')?.style.setProperty('display','none'); }catch{}
  return;
}

// 3D spotlight - disabled (glow ::before removed in CSS; this listener did
// getBoundingClientRect on every card per pointermove = scroll jank).
function initSpotlight(){
  return;
}

// ================= CINEMATIC CAMERA JOURNEY =================
// DISABLED by default: the fixed WebGL tunnel (rings, galaxy, nebulae, gates,
// warp streaks, per-frame scroll interpolation) was the #1 load + motion cost.
// Sections now use solid backgrounds, so the tunnel added nothing visible.
// Canvas + HUD are hidden instantly - no three.js download, instant first paint.
async function initAmbientWebGL(){
  const c=$('#webgl-fixed');
  try{ if(c) c.style.display='none'; }catch{}
  try{ $('#cam-hud')?.style.setProperty('display','none'); }catch{}
  try{ $('#cam-vignette')?.style.setProperty('display','none'); }catch{}
  try{ document.querySelector('.ambient-orbs')?.style.setProperty('display','none'); }catch{}
  return;
}

// ================= THEME / CONTENT =================
function applyTheme(c){
  const r=document.documentElement;
  const map={color_primary:'--primary',color_primary_light:'--primary-light',color_accent:'--accent',color_accent_2:'--accent-2',color_bg:'--bg',color_bg_alt:'--bg-alt',color_text:'--text',color_text_muted:'--text-muted',color_border:'--border',color_success:'--success'};
  for(const [k,css] of Object.entries(map)) if(c[k]) r.style.setProperty(css,c[k]);
  if(c.font_family) r.style.setProperty('--font',c.font_family);
  if(c.logo_text){ const el=document.getElementById('logo-text'); if(el) el.textContent=c.logo_text; }
  // Nexatech logo is the default; Admin-uploaded logos replace it.
  try{
    const logo = document.querySelector('.logo');
    const textEl = document.getElementById('logo-text');
    const lu = (c.logo_url||'').trim();
    if(logo && textEl){
      let img = logo.querySelector('.logo-img');
      if(!img){ img=document.createElement('img'); img.className='logo-img'; img.alt=''; img.width=32; img.height=32; logo.insertBefore(img, textEl); }
      const src = lu || '/icons/icon-512.png';
      if(img.getAttribute('src')!==src) img.src=src;
      const pos = (c.logo_position || c.brand_position || 'logo_first');
      if(pos === 'brand_first'){
        if(logo.firstElementChild !== textEl) logo.insertBefore(textEl, logo.firstElementChild);
      } else {
        if(logo.firstElementChild !== img) logo.insertBefore(img, textEl);
      }
    }
  }catch{}
  if(c.favicon_url && c.favicon_url.trim()){
    const fav=document.getElementById('favicon');
    const furl=String(c.favicon_url).trim();
    let v=0; for(const ch of furl) v=(v*31+ch.charCodeAt(0))>>>0;
    if(fav) fav.href=furl+(furl.includes('?')?'&':'?')+'v='+v.toString(36);
  }
  if(c.seo_title){ setText('seo-title', c.seo_title); document.title=c.seo_title; }
  const seoDesc=document.getElementById('seo-desc'); if(c.seo_description && seoDesc) seoDesc.content=c.seo_description;
  const ogImage=document.getElementById('og-image'); if(c.og_image && ogImage) ogImage.content=c.og_image;
  if(c.reduced_motion===true || c.reduced_motion==='true') document.body.classList.add('reduced');
  else document.body.classList.remove('reduced');
  const heroTitleEl=document.getElementById('hero-title');
  if(c.hero_title && heroTitleEl){
    const t=String(c.hero_title).trim();
    const legacy=/^(Your Profitable Dropshipping Store|Done-For-You Dropshipping Store Built)/i.test(t);
    if(!legacy) heroTitleEl.innerHTML = t.includes('<') ? t : sanitize(t);
  }
  const heroSubtitleEl=document.getElementById('hero-subtitle');
  if(c.hero_subtitle && heroSubtitleEl){
    const t=String(c.hero_subtitle).trim();
    if(!/^We handle product research/i.test(t)) heroSubtitleEl.textContent=t;
  }
  if(c.portfolio_title) $('#portfolio-title').textContent=c.portfolio_title;
  if(c.portfolio_subtitle) $('#portfolio-subtitle').textContent=c.portfolio_subtitle;
  if(c.sales_proof_title) $('#sales-proof-title').textContent=c.sales_proof_title;
  if(c.sales_proof_subtitle) $('#sales-proof-subtitle').textContent=c.sales_proof_subtitle;
  if(c.experts_title) $('#experts-title').textContent=c.experts_title;
  if(c.experts_subtitle) $('#experts-subtitle').textContent=c.experts_subtitle;
  if(c.how_it_works_title) $('#how-title').textContent=c.how_it_works_title;
  if(c.how_it_works_subtitle) $('#how-subtitle').textContent=c.how_it_works_subtitle;
  if(c.how_it_works_step1_title) $('#step1-title').textContent=c.how_it_works_step1_title;
  if(c.how_it_works_step1_desc) $('#step1-desc').textContent=c.how_it_works_step1_desc;
  if(c.how_it_works_step2_title) $('#step2-title').textContent=c.how_it_works_step2_title;
  if(c.how_it_works_step2_desc) $('#step2-desc').textContent=c.how_it_works_step2_desc;
  if(c.how_it_works_step3_title) $('#step3-title').textContent=c.how_it_works_step3_title;
  if(c.how_it_works_step3_desc) $('#step3-desc').textContent=c.how_it_works_step3_desc;
  if(c.how_it_works_step4_title) $('#step4-title').textContent=c.how_it_works_step4_title;
  if(c.how_it_works_step4_desc) $('#step4-desc').textContent=c.how_it_works_step4_desc;
  if(c.testimonials_title) $('#testimonials-title').textContent=c.testimonials_title;
  if(c.testimonials_subtitle) $('#testimonials-subtitle').textContent=c.testimonials_subtitle;
  if(c.faq_title) $('#faq-title').textContent=c.faq_title;
  if(c.faq_subtitle) $('#faq-subtitle').textContent=c.faq_subtitle;
  if(c.reviews_title) { const el=$('#reviews-title'); if(el) el.textContent=c.reviews_title; }
  if(c.reviews_subtitle) { const el=$('#reviews-subtitle'); if(el) el.textContent=c.reviews_subtitle; }
  if(c.certificates_title) { const el=$('#certificates-title'); if(el) el.textContent=c.certificates_title; }
  if(c.certificates_subtitle) { const el=$('#certificates-subtitle'); if(el) el.textContent=c.certificates_subtitle; }
  if(c.lead_form_title) $('#lead-form-title').textContent=c.lead_form_title;
  if(c.lead_form_subtitle) $('#lead-form-subtitle').textContent=c.lead_form_subtitle;
  if(c.cta_band_title) $('#cta-band-title').textContent=c.cta_band_title;
  if(c.cta_band_subtitle) $('#cta-band-subtitle').textContent=c.cta_band_subtitle;
  if(c.footer_email) $('#footer-email').textContent=c.footer_email;
  if(c.footer_phone){
    const phoneEl=$('#footer-phone');
    if(phoneEl){
      phoneEl.textContent=c.footer_phone;
      const tel=String(c.footer_phone).replace(/[^\d+]/g,'');
      if(tel) phoneEl.href='tel:'+tel;
    }
  }
  if(c.footer_address) $('#footer-address').textContent=c.footer_address;
  if(c.footer_copyright) $('#footer-copyright').textContent=c.footer_copyright + ` ${new Date().getFullYear()}`;
  else $('#footer-copyright').textContent=`© ${new Date().getFullYear()} Nexatech Dropshipping Store. All rights reserved.`;
  try{ applyMicroCopy(); }catch(e){ console.error('microcopy failed (theme still applied)', e); }
}
function setText(id, txt){ const el=document.getElementById(id); if(el) el.textContent=txt; }
function applyMicroCopy(){
  const heroImg=document.getElementById('hero-mock-img');
  const heroUrl=T('hero_image_url','').trim();
  if(heroImg && heroUrl) heroImg.src=heroUrl;
  setText('nav-link-portfolio', T('nav_link_portfolio','Work'));
  setText('nav-link-proof', T('nav_link_proof','Proof'));
  setText('nav-link-pricing', T('nav_link_pricing','Pricing'));
  setText('nav-link-offers', T('nav_link_offers','Offers'));
  setText('nav-link-messages', T('nav_link_messages','Messages'));
  setText('nav-link-themes', T('nav_link_themes','Themes'));
  setText('nav-link-faq', T('nav_link_faq','FAQ'));
  setText('nav-link-blog', T('nav_link_blog','Journal'));
  setText('drawer-link-portfolio', T('nav_link_portfolio','Work'));
  setText('drawer-link-proof', T('nav_link_proof','Proof'));
  setText('drawer-link-pricing', T('nav_link_pricing','Pricing'));
  setText('drawer-link-offers', T('nav_link_offers','Offers'));
  setText('drawer-link-messages', T('nav_link_messages','Messages'));
  setText('drawer-link-themes', T('nav_link_themes','Themes'));
  setText('drawer-link-faq', T('nav_link_faq','FAQ'));
  setText('drawer-link-blog', T('nav_link_blog','Journal'));
  setText('nav-whatsapp', T('nav_whatsapp_label','WhatsApp'));
  setText('nav-book', T('nav_book_label','Start a Chat'));
  setText('drawer-wa', T('nav_whatsapp_label','WhatsApp'));
  setText('drawer-book', T('nav_book_label','Start a Chat'));
  setText('footer-link-portfolio', T('nav_link_portfolio','Work'));
  setText('footer-link-proof', T('nav_link_proof','Proof'));
  setText('footer-link-pricing', T('nav_link_pricing','Pricing'));
  setText('footer-link-themes', T('nav_link_themes','Themes'));
  setText('footer-link-faq', T('nav_link_faq','FAQ'));
  const trust=(id,b,t)=>{ const el=document.getElementById(id); if(el) el.innerHTML='<b>'+sanitize(b)+'</b> '+sanitize(t); };
  const legacyTrust=/^(7 to 14 Day|100%|Real Sales)$/i.test(String(T('trust_1_bold','')).trim());
  if(legacyTrust){
    trust('trust-1','Fast shipping','');
    trust('trust-2','Vetted suppliers','');
    trust('trust-3','Real support','');
  } else {
    trust('trust-1', T('trust_1_bold','Fast shipping'), T('trust_1_text',''));
    trust('trust-2', T('trust_2_bold','Vetted suppliers'), T('trust_2_text',''));
    trust('trust-3', T('trust_3_bold','Real support'), T('trust_3_text',''));
  }
  setText('hero-visual-domain', T('hero_visual_domain','nexatech.store'));
  setText('chip-1-t', T('chip_1_title','Payments Connected'));
  setText('chip-1-s', T('chip_1_sub','Local and international'));
  setText('chip-2-t', T('chip_2_title','Suppliers Connected'));
  setText('chip-2-s', T('chip_2_sub','Vetted and tested'));
  setText('chip-3-t', T('chip_3_title','Full Ownership'));
  setText('chip-3-s', T('chip_3_sub','You own 100%'));
  setText('portfolio-eyebrow', T('portfolio_eyebrow','Portfolio'));
  setText('dropshipping-eyebrow', T('dropshipping_eyebrow','Founder Explains'));
  setText('dropshipping-title', T('dropshipping_title','Dropshipping Explanation by Akinyemi Ifeoluwa'));
  setText('dropshipping-subtitle', T('dropshipping_subtitle','What dropshipping really is - in simple English, no big grammar.'));
  setText('ds-step1', T('dropshipping_step1','Someone buys something from your shop.'));
  setText('ds-step2', T('dropshipping_step2','You send that order to another company (the supplier).'));
  setText('ds-step3', T('dropshipping_step3','The supplier packs it and sends it straight to your customer.'));
  setText('ds-step4', T('dropshipping_step4','You never see or touch the item yourself.'));
  setText('dropshipping-job', T('dropshipping_job',"Your job is just to bring customers and sell. The supplier's job is to send the product."));
  setText('dropshipping-profit-title', T('dropshipping_profit_title','How you make profit'));
  setText('dropshipping-profit-text', T('dropshipping_profit_text',"You find a product that costs, say, $100 from the supplier. You sell it in your shop for $250. The supplier gets their $100, you keep the $150 difference. That's your profit. You don't pay for the product until someone actually buys it - so there's no risk of buying things that won't sell."));
  setText('dropshipping-name', T('dropshipping_name','Akinyemi Ifeoluwa'));
  setText('dropshipping-role', T('dropshipping_role','Founder, Nexatech'));
  setText('dropshipping-cta', T('dropshipping_cta','Start Your Own Store')+' →');
  setText('whatwedo-eyebrow', T('whatwedo_eyebrow','What We Do'));
  setText('whatwedo-title', T('whatwedo_title','What We Do at NexaTech'));
  setText('whatwedo-subtitle', T('whatwedo_subtitle','We help people start and run an online store through dropshipping, without needing any tech skills.'));
  setText('whatwedo-note-title', T('whatwedo_note_title','Your part is simple'));
  setText('whatwedo-note-text', T('whatwedo_note_text','Check in on how the store is doing, and work with us on marketing to bring in customers.'));
  setText('whatwedo-cta', T('whatwedo_cta','See Our Packages')+' →');
  try{
    const wi = document.getElementById('whatwedo-img');
    const wu = T('whatwedo_logo_url','').trim() || T('logo_url','').trim();
    if(wi && wu) wi.src = wu;
    else if(wi) wi.closest('.duo-media')?.style.setProperty('display','none');
  }catch{}
  try{
    const di = document.getElementById('dropshipping-img');
    const du = T('dropshipping_image_url','').trim();
    if(di && du) di.src = du;
  }catch{}
  setText('proof-eyebrow', T('proof_eyebrow','Proof'));
  setText('experts-eyebrow', T('experts_eyebrow','Team'));
  setText('how-eyebrow', T('how_eyebrow','Process'));
  setText('pricing-eyebrow', T('pricing_eyebrow','Pricing'));
  setText('order-options-eyebrow', T('order_options_eyebrow','Order or Design'));
  setText('order-options-title', T('order_options_title','Choose How You Want to Start'));
  setText('order-options-subtitle', T('order_options_subtitle','Order a done-for-you store or buy a ready-made theme and launch on your own.'));
  setText('order-store-title', T('order_store_title','Done-For-You Store'));
  setText('order-store-text', T('order_store_text','We build the store, research products, connect suppliers and payments, then hand over full ownership.'));
  const starterPrice = T('pricing_starter_price','$149');
  const storePriceRaw = T('order_store_price','From {price}');
  const storePriceTpl = /\{price\}/i.test(storePriceRaw) ? storePriceRaw : (/^From\s+\$?\s*[\d.,]+$/i.test(storePriceRaw.trim()) ? 'From {price}' : storePriceRaw);
  setText('order-store-price', storePriceTpl.replace(/\{price\}/gi, starterPrice));
  setText('order-store-cta', T('order_store_cta','View Pricing & Order'));
  setText('order-theme-title', T('order_theme_title','Ready-Made Themes'));
  setText('order-theme-text', T('order_theme_text','Buy a conversion-focused theme for fashion, beauty or gadgets and download it instantly.'));
  setText('order-theme-price', T('order_theme_price','From $39'));
  setText('order-theme-cta', T('order_theme_cta','Browse & Buy Themes'));
  setText('themes-eyebrow', T('themes_eyebrow','Theme Store'));
  setText('themes-title', T('themes_title','Premium Store Themes'));
  setText('themes-subtitle', T('themes_subtitle','Ready-made, high-converting themes. Buy once, download instantly, own forever.'));
  setText('mentorship-eyebrow', T('mentorship_eyebrow','Mentorship'));
  setText('offers-eyebrow', T('offers_eyebrow','Custom Offers'));
  setText('offers-title', T('offers_title','Need Something Custom?'));
  setText('offers-subtitle', T('offers_subtitle','Pick a tailored package below and order in one click - same secure checkout.'));
  setText('testimonials-eyebrow', T('testimonials_eyebrow','Testimonials'));
  setText('reviews-eyebrow', T('reviews_eyebrow','Customer Reviews'));
  setText('certs-eyebrow', T('certs_eyebrow','Awards'));
  setText('faq-eyebrow', T('faq_eyebrow','FAQ'));
  const fmap={All:'filter_all',Fashion:'filter_fashion',Beauty:'filter_beauty','Tech Gadgets':'filter_gadgets',Fitness:'filter_fitness',Home:'filter_home','Eco Friendly':'filter_eco'};
  $$('#filter-bar .pill').forEach(p=>{ const k=fmap[p.dataset.filter]; if(k) p.textContent=T(k,p.dataset.filter); });
  setText('view-full-team', T('team_view_all','View full team')+' →');
  setText('mentorship-wa', T('mentorship_cta','Chat about Mentorship')+' →');
  setText('cta-wa', T('cta_whatsapp_label','Chat on WhatsApp'));
  setText('cta-book', T('cta_book_label','Start a Chat')+' →');
  setText('footer-tagline', T('footer_tagline','We engineer high-converting storefronts backed by real, current sales proof.'));
  setText('footer-quick-links', T('footer_quick_links','Quick Links'));
  setText('footer-contact-h', T('footer_contact','Contact'));
  setText('footer-legal-h', T('footer_legal','Legal'));
  setText('privacy-link', T('privacy_link_label','Privacy Policy'));
  setText('terms-link', T('terms_link_label','Terms of Service'));
  setText('footer-built-note', T('footer_built_note','Built with honesty - all proof numbers are live from our database.'));
  const socmap={'soc-instagram':'social_instagram_url','soc-x':'social_x_url','soc-tiktok':'social_tiktok_url','soc-facebook':'social_facebook_url','soc-youtube':'social_youtube_url'};
  for(const [id,key] of Object.entries(socmap)){
    const el=document.getElementById(id); if(!el) continue;
    const url=(CONTENT[key]||'').trim();
    if(url){ el.href=url; el.style.display=''; } else { el.style.display='none'; }
  }
  setText('f-label-name', T('form_label_name','Full Name *'));
  setText('f-label-store', T('form_label_store','Desired Brand / Niche Name *'));
  setText('f-label-niche', T('form_label_niche','Preferred Niche *'));
  setText('f-label-niche-other', T('form_label_niche_other','Other niche - tell us'));
  setText('f-label-investment', T('form_label_investment','Investment Range *'));
  setText('f-label-status', T('form_label_status','Current Status *'));
  setText('f-label-scammed', T('form_label_scammed','Previously lost money to a fake mentor/agency? *'));
  setText('f-label-scam-details', T('form_label_scam_details','What happened? (so we can help better)'));
  setText('f-label-whatsapp', T('form_label_whatsapp','WhatsApp number *'));
  setText('f-label-email', T('form_label_email','Business Email *'));
  setText('f-label-contact-time', T('form_label_contact_time','Preferred contact time / timezone'));
  setText('f-label-source', T('form_label_source','How did you hear about us?'));
  setText('f-label-traffic', T('form_label_traffic','Traffic-source plan'));
  setText('f-consent-text', T('form_consent_text','I agree to be contacted via WhatsApp/Email about my application. *'));
  ['f-req-1','f-req-2','f-req-3','f-req-4','f-req-5','f-req-6'].forEach(id=> setText(id, T('form_required','Required')));
  setText('f-wa-invalid', T('form_wa_invalid','Enter a valid WhatsApp number'));
  setText('f-email-invalid', T('form_email_invalid','Enter a valid email'));
  setText('f-consent-required', T('form_consent_required','Consent required'));
  const ph=(name,key,fb)=>{ const el=document.querySelector(`#lead-form [name="${name}"]`); if(el) el.placeholder=T(key,fb); };
  ph('name','form_ph_name','Ada Lovelace'); ph('storeName','form_ph_store','GlowLab');
  ph('preferredNicheOther','form_ph_niche_other','e.g. Eco-friendly baby products');
  ph('scamDetails','form_ph_scam_details','Briefly describe...');
  ph('whatsapp','form_ph_whatsapp','812 345 6789'); ph('email','form_ph_email','you@example.com');
  ph('preferredContactTime','form_ph_contact_time','e.g. Evenings WAT');
  setText('btn-prev', '← '+T('form_back','Back'));
  setText('btn-next', T('form_continue','Continue')+' →');
  setText('btn-submit', T('form_submit','Submit Application & Start Chat'));
  setText('chat-title', T('chat_title','Nexatech Assistant'));
  setText('chat-new', T('chat_new','+ New Chat'));
  setText('chat-recent', T('chat_recent','Recent')+' ▾');
  setText('chat-whatsapp', T('chat_whatsapp_btn','WhatsApp Us'));
  const ci=$('#chat-input'); if(ci) ci.placeholder=T('chat_placeholder','Type a message...');
  setText('chat-send', T('chat_send','Send'));
}

// Fetch content (content + sections in parallel - was 2 sequential round trips)
async function loadContent(){
  const cP=fetch('/api/content'), sP=fetch('/api/sections').catch(()=>null);
  const r=await cP; const j=await r.json();
  CONTENT=j.content; STATS=j.stats; SCARCITY=j.scarcity;
  applyTheme(CONTENT);
  const badgeEl=document.getElementById('hero-badge-text');
  if(badgeEl) badgeEl.textContent=SCARCITY.text || CONTENT.hero_badge || '';
  const waNum=CONTENT.whatsapp_number||'447411200927';
  const chatLink='/messages';
  const legacyCta=/^(Talk to Us Directly|Chat on WhatsApp)$/i;
  const heroSecondary = CONTENT.hero_cta_secondary && !legacyCta.test(CONTENT.hero_cta_secondary.trim()) ? CONTENT.hero_cta_secondary : 'See how it works';
  const heroBook = CONTENT.hero_cta_primary && !legacyCta.test(CONTENT.hero_cta_primary.trim()) ? CONTENT.hero_cta_primary : 'Start selling';
  const heroBookEl=document.getElementById('hero-book');
  if(heroBookEl) heroBookEl.innerHTML=sanitize(heroBook)+' <span aria-hidden="true">→</span>';
  const heroSecondaryEl=document.getElementById('hero-pricing');
  if(heroSecondaryEl) heroSecondaryEl.innerHTML=sanitize(heroSecondary)+' <span aria-hidden="true">→</span>';
  const navWa=document.getElementById('nav-whatsapp'); if(navWa) navWa.href=whatsappLink(waNum, `Hi Nexatech! Quick question about your store packages.`);
  const drawerWa=document.getElementById('drawer-wa'); if(drawerWa) drawerWa.href=whatsappLink(waNum, `Hi Nexatech! Quick question about your store packages.`);
  const ctaWa=document.getElementById('cta-wa'); if(ctaWa) ctaWa.href=whatsappLink(waNum, `Hi Nexatech! I'm ready to own a store that sells what's the next step?`);
  for(const sel of ['#nav-book','#drawer-book','#hero-book','#cta-book']){
    const el=document.querySelector(sel);
    if(el){ el.href=chatLink; el.removeAttribute('target'); el.removeAttribute('rel'); }
  }
  for(const id of ['nav-whatsapp','nav-book','hero-book','hero-pricing','cta-wa','cta-book','mentorship-wa']){
    const el=document.getElementById(id);
    if(el) el.addEventListener('click',()=>track('cta_click',id,{href:el.href}));
  }
  for(const [id,label] of [['order-store-cta','order-store'],['order-theme-cta','order-theme'],['why-read-more','why-read-more']]){
    const el=document.getElementById(id);
    if(el) el.addEventListener('click',()=>track('cta_click',label,{href:el.href}));
  }
  let sJ=[]; try{ const sRes=await sP; if(sRes&&sRes.ok) sJ=await sRes.json(); }catch{}
  SECTIONS=Array.isArray(sJ)?sJ:[];
  applySections();
  renderPricing();
  renderMentorship();
  renderWhatWeDo();
  renderFAQ();
}
function applySections(){
  SECTIONS.sort((a,b)=>a.display_order-b.display_order);
  for(const sec of SECTIONS){
    const el=document.querySelector(`[data-section="${sec.key}"]`);
    if(!el) continue;
    el.style.display = sec.visible ? '' : 'none';
    if(sec.animation_enabled===0) el.classList.add('no-anim');
    else el.classList.remove('no-anim');
  }
}

// Marquee
function renderMarquee(){
  const marquee=$('#marquee');
  if(!marquee) return;
  const items=[
    {label:T('stat_stores_label','Stores Launched'), value: parseInt(STATS.stores_launched||47,10), kind:'n'},
    {label:T('stat_sales_label','Verified Sales'), value: parseInt(STATS.verified_sales||38200000,10), fmt:v=>'$'+(v/1000000).toFixed(1)+'M', kind:'m'},
    {label:T('stat_clients_label','Happy Clients'), value: parseInt(STATS.happy_clients||41,10), kind:'n'},
    {label:T('stat_launch_label','Avg Launch'), value: parseInt(STATS.avg_launch_days||11,10), fmt:v=>v+' days', kind:'d'},
  ];
  function makeStat(it){
    const d=document.createElement('div'); d.className='stat';
    d.innerHTML=`<strong data-count="${it.value}" data-fmt="${it.fmt?'1':'0'}" data-kind="${it.kind}">${it.fmt?it.fmt(0):0}</strong><span>${sanitize(it.label)}</span>`;
    return d;
  }
  const row=document.createElement('div'); row.style.display='flex';
  items.forEach(it=>row.appendChild(makeStat(it)));
  const row2=row.cloneNode(true);
  marquee.appendChild(row); marquee.appendChild(row2);
  const strongs=marquee.querySelectorAll('strong');
  const obs=new IntersectionObserver((entries)=>{
    entries.forEach(e=>{
      if(e.isIntersecting){
        strongs.forEach(s=>{
          const target=parseInt(s.dataset.count,10);
          const isFmt=s.dataset.fmt==='1';
          let cur=0; const step=Math.ceil(target/60);
          const iv=setInterval(()=>{
            cur=Math.min(target, cur+step);
            if(isFmt){
              const kind=s.dataset.kind||'';
              if(kind==='m') s.textContent='$'+(cur/1000000).toFixed(1)+'M';
              else if(kind==='d') s.textContent=cur+' days';
              else s.textContent=cur;
            } else s.textContent=cur;
            if(cur>=target) clearInterval(iv);
          },20);
        });
        obs.disconnect();
      }
    });
  },{threshold:.3});
  obs.observe(marquee);
}

// Portfolio
async function loadPortfolio(){
  const r=await fetch('/api/media?type=portfolio'); PORTFOLIO=await r.json();
  renderPortfolio('All');
}
function renderPortfolio(filter){
  const grid=$('#portfolio-grid'); if(!grid) return; grid.innerHTML='';
  const filtered = filter==='All'? PORTFOLIO : PORTFOLIO.filter(p=> (p.category||'').toLowerCase()===filter.toLowerCase() || (p.tags||'').toLowerCase().includes(filter.toLowerCase()));
  if(filtered.length===0){
    grid.innerHTML='<p class="sub">'+sanitize(T('portfolio_empty','No stores in this category yet - check back soon or view All.'))+'</p>';
    return;
  }
  // Fast path: cards + shadows render instantly (class 'in' from the start).
  // No stagger delays, no per-card observers - old version waited 30+idx*40ms
  // per card + an IntersectionObserver before painting shadow, so the grid
  // felt like it "loaded slowly".
  const frag=document.createDocumentFragment();
  filtered.forEach((item)=>{
    const card=document.createElement('div'); card.className='card in';
    const kind = mediaKind(item.url);
    const isVideo = kind==='video';
    const isEmbed = kind==='youtube'||kind==='vimeo'||kind==='drive';
    const embedSrc = kind==='youtube'?youTubeEmbed(item.url):kind==='vimeo'?vimeoEmbed(item.url):kind==='drive'?driveEmbed(item.url):'';
    const media = isEmbed
      ? `<iframe src="${embedSrc}" style="width:100%;height:100%;border:0" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe><span style="position:absolute;right:10px;top:10px;background:rgba(0,0,0,.6);color:#fff;padding:4px 8px;border-radius:999px;font-size:10px">VIDEO</span>`
      : isVideo
        ? `<video data-vsrc="${item.url}" muted loop playsinline preload="none" poster=""></video><span style="position:absolute;right:10px;top:10px;background:rgba(0,0,0,.6);color:#fff;padding:4px 8px;border-radius:999px;font-size:10px">▶ VIDEO</span>`
        : `<img src="${item.url}" alt="${sanitize(item.alt_text||item.caption)}" loading="lazy" decoding="async" fetchpriority="low" onerror="this.style.opacity=.25">`;
    card.innerHTML=`<div class="card-media">${media}<div class="overlay"><span class="tag">${sanitize(item.category||'Store')}</span><div class="result">${sanitize(item.result_stat||'')}</div><div style="font-size:13px;font-weight:700;margin-top:4px">${sanitize(item.caption||'')}</div><div class="view">${sanitize(T('modal_view_case','View Case Study'))} →</div></div></div>`;
    card.addEventListener('click', ()=> openModal(item, filtered));
    if(isVideo){
      const v=card.querySelector('video');
      // Preview bytes + hover-play only when needed - section stays fast.
      card.addEventListener('mouseenter', ()=> { try{ armVideo(v); v.play().catch(()=>{}); }catch{} });
      card.addEventListener('mouseleave', ()=> { try{ v.pause(); }catch{} });
    }
    frag.appendChild(card);
  });
  grid.appendChild(frag);
  watchLazyVideo(grid);
}
document.addEventListener('click', e=>{
  const pill=e.target?.closest?.('.pill');
  if(pill && pill.dataset && pill.dataset.filter){
    $$('.pill').forEach(p=>p.classList.remove('active'));
    pill.classList.add('active');
    const f=pill.dataset.filter;
    renderPortfolio(f);
    track('portfolio_filter', f);
  }
});

// Modal
function openModal(item, list){
  MODAL_ITEMS=list; MODAL_INDEX=list.findIndex(x=>x.id===item.id);
  updateModal();
  $('#portfolio-modal').classList.add('open');
  document.body.style.overflow='hidden';
  track('portfolio_view', String(item.id), {category:item.category});
}
function updateModal(){
  const item=MODAL_ITEMS[MODAL_INDEX];
  if(!item) return;
  const mediaBox=$('#modal-media');
  const kind=mediaKind(item.url);
  if(mediaBox){
    mediaBox.innerHTML='';
    const closeBtn=document.createElement('button'); closeBtn.className='close-x'; closeBtn.id='modal-close'; closeBtn.textContent='✕';
    closeBtn.addEventListener('click', closeModal);
    const prev=document.createElement('button'); prev.className='carousel-btn prev'; prev.id='modal-prev'; prev.textContent='‹';
    prev.addEventListener('click', e=>{ e.stopPropagation(); MODAL_INDEX=(MODAL_INDEX-1+MODAL_ITEMS.length)%MODAL_ITEMS.length; updateModal(); });
    const next=document.createElement('button'); next.className='carousel-btn next'; next.id='modal-next'; next.textContent='›';
    next.addEventListener('click', e=>{ e.stopPropagation(); MODAL_INDEX=(MODAL_INDEX+1)%MODAL_ITEMS.length; updateModal(); });
    if(kind==='youtube'||kind==='vimeo'||kind==='drive'){
      const src=kind==='youtube'?youTubeEmbed(item.url):kind==='vimeo'?vimeoEmbed(item.url):driveEmbed(item.url);
      const f=document.createElement('iframe');
      f.src=src; f.allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
      f.allowFullscreen=true; f.style.cssText='width:100%;height:100%;border:0;background:#05070f;position:absolute;inset:0';
      mediaBox.appendChild(f);
    } else if(kind==='video'){
      const v=document.createElement('video');
      v.id='modal-video'; v.controls=true; v.autoplay=true; v.muted=true; v.loop=true; v.playsInline=true;
      v.preload='auto'; v.style.cssText='width:100%;height:100%;object-fit:cover;background:#05070f';
      v.onloadedmetadata=()=>{ try{ if(v.videoHeight>v.videoWidth){ v.style.objectFit='contain'; } }catch{} };
      v.onerror=()=>{ const p=document.createElement('div'); p.style.cssText='color:#F87171;padding:24px;text-align:center;font-size:13px'; p.textContent='Video failed to load - check the URL or re-upload the file.'; mediaBox.appendChild(p); };
      const s=document.createElement('source'); s.src=item.url;
      const ext=stripUrlParams(item.url).split('.').pop().toLowerCase();
      s.type=ext==='webm'?'video/webm':ext==='mov'?'video/quicktime':ext==='m4v'?'video/x-m4v':ext==='ogv'||ext==='ogg'?'video/ogg':'video/mp4';
      v.appendChild(s);
      mediaBox.appendChild(v);
      v.play().catch(()=>{});
    } else {
      const im=document.createElement('img');
      im.id='modal-img'; im.alt=item.alt_text||item.caption||''; im.style.cssText='width:100%;height:100%;object-fit:cover';
      im.onerror=()=>{ im.style.opacity=.25; };
      im.src=item.url;
      mediaBox.appendChild(im);
    }
    mediaBox.appendChild(closeBtn); mediaBox.appendChild(prev); mediaBox.appendChild(next);
  }
  $('#modal-tag').textContent=item.category||'Store';
  $('#modal-title').textContent=item.caption||'Store';
  $('#modal-result').textContent=item.result_stat||'';
  $('#modal-desc').textContent=item.case_study_text||T('modal_fallback_desc','A fully-configured dropshipping store built for conversions - premium theme, winning products, and automated fulfillment.');
  const waNum=CONTENT.whatsapp_number||'447411200927';
  $('#modal-cta').textContent=T('modal_cta','Start a Store Like This')+' →';
  $('#modal-cta').href=whatsappLink(waNum, `Hi Nexatech! I love the ${item.category||''} store "${item.caption||''}" I want a store like this. How do we start?`);
  $('#modal-cta').onclick=()=>track('cta_click','modal-cta',{store:item.caption});
  const modalDemo=$('#modal-demo');
  if(modalDemo){ modalDemo.classList.add('hidden'); modalDemo.removeAttribute('href'); modalDemo.onclick=null; }
}
function closeModal(){
  $('#portfolio-modal').classList.remove('open');
  document.body.style.overflow='';
}
document.addEventListener('click', e=>{
  if(e.target?.id==='modal-close' || e.target?.closest?.('#modal-close')) closeModal();
  if(e.target?.id==='portfolio-modal') closeModal();
  if(e.target?.id==='modal-prev' || e.target?.closest?.('#modal-prev')){ MODAL_INDEX=(MODAL_INDEX-1+MODAL_ITEMS.length)%MODAL_ITEMS.length; updateModal(); }
  if(e.target?.id==='modal-next' || e.target?.closest?.('#modal-next')){ MODAL_INDEX=(MODAL_INDEX+1)%MODAL_ITEMS.length; updateModal(); }
});
document.addEventListener('keydown', e=>{
  if(!$('#portfolio-modal').classList.contains('open')) return;
  if(e.key==='Escape') closeModal();
  if(e.key==='ArrowLeft') {MODAL_INDEX=(MODAL_INDEX-1+MODAL_ITEMS.length)%MODAL_ITEMS.length; updateModal();}
  if(e.key==='ArrowRight') {MODAL_INDEX=(MODAL_INDEX+1)%MODAL_ITEMS.length; updateModal();}
});
let sx=0;
document.addEventListener('touchstart', e=>{ if(e.target?.closest?.('#modal-media')) sx=e.touches[0].clientX; }, {passive:true});
document.addEventListener('touchend', e=>{
  if(!e.target?.closest?.('#modal-media')) return;
  const dx=e.changedTouches[0].clientX - sx;
  if(Math.abs(dx)>40){
    if(dx<0) {MODAL_INDEX=(MODAL_INDEX+1)%MODAL_ITEMS.length; updateModal();}
    else {MODAL_INDEX=(MODAL_INDEX-1+MODAL_ITEMS.length)%MODAL_ITEMS.length; updateModal();}
  }
});

// Proof & Testimonials & Team & Reviews & Certificates
async function loadMedia(){
  // Fast: all 5 feeds in parallel (was 5 sequential round-trips).
  const [proof, testi, reviews, certs, team] = await Promise.all([
    fetch('/api/media?type=sales_proof').then(r=>r.json()).catch(()=>[]),
    fetch('/api/media?type=testimonials').then(r=>r.json()).catch(()=>[]),
    fetch('/api/media?type=reviews').then(r=>r.json()).catch(()=>[]),
    fetch('/api/media?type=certificates').then(r=>r.json()).catch(()=>[]),
    fetch('/api/team').then(r=>r.json()).catch(()=>[]),
  ]);
  const pGrid=$('#proof-grid'); if(pGrid){ pGrid.innerHTML='';
  proof.forEach(item=>{
    const c=document.createElement('div'); c.className='proof-card in';
    const k=mediaKind(item.url);
    if(k==='youtube') c.innerHTML=`<iframe src="${youTubeEmbed(item.url)}" style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px" loading="lazy" allowfullscreen></iframe><p>${sanitize(item.caption||T('proof_caption_fallback','Verified sales proof'))}</p>`;
    else if(k==='vimeo') c.innerHTML=`<iframe src="${vimeoEmbed(item.url)}" style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px" loading="lazy" allowfullscreen></iframe><p>${sanitize(item.caption||T('proof_caption_fallback','Verified sales proof'))}</p>`;
    else if(k==='drive') c.innerHTML=`<iframe src="${driveEmbed(item.url)}" style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px" loading="lazy" allowfullscreen></iframe><p>${sanitize(item.caption||T('proof_caption_fallback','Verified sales proof'))}</p>`;
    else if(k==='video') c.innerHTML=`<video data-vsrc="${item.url}" controls muted loop playsinline preload="none" style="width:100%;border-radius:12px;background:#05070f"></video><p>${sanitize(item.caption||T('proof_caption_fallback','Verified sales proof'))}</p>`;
    else c.innerHTML=`<img src="${item.url}" alt="${sanitize(item.alt_text||'proof')}" loading="lazy" decoding="async" onerror="this.style.opacity=.25"><p>${sanitize(item.caption||T('proof_caption_fallback','Verified sales proof'))}</p>`;
    pGrid.appendChild(c);
  });
  watchLazyVideo(pGrid);}
  const tGrid=$('#testi-grid'); if(tGrid){ tGrid.innerHTML='';
  testi.forEach(item=>{
    const k=mediaKind(item.url);
    const isVideo=k==='video';
    const isEmbed=k==='youtube'||k==='vimeo'||k==='drive';
    const media=isEmbed?`<div style="width:42px;height:42px;border-radius:50%;background:#0B1220;color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px">▶</div>`:(isVideo?`<video src="${item.url}" muted loop playsinline preload="none" style="width:42px;height:42px;border-radius:50%;object-fit:cover"></video>`:`<img src="${item.url}" alt="" loading="lazy" decoding="async" onerror="this.style.opacity=.25">`);
    const el=document.createElement('div'); el.className='testi in';
    el.innerHTML=`<q>${sanitize(item.caption||T('testi_fallback','Great experience with Nexatech.'))}</q><div class="who">${media}<div><b>${sanitize(item.alt_text||'Client')}</b><br><small style="color:var(--text-muted)">${sanitize(item.result_stat||T('testi_role_fallback','Verified buyer'))}</small></div></div>`;
    tGrid.appendChild(el);
  });
  try{ initTestiCarousel(); }catch(e){ console.warn('testi carousel', e.message); }
  }
  try{
    const revR=await fetch('/api/media?type=reviews'); const reviews=await revR.json();
    const rGrid=$('#reviews-grid'); const empty=$('#reviews-empty');
    if(rGrid){
      rGrid.innerHTML='';
      if(reviews.length===0){
        if(empty) empty.classList.add('hidden');
        const sec=$('#reviews'); if(sec){ sec.hidden=true; sec.style.display='none'; }
      } else {
        if(empty) empty.classList.add('hidden');
        const sec=$('#reviews'); if(sec){ sec.hidden=false; sec.style.display=''; }
        reviews.forEach((item, idx)=>{
          const kind=mediaKind(item.url);
          const isVideo=kind==='video';
          const isEmbed=kind==='youtube'||kind==='vimeo'||kind==='drive';
          const embedSrc=isEmbed?(kind==='youtube'?youTubeEmbed(item.url):kind==='vimeo'?vimeoEmbed(item.url):driveEmbed(item.url)):'';
          const card=document.createElement('div'); card.className='reviews-card in' + (isVideo ? ' portrait' : '');
          card.innerHTML = isEmbed
            ? `<iframe src="${embedSrc}" style="width:100%;aspect-ratio:16/10;border:0" loading="lazy" allowfullscreen></iframe><div class="play-badge"><span>▶</span></div><div class="caption">${sanitize(item.caption||T('review_video_label','Video Review'))}</div>`
            : isVideo
            ? `<video data-vsrc="${item.url}" muted loop playsinline preload="none" poster=""></video><div class="play-badge"><span>▶</span></div><div class="caption">${sanitize(item.caption||T('review_video_label','Video Review'))}</div>`
            : `<img src="${item.url}" alt="${sanitize(item.alt_text||item.caption||T('review_caption_fallback','Customer Review'))}" loading="lazy" decoding="async" onerror="this.style.opacity=.25"><div class="caption">${sanitize(item.caption||T('review_caption_fallback','Customer Review'))}</div>`;
          card.addEventListener('click', ()=>{
            MODAL_ITEMS=reviews; MODAL_INDEX=reviews.findIndex(x=>x.id===item.id);
            updateModal();
            $('#portfolio-modal').classList.add('open');
            document.body.style.overflow='hidden';
            track('reviews_view', String(item.id), {type: (isVideo||isEmbed)?'video':'image'});
          });
          if(isVideo){
            const v=card.querySelector('video');
            card.addEventListener('mouseenter', ()=> { try{ armVideo(v); v.play().catch(()=>{}); }catch{} });
            card.addEventListener('mouseleave', ()=> { try{ v.pause(); }catch{} });
          }
          rGrid.appendChild(card);
        });
        watchLazyVideo(rGrid);
      }
    }
  }catch(e){ console.error('reviews load',e); }
  try{
    const cGrid=$('#certs-grid'); const cEmpty=$('#certs-empty');
    if(cGrid){
      cGrid.innerHTML='';
      if(certs.length===0){
        if(cEmpty) cEmpty.classList.add('hidden');
        const sec=$('#certificates'); if(sec){ sec.hidden=true; sec.style.display='none'; }
      } else {
        if(cEmpty) cEmpty.classList.add('hidden');
        const sec=$('#certificates'); if(sec){ sec.hidden=false; sec.style.display=''; }
        certs.forEach((item)=>{
          const card=document.createElement('div'); card.className='certs-card in';
          card.innerHTML=`<img src="${item.url}" alt="${sanitize(item.alt_text||item.caption||T('cert_caption_fallback','Certificate'))}" loading="lazy" decoding="async"><div class="caption">${sanitize(item.caption||T('cert_caption_fallback','Certificate'))}</div>`;
          card.addEventListener('click', ()=>{
            MODAL_ITEMS=certs; MODAL_INDEX=certs.findIndex(x=>x.id===item.id);
            updateModal();
            $('#portfolio-modal').classList.add('open');
            document.body.style.overflow='hidden';
            track('certificate_view', String(item.id));
          });
          cGrid.appendChild(card);
        });
      }
    }
  }catch(e){ console.error('certs load',e); }
  const tGrid2=$('#team-grid'); if(tGrid2){ tGrid2.innerHTML='';
  let teamExpanded=false;
  function renderTeamList(){
    tGrid2.innerHTML='';
    const vis=teamExpanded?team:team.slice(0,4);
    vis.forEach((m)=>{
      const card=document.createElement('div'); card.className='team-card in';
      const socials=[[m.tiktok_url,'TikTok'],[m.instagram_url,'Instagram']].map(([url,label])=>{const href=safeHttpUrl(url);return href?`<a href="${href}" target="_blank" rel="noopener">${label} &rarr;</a>`:'';}).join('');
      card.innerHTML=`<img src="${m.photo_url||'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=200'}" alt="${sanitize(m.name)}" loading="lazy" decoding="async"><div><h4>${sanitize(m.name)}</h4><small>${sanitize(m.role)}</small><p>${sanitize(m.credibility_note)}</p>${socials?`<div class="team-socials">${socials}</div>`:''}</div>`;
      tGrid2.appendChild(card);
    });
    const more=$('#view-full-team');
    if(more){
      if(team.length>4){
        more.classList.remove('hidden');
        more.textContent=(teamExpanded ? 'Show less' : T('team_view_all','View full team')+' →');
      } else more.classList.add('hidden');
    }
  }
  renderTeamList();
  $('#view-full-team')?.addEventListener('click', e=>{ e.preventDefault(); teamExpanded=!teamExpanded; renderTeamList(); document.getElementById('experts')?.scrollIntoView({behavior:'smooth'}); });
  }
}

// Pricing
// ================= AUTO CURRENCY (display layer) =================
// Canonical prices are USD. This converts DISPLAYED prices to the visitor's
// currency. Charged totals are always recomputed server-side - these numbers
// never go near money. Detection: saved override (?cc= test hook, IP lookup,
// browser locale) -> USD fallback. Never blocks first paint.
const FX_ZERO = ['XAF','XOF','RWF','UGX'];
const FX_COUNTRY = {NG:'NGN',US:'USD',GB:'GBP',UK:'GBP',GH:'GHS',KE:'KES',ZA:'ZAR',UG:'UGX',TZ:'TZS',RW:'RWF',CM:'XAF',CF:'XAF',TD:'XAF',CG:'XAF',GA:'XAF',GQ:'XAF',SN:'XOF',CI:'XOF',BF:'XOF',ML:'XOF',NE:'XOF',GW:'XOF',TG:'XOF',BJ:'XOF',MW:'MWK',EG:'EGP',SL:'SLE',ZM:'ZMW',CA:'CAD',IN:'INR',ET:'ETB',GN:'GNF',AU:'AUD',BR:'BRL',CO:'COP',MX:'MXN',PE:'PEN',SG:'SGD',AE:'AED',SA:'SAR',JP:'JPY',DE:'EUR',FR:'EUR',IT:'EUR',ES:'EUR',NL:'EUR',BE:'EUR',AT:'EUR',IE:'EUR',PT:'EUR',FI:'EUR',GR:'EUR',SK:'EUR',SI:'EUR',EE:'EUR',LV:'EUR',LT:'EUR',HR:'EUR',CY:'EUR',MT:'EUR',LU:'EUR',AD:'EUR',MC:'EUR',SM:'EUR',ME:'EUR'};
const FX = { rates: null, currencies: ['USD'], currency: 'USD', updated_at: 0, auto: true };
function fxUsdCentsFromText(t){
  const n = parseFloat(String(t == null ? '' : t).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
function fxConvertFrom(amountMinor, fromCur, toCur){
  const from = String(fromCur || 'USD').toUpperCase(), to = String(toCur || 'USD').toUpperCase();
  const R = FX.rates || {};
  const rFrom = from === 'USD' ? 1 : Number(R[from]), rTo = to === 'USD' ? 1 : Number(R[to]);
  if(!Number.isFinite(rFrom) || rFrom <= 0 || !Number.isFinite(rTo) || rTo <= 0) return { amount_cents: Math.round(Number(amountMinor) || 0), currency: from, converted: false };
  const usd = ((Number(amountMinor) || 0) / (FX_ZERO.includes(from) ? 1 : 100)) / rFrom;
  const units = usd * rTo;
  return { amount_cents: FX_ZERO.includes(to) ? Math.round(units) : Math.round(units * 100), currency: to, converted: to !== from };
}
function fxFormat(cents, cur){
  const c = String(cur || 'USD').toUpperCase();
  try{
    const div = FX_ZERO.includes(c) ? 1 : 100;
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: c }).format((Number(cents) || 0) / div);
  }catch{ return (c === 'USD' ? '$' : c + ' ') + (((Number(cents) || 0) / 100).toLocaleString('en-US')); }
}
function fxLocaleCountry(){
  try{
    const loc = String(navigator.language || '');
    const m = loc.match(/[-_]([A-Za-z]{2})$/);
    if(m) return m[1].toUpperCase();
  }catch{}
  return '';
}
async function initFx(){
  // Rates + geo lookup run concurrently (was: rates, then up-to-4s geo stall).
  const ratesP=fetch('/api/fx/rates').then(r=>r.json()).catch(()=>null);
  const geoP=(async()=>{
    try{ const s=String(localStorage.getItem('nx_currency')||'').toUpperCase(); if(s) return {cached:s}; }catch{}
    const q=new URLSearchParams(location.search).get('cc');
    if(q) return {cached:q.toUpperCase()};
    try{
      const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),1500);
      const r=await fetch('https://ipwho.is/',{signal:ctl.signal});
      clearTimeout(t);
      const j=await r.json();
      if(j&&j.success!==false&&j.country_code) return {cc:String(j.country_code).toUpperCase()};
    }catch{}
    return {cc:fxLocaleCountry()};
  })();
  try{ const j=await ratesP; if(j&&j.rates){ FX.rates=j.rates; FX.currencies=j.currencies||['USD']; FX.updated_at=j.updated_at||0; FX.auto=j.auto!==false; } }catch{}
  let cur='';
  const geo=await geoP;
  if(geo.cached) cur=geo.cached;
  else if(FX.auto!==false&&geo.cc){ cur=FX_COUNTRY[geo.cc]||''; }
  if(!cur||!FX.currencies.includes(cur)) cur='USD';
  FX.currency=cur;
  fillFxSelectors();
  renderPricing();
  renderThemes();
}
function fillFxSelectors(){
  for(const id of ['fx-select', 'fx-select-drawer']){
    const el = document.getElementById(id);
    if(!el) continue;
    el.innerHTML = '';
    FX.currencies.forEach(c => {
      const o = document.createElement('option');
      o.value = c; o.textContent = c;
      if(c === FX.currency) o.selected = true;
      el.appendChild(o);
    });
    el.onchange = () => {
      try{ localStorage.setItem('nx_currency', el.value); }catch{}
      FX.currency = el.value;
      fillFxSelectors();
      renderPricing();
      renderThemes();
      try{ if(document.getElementById('offers-grid')) renderOffers(); }catch{}
      track('currency_change', el.value);
    };
  }
}
function renderPricing(){
  const grid=$('#pricing-grid'); if(!grid) return;
  const tiers=[
    {key:'starter', name:CONTENT.pricing_starter_name||'Starter', price:CONTENT.pricing_starter_price||'$149', features:parseJSON(CONTENT.pricing_starter_features, ["1 Niche Store (Premium Theme)","10 Winning Products Researched","Supplier & Fulfillment Setup","Payment Gateway Integration","Basic Support (14 days)"]), wa:CONTENT.pricing_starter_whatsapp||'', popular:false},
    {key:'pro', name:CONTENT.pricing_pro_name||'Pro', price:CONTENT.pricing_pro_price||'$375', features:parseJSON(CONTENT.pricing_pro_features, ["Everything in Starter","70 Winning Products + Ad Angles","Custom Branding & Logo","Abandoned Cart Automation","Priority Support (30 days)"]), wa:CONTENT.pricing_pro_whatsapp||'', popular:true},
    {key:'elite', name:CONTENT.pricing_elite_name||'Elite', price:CONTENT.pricing_elite_price||'$570', features:parseJSON(CONTENT.pricing_elite_features, ["Everything in Pro","250 Winning Products + Creatives","3 Custom Ad Creatives","1-on-1 Growth Call (60 min)","Extended Support (60 days)"]), wa:CONTENT.pricing_elite_whatsapp||'', popular:false},
  ];
  grid.innerHTML='';
  // Price tally: checkout links carry the live price, so plan buttons always
  // charge exactly what the card shows - no stale template can desync them.
  tiers.forEach(t=>{
    const el=document.createElement('div'); el.className='price-card'+(t.popular?' popular':'');
    const c = fxConvertFrom(fxUsdCentsFromText(t.price), 'USD', FX.currency);
    const disp = fxFormat(c.amount_cents, c.currency);
    el.innerHTML=`${t.popular?'<span class="popular-badge">'+sanitize(T('pricing_popular_badge','Most Popular'))+'</span>':''}<div class="eyebrow" style="margin:0">${sanitize(t.name)}</div><div class="price" title="${sanitize(t.price)} USD">${sanitize(disp)}</div><ul>${t.features.map(f=>`<li>${sanitize(f)}</li>`).join('')}</ul><a class="btn ${t.popular?'btn-primary btn-glow':'btn-ghost'}" href="/checkout?kind=plan&item=${t.key}&currency=${encodeURIComponent(FX.currency)}" style="margin-top:auto">${sanitize(T('pricing_cta_template','Choose {name}').replace('{name}', t.name))} →</a>`;
    const a=el.querySelector('a'); a.addEventListener('click',()=>track('cta_click','pricing-'+t.key,{price:disp}));
    grid.appendChild(el);
  });
}
// ---- Themes marketplace ----
let THEMES=[];
async function loadThemes(){
  try{
    const r=await fetch('/api/themes'); THEMES=await r.json();
  }catch{ THEMES=[]; }
  renderThemes();
}
function fxThemePrice(th){
  if(!th || !(Number(th.price_cents) > 0)) return th.price_text || '';
  const c = fxConvertFrom(Number(th.price_cents), th.currency || 'USD', FX.currency);
  return fxFormat(c.amount_cents, c.currency);
}
function renderThemes(){
  const grid=$('#themes-grid'); const empty=$('#themes-empty');
  if(!grid) return;
  grid.innerHTML='';
  if(!THEMES.length){
    if(empty){ empty.textContent=T('themes_empty','No themes available yet - check back soon.'); empty.classList.remove('hidden'); }
    return;
  }
  if(empty) empty.classList.add('hidden');
  const frag=document.createDocumentFragment();
  THEMES.forEach((th)=>{
    const card=document.createElement('div'); card.className='card in theme-card';
    const badge=T('theme_badge','Instant Download');
    card.innerHTML=`<div class="card-media">`
      + (th.preview_url
        ? `<img src="${th.preview_url}" alt="${sanitize(th.name)}" loading="lazy" decoding="async" onerror="this.style.opacity=.25">`
        : `<div style="display:grid;place-items:center;height:100%;color:var(--text-muted);font-weight:700">No preview</div>`)
      + `<div class="overlay"><span class="tag">${sanitize(badge)}</span>`
      + `<div style="font-size:15px;font-weight:800;margin-top:6px">${sanitize(th.name)}</div>`
      + `<div class="result" style="font-size:15px">${sanitize(fxThemePrice(th))}</div></div></div>`
      + `<div class="theme-body"><p class="theme-desc">${sanitize((th.description||'').slice(0,120))}</p>`
      + `<div class="theme-actions">`
      + `<button class="btn btn-ghost theme-preview-btn" type="button">${sanitize(T('theme_preview_label','Preview'))}</button>`
      + (th.demo_url ? `<a class="btn btn-ghost theme-demo-btn" href="${sanitize(th.demo_url)}" target="_blank" rel="noopener">${sanitize(T('theme_demo_label','Live Demo'))} ↗</a>` : '')
      + `<a class="btn btn-primary" href="/checkout?kind=theme&item=${encodeURIComponent(th.slug)}&currency=${encodeURIComponent(FX.currency)}">${sanitize(T('theme_buy_label','Buy Now'))} →</a>`
      + `</div></div>`;
    card.querySelector('.theme-preview-btn').addEventListener('click', (e)=>{ e.stopPropagation(); openThemeModal(th); });
    card.querySelector('.theme-demo-btn')?.addEventListener('click', (e)=>{ e.stopPropagation(); track('cta_click','theme-demo-'+th.slug); });
    card.querySelector('.theme-actions a[href*="checkout"]').addEventListener('click', ()=>track('cta_click','theme-buy-'+th.slug,{price:th.price_text}));
    card.addEventListener('click', ()=> openThemeModal(th));
    frag.appendChild(card);
  });
  grid.appendChild(frag);
}
// ---- Custom offers (Fiverr-style: admin sets a custom price, buyer orders in one click) ----
let OFFERS=[];
async function loadOffers(){
  try{
    const r=await fetch('/api/offers'); OFFERS=await r.json();
  }catch{ OFFERS=[]; }
  renderOffers();
}
function offerPrice(o){
  if(!o || !(Number(o.price_cents) > 0)) return (o && o.price_text) || '';
  const c = fxConvertFrom(Number(o.price_cents), o.currency || 'USD', FX.currency);
  return fxFormat(c.amount_cents, c.currency);
}
function renderOffers(){
  const grid=$('#offers-grid'); const empty=$('#offers-empty');
  if(!grid) return;
  grid.innerHTML='';
  if(!OFFERS.length){
    if(empty){ empty.textContent=T('offers_empty','No custom offers right now - chat with us and we will create one for you.'); empty.classList.remove('hidden'); }
    return;
  }
  if(empty) empty.classList.add('hidden');
  const cta=T('offers_cta_label','Order Now');
  OFFERS.forEach((o)=>{
    const el=document.createElement('div'); el.className='price-card';
    const disp=offerPrice(o);
    el.innerHTML=`<div class="eyebrow" style="margin:0">${sanitize(o.title)}</div>`
      + `<div class="price" title="${sanitize(o.price_text || '')}">${sanitize(disp)}</div>`
      + (o.delivery_label?`<div class="sub" style="margin:0 0 6px;font-size:12px">⏱ ${sanitize(o.delivery_label)}</div>`:'')
      + `<p class="sub" style="margin:0 0 10px;font-size:13px">${sanitize((o.description||'').slice(0,220))}</p>`
      + `<a class="btn btn-primary btn-glow" href="/checkout?kind=offer&item=${encodeURIComponent(o.slug)}&currency=${encodeURIComponent(FX.currency)}" style="margin-top:auto">${sanitize(cta)} →</a>`;
    el.querySelector('a').addEventListener('click',()=>track('cta_click','offer-'+o.slug,{price:disp}));
    grid.appendChild(el);
  });
}
function openThemeModal(th){
  const item={ id:'theme-'+th.slug, category:'Theme', caption:th.name,
    result_stat:fxThemePrice(th)+' • '+T('theme_badge','Instant Download'),
    case_study_text:th.description||'', url:th.preview_url||'' };
  openModal(item, [item, ...MODAL_ITEMS.filter(m=>String(m.id).indexOf('theme-')!==0)]);
  const cta=$('#modal-cta');
  if(cta){ cta.textContent=T('theme_buy_label','Buy Now')+'  '; cta.target=''; cta.href='/checkout?kind=theme&item='+encodeURIComponent(th.slug)+'&currency='+encodeURIComponent(FX.currency); cta.onclick=()=>track('cta_click','theme-modal-buy-'+th.slug); }
  const demo=$('#modal-demo');
  if(demo){
    if(th.demo_url){
      demo.href=th.demo_url; demo.onclick=()=>track('cta_click','theme-modal-demo-'+th.slug); demo.classList.remove('hidden');
    } else {
      demo.classList.add('hidden'); demo.removeAttribute('href'); demo.onclick=null;
    }
  }
}
function renderWhatWeDo(){
  const list = $('#whatwedo-list'); if(!list) return;
  const fallback = [
    { t: 'We build your store', d: 'A full online shop, set up and ready to sell.' },
    { t: 'We pick your products', d: "Researching what actually sells, so you're not guessing." },
    { t: 'We connect you with suppliers', d: 'The people who make and ship the products.' },
    { t: 'We set up the theme/design', d: 'Making the store look professional (theme cost depends on your budget).' },
    { t: 'We handle SEO', d: 'So your store can be found on Google.' },
    { t: 'We manage the day-to-day running', d: "You don't have to do the technical work." }
  ];
  const items = parseJSON(CONTENT.whatwedo_items, fallback);
  const rows = (Array.isArray(items) && items.length ? items : fallback).slice(0, 8);
  list.innerHTML = '';
  rows.forEach((it, i) => {
    const t = typeof it === 'string' ? it : (it.t || it.title || '');
    const d = typeof it === 'string' ? '' : (it.d || it.desc || '');
    const div = document.createElement('div');
    div.className = 'ds-step';
    div.innerHTML = `<div class="step-num">0${i + 1}</div><p><b>${sanitize(t)}</b>${d ? `<span>${sanitize(d)}</span>` : ''}</p>`;
    list.appendChild(div);
  });
}
function renderMentorship(){
  const bullets=parseJSON(CONTENT.mentorship_bullets, ["Weekly 1:1 strategy calls until first sale","Ad account setup & first campaign launch together","Product testing framework & kill/scale rules","Store CRO audits & A/B tests"]);
  const ul=$('#mentorship-bullets'); if(!ul) return; ul.innerHTML='';
  bullets.forEach(b=>{ const li=document.createElement('li'); li.textContent=b; ul.appendChild(li); });
  const waNum=CONTENT.whatsapp_number||'447411200927';
  const waMsg=CONTENT.pricing_mentorship_whatsapp||'Hi Nexatech! Tell me about the Mentorship (Results Before Payment).';
  const a=$('#mentorship-wa'); if(a){ a.href=whatsappLink(waNum, waMsg); a.addEventListener('click',()=>track('cta_click','mentorship-wa')); }
}
function renderFAQ(){
  const items=parseJSON(CONTENT.faq_items, []);
  const list=$('#faq-list'); if(!list) return; list.innerHTML='';
  items.forEach((it, idx)=>{
    const div=document.createElement('div'); div.className='faq-item'+(idx===0?' open':'');
    div.innerHTML=`<button class="faq-q" aria-expanded="${idx===0}"><span>${sanitize(it.q)}</span><span class="chev">⌄</span></button><div class="faq-a"><div style="color:var(--text-muted);font-size:14px">${sanitize(it.a)}</div></div>`;
    const btn=div.querySelector('button');
    btn.addEventListener('click',()=>{
      const open=div.classList.contains('open');
      $$('.faq-item').forEach(d=>d.classList.remove('open'));
      $$('.faq-q').forEach(b=>b.setAttribute('aria-expanded','false'));
      if(!open){ div.classList.add('open'); btn.setAttribute('aria-expanded','true'); }
    });
    list.appendChild(div);
  });
}
function parseJSON(v, fallback){
  if(Array.isArray(v)) return v;
  if(typeof v==='string'){ try{const p=JSON.parse(v); return Array.isArray(p)?p:fallback;}catch{return fallback;}}
  return fallback;
}

// Lead Form multi-step
let currentStep=1;
const totalSteps=3;
function showStep(n){
  currentStep=n;
  $$('#lead-form [data-step]').forEach(el=>{
    const s=parseInt(el.dataset.step,10);
    el.classList.toggle('hidden', s!==n);
  });
  $('#bar1').classList.toggle('on', n>=1);
  $('#bar2').classList.toggle('on', n>=2);
  $('#bar3').classList.toggle('on', n>=3);
  const labels=[T('form_step_1','Step 1 of 3 - Vision'),T('form_step_2','Step 2 of 3 - Qualification'),T('form_step_3','Step 3 of 3 - Contact & Delivery')];
  $('#step-indicator').textContent=labels[n-1];
  $('#btn-prev').classList.toggle('hidden', n===1);
  $('#btn-next').classList.toggle('hidden', n===totalSteps);
  $('#btn-submit').classList.toggle('hidden', n!==totalSteps);
}
function validateStep(n){
  let ok=true;
  const container=document.querySelector(`#lead-form [data-step="${n}"]`);
  if(!container) return true;
  const fields=container.querySelectorAll('[required]');
  fields.forEach(inp=>{
    const field=inp.closest('.field');
    let valid=true;
    if(inp.type==='checkbox') valid=inp.checked;
    else if(inp.type==='email') valid=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inp.value.trim());
    else if(inp.name==='whatsapp') valid=isValidPhone(inp.value);
    else valid=inp.value.trim()!=='';
    if(field) field.classList.toggle('invalid', !valid);
    if(!valid) ok=false;
  });
  return ok;
}
function initLeadForm(){
  $('#btn-next')?.addEventListener('click', ()=>{
    $('#form-msg').textContent = '';
    if(!validateStep(currentStep)){
      // Make the problem obvious: jump to the first missing field, focus it.
      const bad = document.querySelector(`#lead-form [data-step="${currentStep}"] .field.invalid input, #lead-form [data-step="${currentStep}"] .field.invalid select, #lead-form [data-step="${currentStep}"] .field.invalid textarea`);
      if(bad){
        try{ bad.scrollIntoView({ behavior: 'smooth', block: 'center' }); }catch{}
        setTimeout(() => { try{ bad.focus({ preventScroll: true }); }catch{} }, 350);
      }
      $('#form-msg').style.color = '#EF4444';
      $('#form-msg').textContent = T('form_incomplete', 'Please fill the highlighted fields to continue →');
      return;
    }
    if(currentStep<totalSteps) { track('form_next', 'step'+currentStep); showStep(currentStep+1); }
  });
  $('#btn-prev')?.addEventListener('click', ()=> showStep(currentStep-1));
  document.querySelector('select[name="preferredNiche"]')?.addEventListener('change', e=>{
    $('#other-niche-field').classList.toggle('hidden', e.target.value!=='Other');
  });
  document.querySelector('select[name="wasScammed"]')?.addEventListener('change', e=>{
    $('#scam-details-field').classList.toggle('hidden', e.target.value!=='yes');
  });
  let started=false;
  $('#lead-form')?.addEventListener('input', ()=>{ const m=$('#form-msg'); if(m) m.textContent=''; });
  $('#lead-form')?.addEventListener('focusin', ()=>{
    if(!started){ started=true; track('form_start','lead_form'); }
  });
  $('#lead-form')?.addEventListener('submit', async e=>{
    e.preventDefault();
    if(!validateStep(3)) return;
    const fd=new FormData(e.target);
    const wa_code=fd.get('wa_code')||'+234';
    const wa_raw=fd.get('whatsapp')||'';
    const fullWA = String(wa_raw).startsWith('+')? wa_raw : wa_code + String(wa_raw).replace(/^0+/,'');
    const payload={
      name: fd.get('name')?.trim(),
      storeName: fd.get('storeName')?.trim(),
      preferredNiche: fd.get('preferredNiche'),
      preferredNicheOther: fd.get('preferredNicheOther')||'',
      investmentRange: fd.get('investmentRange'),
      storeStatus: fd.get('storeStatus'),
      wasScammed: fd.get('wasScammed'),
      scamDetails: fd.get('scamDetails')||'',
      whatsapp: String(fullWA).trim(),
      email: fd.get('email')?.trim(),
      preferredContactTime: fd.get('preferredContactTime')||'',
      source: fd.get('source')||'',
      trafficPlan: fd.get('trafficPlan')||'',
      consent: fd.get('consent')==='on' || fd.get('consent')==='true' || !!fd.get('consent'),
      submittedAt: new Date().toISOString(),
      pageUrl: location.href,
      sessionId,
      utm: getUTM(),
      honeypot: fd.get('honeypot')||''
    };
    const btn=$('#btn-submit');
    const msg=$('#form-msg');
    btn.disabled=true; btn.textContent=T('form_submitting','Submitting...'); msg.textContent='';
    try{
      const res=await fetch('/api/leads',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const j=await res.json();
      if(!res.ok) throw new Error(j.error||'Submission failed');
      msg.style.color='var(--success)';
      const emailEcho = payload.email ? ' '+T('form_success_email_note',"We've sent details to {email} - please check your inbox (and spam folder).").replace('{email}', payload.email) : '';
      msg.textContent=(j.message||'Application received.') + emailEcho;
      e.target.reset(); showStep(1);
      track('form_complete','lead_form',{leadId:j.leadId});
    }catch(err){
      msg.style.color='#EF4444'; msg.textContent=err.message || 'Something went wrong. Please try again or chat on WhatsApp.';
    }finally{
      btn.disabled=false; btn.textContent=T('form_submit','Submit Application & Start Chat');
    }
  });
  showStep(1);
}

// Hero 2D particle network (lite: fewer dots, no line-mesh, pauses offscreen)
function initParticles(){
  const canvas=$('#hero-particles'); if(!canvas) return;
  if(reducedMotion() || innerWidth<=768) { canvas.style.display='none'; return; }
  const ctx=canvas.getContext('2d');
  const dpr=1;
  let w,h, particles=[], raf=0, hidden=false, heroVisible=true;
  const count = 16;
  function resize(){
    w=canvas.clientWidth||canvas.parentElement.clientWidth; h=canvas.clientHeight||canvas.parentElement.clientHeight;
    canvas.width=w*dpr; canvas.height=h*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  function rand(a,b){return a+Math.random()*(b-a);}
  function init(){
    particles=[];
    for(let i=0;i<count;i++){
      particles.push({x:rand(0,w), y:rand(0,h), vx:rand(-.25,.25), vy:rand(-.25,.25), r:rand(1.2,2.2)});
    }
  }
  document.addEventListener('visibilitychange', ()=>{
    hidden=document.hidden;
    if(!hidden && heroVisible) loop();
    else cancelAnimationFrame(raf);
  });
  try{ new IntersectionObserver(es=>{ es.forEach(e=>{ heroVisible=e.isIntersecting; if(heroVisible && !hidden) loop(); else cancelAnimationFrame(raf); }); },{threshold:.05}).observe($('#hero')); }catch{}
  function loop(){
    if(hidden || !heroVisible) return;
    cancelAnimationFrame(raf);
    raf=requestAnimationFrame(loop);
    ctx.clearRect(0,0,w,h);
    for(let i=0;i<particles.length;i++){
      const p=particles[i];
      p.x+=p.vx; p.y+=p.vy;
      if(p.x<0||p.x>w) p.vx*=-1;
      if(p.y<0||p.y>h) p.vy*=-1;
    }
    particles.forEach(p=>{
      ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
      ctx.fillStyle='rgba(0,209,255,.7)';
      ctx.fill();
    });
  }
  resize(); init(); loop();
  addEventListener('resize', ()=>{ resize(); init(); });
}

// Chips loop
function initChips(){
  const chips=[$('#chip-1'),$('#chip-2'),$('#chip-3')];
  let idx=0;
  function show(){
    chips.forEach(c=>c && c.classList.remove('show'));
    const cur=chips[idx];
    if(cur){ cur.classList.add('show'); }
    idx=(idx+1)%chips.length;
  }
  show(); setInterval(show, 3200);
}

// Testimonials infinite conveyor - slides 1 card left every 3.4s,
// then sends that card to the back to fetch the next one (seamless loop).
// Shows 3-up desktop / 2 tablet / 1 mobile. Pause on hover/touch/offscreen.
let __testiTimer=null, __testiIdx=0;
function initTestiCarousel(){
  const track=$('#testi-grid');
  const viewport=$('#testi-viewport');
  const dotsBox=$('#testi-dots');
  if(!track||!viewport) return;
  // cleanup previous run (re-render)
  if(__testiTimer){ clearInterval(__testiTimer); __testiTimer=null; }
  track.style.transform='';
  function perView(){ return innerWidth<=640?1:innerWidth<=1024?2:3; }
  // Always loop: duplicate cards when admin only added 1-2 items (default seed has 2)
  let originals=[...track.children];
  if(originals.length===0) return;
  if(originals.length<=perView()){
    const need=perView()+2-originals.length;
    for(let i=0;i<need;i++){
      const clone=originals[i%originals.length].cloneNode(true);
      clone.classList.add('in');
      track.appendChild(clone);
    }
  }
  const cards=[...track.children];
  track.classList.add('testi-track');
  $('#testi-prev')?.style.setProperty('display','');
  $('#testi-next')?.style.setProperty('display','');
  cards.forEach(c=>{ c.classList.add('in'); c.classList.remove('reveal'); });
  const total=cards.length;
  const dotsTotal=originals.length;
  __testiIdx=0;
  function stepW(){
    const first=track.children[0];
    if(!first) return 300;
    const gap=parseFloat(getComputedStyle(track).columnGap||getComputedStyle(track).gap||'16')||16;
    return first.getBoundingClientRect().width+gap;
  }
  function renderDots(){
    if(!dotsBox) return;
    dotsBox.innerHTML='';
    for(let i=0;i<dotsTotal;i++){
      const d=document.createElement('i');
      if(i===__testiIdx%dotsTotal) d.classList.add('on');
      d.addEventListener('click', ()=>{ goTo(i); });
      dotsBox.appendChild(d);
    }
  }
  renderDots();
  let animating=false, inView=true, hovering=false;
  new IntersectionObserver(es=>{ es.forEach(e=>{ inView=e.isIntersecting; }); },{threshold:.1}).observe($('#testimonials'));
  function slideNext(){
    if(animating||document.hidden||!inView||hovering||reducedMotion()) return;
    animating=true;
    const w=stepW();
    track.style.transition='transform .6s cubic-bezier(.2,.8,.2,1)';
    track.style.transform=`translateX(${-w}px)`;
    setTimeout(()=>{
      // send front card to back to get next one
      track.appendChild(track.children[0]);
      track.style.transition='none';
      track.style.transform='translateX(0)';
      void track.offsetWidth; // reflow
      track.style.transition='';
      __testiIdx=(__testiIdx+1)%dotsTotal;
      renderDots();
      animating=false;
    }, 620);
  }
  function slidePrev(){
    if(animating) return;
    animating=true;
    const w=stepW();
    // pull last card to front instantly, then slide back to 0
    track.insertBefore(track.children[track.children.length-1], track.children[0]);
    track.style.transition='none';
    track.style.transform=`translateX(${-w}px)`;
    void track.offsetWidth;
    requestAnimationFrame(()=>{
      track.style.transition='transform .6s cubic-bezier(.2,.8,.2,1)';
      track.style.transform='translateX(0)';
      setTimeout(()=>{
        __testiIdx=(__testiIdx-1+dotsTotal)%dotsTotal;
        renderDots();
        animating=false;
      }, 620);
    });
  }
  function goTo(i){
    if(animating) return;
    let diff=(i-__testiIdx+dotsTotal)%dotsTotal;
    if(diff===0) return;
    // step forward diff times with quick chaining
    (function step(){
      if(diff--<=0) return;
      slideNext();
      setTimeout(()=>{ if(diff>0) step(); }, 680);
    })();
  }
  const prevBtn=$('#testi-prev'), nextBtn=$('#testi-next');
  if(prevBtn) prevBtn.onclick=()=>{ slidePrev(); restart(); };
  if(nextBtn) nextBtn.onclick=()=>{ slideNext(); restart(); };
  viewport.onmouseenter=()=>{ hovering=true; };
  viewport.onmouseleave=()=>{ hovering=false; };
  viewport.ontouchstart=()=>{ hovering=true; };
  viewport.ontouchend=()=>{ setTimeout(()=>{ hovering=false; }, 2000); };
  // swipe
  let sx=null;
  viewport.addEventListener('touchstart', e=>{ sx=e.touches[0].clientX; }, {passive:true});
  viewport.addEventListener('touchend', e=>{
    if(sx===null) return;
    const dx=e.changedTouches[0].clientX-sx;
    if(Math.abs(dx)>40){ dx<0?slideNext():slidePrev(); restart(); }
    sx=null;
  }, {passive:true});
  function restart(){
    if(__testiTimer) clearInterval(__testiTimer);
    if(!reducedMotion()) __testiTimer=setInterval(slideNext, 3400);
  }
  restart();
  addEventListener('resize', ()=>{
    track.style.transition='none';
    track.style.transform='translateX(0)';
    void track.offsetWidth;
    track.style.transition='';
  });
}

// Header scroll + drawer + progress
function initHeader(){
  const h=$('#header');
  const drawer=$('#drawer');
  const burger=$('#hamburger');
  if(h) window.addEventListener('scroll', ()=>{ h.classList.toggle('scrolled', window.scrollY>16); }, {passive:true});
  const setDrawer=open=>{
    if(!drawer) return;
    drawer.classList.toggle('open', open);
    if(burger) burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.classList.toggle('drawer-open', open);
  };
  burger?.addEventListener('click', ()=> setDrawer(!drawer?.classList.contains('open')));
  $('#drawer-close')?.addEventListener('click', ()=> setDrawer(false));
  drawer?.addEventListener('click', e=>{ if(e.target===drawer) setDrawer(false); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape') setDrawer(false); });
  drawer?.querySelectorAll('a').forEach(a=> a.addEventListener('click', ()=> setDrawer(false)));
}

// Reveal - everything visible instantly (CSS has no hidden state anymore).
// Old version kept a 2s setInterval + 1200ms fallback timer running forever.
function initReveal(){
  try{
    document.querySelectorAll('.step').forEach(s=> s.classList.add('in'));
    const pl = $('#progress-line');
    if(pl){ pl.style.transform='scaleX(1)'; pl.classList.add('on'); }
    $$('.reveal, .proof-card, .testi, .team-card, .card').forEach(el=> el.classList.add('in'));
  }catch{}
}

// Chatbot - persists reload (sessionStorage), new tab fresh, with New/Recent/WhatsApp
function initChat(){
  const btn=$('#chat-btn'), win=$('#chat-win'), close=$('#chat-close'), input=$('#chat-input'), send=$('#chat-send'), body=$('#chat-body');
  if(!btn||!win||!input||!send||!body) return;
  const newBtn=$('#chat-new'), recentBtn=$('#chat-recent'), recentList=$('#chat-recent-list');
  const CHAT_KEY = 'nexatech_chat_history';
  const RECENT_KEY = 'nexatech_recent_chats';
  function saveHistory(){
    try{
      const msgs=[...body.querySelectorAll('.msg')].map(el=>({cls:el.className, html:el.innerHTML, text:el.textContent}));
      sessionStorage.setItem(CHAT_KEY, JSON.stringify(msgs));
    }catch{}
  }
  function getRecents(){ try{ return JSON.parse(localStorage.getItem(RECENT_KEY)||'[]'); }catch{ return []; } }
  function saveRecents(list){ try{ localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0,10))); }catch{} }
  function archiveCurrent(){
    try{
      const msgs=[...body.querySelectorAll('.msg')].map(el=>({cls:el.className, html:el.innerHTML, text:el.textContent}));
      const hasUser = msgs.some(m=>m.cls.includes('user'));
      if(!hasUser) return;
      const title = (msgs.find(m=>m.cls.includes('user'))?.text || 'Chat').slice(0,36);
      const recents=getRecents();
      recents.unshift({id:Date.now(), title, msgs, time:new Date().toLocaleString()});
      saveRecents(recents);
    }catch{}
  }
  function renderRecent(){
    if(!recentList) return;
    const recents=getRecents();
    if(recents.length===0){ recentList.innerHTML='<div style="padding:8px;font-size:12px;color:#94A3B8">'+sanitize(T('chat_no_recent','No recent chats yet - start a conversation first.'))+'</div>'; return; }
    recentList.innerHTML='';
    recents.forEach(r=>{
      const div=document.createElement('div');
      div.style.cssText='padding:8px 10px;border-bottom:1px solid var(--border);cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px';
      div.innerHTML=`<div style="flex:1;min-width:0"><div style="font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${sanitize(r.title)}</div><div style="font-size:10px;color:#94A3B8">${sanitize(r.time)}</div></div><button style="font-size:10px;padding:4px 8px;border-radius:999px;border:1px solid #E2E8F0;background:#fff;cursor:pointer" data-load="${r.id}">Load</button><button style="font-size:10px;padding:4px 6px;border:none;background:transparent;color:#F87171;cursor:pointer" data-del="${r.id}">✕</button>`;
      div.querySelector('[data-load]')?.addEventListener('click', ()=>{
        body.innerHTML='';
        r.msgs.forEach(m=>{ const d=document.createElement('div'); d.className=m.cls; d.innerHTML=m.html; body.appendChild(d); });
        body.scrollTop=body.scrollHeight;
        saveHistory();
        recentList.style.display='none';
        win.classList.add('open');
      });
      div.querySelector('[data-del]')?.addEventListener('click', (e)=>{
        e.stopPropagation();
        const filtered=getRecents().filter(x=>String(x.id)!==String(r.id));
        saveRecents(filtered);
        renderRecent();
      });
      recentList.appendChild(div);
    });
  }
  const IDENTITY_KEY = 'nexatech_chat_identity';
  function getIdentity(){ try{ const o=JSON.parse(localStorage.getItem(IDENTITY_KEY)||'null'); if(o && o.name && o.email) return o; }catch{} return null; }
  function setIdentity(name,email){ try{ localStorage.setItem(IDENTITY_KEY, JSON.stringify({name, email})); }catch{} }
  function clearIdentity(){ try{ localStorage.removeItem(IDENTITY_KEY); }catch{} }
  function escId(s){ const d=document.createElement('div'); d.textContent=String(s||''); return d.innerHTML; }
  function setChatEnabled(on){ try{ input.disabled=!on; send.disabled=!on; }catch{} }
  function bindQuick(){ body.querySelectorAll('.quick button').forEach(b=> b.addEventListener('click', ()=>{ input.value=b.dataset.q; sendMsg(); })); }
  function chatQs(){
    return [
      T('chat_quick_1','What is included in Pro?'),
      T('chat_quick_2','How long to launch?'),
      T('chat_quick_3','Do I own the store?')
    ];
  }
  function quickHtml(){
    return '<div class="quick">'+chatQs().map(q=>`<button data-q="${sanitize(q)}">${sanitize(q)}</button>`).join('')+'</div>';
  }
  function showGreeting(){
    const id=getIdentity();
    const first=id ? escId(String(id.name).split(' ')[0]) : 'there';
    const greet=T('chat_greeting','Hi {name}! I am the Nexatech assistant. Ask me about packages, timelines, or proof - or tap a quick question below.').replace('{name}', first);
    body.innerHTML=`<div class="msg bot">${sanitize(greet)}</div>`+quickHtml()+`<div style="font-size:10px;color:#94A3B8;padding:2px 4px">${sanitize(T('chat_chatting_as','Chatting as'))} <b>${id?escId(id.name):''}</b>${id?' ('+escId(id.email)+')':''} <button id="chat-switch-id" style="border:none;background:none;color:#7C3AED;cursor:pointer;font-size:10px;text-decoration:underline">${sanitize(T('chat_switch','switch'))}</button></div>`;
    bindQuick();
    body.querySelector('#chat-switch-id')?.addEventListener('click', ()=>{ clearIdentity(); showGate(); });
    setChatEnabled(true);
    saveHistory();
  }
  function showGate(){
    setChatEnabled(false);
    body.innerHTML=`<div class="msg bot">${sanitize(T('chat_gate_intro','Hi! Before we start, please tell us your name and email so we can follow up.'))}</div>
    <div id="chat-gate" style="display:grid;gap:8px;background:#fff;border:1px solid var(--border);border-radius:14px;padding:12px">
      <label style="display:grid;gap:4px;font-size:11px;font-weight:700;color:var(--text-muted)">${sanitize(T('chat_gate_name_label','YOUR NAME'))}<input id="chat-gate-name" placeholder="${sanitize(T('form_ph_name','Ada Lovelace'))}" style="padding:10px 12px;border:1px solid var(--border);border-radius:10px;outline:none"></label>
      <label style="display:grid;gap:4px;font-size:11px;font-weight:700;color:var(--text-muted)">${sanitize(T('chat_gate_email_label','EMAIL'))}<input id="chat-gate-email" type="email" placeholder="${sanitize(T('form_ph_email','you@example.com'))}" style="padding:10px 12px;border:1px solid var(--border);border-radius:10px;outline:none"></label>
      <div id="chat-gate-err" style="font-size:11px;color:#EF4444;min-height:14px"></div>
      <button id="chat-gate-start" class="btn btn-primary" style="justify-content:center">${sanitize(T('chat_gate_start','Start Chat'))} →</button>
    </div>`;
    const start=()=>{
      const n=body.querySelector('#chat-gate-name')?.value?.trim()||'';
      const e=body.querySelector('#chat-gate-email')?.value?.trim()||'';
      const err=body.querySelector('#chat-gate-err');
      if(n.length<2){ if(err) err.textContent=T('chat_gate_err_name','Please enter your name.'); return; }
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)){ if(err) err.textContent=T('chat_gate_err_email','Please enter a valid email.'); return; }
      setIdentity(n,e);
      showGreeting();
      try{ win.classList.add('open'); }catch{}
    };
    body.querySelector('#chat-gate-start')?.addEventListener('click', start);
    body.querySelector('#chat-gate-email')?.addEventListener('keydown', ev=>{ if(ev.key==='Enter'){ ev.preventDefault(); start(); } });
    body.querySelector('#chat-gate-name')?.addEventListener('keydown', ev=>{ if(ev.key==='Enter'){ ev.preventDefault(); body.querySelector('#chat-gate-email')?.focus(); } });
    try{ setTimeout(()=> body.querySelector('#chat-gate-name')?.focus(), 100); }catch{}
  }
  try{ sessionStorage.removeItem(CHAT_KEY); }catch{}
  if(getIdentity()) showGreeting(); else showGate();
  btn.addEventListener('click', ()=> win.classList.toggle('open'));
  close.addEventListener('click', ()=> win.classList.remove('open'));
  newBtn?.addEventListener('click', ()=>{
    archiveCurrent();
    try{ sessionStorage.removeItem(CHAT_KEY); }catch{}
    if(getIdentity()) showGreeting(); else showGate();
    body.scrollTop=0;
  });
  recentBtn?.addEventListener('click', ()=>{
    const isOpen = recentList.style.display!=='none';
    if(isOpen){ recentList.style.display='none'; }
    else { renderRecent(); recentList.style.display='block'; }
  });
  const waLink = $('#chat-whatsapp');
  if(waLink){
    const updWa = ()=>{ if(CONTENT.whatsapp_number) waLink.href=whatsappLink(CONTENT.whatsapp_number, 'Hi Nexatech!'); };
    setTimeout(updWa, 1500);
  }
  function createWhatsAppButton(userText){
    const waNum = CONTENT.whatsapp_number || '447411200927';
    const customMsg = `Hi Nexatech 👋, ${userText}`.slice(0,800);
    const url = whatsappLink(waNum, customMsg);
    const a=document.createElement('a');
    a.href=url; a.target='_blank'; a.rel='noopener';
    a.className='chat-wa-btn';
    a.textContent=T('chat_wa_continue','Continue on WhatsApp')+' →';
    a.setAttribute('aria-label',T('chat_wa_continue','Continue on WhatsApp'));
    a.style.cssText='display:inline-flex;align-items:center;justify-content:center;max-width:100%;box-sizing:border-box;word-break:break-word;white-space:normal;overflow-wrap:anywhere;margin-top:8px;padding:10px 14px;border-radius:999px;background:var(--primary);color:#fff;font-weight:700;font-size:13px;text-decoration:none;box-shadow:0 6px 14px rgba(11,18,32,.12);';
    return a;
  }
  function shouldShowWhatsAppButton(replyText, userText, apiJson){
    if(apiJson && apiJson.fallback) return true;
    if(/wa\.me/i.test(replyText||'') || /https?:\/\/wa\.me/i.test(apiJson?.reply||'')) return true;
    if(/continue on whatsapp|tap the button below|whatsapp with (ifeoluwa|saheed)|tap below/i.test(replyText||'')) return true;
    if(/how (do|to) (i )?(get )?started|how much|want.*mentorship|hire|get started|how do we begin|want to start/i.test(userText||'')) return true;
    return false;
  }
  let isSending=false;
  async function sendMsg(){
    const id=getIdentity();
    if(!id){ showGate(); return; }
    if(isSending) return;
    const text=input.value.trim(); if(!text) return;
    isSending=true; send.disabled=true; input.disabled=true;
    const userQuestion = text;
    const history = [...body.querySelectorAll('.msg')].slice(-12).map(el=>{
      const isUser = el.classList.contains('user');
      if(el.classList.contains('quick')) return null;
      const t = el.textContent.trim();
      if(!t) return null;
      return { role: isUser ? 'user' : 'model', text: t.slice(0,2000) };
    }).filter(Boolean).slice(-10);
    const u=document.createElement('div'); u.className='msg user'; u.textContent=text; body.appendChild(u);
    input.value=''; body.scrollTop=body.scrollHeight;
    saveHistory();
    track('chat_message','chat', {text});
    const typing=document.createElement('div'); typing.className='msg bot typing-bubble';
    typing.innerHTML='<span class="tdot"></span><span class="tdot"></span><span class="tdot"></span>';
    body.appendChild(typing); body.scrollTop=body.scrollHeight;
    try{
      const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:text, sessionId, history, pageUrl: location.href, name: id.name, email: id.email})});
      const j=await r.json();
      const bot=document.createElement('div'); bot.className='msg bot';
      let replyText = j.reply || j.error || T('chat_offline','Not available right now - tap below to chat on WhatsApp.');
      replyText = replyText.replace(/https?:\/\/wa\.me[^\s"'\)]+/gi, '').replace(/https?:\/\/wa\.me[^\s]*/gi, '').replace(/\[WHATSAPP[^\]]*\]/gi, '').trim();
      replyText = replyText.replace(/\s{2,}/g,' ').trim();
      bot.textContent = replyText || T('chat_offline','Not available right now - tap below to chat on WhatsApp.');
      if(shouldShowWhatsAppButton(replyText, userQuestion, j) || j.fallback){
        const b2 = createWhatsAppButton(userQuestion);
        bot.appendChild(document.createElement('br'));
        bot.appendChild(b2);
      }
      body.appendChild(bot);
    }catch{
      const bot=document.createElement('div'); bot.className='msg bot'; bot.textContent=T('chat_offline','Not available right now - tap below to chat on WhatsApp.');
      const b2 = createWhatsAppButton(userQuestion);
      bot.appendChild(document.createElement('br'));
      bot.appendChild(b2);
      body.appendChild(bot);
    } finally {
      try{ typing.remove(); }catch{}
      isSending=false; send.disabled=false; input.disabled=false; try{ input.focus(); }catch{}
    }
    body.scrollTop=body.scrollHeight;
    saveHistory();
  }
  send.addEventListener('click', sendMsg);
  input.addEventListener('keydown', e=>{ if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); sendMsg(); } });
  saveHistory();
  const FINISH_KEY = 'nexatech_chat_followup_sent_';
  function followupSentFlag(){ try{ return sessionStorage.getItem(FINISH_KEY + sessionId) === '1'; }catch{ return false; } }
  function markFollowupSent(){ try{ sessionStorage.setItem(FINISH_KEY + sessionId, '1'); }catch{} }
  let idleTimer = null;
  function notifyChatFinished(reason){
    try{
      if(followupSentFlag()) return;
      const id = getIdentity();
      if(!id || !id.email) return;
      const hasUser = !!body.querySelector('.msg.user');
      if(!hasUser) return;
      markFollowupSent();
      const payload = JSON.stringify({ sessionId });
      if(reason === 'hide' && navigator.sendBeacon){
        try{ navigator.sendBeacon('/api/chat/finish', new Blob([payload], {type:'application/json'})); return; }catch{}
      }
      fetch('/api/chat/finish', { method:'POST', headers:{'Content-Type':'application/json'}, body: payload }).catch(()=>{});
    }catch{}
  }
  function resetIdleTimer(){
    try{ if(idleTimer) clearTimeout(idleTimer); }catch{}
    idleTimer = setTimeout(()=> notifyChatFinished('idle'), 3*60*1000);
  }
  send.addEventListener('click', resetIdleTimer);
  input.addEventListener('keydown', ()=>{ try{ if(idleTimer) clearTimeout(idleTimer); }catch{} });
  try{
    const obs = new MutationObserver(()=> resetIdleTimer());
    obs.observe(body, { childList:true });
  }catch{}
  resetIdleTimer();
  window.addEventListener('beforeunload', ()=>{ try{ archiveCurrent(); }catch{} try{ notifyChatFinished('hide'); }catch{} });
  document.addEventListener('visibilitychange', ()=>{ if(document.hidden) try{ notifyChatFinished('hide'); }catch{} });
  newBtn?.addEventListener('click', ()=>{ try{ notifyChatFinished('new'); }catch{} try{ if(idleTimer) clearTimeout(idleTimer); }catch{} try{ sessionStorage.removeItem(FINISH_KEY + sessionId); }catch{} resetIdleTimer(); }, true);
}

// Init all - content first, feeds in parallel, 3D last (deferred)
// One failing widget must never kill the rest: each initializer is isolated,
// so a single device-specific error can't take down all buttons at once.
function safeInit(fn){
  try{ fn(); }catch(e){ console.error('init step failed:', e && e.message); }
}
(async function init(){
  safeInit(initCursor);
  safeInit(initScrollProgress);
  safeInit(initAmbientWebGL);
  safeInit(initHeader);
  safeInit(initLeadForm);
  safeInit(initReveal);
  safeInit(initChat);
  safeInit(initChips);
  try{ await loadContent(); }catch(e){ console.error('content load failed',e); }
  try{ await initFx(); }catch(e){ console.error('fx init failed',e); }
  safeInit(renderMarquee);
  safeInit(initReveal);
  // Portfolio + all media feeds concurrently (was sequential awaits)
  try{
    if(Promise.allSettled) await Promise.allSettled([loadPortfolio(), loadMedia()]);
    else for(const f of [loadPortfolio, loadMedia]){ try{ await f(); }catch(e){ console.error('feed failed', e && e.message); } }
  }
  catch(e){ console.error('feeds failed', e && e.message); }
  safeInit(initReveal);
  safeInit(initTilt);
  safeInit(initSpotlight);
  safeInit(initMagnetic);
  safeInit(initSmoothScroll);
  safeInit(initGsapReveals);
  // Heavy/deferred layers run after first paint so they never block content
  try{
    if('requestIdleCallback' in window) requestIdleCallback(()=>{ initParticles(); }, {timeout:2000});
    else setTimeout(()=>{ initParticles(); }, 800);
  }catch{ setTimeout(()=>{ try{ initParticles(); }catch{} }, 800); }
  setTimeout(()=>{ try{ window.ScrollTrigger?.refresh(); }catch{} }, 900);
  track('pageview','landing');
  try{
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onCh = e=>{
      if(e.matches) document.body.classList.add('reduced');
      else if(CONTENT.reduced_motion!=='true') document.body.classList.remove('reduced');
    };
    if(mq.addEventListener) mq.addEventListener('change', onCh);
    else if(mq.addListener) mq.addListener(onCh);
  }catch{}
})();

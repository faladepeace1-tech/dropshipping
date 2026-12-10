(function(){
  var host = document.getElementById('hero');
  var canvas = document.getElementById('hero-ripple');
  if(!host || !canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var ripples = [];
  var cap = 90;
  var w = 0, h = 0, dpr = 1;
  var raf = 0, last = 0;
  var running = false, inView = true;
  var ambientTimer = 0;
  var px = -1e4, py = -1e4;
  var greeted = false;

  function measure(){
    var rect = host.getBoundingClientRect();
    w = Math.max(1, Math.round(rect.width));
    h = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if(canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)){
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawn(x, y, big, ambient){
    if(!w || !h) return;
    if(ripples.length >= cap) ripples.shift();
    ripples.push({
      x: x,
      y: y,
      age: 0,
      life: big ? 2.9 : 1.9 + Math.random() * 0.9,
      maxR: big ? Math.min(560, Math.max(w, h) * 0.55) : 64 + Math.random() * 76,
      alpha: big ? 0.5 : ambient ? 0.26 : 0.36,
      rings: big ? 4 : 3,
      width: big ? 2.2 : 1.3,
      tint: Math.random() < (big ? 0.45 : 0.22)
    });
    kick();
  }

  function frame(now){
    raf = 0;
    if(!running) return;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for(var i = ripples.length - 1; i >= 0; i--){
      var r = ripples[i];
      r.age += dt;
      var t = r.age / r.life;
      if(t >= 1){ ripples.splice(i, 1); continue; }
      var radius = 6 + (r.maxR - 6) * (1 - Math.pow(1 - t, 3));
      var fade = 1 - t;
      var tone = r.tint ? '255,112,122' : '255,255,255';
      for(var k = 0; k < r.rings; k++){
        var rr = radius - k * (5 + r.maxR * 0.05);
        if(rr < 2) continue;
        var a = r.alpha * fade * fade * Math.pow(0.58, k);
        if(a < 0.008) continue;
        ctx.beginPath();
        ctx.arc(r.x, r.y, rr, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(0.5, r.width * fade * (1 - k * 0.18));
        ctx.strokeStyle = 'rgba(' + tone + ',' + a.toFixed(3) + ')';
        ctx.stroke();
      }
      if(t < 0.12){
        var ga = (1 - t / 0.12) * 0.3;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,' + ga.toFixed(3) + ')';
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    if(ripples.length) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function kick(){
    if(!running) return;
    if(!raf){
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  function schedule(){
    clearTimeout(ambientTimer);
    if(!running) return;
    ambientTimer = setTimeout(function(){
      if(running && inView && !document.hidden){
        spawn(w * (0.1 + Math.random() * 0.8), h * (0.14 + Math.random() * 0.72), false, true);
      }
      schedule();
    }, 2400 + Math.random() * 3200);
  }

  function start(){
    if(running) return;
    if(reduce && reduce.matches) return;
    running = true;
    measure();
    if(!greeted){
      greeted = true;
      spawn(w * 0.62, h * 0.38, false, true);
      spawn(w * 0.3, h * 0.62, false, true);
    }
    if(ripples.length) kick();
    schedule();
  }

  function stop(){
    running = false;
    if(raf){ cancelAnimationFrame(raf); raf = 0; }
    clearTimeout(ambientTimer);
    last = 0;
  }

  if('IntersectionObserver' in window){
    new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        inView = entry.isIntersecting;
        if(inView) start();
        else stop();
      });
    }, { threshold: 0 }).observe(host);
  } else {
    start();
  }

  if('ResizeObserver' in window){
    new ResizeObserver(measure).observe(host);
  } else {
    window.addEventListener('resize', measure, { passive: true });
  }

  document.addEventListener('visibilitychange', function(){
    if(document.hidden) stop();
    else if(inView) start();
  });

  if(reduce && reduce.addEventListener){
    reduce.addEventListener('change', function(){
      if(reduce.matches) stop();
      else if(inView) start();
    });
  }

  host.addEventListener('pointermove', function(e){
    if(!running || e.pointerType === 'touch') return;
    var rect = host.getBoundingClientRect();
    var x = e.clientX - rect.left;
    var y = e.clientY - rect.top;
    var dx = x - px, dy = y - py;
    if(dx * dx + dy * dy < 26 * 26) return;
    px = x;
    py = y;
    spawn(x, y, false, false);
  }, { passive: true });

  host.addEventListener('pointerdown', function(e){
    if(!running) return;
    var rect = host.getBoundingClientRect();
    var x = e.clientX - rect.left;
    var y = e.clientY - rect.top;
    spawn(x, y, true, false);
    spawn(x + (Math.random() - 0.5) * 56, y + (Math.random() - 0.5) * 56, false, false);
    spawn(x + (Math.random() - 0.5) * 110, y + (Math.random() - 0.5) * 110, false, false);
  }, { passive: true });

  measure();
})();

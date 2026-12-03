const $ = (sel, root = document) => root.querySelector(sel);

const RING_MS = 120000;
const POLL_MS = 1500;

export function createCallController({ role, api, toast, startPath, basePath }) {
  let call = null;
  let overlay = null;
  let els = null;
  let audioCtx = null;
  let ringTimer = null;
  let iceServers = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
    {
      urls: [
        'turn:openrelay.metered.ca:80',
        'turn:openrelay.metered.ca:443',
        'turn:openrelay.metered.ca:443?transport=tcp',
        'turns:openrelay.metered.ca:443?transport=tcp'
      ],
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ];
  let iceLoaded = false;
  let incomingWatch = null;

  function ensureAudioCtx() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch {
      return null;
    }
    return audioCtx;
  }
  document.addEventListener('pointerdown', ensureAudioCtx, { passive: true });

  function beep(kind) {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      if (kind === 'ring') {
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.setValueAtTime(660, t + 0.18);
      } else {
        osc.frequency.setValueAtTime(440, t);
      }
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(kind === 'ring' ? 0.22 : 0.06, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'ring' ? 0.5 : 0.6));
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.65);
    } catch {}
  }
  function startRingtone(kind) {
    stopRingtone();
    beep(kind);
    ringTimer = setInterval(() => beep(kind), kind === 'ring' ? 2200 : 3000);
  }
  function stopRingtone() {
    if (ringTimer) {
      clearInterval(ringTimer);
      ringTimer = null;
    }
  }
  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern || [320, 180, 320]);
    } catch {}
  }

  function initialsOf(name) {
    const clean = String(name || 'Nexatech').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }

  function closeOverlay() {
    if (overlay) {
      try { overlay.remove(); } catch {}
      overlay = null;
    }
    els = null;
    document.body.classList.remove('dm-call-open');
  }

  function controlButton(label, kind, handler, disabled = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dm-call-btn dm-call-btn-' + kind;
    btn.textContent = label;
    btn.disabled = !!disabled;
    btn.addEventListener('click', handler);
    return btn;
  }

  function videoSender(c) {
    if (!c || !c.pc) return null;
    if (c.videoSender) return c.videoSender;
    const sender = c.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) c.videoSender = sender;
    return sender || null;
  }

  async function setOutgoingVideo(c, track) {
    const sender = videoSender(c);
    if (!sender) return false;
    try {
      await sender.replaceTrack(track);
      return true;
    } catch {
      return false;
    }
  }

  function isInboxViewer(c) {
    return role === 'owner' && !!(c && c.remoteScreen) && !c.screenSharing;
  }

  function sendCameraState(c, active) {
    if (!c || !c.pc) return;
    sendSignal(c, 'camera', { active: !!active });
  }

  async function syncOutgoingCamera(c) {
    if (!c || !c.pc || c.screenSharing || c.screenPending || c.nativeScreenRequested) return;
    if (isInboxViewer(c)) {
      await setOutgoingVideo(c, null);
      sendCameraState(c, false);
      return;
    }
    const camera = c.localStream?.getVideoTracks?.()[0];
    if (camera) {
      await setOutgoingVideo(c, camera);
      sendCameraState(c, true);
    }
  }

  function applyRemoteVideoState(c) {
    if (!c || !overlay) return;
    overlay.classList.toggle('dm-call-remote-avatar', !!c.remoteCameraOff && !c.remoteScreen);
  }

  function setCallFocus(c, camera) {
    if (!c) return;
    c.focusCamera = !!camera;
    if (overlay) overlay.classList.toggle('dm-call-focus-camera', !!c.focusCamera);
  }

  function applyCallLayout(c) {
    if (!c || call !== c || !overlay) return;
    const sharing = !!(c.screenSharing || c.remoteScreen);
    overlay.classList.toggle('dm-call-sharing', sharing);
    overlay.classList.toggle('dm-call-local-sharing', !!c.screenSharing);
    overlay.classList.toggle('dm-call-remote-sharing', !!c.remoteScreen);
    if (!sharing) c.focusCamera = false;
    overlay.classList.toggle('dm-call-focus-camera', !!c.focusCamera);
    applyRemoteVideoState(c);
    if (c.status === 'accepted' && !c.screenSharing && !c.screenPending) {
      setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
    }
  }

  function renderControls() {
    if (!els || !els.controls) return;
    const c = call;
    els.controls.replaceChildren();
    if (!c) return;
    if (c.status === 'ringing') {
      if (c.from === role) {
        els.controls.appendChild(controlButton('Cancel', 'end', () => hangup('Call cancelled')));
      } else {
        els.controls.appendChild(controlButton('Decline', 'decline', () => decline()));
        els.controls.appendChild(controlButton('Accept', 'accept', () => accept()));
      }
      return;
    }
    els.controls.appendChild(controlButton(c.muted ? 'Unmute' : 'Mute', 'mute', toggleMute));
    if (c.mode === 'video') {
      const remoteSharing = !!c.remoteScreen && !c.screenSharing;
      const shareLabel = remoteSharing
        ? 'Screen in use'
        : (c.screenPending ? 'Cancel share' : (c.screenSharing ? 'Stop share' : 'Share screen'));
      els.controls.appendChild(controlButton(
        shareLabel,
        'share',
        remoteSharing ? () => toast('The other person is sharing their screen.') : toggleScreenShare,
        remoteSharing
      ));
      els.controls.appendChild(controlButton(c.cameraOff ? 'Camera on' : 'Camera off', 'camera', toggleCamera));
      els.controls.appendChild(controlButton('Flip', 'flip', flipCamera));
    }
    els.controls.appendChild(controlButton('End call', 'end', () => hangup()));
  }

  function buildOverlay(c) {
    closeOverlay();
    overlay = document.createElement('div');
    overlay.className = 'dm-call-overlay dm-call-native';
    overlay.id = 'dm-call-overlay';

    const stage = document.createElement('div');
    stage.className = 'dm-call-stage';

    const remote = document.createElement('div');
    remote.className = 'dm-call-remote';
    const remoteVideo = document.createElement('video');
    remoteVideo.className = 'dm-call-remote-video';
    remoteVideo.autoplay = true;
    remoteVideo.muted = true;
    remoteVideo.playsInline = true;
    const remoteAudio = document.createElement('audio');
    remoteAudio.autoplay = true;
    const avatar = document.createElement('div');
    avatar.className = 'dm-call-avatar';
    const pulse = document.createElement('div');
    pulse.className = 'dm-call-pulse';
    const initials = document.createElement('span');
    initials.textContent = initialsOf(c.from === role ? (role === 'owner' ? 'Client' : 'Nexatech') : c.fromName);
    avatar.append(pulse, initials);
    remote.append(remoteVideo, remoteAudio, avatar);

    const top = document.createElement('div');
    top.className = 'dm-call-top';
    const name = document.createElement('b');
    name.className = 'dm-call-peer-name';
    name.textContent = c.from === role ? (role === 'owner' ? 'Client' : 'Nexatech') : (c.fromName || 'Nexatech');
    const status = document.createElement('span');
    status.className = 'dm-call-status';
    const timer = document.createElement('span');
    timer.className = 'dm-call-timer dm-hidden';
    timer.textContent = '00:00';
    top.append(name, status, timer);

    const self = document.createElement('div');
    self.className = 'dm-call-self';
    const localVideo = document.createElement('video');
    localVideo.className = 'dm-call-local-video';
    localVideo.autoplay = true;
    localVideo.playsInline = true;
    localVideo.muted = true;
    self.appendChild(localVideo);

    const controls = document.createElement('div');
    controls.className = 'dm-call-controls';

    stage.append(remote, top, self, controls);
    overlay.appendChild(stage);
    document.body.appendChild(overlay);
    document.body.classList.add('dm-call-open');

    els = { status, timer, controls, remoteVideo, remoteAudio, localVideo, avatar, remote, self };
    const focusSharedTile = (which) => {
      if (!c.screenSharing && !c.remoteScreen) return;
      const cameraSide = c.remoteScreen ? 'self' : 'remote';
      setCallFocus(c, which === cameraSide);
    };
    remote.addEventListener('click', () => focusSharedTile('remote'));
    self.addEventListener('click', () => focusSharedTile('self'));
    renderControls();
    applyRemoteVideoState(c);
    applyCallLayout(c);
    if (c.from === role) name.textContent = role === 'owner' ? 'Client' : 'Nexatech';
  }

  function setStatus(text) {
    if (els && els.status) els.status.textContent = text;
  }

  function startDuration(c) {
    if (!c || c.durationTimer || c.startedAt) return;
    c.startedAt = Date.now();
    if (els && els.timer) els.timer.classList.remove('dm-hidden');
    const tick = () => {
      if (!call || call !== c) return;
      const secs = Math.max(0, Math.floor((Date.now() - c.startedAt) / 1000));
      const mm = String(Math.floor(secs / 60)).padStart(2, '0');
      const ss = String(secs % 60).padStart(2, '0');
      if (els && els.timer) els.timer.textContent = mm + ':' + ss;
    };
    tick();
    c.durationTimer = setInterval(tick, 1000);
  }

  function toggleMute() {
    const c = call;
    if (!c || !c.localStream) return;
    c.muted = !c.muted;
    c.localStream.getAudioTracks().forEach((t) => { t.enabled = !c.muted; });
    renderControls();
    toast(c.muted ? 'Microphone muted' : 'Microphone on');
  }

  function toggleCamera() {
    const c = call;
    if (!c || !c.localStream) return;
    if (c.screenSharing || c.screenPending) {
      toast('Stop screen sharing before changing the camera.');
      return;
    }
    c.cameraOff = !c.cameraOff;
    c.localStream.getVideoTracks().forEach((t) => { t.enabled = !c.cameraOff; });
    if (els && els.self) els.self.classList.toggle('dm-call-camera-off', c.cameraOff);
    renderControls();
  }

  async function flipCamera() {
    const c = call;
    if (!c || c.mode !== 'video' || !c.localStream || c.flipping) return;
    if (c.screenSharing || c.screenPending) {
      toast('Stop screen sharing before switching the camera.');
      return;
    }
    c.flipping = true;
    const next = c.facing === 'environment' ? 'user' : 'environment';
    const oldFacing = c.facing || 'user';
    const oldTrack = c.localStream.getVideoTracks()[0];
    const wasEnabled = oldTrack ? oldTrack.enabled : !c.cameraOff;
    let oldDeviceId = '';
    try { oldDeviceId = oldTrack?.getSettings?.().deviceId || ''; } catch {}
    let videoConstraints = { facingMode: { ideal: next }, width: { ideal: 1280 }, height: { ideal: 720 } };
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
      if (cameras.length > 1) {
        const index = Math.max(0, cameras.findIndex((d) => d.deviceId === oldDeviceId));
        const target = cameras[(index + 1) % cameras.length];
        videoConstraints = { deviceId: { exact: target.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } };
      }
    } catch {}
    try {
      // Mobile browsers usually allow only one active camera. Stop the old
      // track before asking for the other one, then restore it if that fails.
      if (oldTrack) {
        c.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      let fresh;
      try {
        fresh = await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
      } catch (firstError) {
        fresh = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: oldFacing } }
        }).catch(() => { throw firstError; });
      }
      const newTrack = fresh.getVideoTracks()[0];
      if (!newTrack) throw new Error('No camera track available');
      newTrack.enabled = wasEnabled && !c.cameraOff;
      c.localStream.addTrack(newTrack);
      const sender = videoSender(c);
      const sendVideo = !isInboxViewer(c);
      if (sender && sendVideo) {
        try {
          await sender.replaceTrack(newTrack);
        } catch {
          try { c.pc.removeTrack(sender); } catch {}
          try { c.videoSender = c.pc.addTrack(newTrack, c.localStream); } catch {}
        }
      } else if (sender) {
        try { await sender.replaceTrack(null); } catch {}
      } else if (c.pc && sendVideo) {
        try { c.videoSender = c.pc.addTrack(newTrack, c.localStream); } catch {}
      }
      const settings = newTrack.getSettings ? newTrack.getSettings() : {};
      c.facing = settings.facingMode === 'environment' ? 'environment' : (settings.facingMode === 'user' ? 'user' : next);
      if (els && els.localVideo) {
        els.localVideo.srcObject = c.localStream;
        els.localVideo.play().catch(() => {});
      }
      if (overlay) overlay.classList.toggle('dm-call-rear', c.facing === 'environment');
      toast(c.facing === 'environment' ? 'Back camera' : 'Front camera');
    } catch {
      c.cameraOff = true;
      if (els && els.self) els.self.classList.add('dm-call-camera-off');
      renderControls();
      toast('Could not switch camera. Close other apps using the camera, then try again.');
    } finally {
      c.flipping = false;
    }
  }

  function nativeScreenHost() {
    try {
      const host = window.NexatechHost;
      return host && typeof host.startScreenShare === 'function' ? host : null;
    } catch {
      return null;
    }
  }

  function stopNativeScreenCapture() {
    try {
      const host = window.NexatechHost;
      if (host && typeof host.stopScreenShare === 'function') host.stopScreenShare();
    } catch {}
  }

  function releaseNativeScreen(c) {
    if (c.nativeScreenRequested) stopNativeScreenCapture();
    c.nativeScreenRequested = false;
    c.screenSharing = false;
    c.screenPending = false;
    c.nativeScreenActivating = false;
    const ns = c.nativeScreen;
    c.nativeScreen = null;
    if (ns) {
      ns.pendingFrame = null;
      if (ns.stream) ns.stream.getTracks().forEach((track) => { try { track.stop(); } catch {} });
    }
  }

  function nativeScreenFailed(message) {
    toast(message || 'Could not start screen sharing.');
    stopScreenShare(false, true);
  }

  async function activateNativeScreen(c, ns) {
    if (c.screenSharing || c.nativeScreenActivating || call !== c || c.nativeScreen !== ns) return;
    c.nativeScreenActivating = true;
    try {
      let replaced = false;
      const sender = videoSender(c);
      if (sender) {
        try {
          await sender.replaceTrack(ns.track);
          replaced = true;
        } catch {}
      }
      if (!replaced && c.pc) {
        try {
          c.videoSender = c.pc.addTrack(ns.track, ns.stream);
          replaced = true;
        } catch {}
      }
      if (!replaced) {
        nativeScreenFailed('Could not start screen sharing.');
        return;
      }
      if (call !== c || c.nativeScreen !== ns) {
        const camera = c.localStream?.getVideoTracks?.()[0];
        if (camera && !isInboxViewer(c)) await setOutgoingVideo(c, camera);
        return;
      }
      c.screenSharing = true;
      c.screenPending = false;
      setCallFocus(c, false);
      if (els && els.localVideo) {
        els.localVideo.srcObject = ns.stream;
        els.localVideo.play().catch(() => {});
      }
      applyRemoteScreenMode(c);
      setStatus('Sharing screen');
      renderControls();
      const accepted = await sendScreenState(c, true);
      if (!accepted) {
        await stopScreenShare(false, false);
        return;
      }
      toast('Screen sharing started');
    } finally {
      c.nativeScreenActivating = false;
    }
  }

  function decodeNativeScreenFrame(c) {
    const ns = c.nativeScreen;
    if (!ns || ns.decoding) return;
    const frame = ns.pendingFrame;
    ns.pendingFrame = null;
    if (!frame) return;
    ns.decoding = true;
    const img = new Image();
    img.onload = () => {
      ns.decoding = false;
      if (call !== c || c.nativeScreen !== ns) return;
      if (!ns.ctx) {
        nativeScreenFailed('Could not start screen sharing.');
        return;
      }
      if (ns.canvas.width !== frame.width || ns.canvas.height !== frame.height) {
        ns.canvas.width = frame.width;
        ns.canvas.height = frame.height;
      }
      try {
        ns.ctx.drawImage(img, 0, 0, frame.width, frame.height);
      } catch {
        nativeScreenFailed('Could not read the shared screen.');
        return;
      }
      if (ns.track.requestFrame) {
        try { ns.track.requestFrame(); } catch {}
      }
      if (!c.screenSharing) activateNativeScreen(c, ns);
      if (ns.pendingFrame) decodeNativeScreenFrame(c);
    };
    img.onerror = () => {
      ns.decoding = false;
      if (call !== c || c.nativeScreen !== ns) return;
      if (ns.pendingFrame) decodeNativeScreenFrame(c);
      else nativeScreenFailed('Could not read the shared screen.');
    };
    img.src = frame.dataUrl;
  }

  function installNativeScreenCallbacks() {
    window.NexatechScreenShareFrame = (dataUrl, width, height) => {
      const c = call;
      if (!c || !c.nativeScreenRequested || !dataUrl) return;
      const w = Math.round(Number(width) || 0);
      const h = Math.round(Number(height) || 0);
      if (w < 2 || h < 2) return;
      let ns = c.nativeScreen;
      if (!ns) {
        const canvas = document.createElement('canvas');
        if (typeof canvas.captureStream !== 'function') {
          nativeScreenFailed('Screen sharing is not supported on this device.');
          return;
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { alpha: false });
        const stream = canvas.captureStream(8);
        const track = stream.getVideoTracks()[0];
        if (!ctx || !track) {
          stream.getTracks().forEach((item) => { try { item.stop(); } catch {} });
          nativeScreenFailed('Could not start screen sharing.');
          return;
        }
        try { track.contentHint = 'text'; } catch {}
        ns = {
          canvas,
          ctx,
          stream,
          track,
          pendingFrame: null,
          decoding: false
        };
        c.nativeScreen = ns;
        c.screenStream = stream;
        track.onended = () => { stopScreenShare(false, true); };
      }
      ns.pendingFrame = { dataUrl, width: w, height: h };
      if (!ns.decoding) decodeNativeScreenFrame(c);
    };
    window.NexatechScreenShareStopped = () => {
      const c = call;
      if (!c || !c.nativeScreenRequested) return;
      stopScreenShare(false, true);
      toast('Screen sharing stopped');
    };
    window.NexatechScreenShareError = (message) => {
      const c = call;
      if (!c || !c.nativeScreenRequested) return;
      nativeScreenFailed(message || 'Could not start screen sharing.');
    };
  }

  async function stopScreenShare(notify = true, fromNative = false) {
    const c = call;
    if (!c || (!c.screenSharing && !c.screenPending && !c.nativeScreenRequested)) return;
    const wasSharing = c.screenSharing;
    const wasPending = c.screenPending;
    const requested = c.nativeScreenRequested;
    if (wasSharing) sendScreenState(c, false);
    c.screenSharing = false;
    c.screenPending = false;
    c.nativeScreenRequested = false;
    c.nativeScreenActivating = false;
    if (requested && !fromNative) stopNativeScreenCapture();
    const ns = c.nativeScreen;
    c.nativeScreen = null;
    if (ns) ns.pendingFrame = null;
    const screen = c.screenStream || (ns && ns.stream) || null;
    c.screenStream = null;
    if (screen) screen.getTracks().forEach((track) => { try { track.stop(); } catch {} });
    const camera = c.localStream?.getVideoTracks?.()[0];
    if (c.pc) {
      if (isInboxViewer(c)) await setOutgoingVideo(c, null);
      else if (camera) await setOutgoingVideo(c, camera);
    }
    if (els && els.localVideo && c.localStream) {
      els.localVideo.srcObject = c.localStream;
      els.localVideo.play().catch(() => {});
    }
    setCallFocus(c, false);
    applyRemoteScreenMode(c);
    if (call === c) {
      setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
      renderControls();
    }
    if (notify) toast(wasSharing ? 'Screen sharing stopped' : (wasPending ? 'Screen sharing cancelled' : 'Screen sharing stopped'));
  }

  async function toggleScreenShare(auto = false) {
    const c = call;
    if (!c || c.mode !== 'video' || c.status !== 'accepted' || !c.pc) return;
    if (c.screenSharing || c.screenPending) {
      await stopScreenShare();
      return;
    }
    if (c.remoteScreen) {
      toast('The other person is sharing their screen.');
      return;
    }
    const nativeHost = nativeScreenHost();
    if (nativeHost) {
      c.nativeScreenRequested = true;
      c.screenPending = true;
      setStatus('Waiting for screen access.');
      renderControls();
      let started = false;
      try { started = nativeHost.startScreenShare(); } catch {}
      if (started === false) {
        c.nativeScreenRequested = false;
        c.screenPending = false;
        setStatus('In call');
        renderControls();
        toast('Could not start screen sharing.');
      }
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast('Screen sharing is not supported on this device. Use a desktop browser.');
      return;
    }
    let screen;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch (e) {
      if (auto) toast('Call connected. Tap Share screen to start sharing.');
      else if (e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Could not start screen sharing.');
      return;
    }
    const track = screen.getVideoTracks()[0];
    if (!track) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      toast('Could not start screen sharing.');
      return;
    }
    let replaced = false;
    const sender = videoSender(c);
    if (sender) {
      try {
        await sender.replaceTrack(track);
        replaced = true;
      } catch {}
    }
    if (!replaced) {
      try {
        c.videoSender = c.pc.addTrack(track, screen);
        replaced = true;
      } catch {}
    }
    if (!replaced) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      toast('Could not start screen sharing.');
      return;
    }
    c.screenStream = screen;
    c.screenSharing = true;
    setCallFocus(c, false);
    track.onended = () => { stopScreenShare(); };
    if (els && els.localVideo) {
      els.localVideo.srcObject = screen;
      els.localVideo.play().catch(() => {});
    }
    applyRemoteScreenMode(c);
    setStatus('Sharing screen');
    renderControls();
    const accepted = await sendScreenState(c, true);
    if (!accepted) {
      await stopScreenShare(false);
      return;
    }
    toast('Screen sharing started');
  }

  async function getUserMedia(mode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Calling is not supported in this browser.');
    }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const constraints = {
      audio,
      video: mode === 'video'
        ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
        : false
    };
    return navigator.mediaDevices.getUserMedia(constraints);
  }

  async function mediaPermissionMessage(mode) {
    try {
      const mic = await navigator.permissions?.query?.({ name: 'microphone' });
      const cam = mode === 'video' ? await navigator.permissions?.query?.({ name: 'camera' }) : null;
      if (mic?.state === 'denied' || cam?.state === 'denied') {
        return 'Camera/microphone access is blocked. Open your browser site settings, allow camera and microphone for this site, then try again.';
      }
    } catch {}
    return 'Allow microphone' + (mode === 'video' ? ' and camera' : '') + ' access to use calls.';
  }
  async function loadIce(force) {
    if (iceLoaded && !force) return;
    iceLoaded = true;
    try {
      const data = await api('/api/dm/ice');
      if (Array.isArray(data.iceServers) && data.iceServers.length) iceServers = data.iceServers;
    } catch {
      if (force) iceLoaded = false;
    }
  }

  async function sendSignal(c, type, data) {
    try {
      await api(basePath + c.id + '/signal', { method: 'POST', body: JSON.stringify({ type, data }) });
    } catch {}
  }

  async function sendScreenState(c, active) {
    if (!c || !c.pc) return false;
    try {
      await api(basePath + c.id + '/signal', { method: 'POST', body: JSON.stringify({ type: 'screen', data: { active: !!active } }) });
      return true;
    } catch (e) {
      if (active) toast(e.message || 'Could not start screen sharing.');
      return false;
    }
  }

  function applyRemoteScreenMode(c) {
    if (!c || call !== c) return;
    applyCallLayout(c);
    syncOutgoingCamera(c).catch(() => {});
  }

  function attachLocalVideo(c) {
    if (els && els.localVideo && c.localStream) {
      els.localVideo.srcObject = c.localStream;
      if (c.mode === 'video') {
        els.localVideo.play().catch(() => {});
        if (overlay) overlay.classList.add('dm-call-video');
        applyRemoteVideoState(c);
      }
    }
  }

  function playRemote() {
    if (!els) return;
    const audioPlay = els.remoteAudio ? els.remoteAudio.play() : null;
    if (audioPlay && audioPlay.catch) audioPlay.catch(() => addSoundUnlock());
    if (els.remoteVideo) els.remoteVideo.play().catch(() => {});
  }

  function addSoundUnlock() {
    if (!els || !els.controls || els.controls.querySelector('[data-sound-unlock]')) return;
    const btn = controlButton('Tap for sound', 'mute', () => {
      els.remoteAudio.play().catch(() => {});
      btn.remove();
    });
    btn.dataset.soundUnlock = '1';
    els.controls.appendChild(btn);
  }

  async function flushIce(c) {
    if (!c.pc) return;
    const pending = c.pendingIce.splice(0);
    for (const ice of pending) {
      try { await c.pc.addIceCandidate(new RTCIceCandidate(ice)); } catch {}
    }
  }

  function ensurePeer(c) {
    if (c.pc) return c.pc;
    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4, bundlePolicy: 'max-bundle' });
    c.pc = pc;
    const stream = c.localStream || new MediaStream();
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) {
      c.videoSender = sender;
      try {
        const params = sender.getParameters();
        params.encodings = params.encodings && params.encodings.length ? params.encodings : [{}];
        params.encodings[0].maxBitrate = 1500000;
        params.degradationPreference = 'balanced';
        sender.setParameters(params).catch(() => {});
      } catch {}
    }
    pc.ontrack = (event) => {
      if (event.streams && event.streams.length) {
        c.remoteStream = event.streams[0];
      } else {
        if (!c.remoteStream) c.remoteStream = new MediaStream();
        c.remoteStream.addTrack(event.track);
      }
      if (els && els.remoteVideo) els.remoteVideo.srcObject = c.remoteStream;
      if (els && els.remoteAudio) els.remoteAudio.srcObject = c.remoteStream;
      if (overlay && c.mode === 'video' && event.track && event.track.kind === 'video') overlay.classList.add('dm-call-video');
      if (event.track && event.track.kind === 'video') {
        c.remoteCameraOff = false;
        event.track.onmute = () => {
          c.remoteCameraOff = true;
          applyRemoteVideoState(c);
        };
        event.track.onunmute = () => {
          c.remoteCameraOff = false;
          applyRemoteVideoState(c);
        };
        applyRemoteVideoState(c);
      }
      playRemote();
      if (call === c) {
        setStatus('In call');
        startDuration(c);
      }
      stopRingtone();
    };
    if (c.remoteScreen) syncOutgoingCamera(c).catch(() => {});
    pc.onicecandidate = (event) => {
      if (event.candidate) sendSignal(c, 'ice', event.candidate.toJSON ? event.candidate.toJSON() : event.candidate);
    };
    pc.onconnectionstatechange = () => {
      if (!call || call !== c) return;
      const state = pc.connectionState;
      if (state === 'connected') {
        clearTimeout(c.reconnectTimer);
        c.iceRestarted = false;
        setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
        startDuration(c);
        playRemote();
        applyRemoteScreenMode(c);
        maybeStartAutoScreenShare(c);
      } else if (state === 'failed') {
        attemptReconnect(c, true);
      } else if (state === 'disconnected') {
        setStatus('Reconnecting.');
        attemptReconnect(c, false);
      }
    };
    return pc;
  }

  function maybeStartAutoScreenShare(c) {
    if (!c || call !== c || !c.autoScreenShare || c.screenSharing || c.screenPending || c.remoteScreen) return;
    c.autoScreenShare = false;
    setTimeout(() => {
      if (!call || call !== c || c.status !== 'accepted' || !c.pc || c.pc.connectionState !== 'connected') return;
      if (c.screenSharing || c.screenPending || c.remoteScreen) return;
      toggleScreenShare(true);
    }, 300);
  }

  function attemptReconnect(c, hard) {
    if (!call || call !== c) return;
    clearTimeout(c.reconnectTimer);
    c.reconnectTimer = setTimeout(async () => {
      if (!call || call !== c || !c.pc) return;
      if (c.pc.connectionState === 'connected') return;
      if (!c.iceRestarted) {
        c.iceRestarted = true;
        setStatus('Reconnecting.');
        try {
          const offer = await c.pc.createOffer({ iceRestart: true });
          await c.pc.setLocalDescription(offer);
          await sendSignal(c, 'offer', { type: c.pc.localDescription.type, sdp: c.pc.localDescription.sdp });
        } catch {}
        c.reconnectTimer = setTimeout(() => {
          if (!call || call !== c) return;
          if (c.pc && c.pc.connectionState === 'connected') return;
          toast('Call connection lost. Please try again.');
          hangup();
        }, 12000);
      } else if (hard) {
        toast('Call connection lost. Please try again.');
        hangup();
      }
    }, hard ? 800 : 5000);
  }

  async function makeOffer(c) {
    try {
      const pc = ensurePeer(c);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal(c, 'offer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp });
    } catch (e) {
      toast('Could not connect the call. Please try again.');
      hangup();
    }
  }

  async function handleSignal(packet) {
    const c = call;
    if (!c || !packet) return;
    if (packet.call && String(packet.call.id) !== String(c.id)) return;
    if (packet.from === role) return;
    if (packet.seq) {
      if (c.seen.has(packet.seq)) return;
      c.seen.add(packet.seq);
      if (packet.seq > c.seq) c.seq = packet.seq;
    }
    try {
      if (packet.type === 'offer') {
        const pc = ensurePeer(c);
        await pc.setRemoteDescription(new RTCSessionDescription(packet.data));
        await flushIce(c);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await sendSignal(c, 'answer', { type: pc.localDescription.type, sdp: pc.localDescription.sdp });
        setStatus('Connecting…');
      } else if (packet.type === 'answer') {
        if (c.pc) {
          await c.pc.setRemoteDescription(new RTCSessionDescription(packet.data));
          await flushIce(c);
        }
      } else if (packet.type === 'ice') {
        if (c.pc && c.pc.remoteDescription) {
          try { await c.pc.addIceCandidate(new RTCIceCandidate(packet.data)); } catch {}
        } else {
          c.pendingIce.push(packet.data);
        }
      } else if (packet.type === 'screen') {
        const active = !!(packet.data && packet.data.active);
        if (active && (c.screenSharing || c.screenPending || c.nativeScreenRequested)) return;
        c.remoteScreen = active;
        if (active) c.focusCamera = false;
        applyRemoteScreenMode(c);
        renderControls();
      } else if (packet.type === 'camera') {
        c.remoteCameraOff = !(packet.data && packet.data.active);
        applyRemoteVideoState(c);
      }
    } catch (e) {
      console.error('call signal failed', e);
    }
  }

  function applyRemoteStatus(info) {
    if (!call || !info) return;
    if (info.status === 'accepted' && call.status === 'ringing') {
      handleAnswered(info);
    } else if (info.status === 'declined') {
      endLocal('Call declined');
    } else if (info.status === 'missed') {
      endLocal('No answer');
    } else if (info.status === 'ended') {
      endLocal('Call ended');
    }
  }

  function endLocal(message) {
    const c = call;
    if (!c) return;
    call = null;
    releaseNativeScreen(c);
    stopRingtone();
    clearTimeout(c.ringTimer);
    clearTimeout(c.reconnectTimer);
    clearInterval(c.durationTimer);
    clearInterval(c.pollTimer);
    try { if (c.pc) c.pc.close(); } catch {}
    (c.screenStream ? c.screenStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    (c.localStream ? c.localStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    (c.remoteStream ? c.remoteStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    closeOverlay();
    if (message) toast(message);
  }

  function startWatching() {
    if (incomingWatch) return;
    const tick = async () => {
      if (call) return;
      try {
        const data = await api(basePath + 'active');
        if (!call && data.call && data.call.from !== role && data.call.status === 'ringing') beginIncoming(data.call);
      } catch {}
    };
    incomingWatch = setInterval(tick, 6000);
    tick();
  }

  function stopWatching() {
    if (incomingWatch) {
      clearInterval(incomingWatch);
      incomingWatch = null;
    }
  }

  async function start(mode, options = {}) {
    if (call) {
      toast('You are already in a call.');
      return;
    }
    const autoShare = !!(options && options.share);
    const spec = typeof startPath === 'function' ? startPath(mode, options) : startPath;
    if (!spec) {
      toast('Select a conversation first.');
      return;
    }
    const want = mode === 'voice' ? 'voice' : 'video';
    let stream;
    try {
      stream = await getUserMedia(want);
    } catch {
      toast(await mediaPermissionMessage(want));
      return;
    }
    await loadIce(true);
    if (call) {
      stream.getTracks().forEach((track) => track.stop());
      toast('You already have a call in progress.');
      return;
    }
    let data;
    try {
      const requestBody = { ...(spec.body || { mode: want }), ...(autoShare ? { share: true } : {}) };
      data = await api(spec.path, { method: 'POST', body: JSON.stringify(requestBody) });
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop());
      toast(e.message);
      return;
    }
    const info = data.call || {};
    if (call) {
      try { await api(basePath + info.id + '/hangup', { method: 'POST', body: '{}' }); } catch {}
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    call = {
      id: info.id,
      mode: info.mode || want,
      from: info.from || role,
      fromName: info.from_name,
      status: 'ringing',
      incoming: false,
      autoScreenShare: autoShare,
      localStream: stream,
      remoteStream: null,
      pc: null,
      seq: 0,
      seen: new Set(),
      pendingIce: [],
      durationTimer: null,
      pollTimer: null,
      ringTimer: null,
      reconnectTimer: null,
      startedAt: 0,
      muted: false,
      cameraOff: false,
      facing: 'user',
      iceRestarted: false,
      screenSharing: false,
      screenPending: false,
      screenStream: null,
      remoteScreen: false,
      remoteCameraOff: true,
      focusCamera: false,
      videoSender: null,
      nativeScreenRequested: false,
      nativeScreen: null,
      nativeScreenActivating: false
    };
    buildOverlay(call);
    attachLocalVideo(call);
    setStatus(autoShare ? 'Ringing - screen sharing starts after answer.' : 'Ringing.');
    startRingtone('ringback');
    startPolling();
    startWatching();
    call.ringTimer = setTimeout(() => {
      if (call && call.status === 'ringing') hangup('No answer');
    }, RING_MS + 5000);
  }

  function beginIncoming(info) {
    call = {
      id: info.id,
      mode: info.mode || 'video',
      from: info.from,
      fromName: info.from_name,
      status: 'ringing',
      incoming: true,
      autoScreenShare: false,
      localStream: null,
      remoteStream: null,
      pc: null,
      seq: 0,
      seen: new Set(),
      pendingIce: [],
      durationTimer: null,
      pollTimer: null,
      ringTimer: null,
      reconnectTimer: null,
      startedAt: 0,
      muted: false,
      cameraOff: false,
      facing: 'user',
      iceRestarted: false,
      screenSharing: false,
      screenPending: false,
      screenStream: null,
      remoteScreen: false,
      remoteCameraOff: true,
      focusCamera: false,
      videoSender: null,
      nativeScreenRequested: false,
      nativeScreen: null,
      nativeScreenActivating: false
    };
    buildOverlay(call);
    attachLocalVideo(call);
    setStatus('Incoming ' + (call.mode === 'voice' ? 'voice' : 'video') + ' call');
    startRingtone('ring');
    vibrate();
    startPolling();
    call.ringTimer = setTimeout(() => {
      if (call && call.status === 'ringing') decline('No answer');
    }, RING_MS + 3000);
  }

  async function accept() {
    const c = call;
    if (!c || c.status !== 'ringing' || c.from === role || c.accepting) return;
    c.accepting = true;
    let stream;
    try {
      stream = await getUserMedia(c.mode);
    } catch {
      c.accepting = false;
      toast(await mediaPermissionMessage(c.mode));
      decline();
      return;
    }
    if (call !== c) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    c.localStream = stream;
    stopRingtone();
    vibrate(0);
    setStatus('Connecting…');
    attachLocalVideo(c);
    try {
      await loadIce(true);
      await api(basePath + c.id + '/answer', { method: 'POST', body: '{}' });
      if (call !== c) return;
      c.status = 'accepted';
      clearTimeout(c.ringTimer);
      c.ringTimer = null;
      renderControls();
    } catch (e) {
      if (call !== c) return;
      const already = /no longer ringing|already/i.test(e.message || '');
      if (already) {
        c.accepting = false;
        return;
      }
      toast(e.message);
      endLocal(null);
    }
  }

  async function decline(message) {
    const c = call;
    if (!c) return;
    stopRingtone();
    vibrate(0);
    try { await api(basePath + c.id + '/decline', { method: 'POST', body: '{}' }); } catch {}
    endLocal(typeof message === 'string' ? message : null);
  }

  async function hangup(message) {
    const c = call;
    if (!c) return;
    stopRingtone();
    vibrate(0);
    try { await api(basePath + c.id + '/hangup', { method: 'POST', body: '{}' }); } catch {}
    endLocal(typeof message === 'string' ? message : (c.status === 'ringing' ? 'Call cancelled' : null));
  }

  function handleAnswered() {
    const c = call;
    if (!c) return;
    if (c.status === 'ringing') {
      c.status = 'accepted';
      clearTimeout(c.ringTimer);
      c.ringTimer = null;
      stopRingtone();
      setStatus('Connecting…');
      renderControls();
    }
    if (c.from === role && !c.offerStarted) {
      c.offerStarted = true;
      makeOffer(c);
    }
  }

  function startPolling() {
    const c = call;
    if (!c) return;
    clearInterval(c.pollTimer);
    const tick = async () => {
      if (!call || call !== c) return;
      try {
        const data = await api(basePath + c.id + '/events?after=' + c.seq);
        if (!call || call !== c) return;
        (data.signals || []).forEach(handleSignal);
        if (data.call) applyRemoteStatus(data.call);
      } catch (e) {
        if (e.status === 404) endLocal('Call ended');
      }
    };
    c.pollTimer = setInterval(tick, POLL_MS);
    tick();
  }

  function onEvent(event, data) {
    if (!data || !data.call) return;
    const info = data.call;
    if (event === 'call_ring') {
      if (info.from === role) return;
      if (!call) beginIncoming(info);
      else if (call.id !== info.id) {
        api(basePath + info.id + '/decline', { method: 'POST', body: '{}' }).catch(() => {});
      }
      return;
    }
    if (!call || String(call.id) !== String(info.id)) return;
    if (event === 'call_answered') handleAnswered();
    else if (event === 'call_signal') handleSignal(data);
    else if (event === 'call_declined') endLocal('Call declined');
    else if (event === 'call_missed') endLocal('No answer');
    else if (event === 'call_ended') endLocal('Call ended');
  }

  function destroy() {
    const c = call;
    stopWatching();
    if (!c) return;
    try {
      fetch(basePath + c.id + '/hangup', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        keepalive: true
      }).catch(() => {});
    } catch {}
    endLocal(null);
  }

  installNativeScreenCallbacks();

  return {
    start,
    onEvent,
    accept,
    decline,
    hangup,
    destroy,
    startWatching,
    stopWatching,
    isActive: () => !!call
  };
}

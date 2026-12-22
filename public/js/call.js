import { csrfToken } from './workspace-common.js';

const $ = (sel, root = document) => root.querySelector(sel);

function remoteControlApi() {
  try {
    const api = window.electronAPI && window.electronAPI.remoteControl;
    return api && typeof api.available === 'function' ? api : null;
  } catch {
    return null;
  }
}

const RING_MS = 120000;
const POLL_MS = 1500;
const VOICE_FX_STORAGE_KEY = 'nexatech.inbox.voiceFx';
const NOISE_FILTER_STORAGE_KEY = 'nexatech.inbox.noiseFilter';
const AUDIO_OUTPUT_STORAGE_KEY = 'nexatech.call.audioOutput';

export function createCallController({ role, api, toast, startPath, basePath, getConversationId, voiceFx = false }) {
  let call = null;
  let overlay = null;
  let els = null;
  let audioCtx = null;
  let ringTimer = null;
  let supportModal = null;
  let remoteSupportInfo = { supported: false, checked: false, platform: '' };
  const supportReady = remoteControlApi()
    ? remoteControlApi().available().then((info) => {
        remoteSupportInfo = { ...(info || {}), supported: !!(info && info.supported), checked: true };
        return remoteSupportInfo;
      }).catch(() => {
        remoteSupportInfo = { supported: false, checked: true };
        return remoteSupportInfo;
      })
    : Promise.resolve(remoteSupportInfo);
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
  document.addEventListener('keydown', ensureAudioCtx, { passive: true });

  function voiceFxPreferred() {
    try { return localStorage.getItem(VOICE_FX_STORAGE_KEY) === '1'; } catch { return false; }
  }

  function noiseFilterPreferred() {
    try {
      const saved = localStorage.getItem(NOISE_FILTER_STORAGE_KEY);
      return saved === null ? true : saved === '1';
    } catch { return true; }
  }

  function buildVoiceFx(c) {
    if (!voiceFx || role !== 'owner' || !c || c.voiceFx || !c.localStream) return;
    const rawTrack = c.localStream.getAudioTracks()[0];
    if (!rawTrack) return;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    let source = null;
    let processedTrack = null;
    try {
      source = ctx.createMediaStreamSource(new MediaStream([rawTrack]));
      const noiseHighpass = ctx.createBiquadFilter();
      noiseHighpass.type = 'highpass';
      noiseHighpass.frequency.value = 100;
      noiseHighpass.Q.value = 0.7;
      const gate = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 90;
      highpass.Q.value = 0.7;
      const lowShelf = ctx.createBiquadFilter();
      lowShelf.type = 'lowshelf';
      lowShelf.frequency.value = 220;
      lowShelf.gain.value = -2.5;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2600;
      presence.Q.value = 1;
      presence.gain.value = 3.5;
      const clarity = ctx.createBiquadFilter();
      clarity.type = 'peaking';
      clarity.frequency.value = 5200;
      clarity.Q.value = 1.2;
      clarity.gain.value = 1.5;
      const wet = ctx.createGain();
      const dry = ctx.createGain();
      const mix = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 30;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;
      const dest = ctx.createMediaStreamDestination();
      source.connect(noiseHighpass);
      noiseHighpass.connect(analyser);
      analyser.connect(gate);
      gate.connect(highpass);
      highpass.connect(lowShelf);
      lowShelf.connect(presence);
      presence.connect(clarity);
      clarity.connect(wet);
      wet.connect(compressor);
      compressor.connect(mix);
      gate.connect(dry);
      dry.connect(mix);
      mix.connect(dest);
      processedTrack = dest.stream.getAudioTracks()[0];
      if (!processedTrack) throw new Error('No processed audio track');
      const enabled = voiceFxPreferred();
      const noiseFilterEnabled = noiseFilterPreferred();
      noiseHighpass.frequency.value = noiseFilterEnabled ? 100 : 20;
      wet.gain.value = enabled ? 1 : 0;
      dry.gain.value = enabled ? 0 : 1;
      processedTrack.enabled = !c.muted;
      processedTrack.contentHint = 'speech';
      c.localStream.addTrack(processedTrack);
      c.localStream.removeTrack(rawTrack);
      c.voiceFx = {
        ctx, source, noiseHighpass, gate, analyser, wet, dry, rawTrack, processedTrack,
        enabled, noiseFilterEnabled, noiseOpen: false, noiseZeroTicks: 0, noiseTimer: null,
        nodes: [source, noiseHighpass, analyser, gate, highpass, lowShelf, presence, clarity, wet, dry, mix, compressor, dest]
      };
      if (noiseFilterEnabled) startNoiseGate(c);
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
      c.voiceFx = null;
      if (processedTrack) {
        try { c.localStream.removeTrack(processedTrack); } catch {}
        try { processedTrack.stop(); } catch {}
      }
      if (source) { try { source.disconnect(); } catch {} }
      try { c.localStream.addTrack(rawTrack); } catch {}
    }
  }

  function startNoiseGate(c) {
    const fx = c && c.voiceFx;
    if (!fx || fx.noiseTimer) return;
    const data = new Uint8Array(fx.analyser.fftSize);
    const tick = () => {
      if (!c.voiceFx || c.voiceFx !== fx || !fx.noiseFilterEnabled) return;
      fx.analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = fx.ctx.currentTime;
      if (rms === 0) {
        fx.noiseZeroTicks = (fx.noiseZeroTicks || 0) + 1;
        if (fx.noiseZeroTicks > 50) {
          fx.gate.gain.cancelScheduledValues(now);
          fx.gate.gain.setTargetAtTime(1, now, 0.03);
          return;
        }
      } else {
        fx.noiseZeroTicks = 0;
      }
      const open = fx.noiseOpen ? rms > 0.004 : rms > 0.008;
      fx.noiseOpen = open;
      fx.gate.gain.cancelScheduledValues(now);
      fx.gate.gain.setTargetAtTime(open ? 1 : 0.12, now, open ? 0.01 : 0.08);
    };
    fx.noiseTimer = setInterval(tick, 40);
    tick();
  }

  function stopNoiseGate(fx) {
    if (!fx || !fx.noiseTimer) return;
    clearInterval(fx.noiseTimer);
    fx.noiseTimer = null;
  }

  function toggleNoiseFilter() {
    const c = call;
    if (!c || !c.voiceFx) return;
    const fx = c.voiceFx;
    fx.noiseFilterEnabled = !fx.noiseFilterEnabled;
    const now = fx.ctx.currentTime;
    fx.noiseHighpass.frequency.setTargetAtTime(fx.noiseFilterEnabled ? 100 : 20, now, 0.02);
    if (fx.noiseFilterEnabled) {
      fx.noiseOpen = false;
      fx.noiseZeroTicks = 0;
      startNoiseGate(c);
    } else {
      stopNoiseGate(fx);
      fx.gate.gain.cancelScheduledValues(now);
      fx.gate.gain.setTargetAtTime(1, now, 0.02);
    }
    try { localStorage.setItem(NOISE_FILTER_STORAGE_KEY, fx.noiseFilterEnabled ? '1' : '0'); } catch {}
    renderControls();
    toast(fx.noiseFilterEnabled ? 'Noise filter on' : 'Noise filter off');
  }

  function teardownVoiceFx(c) {
    const fx = c && c.voiceFx;
    if (!fx) return;
    stopNoiseGate(fx);
    c.voiceFx = null;
    for (const node of fx.nodes || []) {
      try { node.disconnect(); } catch {}
    }
    try { fx.source.disconnect(); } catch {}
    try { fx.rawTrack.stop(); } catch {}
    try { fx.processedTrack.stop(); } catch {}
  }

  function toggleVoiceFx() {
    const c = call;
    if (!c || !c.voiceFx) return;
    const fx = c.voiceFx;
    fx.enabled = !fx.enabled;
    const t = fx.ctx.currentTime;
    fx.wet.gain.cancelScheduledValues(t);
    fx.dry.gain.cancelScheduledValues(t);
    fx.wet.gain.setTargetAtTime(fx.enabled ? 1 : 0, t, 0.03);
    fx.dry.gain.setTargetAtTime(fx.enabled ? 0 : 1, t, 0.03);
    if (fx.ctx.state === 'suspended') fx.ctx.resume().catch(() => {});
    try { localStorage.setItem(VOICE_FX_STORAGE_KEY, fx.enabled ? '1' : '0'); } catch {}
    renderControls();
    toast(fx.enabled ? 'US voice effect on' : 'US voice effect off');
  }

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

  function audioOutputLabel(c) {
    const outputs = (c && c.audioOutputs) || [];
    const index = outputs.findIndex((device) => device.deviceId === c.outputDeviceId);
    const current = outputs[index];
    let label = current && current.label ? current.label : (index >= 0 ? 'Output ' + (index + 1) : 'Default');
    if (label.length > 18) label = label.slice(0, 17) + '\u2026';
    return label;
  }

  async function applyAudioOutput(c, deviceId, silent = false) {
    const audio = els && els.remoteAudio;
    if (!audio || typeof audio.setSinkId !== 'function') {
      if (!silent) toast('This browser cannot switch audio output.');
      return false;
    }
    try {
      await audio.setSinkId(deviceId || '');
      c.outputDeviceId = deviceId || '';
      try { localStorage.setItem(AUDIO_OUTPUT_STORAGE_KEY, c.outputDeviceId); } catch {}
      if (!silent) {
        renderControls();
        toast('Audio output: ' + audioOutputLabel(c));
      }
      return true;
    } catch {
      if (!silent) toast('Could not switch audio output.');
      return false;
    }
  }

  function loadAudioOutputs(c) {
    const media = navigator.mediaDevices;
    if (!c || !media || typeof media.enumerateDevices !== 'function') return;
    media.enumerateDevices().then((devices) => {
      if (call !== c) return;
      const outputs = devices.filter((device) => device.kind === 'audiooutput');
      outputs.sort((a, b) => (a.deviceId === 'default' ? -1 : b.deviceId === 'default' ? 1 : 0));
      if (!outputs.length) outputs.push({ deviceId: '', label: 'Default', kind: 'audiooutput' });
      c.audioOutputs = outputs;
      let saved = '';
      try { saved = localStorage.getItem(AUDIO_OUTPUT_STORAGE_KEY) || ''; } catch {}
      const current = outputs.find((device) => device.deviceId === c.outputDeviceId)
        || outputs.find((device) => device.deviceId === saved)
        || outputs[0];
      c.outputDeviceId = current.deviceId || '';
      if (els && els.remoteAudio) applyAudioOutput(c, c.outputDeviceId, true).catch(() => {});
      renderControls();
    }).catch(() => {});
  }

  function cycleAudioOutput() {
    const c = call;
    if (!c) return;
    const outputs = c.audioOutputs || [];
    if (outputs.length <= 1) {
      toast('Only one audio output was found. Connect a headset or earpiece and try again.');
      return;
    }
    const index = outputs.findIndex((device) => device.deviceId === c.outputDeviceId);
    const next = outputs[(index + 1) % outputs.length] || outputs[0];
    applyAudioOutput(c, next.deviceId);
  }

  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      if (call) loadAudioOutputs(call);
    });
  }

  function primaryVideoSender(c) {
    if (!c || !c.pc) return null;
    if (c.primaryVideoSender) return c.primaryVideoSender;
    const sender = c.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) c.primaryVideoSender = sender;
    return sender || null;
  }

  function secondaryVideoSender(c) {
    if (!c || !c.pc) return null;
    if (c.secondaryVideoSender) return c.secondaryVideoSender;
    const senders = c.pc.getSenders().filter((s) => s.track && s.track.kind === 'video');
    if (senders[1]) c.secondaryVideoSender = senders[1];
    return senders[1] || null;
  }

  async function setSenderTrack(sender, track) {
    if (!sender) return false;
    try {
      await sender.replaceTrack(track || null);
      return true;
    } catch {
      return false;
    }
  }

  async function setPrimaryVideo(c, track) {
    return setSenderTrack(primaryVideoSender(c), track);
  }

  async function setSecondaryVideo(c, track) {
    return setSenderTrack(secondaryVideoSender(c), track);
  }

  function sendCameraState(c, active) {
    if (!c || !c.pc) return;
    sendSignal(c, 'camera', { active: !!active });
  }

  async function syncOutgoingCamera(c) {
    if (!c || !c.pc) return;
    const camera = c.localStream?.getVideoTracks?.()[0] || null;
    if (!camera) return;
    if (c.screenSharing || c.screenPending || c.nativeScreenRequested) {
      await setSecondaryVideo(c, camera);
    } else {
      await setPrimaryVideo(c, camera);
      await setSecondaryVideo(c, null);
    }
    sendCameraState(c, !c.cameraOff);
  }

  function applyRemoteVideoState(c) {
    if (!c || !overlay) return;
    overlay.classList.toggle('dm-call-remote-avatar', !!c.remoteCameraOff && !c.remoteScreen);
    const remoteCam = els && els.remoteCam;
    if (remoteCam) remoteCam.classList.toggle('dm-call-camera-off', !!c.remoteCameraOff);
  }

  function setCallFocus(c, target) {
    if (!c) return;
    c.focusTile = target || '';
    if (overlay) {
      overlay.classList.toggle('dm-call-focus-self', c.focusTile === 'self');
      overlay.classList.toggle('dm-call-focus-remote-cam', c.focusTile === 'remote-cam');
    }
  }

  function applyCallLayout(c) {
    if (!c || call !== c || !overlay) return;
    const sharing = !!(c.screenSharing || c.remoteScreen);
    overlay.classList.toggle('dm-call-sharing', sharing);
    overlay.classList.toggle('dm-call-local-sharing', !!c.screenSharing);
    overlay.classList.toggle('dm-call-remote-sharing', !!c.remoteScreen);
    if (!sharing) overlay.classList.remove('dm-controls-hidden');
    else if (!c.wasSharing && c.revealControls) c.revealControls();
    c.wasSharing = sharing;
    if (!sharing && c.focusTile) setCallFocus(c, '');
    if (els) {
      const localScreen = c.screenSharing ? (c.screenStream || (c.nativeScreen && c.nativeScreen.stream) || null) : null;
      if (els.localScreenVideo && els.localScreenVideo.srcObject !== localScreen) {
        els.localScreenVideo.srcObject = localScreen;
        if (localScreen) els.localScreenVideo.play().catch(() => {});
      }
      if (els.remoteCamVideo && els.remoteCamVideo.srcObject !== (c.remoteCameraStream || null)) {
        els.remoteCamVideo.srcObject = c.remoteCameraStream || null;
        if (c.remoteCameraStream) els.remoteCamVideo.play().catch(() => {});
      }
    }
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
    if (els.remoteAudio && typeof els.remoteAudio.setSinkId === 'function') {
      const outputBtn = controlButton('Audio: ' + audioOutputLabel(c), 'speaker', cycleAudioOutput);
      outputBtn.title = 'Switch between speaker, headset, and earpiece';
      els.controls.appendChild(outputBtn);
    }
    els.controls.appendChild(controlButton(c.muted ? 'Unmute' : 'Mute', 'mute', toggleMute));
    if (voiceFx && role === 'owner' && c.voiceFx) {
      const noiseBtn = controlButton(c.voiceFx.noiseFilterEnabled ? 'Noise filter: On' : 'Noise filter: Off', 'noise', toggleNoiseFilter);
      noiseBtn.title = 'Reduces steady background noise. May cut very quiet speech.';
      noiseBtn.setAttribute('aria-pressed', c.voiceFx.noiseFilterEnabled ? 'true' : 'false');
      els.controls.appendChild(noiseBtn);
      const fxBtn = controlButton(c.voiceFx.enabled ? 'US voice: On' : 'US voice: Off', 'voicefx', toggleVoiceFx);
      fxBtn.title = 'American-style tone filter (beta). Not true accent conversion.';
      fxBtn.setAttribute('aria-pressed', c.voiceFx.enabled ? 'true' : 'false');
      els.controls.appendChild(fxBtn);
    }
    if (c.mode === 'video') {
      if (!(c.support && c.supportController)) {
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
      }
      els.controls.appendChild(controlButton(c.cameraOff ? 'Camera on' : 'Camera off', 'camera', toggleCamera));
      els.controls.appendChild(controlButton('Flip', 'flip', flipCamera));
    }
    if (c.support) {
      if (c.supportHost) {
        if (c.controlGranted) {
          els.controls.appendChild(controlButton('Stop control', 'control', () => revokeControl(c), false));
        } else if (c.controlRequested) {
          els.controls.appendChild(controlButton('Allow control', 'control', () => grantControl(c), false));
        }
      } else if (c.supportController && c.pc && c.pc.connectionState === 'connected') {
        if (c.controlGranted) {
          els.controls.appendChild(controlButton('Release control', 'control', () => releaseControl(c), false));
        } else {
          els.controls.appendChild(controlButton('Request control', 'control', () => requestControl(c), false));
        }
      }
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
    const selfLabel = document.createElement('span');
    selfLabel.className = 'dm-call-pip-label';
    selfLabel.textContent = 'You';
    self.append(localVideo, selfLabel, pipGrip());

    const remoteCam = document.createElement('div');
    remoteCam.className = 'dm-call-remote-cam';
    const remoteCamVideo = document.createElement('video');
    remoteCamVideo.className = 'dm-call-remote-cam-video';
    remoteCamVideo.autoplay = true;
    remoteCamVideo.muted = true;
    remoteCamVideo.playsInline = true;
    const remoteCamLabel = document.createElement('span');
    remoteCamLabel.className = 'dm-call-pip-label';
    remoteCamLabel.textContent = 'Camera';
    remoteCam.append(remoteCamVideo, remoteCamLabel, pipGrip());

    const localScreen = document.createElement('div');
    localScreen.className = 'dm-call-local-screen';
    const localScreenVideo = document.createElement('video');
    localScreenVideo.className = 'dm-call-local-screen-video';
    localScreenVideo.autoplay = true;
    localScreenVideo.muted = true;
    localScreenVideo.playsInline = true;
    const localScreenLabel = document.createElement('span');
    localScreenLabel.className = 'dm-call-screen-label';
    localScreenLabel.textContent = 'Your screen';
    localScreen.append(localScreenVideo, localScreenLabel);

    const consent = document.createElement('div');
    consent.className = 'dm-call-consent dm-hidden';
    const consentText = document.createElement('div');
    consentText.className = 'dm-call-consent-text';
    const consentActions = document.createElement('div');
    consentActions.className = 'dm-call-consent-actions';
    const consentAllow = document.createElement('button');
    consentAllow.type = 'button';
    consentAllow.className = 'dm-call-btn dm-call-btn-accept';
    consentAllow.textContent = 'Allow';
    const consentDeny = document.createElement('button');
    consentDeny.type = 'button';
    consentDeny.className = 'dm-call-btn dm-call-btn-decline';
    consentDeny.textContent = 'Deny';
    consentActions.append(consentDeny, consentAllow);
    consent.append(consentText, consentActions);

    const controls = document.createElement('div');
    controls.className = 'dm-call-controls';

    stage.append(remote, localScreen, top, self, remoteCam, consent, controls);
    overlay.appendChild(stage);
    document.body.appendChild(overlay);
    document.body.classList.add('dm-call-open');

    els = {
      status, timer, controls, remoteVideo, remoteAudio, localVideo, avatar, remote, self,
      remoteCam, remoteCamVideo, localScreen, localScreenVideo, consent, consentText,
      consentAllow, consentDeny
    };
    remote.addEventListener('click', (event) => {
      if (controlActive(c)) return;
      if (event.target.closest('.dm-call-pip-grip')) return;
      if (c.screenSharing && !c.remoteScreen) {
        setCallFocus(c, c.focusTile === 'remote-cam' ? '' : 'remote-cam');
        return;
      }
      setCallFocus(c, '');
    });
    localScreen.addEventListener('click', () => setCallFocus(c, ''));
    self.addEventListener('click', (event) => {
      if (event.target.closest('.dm-call-pip-grip')) return;
      setCallFocus(c, c.focusTile === 'self' ? '' : 'self');
    });
    remoteCam.addEventListener('click', (event) => {
      if (event.target.closest('.dm-call-pip-grip')) return;
      setCallFocus(c, c.focusTile === 'remote-cam' ? '' : 'remote-cam');
    });
    consentAllow.addEventListener('click', () => {
      if (c.supportHost && c.controlRequested) grantControl(c);
      else if (c.supportController && !c.controlGranted) requestControl(c);
    });
    consentDeny.addEventListener('click', () => {
      if (c.supportHost) denyControl(c);
      else releaseControl(c);
    });
    installPipDrag(self, c);
    installPipDrag(remoteCam, c);
    installRemoteInput(c);
    scheduleControlsHide(c);
    renderControls();
    updateControlBanner(c);
    applyRemoteVideoState(c);
    applyCallLayout(c);
    if (c.from === role) name.textContent = role === 'owner' ? 'Client' : 'Nexatech';
    loadAudioOutputs(c);
  }

  function pipGrip() {
    const grip = document.createElement('span');
    grip.className = 'dm-call-pip-grip';
    grip.setAttribute('aria-hidden', 'true');
    return grip;
  }

  function installPipDrag(tile, c) {
    if (!tile) return;
    const grip = tile.querySelector('.dm-call-pip-grip');
    let drag = null;
    const start = (event) => {
      if (!grip || !event.target.closest('.dm-call-pip-grip')) return;
      if (event.button !== 0) return;
      const rect = tile.getBoundingClientRect();
      drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, moved: false };
      tile.setPointerCapture?.(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    };
    const move = (event) => {
      if (!drag || !overlay) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      const maxLeft = Math.max(0, window.innerWidth - tile.offsetWidth);
      const maxTop = Math.max(0, window.innerHeight - tile.offsetHeight);
      const left = Math.max(0, Math.min(maxLeft, drag.left + dx));
      const top = Math.max(0, Math.min(maxTop, drag.top + dy));
      tile.style.left = left + 'px';
      tile.style.top = top + 'px';
      tile.style.right = 'auto';
      tile.style.bottom = 'auto';
      event.preventDefault();
      event.stopPropagation();
    };
    const end = (event) => {
      if (!drag) return;
      try { tile.releasePointerCapture?.(event.pointerId); } catch {}
      drag = null;
      event.preventDefault();
      event.stopPropagation();
    };
    tile.addEventListener('pointerdown', start);
    tile.addEventListener('pointermove', move);
    tile.addEventListener('pointerup', end);
    tile.addEventListener('pointercancel', end);
  }

  function scheduleControlsHide(c) {
    if (!overlay) return;
    const reveal = () => {
      if (!overlay || call !== c) return;
      overlay.classList.remove('dm-controls-hidden');
      clearTimeout(c.controlsTimer);
      if (!(c.screenSharing || c.remoteScreen)) return;
      c.controlsTimer = setTimeout(() => {
        if (!overlay || call !== c || !(c.screenSharing || c.remoteScreen)) return;
        if (c.controlRequested || c.controlGranted) return;
        overlay.classList.add('dm-controls-hidden');
      }, 3200);
    };
    overlay.addEventListener('pointermove', reveal, { passive: true });
    overlay.addEventListener('pointerdown', reveal, { passive: true });
    c.revealControls = reveal;
    reveal();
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
    c.cameraOff = !c.cameraOff;
    c.localStream.getVideoTracks().forEach((t) => { t.enabled = !c.cameraOff; });
    if (els && els.self) els.self.classList.toggle('dm-call-camera-off', c.cameraOff);
    sendCameraState(c, !c.cameraOff);
    renderControls();
  }

  async function flipCamera() {
    const c = call;
    if (!c || c.mode !== 'video' || !c.localStream || c.flipping) return;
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
      if (c.screenSharing || c.screenPending || c.nativeScreenRequested) {
        await setSecondaryVideo(c, newTrack);
      } else {
        await setPrimaryVideo(c, newTrack);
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
      const camera = c.localStream?.getVideoTracks?.()[0] || null;
      const primaryOk = await setPrimaryVideo(c, ns.track);
      const secondaryOk = camera ? await setSecondaryVideo(c, camera) : false;
      if (!primaryOk || !secondaryOk) {
        if (camera) await setPrimaryVideo(c, camera);
        await setSecondaryVideo(c, null);
        nativeScreenFailed('Could not start screen sharing.');
        return;
      }
      if (call !== c || c.nativeScreen !== ns) {
        if (camera) await setPrimaryVideo(c, camera);
        await setSecondaryVideo(c, null);
        return;
      }
      c.screenSharing = true;
      c.screenPending = false;
      setCallFocus(c, '');
      if (els && els.localScreenVideo) {
        els.localScreenVideo.srcObject = ns.stream;
        els.localScreenVideo.play().catch(() => {});
      }
      if (els && els.localVideo && c.localStream) {
        els.localVideo.srcObject = c.localStream;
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
    c.screenRequest = (c.screenRequest || 0) + 1;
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
      if (camera) await setPrimaryVideo(c, camera);
      await setSecondaryVideo(c, null);
    }
    if (els && els.localVideo && c.localStream) {
      els.localVideo.srcObject = c.localStream;
      els.localVideo.play().catch(() => {});
    }
    if (els && els.localScreenVideo) els.localScreenVideo.srcObject = null;
    if (c.supportHost && (c.controlGranted || c.controlRequested)) revokeControl(c);
    setCallFocus(c, '');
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
    c.screenPending = true;
    c.screenRequest = (c.screenRequest || 0) + 1;
    const requestId = c.screenRequest;
    setStatus('Waiting for screen access.');
    renderControls();
    let screen;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch (e) {
      if (call !== c || requestId !== c.screenRequest || !c.screenPending) return;
      c.screenPending = false;
      setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
      renderControls();
      if (auto) toast('Call connected. Tap Share screen to start sharing.');
      else if (e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Could not start screen sharing.');
      return;
    }
    if (call !== c || requestId !== c.screenRequest || !c.screenPending) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      return;
    }
    const track = screen.getVideoTracks()[0];
    if (!track) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      c.screenPending = false;
      setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
      renderControls();
      toast('Could not start screen sharing.');
      return;
    }
    const camera = c.localStream?.getVideoTracks?.()[0] || null;
    const primaryOk = await setPrimaryVideo(c, track);
    const secondaryOk = camera ? await setSecondaryVideo(c, camera) : false;
    if (!primaryOk || !secondaryOk) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      if (camera) await setPrimaryVideo(c, camera);
      await setSecondaryVideo(c, null);
      c.screenPending = false;
      setStatus(c.remoteScreen ? 'Screen shared' : 'In call');
      renderControls();
      toast('Could not start screen sharing.');
      return;
    }
    if (call !== c || requestId !== c.screenRequest || !c.screenPending) {
      screen.getTracks().forEach((item) => { try { item.stop(); } catch {} });
      if (camera) await setPrimaryVideo(c, camera);
      await setSecondaryVideo(c, null);
      return;
    }
    c.screenPending = false;
    c.screenStream = screen;
    c.screenSharing = true;
    setCallFocus(c, '');
    track.onended = () => { stopScreenShare(); };
    if (els && els.localScreenVideo) {
      els.localScreenVideo.srcObject = screen;
      els.localScreenVideo.play().catch(() => {});
    }
    if (els && els.localVideo && c.localStream) {
      els.localVideo.srcObject = c.localStream;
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

  function sendControl(c, message) {
    if (!c || !c.dc || c.dc.readyState !== 'open') return false;
    if (c.dc.bufferedAmount > 1024 * 1024) return false;
    try {
      c.dc.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  function setupDataChannel(c, channel) {
    if (!channel) return;
    c.dc = channel;
    channel.onopen = () => {
      if (call === c) {
        renderControls();
        updateControlBanner(c);
      }
    };
    channel.onclose = () => {
      if (c.dc === channel) c.dc = null;
      if (c.supportHost && c.controlGranted) {
        c.controlGranted = false;
        c.controlRequested = false;
        remoteControlApi()?.enable(false).catch?.(() => {});
        updateControlBanner(c);
        renderControls();
      }
    };
    channel.onmessage = (event) => {
      let message = null;
      try { message = JSON.parse(event.data); } catch { return; }
      handleControlPacket(c, message);
    };
  }

  function handleControlPacket(c, message) {
    if (!c || !message || !c.support) return;
    const type = String(message.type || '');
    if (c.supportHost) {
      if (type === 'control-request') {
        c.controlRequested = true;
        c.revealControls?.();
        updateControlBanner(c);
        renderControls();
        toast('Remote control requested. Allow only if you trust the other person.');
      } else if (type === 'control-released') {
        revokeControl(c);
      } else if (type === 'control-input') {
        if (c.controlGranted) {
          const control = remoteControlApi();
          if (control) control.inject(message.event);
        }
      }
    } else if (c.supportController) {
      if (type === 'control-granted') {
        c.controlGranted = true;
        c.controlRequested = false;
        updateControlBanner(c);
        renderControls();
        c.revealControls?.();
        toast('Remote control enabled. Click the shared screen to control it.');
      } else if (type === 'control-denied') {
        c.controlRequested = false;
        c.controlGranted = false;
        updateControlBanner(c);
        renderControls();
        toast('The other person denied remote control.');
      } else if (type === 'control-revoked') {
        c.controlGranted = false;
        c.controlRequested = false;
        updateControlBanner(c);
        renderControls();
        toast('Remote control was stopped.');
      }
    }
  }

  function updateControlBanner(c) {
    if (!els || !els.consent) return;
    let visible = false;
    let message = '';
    let allowVisible = false;
    let denyVisible = false;
    let denyText = 'Deny';
    if (c && c.supportHost) {
      if (c.controlGranted) {
        visible = true;
        message = 'Remote control is active. You can stop it at any time.';
        denyVisible = true;
        denyText = 'Stop control';
      } else if (c.controlRequested) {
        visible = true;
        message = (c.fromName || 'The other person') + ' wants to control this device. Only allow if you trust them.';
        allowVisible = true;
        denyVisible = true;
      }
    } else if (c && c.supportController) {
      if (c.controlGranted) {
        visible = true;
        message = 'You have remote control. Click and type on the shared screen.';
        denyVisible = true;
        denyText = 'Release control';
      } else if (c.controlRequested) {
        visible = true;
        message = 'Waiting for the other person to allow remote control.';
        denyVisible = true;
        denyText = 'Cancel';
      }
    }
    els.consent.classList.toggle('dm-hidden', !visible);
    els.consentText.textContent = message;
    els.consentAllow.classList.toggle('dm-hidden', !allowVisible);
    els.consentDeny.classList.toggle('dm-hidden', !denyVisible);
    els.consentDeny.textContent = denyText;
  }

  function requestControl(c) {
    if (!c || !c.supportController || c.controlGranted) return;
    if (!c.dc || c.dc.readyState !== 'open') {
      toast('Wait for the call to connect, then try again.');
      return;
    }
    c.controlRequested = true;
    if (!sendControl(c, { type: 'control-request' })) {
      c.controlRequested = false;
      toast('Could not request remote control.');
      return;
    }
    updateControlBanner(c);
    renderControls();
  }

  async function grantControl(c) {
    if (!c || !c.supportHost) return;
    const control = remoteControlApi();
    if (!control) {
      toast('Remote control works in the Windows and macOS apps.');
      return;
    }
    const result = await control.enable(true).catch(() => null);
    if (!result || !result.ok) {
      toast(result?.error || 'Could not enable remote control. Check system permissions and try again.');
      return;
    }
    c.controlGranted = true;
    c.controlRequested = false;
    sendControl(c, { type: 'control-granted' });
    updateControlBanner(c);
    renderControls();
    c.revealControls?.();
    toast('Remote control enabled');
  }

  function denyControl(c) {
    if (!c) return;
    c.controlRequested = false;
    c.controlGranted = false;
    sendControl(c, { type: 'control-denied' });
    remoteControlApi()?.enable(false).catch?.(() => {});
    updateControlBanner(c);
    renderControls();
  }

  async function revokeControl(c) {
    if (!c) return;
    const wasGranted = c.controlGranted;
    c.controlGranted = false;
    c.controlRequested = false;
    sendControl(c, { type: 'control-revoked' });
    if (wasGranted) await remoteControlApi()?.enable(false).catch?.(() => {});
    updateControlBanner(c);
    renderControls();
    if (wasGranted) toast('Remote control stopped');
  }

  function releaseControl(c) {
    if (!c) return;
    c.controlGranted = false;
    c.controlRequested = false;
    sendControl(c, { type: 'control-released' });
    updateControlBanner(c);
    renderControls();
  }

  function controlActive(c) {
    return !!(c && c.supportController && c.controlGranted && c.remoteScreen && c.pc && c.pc.connectionState === 'connected');
  }

  function normalizedPoint(c, event) {
    if (!els || !els.remoteVideo) return null;
    const video = els.remoteVideo;
    const rect = video.getBoundingClientRect();
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    if (!rect.width || !rect.height) return null;
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const width = vw * scale;
    const height = vh * scale;
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    const x = (event.clientX - left) / width;
    const y = (event.clientY - top) / height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }

  function sendInput(c, payload) {
    if (!controlActive(c)) return false;
    if (payload.type === 'move') {
      const now = performance.now();
      if (c.lastMoveAt && now - c.lastMoveAt < 16) return false;
      c.lastMoveAt = now;
    }
    return sendControl(c, { type: 'control-input', event: payload });
  }

  function vkFor(event) {
    const keyCode = Number(event.keyCode);
    if (Number.isInteger(keyCode) && keyCode > 0 && keyCode < 256) return keyCode;
    const map = {
      Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46,
      ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
      Home: 36, End: 35, PageUp: 33, PageDown: 34, Insert: 45,
      Shift: 16, Control: 17, Alt: 18, Meta: 91, CapsLock: 20,
      ' ': 32, Spacebar: 32
    };
    return map[event.key] || 0;
  }

  function installRemoteInput(c) {
    if (!overlay || !els || !els.remote) return;
    const remote = els.remote;
    c.inputHandlers = [];
    const add = (target, name, handler, options) => {
      target.addEventListener(name, handler, options);
      c.inputHandlers.push(() => target.removeEventListener(name, handler, options));
    };
    add(remote, 'pointermove', (event) => {
      if (!controlActive(c)) return;
      const point = normalizedPoint(c, event);
      if (!point) return;
      sendInput(c, { type: 'move', x: point.x, y: point.y });
    });
    add(remote, 'pointerdown', (event) => {
      if (!controlActive(c)) return;
      const point = normalizedPoint(c, event);
      if (!point) return;
      event.preventDefault();
      try { remote.setPointerCapture(event.pointerId); } catch {}
      sendInput(c, { type: 'move', x: point.x, y: point.y });
      sendInput(c, { type: 'down', button: event.button });
    });
    add(remote, 'pointerup', (event) => {
      if (!controlActive(c)) return;
      event.preventDefault();
      try { remote.releasePointerCapture(event.pointerId); } catch {}
      sendInput(c, { type: 'up', button: event.button });
    });
    add(remote, 'pointercancel', () => {
      if (!controlActive(c)) return;
      sendInput(c, { type: 'up', button: 0 });
    });
    add(remote, 'wheel', (event) => {
      if (!controlActive(c)) return;
      const point = normalizedPoint(c, event);
      if (!point) return;
      event.preventDefault();
      sendInput(c, { type: 'move', x: point.x, y: point.y });
      sendInput(c, { type: 'wheel', delta: Math.max(-1200, Math.min(1200, -event.deltaY || 0)) });
    }, { passive: false });
    add(window, 'keydown', (event) => {
      if (!controlActive(c)) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const printable = typeof event.key === 'string' && Array.from(event.key).length === 1 && event.key >= ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (printable) {
        event.preventDefault();
        sendInput(c, { type: 'char', text: event.key });
        return;
      }
      const vk = vkFor(event);
      if (!vk) return;
      event.preventDefault();
      sendInput(c, { type: 'key', action: 'down', vk });
    }, true);
    add(window, 'keyup', (event) => {
      if (!controlActive(c)) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const printable = typeof event.key === 'string' && Array.from(event.key).length === 1 && event.key >= ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (printable) return;
      const vk = vkFor(event);
      if (!vk) return;
      event.preventDefault();
      sendInput(c, { type: 'key', action: 'up', vk });
    }, true);
  }

  function ensurePeer(c) {
    if (c.pc) return c.pc;
    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4, bundlePolicy: 'max-bundle' });
    c.pc = pc;
    const stream = c.localStream || new MediaStream();
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) {
      c.primaryVideoSender = sender;
      try {
        const params = sender.getParameters();
        params.encodings = params.encodings && params.encodings.length ? params.encodings : [{}];
        params.encodings[0].maxBitrate = 1500000;
        params.degradationPreference = 'balanced';
        sender.setParameters(params).catch(() => {});
      } catch {}
    }
    try {
      const screenTransceiver = pc.addTransceiver('video', { direction: 'sendrecv' });
      c.secondaryVideoSender = screenTransceiver.sender;
    } catch {}
    if (c.support && c.from === role) {
      try { setupDataChannel(c, pc.createDataChannel('nexatech-control', { ordered: true })); } catch {}
    }
    pc.ondatachannel = (event) => {
      if (c.support) setupDataChannel(c, event.channel);
    };
    pc.ontrack = (event) => {
      const track = event.track;
      const videoTransceivers = pc.getTransceivers().filter((t) => t.receiver && t.receiver.track && t.receiver.track.kind === 'video');
      const videoIndex = track && track.kind === 'video' ? videoTransceivers.indexOf(event.transceiver) : -1;
      if (track && track.kind === 'audio') {
        if (!c.remoteStream) c.remoteStream = event.streams?.[0] || new MediaStream();
        if (!c.remoteStream.getTracks().some((item) => item.id === track.id)) c.remoteStream.addTrack(track);
        if (els && els.remoteAudio) els.remoteAudio.srcObject = c.remoteStream;
      } else if (track && track.kind === 'video' && videoIndex === 1) {
        c.remoteCameraStream = event.streams?.[0] || new MediaStream([track]);
        if (els && els.remoteCamVideo) {
          els.remoteCamVideo.srcObject = c.remoteCameraStream;
          els.remoteCamVideo.play().catch(() => {});
        }
        track.onmute = () => {
          c.remoteCameraOff = true;
          applyRemoteVideoState(c);
        };
        track.onunmute = () => {
          c.remoteCameraOff = false;
          applyRemoteVideoState(c);
        };
      } else if (track && track.kind === 'video') {
        if (!c.remoteStream) c.remoteStream = event.streams?.[0] || new MediaStream();
        if (!c.remoteStream.getTracks().some((item) => item.id === track.id)) c.remoteStream.addTrack(track);
        c.remotePrimaryVideoTrack = track;
        if (els && els.remoteVideo) els.remoteVideo.srcObject = c.remoteStream;
        if (!c.remoteScreen) {
          track.onmute = () => {
            c.remoteCameraOff = true;
            applyRemoteVideoState(c);
          };
          track.onunmute = () => {
            c.remoteCameraOff = false;
            applyRemoteVideoState(c);
          };
        }
      }
      if (els && els.remoteAudio) els.remoteAudio.srcObject = c.remoteStream;
      if (overlay && c.mode === 'video' && track && track.kind === 'video') overlay.classList.add('dm-call-video');
      applyCallLayout(c);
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
        if (c.support) {
          renderControls();
          updateControlBanner(c);
        }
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
        if (active) {
          if (c.focusTile) setCallFocus(c, '');
        } else if (c.supportHost && c.controlGranted) {
          revokeControl(c);
        }
        applyRemoteScreenMode(c);
        updateControlBanner(c);
        renderControls();
      } else if (packet.type === 'camera') {
        c.remoteCameraOff = !(packet.data && packet.data.active);
        applyRemoteVideoState(c);
        if (els && els.remoteCamVideo) els.remoteCamVideo.play().catch(() => {});
      } else if (packet.type === 'control') {
        handleControlPacket(c, packet.data || {});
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
    teardownVoiceFx(c);
    call = null;
    releaseNativeScreen(c);
    stopRingtone();
    clearTimeout(c.ringTimer);
    clearTimeout(c.reconnectTimer);
    clearInterval(c.durationTimer);
    clearInterval(c.pollTimer);
    clearTimeout(c.controlsTimer);
    if (c.controlGranted || c.supportHost) {
      try { remoteControlApi()?.enable(false).catch?.(() => {}); } catch {}
    }
    try { if (c.dc) c.dc.close(); } catch {}
    (c.inputHandlers || []).forEach((off) => { try { off(); } catch {} });
    try { if (c.pc) c.pc.close(); } catch {}
    (c.screenStream ? c.screenStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    (c.localStream ? c.localStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    (c.remoteStream ? c.remoteStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
    (c.remoteCameraStream ? c.remoteCameraStream.getTracks() : []).forEach((track) => { try { track.stop(); } catch {} });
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
    closeSupportModal();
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
      remoteCameraStream: null,
      focusTile: '',
      primaryVideoSender: null,
      secondaryVideoSender: null,
      nativeScreenRequested: false,
      nativeScreen: null,
      nativeScreenActivating: false,
      support: !!info.support,
      supportHost: info.support_host === role,
      supportController: !!info.support && info.from === role,
      controlRequested: false,
      controlGranted: false,
      dc: null
    };
    buildVoiceFx(call);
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

  function closeSupportModal() {
    if (!supportModal) return;
    try { supportModal.remove(); } catch {}
    supportModal = null;
  }

  function supportModalNode() {
    const modal = document.createElement('div');
    modal.className = 'dm-modal dm-support-modal';
    const card = document.createElement('div');
    card.className = 'dm-modal-card dm-support-card';
    const head = document.createElement('div');
    head.className = 'dm-modal-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = 'Remote support';
    const sub = document.createElement('small');
    sub.textContent = 'Create a 6-digit code on the device that needs help, then enter it on the other device.';
    titleWrap.append(title, sub);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'dm-icon-btn';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '\u00d7';
    close.addEventListener('click', closeSupportModal);
    head.append(titleWrap, close);

    const body = document.createElement('div');
    body.className = 'dm-modal-body';
    const codeBox = document.createElement('div');
    codeBox.className = 'dm-support-code-box';
    const codeLabel = document.createElement('span');
    codeLabel.textContent = 'Your support code';
    const codeValue = document.createElement('b');
    codeValue.className = 'dm-support-code';
    codeValue.textContent = '------';
    const codeHint = document.createElement('small');
    codeHint.textContent = 'Codes expire after 10 minutes and work once.';
    codeBox.append(codeLabel, codeValue, codeHint);

    const create = document.createElement('button');
    create.type = 'button';
    create.className = 'dm-btn dm-btn-primary';
    create.textContent = 'Create support code';
    create.addEventListener('click', async () => {
      const convId = typeof getConversationId === 'function' ? getConversationId() : null;
      if (!convId) {
        toast('Select a conversation first.');
        return;
      }
      create.disabled = true;
      create.textContent = 'Creating...';
      try {
        const payload = await api(basePath + 'support/code', {
          method: 'POST',
          body: JSON.stringify(role === 'owner' ? { conversation_id: convId } : {})
        });
        codeValue.textContent = String(payload.code || '').replace(/(\d{3})(\d{3})/, '$1 $2');
        codeHint.textContent = 'Give this code to the other person. It expires ' + new Date(payload.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.';
        toast('Support code created');
      } catch (e) {
        toast(e.message);
      } finally {
        create.disabled = false;
        create.textContent = 'Create support code';
      }
    });

    const divider = document.createElement('div');
    divider.className = 'dm-support-divider';
    divider.textContent = 'or connect to another device';

    const input = document.createElement('input');
    input.className = 'dm-input dm-support-input';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'one-time-code';
    input.maxLength = 7;
    input.placeholder = 'Enter 6-digit code';
    input.setAttribute('aria-label', 'Enter support code');
    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D/g, '').slice(0, 6);
      input.value = digits.length > 3 ? digits.slice(0, 3) + ' ' + digits.slice(3) : digits;
    });

    const connect = document.createElement('button');
    connect.type = 'button';
    connect.className = 'dm-btn dm-btn-primary';
    connect.textContent = 'Connect';
    connect.addEventListener('click', async () => {
      const code = input.value.replace(/\D/g, '');
      if (code.length !== 6) {
        toast('Enter the 6-digit support code.');
        input.focus();
        return;
      }
      connect.disabled = true;
      connect.textContent = 'Connecting...';
      const started = await joinSupport(code);
      if (!started) {
        connect.disabled = false;
        connect.textContent = 'Connect';
      }
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        connect.click();
      }
    });

    const note = document.createElement('small');
    note.className = 'dm-support-note';
    note.textContent = 'Remote control must be allowed on the device being controlled. You can stop control at any time.';

    body.append(codeBox, create, divider, input, connect, note);
    card.append(head, body);
    modal.appendChild(card);
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeSupportModal();
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeSupportModal();
    });
    document.body.appendChild(modal);
    return { modal, input };
  }

  function openSupport() {
    if (call) {
      toast('Finish the current call before starting remote support.');
      return;
    }
    if (!remoteControlApi()) {
      toast('Remote support works in the installed Windows and macOS apps.');
      return;
    }
    if (supportModal) {
      const input = supportModal.querySelector('.dm-support-input');
      if (input) input.focus();
      return;
    }
    supportModal = supportModalNode().modal;
    const input = supportModal.querySelector('.dm-support-input');
    if (input) setTimeout(() => input.focus(), 40);
  }

  async function joinSupport(code) {
    if (call) {
      toast('Finish the current call before starting remote support.');
      return false;
    }
    let stream;
    try {
      stream = await getUserMedia('video');
    } catch {
      toast(await mediaPermissionMessage('video'));
      return false;
    }
    await loadIce(true);
    if (call) {
      stream.getTracks().forEach((track) => track.stop());
      toast('You already have a call in progress.');
      return false;
    }
    let data;
    try {
      data = await api(basePath + 'support/claim', {
        method: 'POST',
        body: JSON.stringify({ code: String(code || '').replace(/\D/g, '').slice(0, 6) })
      });
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop());
      toast(e.message);
      return false;
    }
    const info = data.call || {};
    closeSupportModal();
    call = {
      id: info.id,
      mode: 'video',
      from: info.from || role,
      fromName: info.from_name,
      status: 'ringing',
      incoming: false,
      autoScreenShare: false,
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
      remoteCameraStream: null,
      focusTile: '',
      primaryVideoSender: null,
      secondaryVideoSender: null,
      nativeScreenRequested: false,
      nativeScreen: null,
      nativeScreenActivating: false,
      support: true,
      supportHost: false,
      supportController: true,
      controlRequested: false,
      controlGranted: false,
      dc: null
    };
    buildVoiceFx(call);
    buildOverlay(call);
    attachLocalVideo(call);
    setStatus('Ringing for remote support.');
    startRingtone('ringback');
    startPolling();
    call.ringTimer = setTimeout(() => {
      if (call && call.status === 'ringing') hangup('No answer');
    }, RING_MS + 5000);
    return true;
  }

  function beginIncoming(info) {
    closeSupportModal();
    call = {
      id: info.id,
      mode: info.mode || 'video',
      from: info.from,
      fromName: info.from_name,
      status: 'ringing',
      incoming: true,
      autoScreenShare: !!info.share_from && info.share_from === role,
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
      remoteCameraStream: null,
      focusTile: '',
      primaryVideoSender: null,
      secondaryVideoSender: null,
      nativeScreenRequested: false,
      nativeScreen: null,
      nativeScreenActivating: false,
      support: !!info.support,
      supportHost: info.support_host === role,
      supportController: !!info.support && info.from === role,
      controlRequested: false,
      controlGranted: false,
      dc: null
    };
    buildOverlay(call);
    attachLocalVideo(call);
    setStatus(call.support ? 'Incoming remote support request' : ('Incoming ' + (call.mode === 'voice' ? 'voice' : 'video') + ' call'));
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
    buildVoiceFx(c);
    loadAudioOutputs(c);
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
      const headers = { 'Content-Type': 'application/json' };
      const csrf = csrfToken();
      if (csrf) headers['X-Workspace-CSRF'] = csrf;
      fetch(basePath + c.id + '/hangup', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: '{}',
        keepalive: true
      }).catch(() => {});
    } catch {}
    endLocal(null);
  }

  installNativeScreenCallbacks();

  return {
    start,
    openSupport,
    joinSupport,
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

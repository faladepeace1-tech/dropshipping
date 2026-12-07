(() => {
  'use strict';
  if (window.__nexatechCallRemoteInstalled) return;
  const api = window.electronAPI;
  if (!api || api.isDesktop !== true || !api.remoteControl) return;

  const NS = 'nexatech-call-remote';
  const VERSION = 1;
  const FEATURES = ['clipboard', 'files'];
  const CHUNK_SIZE = 64 * 1024;
  const ACK_EVERY = 8;
  const MAX_BUFFERED = 1024 * 1024;
  const REMOTE_ROLE = (api.remoteRole || 'inbox');
  const CAN_REQUEST = REMOTE_ROLE === 'inbox';
  const CAN_ACCEPT = REMOTE_ROLE === 'message';
  const state = {
    channel: null,
    channels: new Set(),
    mode: 'idle',
    requestId: '',
    peerRequestId: '',
    modal: null,
    button: null,
    toast: null,
    toastTimer: null,
    pendingTimer: null,
    inputCleanup: null,
    boundOverlay: null,
    lastMoveAt: 0,
    session: 0,
    startedShare: false,
    sharePending: false,
    shareStartedByRemote: false,
    hostWindowActive: false,
    controllerBar: null,
    clipboardEnabled: true,
    peerClipboardEnabled: true,
    clipboardTimer: null,
    clipboardPolling: false,
    lastClipboardHash: '',
    lastRemoteClipboardHash: '',
    clipboardNoticeHash: '',
    peerFeatures: new Set(),
    bulk: null
  };

  window.__nexatechCallRemoteInstalled = { version: VERSION };

  function uid() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function hasFeature(name) {
    return state.peerFeatures.has(name);
  }

  function currentCall() {
    const overlay = document.querySelector('#dm-call-overlay');
    if (!overlay || !document.body.classList.contains('dm-call-open')) return null;
    const controls = overlay.querySelector('.dm-call-controls');
    const timer = overlay.querySelector('.dm-call-timer');
    const share = overlay.querySelector('.dm-call-btn-share');
    if (!controls || !timer || timer.classList.contains('dm-hidden') || !share) return null;
    return {
      overlay,
      controls,
      video: overlay.querySelector('.dm-call-remote-video'),
      remote: overlay.querySelector('.dm-call-remote')
    };
  }

  function sendControl(payload) {
    const channel = state.channel;
    if (!channel || channel.readyState !== 'open') return false;
    try {
      channel.send(JSON.stringify(Object.assign({ ns: NS, v: VERSION }, payload)));
      return true;
    } catch {
      return false;
    }
  }

  function sendSession(payload) {
    if (!state.requestId) return false;
    return sendControl(Object.assign({ id: state.requestId }, payload));
  }

  function sendBinary(data) {
    const channel = state.channel;
    if (!channel || channel.readyState !== 'open') return false;
    try {
      channel.send(data);
      return true;
    } catch {
      return false;
    }
  }

  function setChannel(channel) {
    state.channel = channel;
    updateButton();
  }

  function bindChannel(channel) {
    if (!channel || channel.__nexatechBound) return;
    channel.__nexatechBound = true;
    state.channels.add(channel);
    const ready = () => {
      if (!state.channels.has(channel)) return;
      if (channel.readyState !== 'open') return;
      setChannel(channel);
      if (CAN_REQUEST && state.mode === 'requesting' && state.requestId) {
        sendControl({ type: 'control-request', id: state.requestId, features: FEATURES, fromRole: REMOTE_ROLE });
      }
    };
    channel.addEventListener('open', ready);
    channel.addEventListener('message', onChannelMessage);
    channel.addEventListener('close', () => {
      state.channels.delete(channel);
      if (state.channel === channel) {
        const next = Array.from(state.channels).find((item) => item.readyState === 'open') || null;
        state.channel = next;
        if (!next && state.mode !== 'idle') {
          endSession(false);
          flash('Remote access disconnected.');
        } else if (!next && state.peerRequestId) {
          resetSession();
        }
        updateButton();
      }
    });
    if (channel.readyState === 'open') ready();
  }

  function patchPeerConnection(pc) {
    if (!pc || pc.__nexatechPatched) return;
    pc.__nexatechPatched = true;
    pc.addEventListener('datachannel', (event) => bindChannel(event.channel));
  }

  const NativePeerConnection = window.RTCPeerConnection;
  if (typeof NativePeerConnection === 'function') {
    const nativeCreateOffer = NativePeerConnection.prototype.createOffer;
    NativePeerConnection.prototype.createOffer = function (...args) {
      patchPeerConnection(this);
      if (!this.__nexatechChannelCreated) {
        this.__nexatechChannelCreated = true;
        try {
          const channel = this.createDataChannel(NS + '-channel', { ordered: true });
          bindChannel(channel);
        } catch {}
      }
      return nativeCreateOffer.apply(this, args);
    };
    const WrappedPeerConnection = function (...args) {
      const pc = new NativePeerConnection(...args);
      patchPeerConnection(pc);
      return pc;
    };
    WrappedPeerConnection.prototype = NativePeerConnection.prototype;
    Object.setPrototypeOf(WrappedPeerConnection, NativePeerConnection);
    window.RTCPeerConnection = WrappedPeerConnection;
  }

  function peerFeaturesFrom(packet) {
    const list = Array.isArray(packet && packet.features) ? packet.features : [];
    return new Set(list.filter((value) => FEATURES.includes(value)));
  }

  function onChannelMessage(event) {
    if (typeof event.data !== 'string') {
      receiveBinary(event.data);
      return;
    }
    let packet;
    try {
      packet = JSON.parse(String(event.data || ''));
    } catch {
      return;
    }
    if (!packet || packet.ns !== NS || packet.v !== VERSION || typeof packet.type !== 'string') return;

    if (packet.type === 'control-request') {
      if (!packet.id || state.peerRequestId === packet.id) return;
      if (!CAN_ACCEPT || String(packet.fromRole || '') !== 'inbox') {
        sendControl({ type: 'control-denied', id: packet.id, reason: 'Only Nexatech Inbox can start remote access.' });
        return;
      }
      if (state.mode === 'host') {
        if (state.peerRequestId === packet.id) sendGranted();
        return;
      }
      if (state.mode !== 'idle' || !currentCall()) {
        sendControl({ type: 'control-denied', id: packet.id, reason: 'The other person is busy.' });
        return;
      }
      state.peerFeatures = peerFeaturesFrom(packet);
      state.peerRequestId = String(packet.id);
      showApproval();
      return;
    }

    if (packet.type === 'control-granted') {
      if (state.mode !== 'requesting' || packet.id !== state.requestId) return;
      clearTimeout(state.pendingTimer);
      state.pendingTimer = null;
      state.mode = 'controller';
      state.peerFeatures = peerFeaturesFrom(packet);
      state.lastClipboardHash = '';
      state.lastRemoteClipboardHash = '';
      state.clipboardEnabled = true;
      state.peerClipboardEnabled = true;
      const call = currentCall();
      if (call) {
        startControllerInput(call);
        ensureControllerBar(call);
      }
      startClipboardPolling();
      updateButton();
      flash('Remote control granted. You can control the other screen now.');
      return;
    }

    if (packet.type === 'control-denied') {
      if (state.mode !== 'requesting' || packet.id !== state.requestId) return;
      resetSession();
      flash(String(packet.reason || 'Remote access was denied.'));
      return;
    }

    if (packet.type === 'control-released') {
      if ((state.mode === 'host' || state.mode === 'controller') && (!packet.id || packet.id === state.requestId)) {
        const wasHost = state.mode === 'host';
        endSession(false);
        flash(wasHost ? 'Remote access ended.' : 'Remote control ended.');
      } else if (state.mode === 'idle' && packet.id && packet.id === state.peerRequestId) {
        resetSession();
      }
      return;
    }

    if (packet.type === 'control-input') {
      if (state.mode !== 'host' || (packet.id && packet.id !== state.requestId)) return;
      if (!packet.event || typeof packet.event !== 'object') return;
      try {
        api.remoteControl.inject(packet.event);
      } catch {}
      return;
    }

    if (packet.id !== state.requestId) return;

    if (packet.type === 'clipboard-text') {
      applyRemoteText(packet);
      return;
    }

    if (packet.type === 'clipboard-enabled') {
      state.peerClipboardEnabled = !!packet.enabled;
      if (state.clipboardEnabled && state.peerClipboardEnabled) startClipboardPolling();
      else stopClipboardPolling();
      updateControllerBar();
      return;
    }

    if (packet.type === 'bulk-offer') {
      acceptBulkOffer(packet);
      return;
    }

    if (packet.type === 'bulk-accept') {
      const bulk = state.bulk;
      if (!bulk || bulk.role !== 'sender' || bulk.id !== packet.transferId) return;
      bulk.accepted = true;
      pumpOutgoing();
      return;
    }

    if (packet.type === 'bulk-reject') {
      const bulk = state.bulk;
      if (!bulk || bulk.role !== 'sender' || bulk.id !== packet.transferId) return;
      api.remoteTransfer.close(bulk.token).catch(() => {});
      state.bulk = null;
      updateTransferUi(String(packet.reason || 'The other device rejected the transfer.'), 0);
      flash(String(packet.reason || 'The other device rejected the transfer.'));
      return;
    }

    if (packet.type === 'bulk-ack') {
      const bulk = state.bulk;
      if (!bulk || bulk.role !== 'sender' || bulk.id !== packet.transferId) return;
      bulk.acked = Math.max(bulk.acked, Number(packet.received) || 0);
      return;
    }

    if (packet.type === 'bulk-end') {
      finishIncomingBulk(packet);
      return;
    }

    if (packet.type === 'bulk-complete') {
      const bulk = state.bulk;
      if (!bulk || bulk.role !== 'sender' || bulk.id !== packet.transferId) return;
      clearTimeout(bulk.completeTimer);
      api.remoteTransfer.close(bulk.token).catch(() => {});
      state.bulk = null;
      updateTransferUi(bulk.kind === 'clipboard-image' ? 'Clipboard image sent' : 'File sent: ' + bulk.name, 100);
      setTimeout(() => { if (!state.bulk) clearTransferUi(); }, 2800);
      return;
    }

    if (packet.type === 'bulk-cancel') {
      const bulk = state.bulk;
      if (!bulk || bulk.id !== packet.transferId) return;
      cleanupBulk(false);
      flash(String(packet.reason || 'The other device cancelled the transfer.'));
    }
  }

  function rawSend(payload) {
    return sendControl(payload);
  }

  function sendGranted() {
    if (state.mode !== 'host') return;
    const id = state.requestId;
    const reply = (screen) => {
      if (state.mode === 'host' && state.requestId === id) {
        rawSend({ type: 'control-granted', id, screen: screen || null, features: FEATURES });
      }
    };
    api.remoteControl.screenInfo().then(reply).catch(() => reply(null));
  }

  function disableNative() {
    try {
      if (typeof api.remoteControl.disable === 'function') {
        api.remoteControl.disable();
      } else {
        const task = api.remoteControl.enable(false);
        if (task && typeof task.catch === 'function') task.catch(() => {});
      }
    } catch {}
  }

  function setHostWindowActive(active) {
    const next = !!active;
    if (state.hostWindowActive === next) return;
    state.hostWindowActive = next;
    try { api.remoteControl.hostActive(next); } catch {}
  }

  function startClipboardPolling() {
    stopClipboardPolling();
    if (!hasFeature('clipboard')) return;
    if (!state.clipboardEnabled || !state.peerClipboardEnabled) return;
    if (!api.remoteClipboard || typeof api.remoteClipboard.read !== 'function') return;
    state.clipboardTimer = setInterval(() => { pollClipboard(); }, 700);
    setTimeout(() => { pollClipboard(); }, 220);
  }

  function stopClipboardPolling() {
    clearInterval(state.clipboardTimer);
    state.clipboardTimer = null;
    state.clipboardPolling = false;
  }

  async function pollClipboard() {
    if (state.clipboardPolling) return;
    if (state.mode !== 'host' && state.mode !== 'controller') return;
    if (!state.clipboardEnabled || !state.peerClipboardEnabled || state.bulk) return;
    state.clipboardPolling = true;
    try {
      const result = await api.remoteClipboard.read();
      if (!result || !result.ok || result.kind === 'none') return;
      if (result.tooLarge) {
        if (result.hash) state.lastClipboardHash = result.hash;
        if (result.hash && state.clipboardNoticeHash !== result.hash) {
          state.clipboardNoticeHash = result.hash;
          flash(result.kind === 'image' ? 'Clipboard image is too large. The limit is 8 MB.' : 'Clipboard text is too large to send.');
        }
        return;
      }
      if (!result.hash || result.hash === state.lastClipboardHash) return;
      if (result.kind === 'text') {
        const previous = state.lastClipboardHash;
        state.lastClipboardHash = result.hash;
        if (!sendSession({ type: 'clipboard-text', text: result.text, hash: result.hash })) {
          state.lastClipboardHash = previous;
        }
        return;
      }
      if (result.kind === 'image') {
        if (!hasFeature('files')) return;
        await sendClipboardImage(result);
      }
    } catch {
      state.clipboardPolling = false;
    } finally {
      state.clipboardPolling = false;
    }
  }

  async function sendClipboardImage(result) {
    if (state.bulk) return;
    let begin;
    try {
      begin = await api.remoteTransfer.beginClipboardImage(result.hash);
    } catch {
      return;
    }
    if (!begin || !begin.ok) {
      if (begin && begin.tooLarge) {
        if (state.clipboardNoticeHash !== result.hash) {
          state.clipboardNoticeHash = result.hash;
          flash('Clipboard image is too large. The limit is 8 MB.');
        }
      }
      return;
    }
    if (state.bulk) {
      api.remoteTransfer.close(begin.token).catch(() => {});
      return;
    }
    state.lastClipboardHash = result.hash;
    startOutgoingBulk({
      kind: 'clipboard-image',
      token: begin.token,
      name: begin.name || 'clipboard.png',
      size: begin.size,
      mime: begin.mime || 'image/png',
      hash: begin.hash || result.hash
    });
  }

  async function applyRemoteText(packet) {
    if (!state.clipboardEnabled || !state.peerClipboardEnabled) return;
    if (!packet.hash || state.lastRemoteClipboardHash === packet.hash) return;
    if (typeof packet.text !== 'string') return;
    try {
      const result = await api.remoteClipboard.writeText(packet.text);
      if (result && result.ok) {
        state.lastRemoteClipboardHash = packet.hash;
        state.lastClipboardHash = result.hash || packet.hash;
      }
    } catch {}
  }

  function setClipboardEnabled(value, announce) {
    const enabled = !!value;
    if (state.clipboardEnabled === enabled) {
      try { api.remoteControl.clipboardState(enabled); } catch {}
      updateControllerBar();
      return;
    }
    state.clipboardEnabled = enabled;
    try { api.remoteControl.clipboardState(enabled); } catch {}
    sendSession({ type: 'clipboard-enabled', enabled });
    if (enabled && state.peerClipboardEnabled) startClipboardPolling();
    else stopClipboardPolling();
    updateControllerBar();
    if (announce) flash(enabled ? 'Clipboard sharing on.' : 'Clipboard sharing off.');
  }

  function resetSession() {
    state.session += 1;
    stopHostShare();
    clearTimeout(state.pendingTimer);
    state.pendingTimer = null;
    cleanupBulk(false);
    stopClipboardPolling();
    state.mode = 'idle';
    if (state.hostWindowActive) setHostWindowActive(false);
    state.requestId = '';
    state.peerRequestId = '';
    state.startedShare = false;
    state.sharePending = false;
    state.shareStartedByRemote = false;
    state.peerFeatures.clear();
    state.clipboardPolling = false;
    state.lastClipboardHash = '';
    state.lastRemoteClipboardHash = '';
    closeApproval();
    stopControllerInput();
    removeControllerBar();
    updateButton();
  }

  function endSession(notifyPeer) {
    const mode = state.mode;
    const id = state.requestId;
    if (notifyPeer && id && (mode === 'host' || mode === 'controller')) {
      rawSend({ type: 'control-released', id });
    }
    if (mode === 'host') disableNative();
    resetSession();
  }

  function showApproval() {
    closeApproval();
    if (!currentCall() || !state.peerRequestId) return;
    const modal = document.createElement('div');
    modal.className = 'nx-remote-modal';
    const card = document.createElement('div');
    card.className = 'nx-remote-card';
    const title = document.createElement('h3');
    title.textContent = 'Allow remote access?';
    const text = document.createElement('p');
    text.textContent = 'A participant in this call wants to control your mouse and keyboard. Allowing also shares your screen and minimizes this window. Only allow this if you trust them. You can stop it from the tray menu or the call controls at any time.';
    const actions = document.createElement('div');
    actions.className = 'nx-remote-actions';
    const deny = document.createElement('button');
    deny.type = 'button';
    deny.className = 'nx-remote-btn nx-remote-deny';
    deny.textContent = 'Deny';
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.className = 'nx-remote-btn nx-remote-allow';
    allow.textContent = 'Allow';
    deny.addEventListener('click', () => {
      const id = state.peerRequestId;
      closeApproval();
      resetSession();
      rawSend({ type: 'control-denied', id, reason: 'Remote access was denied.' });
    });
    allow.addEventListener('click', () => {
      const id = state.peerRequestId;
      if (!id) return;
      closeApproval();
      grantRemote(id);
    });
    actions.append(deny, allow);
    card.append(title, text, actions);
    modal.appendChild(card);
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        deny.click();
      }
    });
    document.body.appendChild(modal);
    try { allow.focus(); } catch {}
    state.modal = modal;
  }

  function closeApproval() {
    if (!state.modal) return;
    state.modal.remove();
    state.modal = null;
  }

  function hostShareButton() {
    const call = currentCall();
    return call ? call.controls.querySelector('.dm-call-btn-share') : null;
  }

  function hostShareLabel() {
    const button = hostShareButton();
    return button ? String(button.textContent || '').trim().toLowerCase() : '';
  }

  function stopHostShare() {
    const shouldStop = state.shareStartedByRemote;
    state.startedShare = false;
    state.sharePending = false;
    state.shareStartedByRemote = false;
    if (!shouldStop) return;
    const button = hostShareButton();
    if (!button) return;
    const label = String(button.textContent || '').trim().toLowerCase();
    if (label === 'stop share' || label === 'cancel share') {
      try { button.click(); } catch {}
    }
  }

  function requestHostShare() {
    const button = hostShareButton();
    if (!button) return { ok: false, reason: 'Screen sharing is not available in this call.' };
    const label = String(button.textContent || '').trim().toLowerCase();
    if (label === 'stop share') {
      state.startedShare = true;
      state.sharePending = false;
      state.shareStartedByRemote = false;
      return { ok: true, already: true };
    }
    if (label === 'share screen') {
      try {
        button.click();
        state.startedShare = false;
        state.sharePending = true;
        state.shareStartedByRemote = true;
        return { ok: true, already: false };
      } catch {
        return { ok: false, reason: 'Could not start screen sharing.' };
      }
    }
    return { ok: false, reason: label === 'screen in use' ? 'The other person is already sharing their screen.' : 'Screen sharing is not ready yet.' };
  }

  async function waitForHostShare(session) {
    const startedAt = Date.now();
    let sawPending = false;
    while (state.session === session && Date.now() - startedAt < 25000) {
      const label = hostShareLabel();
      if (label === 'stop share') {
        state.startedShare = true;
        state.sharePending = false;
        return true;
      }
      if (label === 'cancel share') {
        sawPending = true;
        state.sharePending = true;
      } else if (label === 'share screen') {
        if (sawPending) return false;
        if (Date.now() - startedAt > 6000) return false;
      } else if (label === 'screen in use') {
        return false;
      }
      if (!currentCall()) return false;
      await delay(150);
    }
    return false;
  }

  async function grantRemote(id) {
    if (!CAN_ACCEPT) {
      rawSend({ type: 'control-denied', id, reason: 'Only Nexatech Inbox can start remote access.' });
      resetSession();
      return;
    }
    const session = ++state.session;
    const call = currentCall();
    const shareButton = call && call.controls.querySelector('.dm-call-btn-share');
    if (!shareButton) {
      rawSend({ type: 'control-denied', id, reason: 'Screen sharing is not available in this call.' });
      resetSession();
      return;
    }
    if (shareButton.disabled || /screen in use/i.test(String(shareButton.textContent || ''))) {
      rawSend({ type: 'control-denied', id, reason: 'Screen sharing is not available on the other device right now.' });
      resetSession();
      flash('Remote access needs an active screen share from your device.');
      return;
    }
    let available;
    try {
      available = await api.remoteControl.available();
    } catch (error) {
      available = { supported: false, error: error && error.message };
    }
    if (state.session !== session) return;
    if (!available || !available.supported) {
      rawSend({ type: 'control-denied', id, reason: 'Remote access is not supported on this device.' });
      resetSession();
      flash('Remote access is only supported in the Windows and macOS apps.');
      return;
    }
    const requested = requestHostShare();
    if (!requested.ok) {
      rawSend({ type: 'control-denied', id, reason: requested.reason || 'Could not start screen sharing.' });
      resetSession();
      flash(requested.reason || 'Could not start screen sharing.');
      return;
    }
    if (!requested.already) {
      const shared = await waitForHostShare(session);
      if (state.session !== session) {
        stopHostShare();
        disableNative();
        return;
      }
      if (!shared) {
        rawSend({ type: 'control-denied', id, reason: 'The screen share did not start. Try again.' });
        stopHostShare();
        resetSession();
        flash('Screen sharing did not start, so remote access was not enabled.');
        return;
      }
    }
    let result;
    try {
      result = await api.remoteControl.enable(true);
    } catch (error) {
      result = { ok: false, error: error && error.message };
    }
    if (state.session !== session) {
      disableNative();
      stopHostShare();
      return;
    }
    if (!result || !result.ok) {
      rawSend({ type: 'control-denied', id, reason: (result && result.error) || 'Could not enable remote access.' });
      stopHostShare();
      resetSession();
      flash((result && result.error) || 'Could not enable remote access. Check system permissions.');
      return;
    }
    state.mode = 'host';
    state.requestId = id;
    state.peerRequestId = id;
    state.pendingTimer = null;
    state.clipboardEnabled = true;
    state.peerClipboardEnabled = true;
    state.lastClipboardHash = '';
    state.lastRemoteClipboardHash = '';
    try { api.remoteControl.clipboardState(true); } catch {}
    setHostWindowActive(true);
    startClipboardPolling();
    sendGranted();
    updateButton();
    flash('Remote access granted. Stop it from the tray menu or call controls.');
  }

  function updateButton() {
    const call = currentCall();
    if (!call) {
      if (state.button) {
        state.button.remove();
        state.button = null;
      }
      return;
    }
    if (!CAN_REQUEST && state.mode !== 'host') {
      if (state.button) {
        state.button.remove();
        state.button = null;
      }
      return;
    }
    if (!state.button) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'nexatech-remote-access-btn';
      button.className = 'dm-call-btn dm-call-btn-remote';
      button.addEventListener('click', onRemoteButton);
      state.button = button;
    }
    if (state.button.parentElement !== call.controls) call.controls.appendChild(state.button);
    const labels = {
      idle: 'Remote access',
      requesting: 'Cancel request',
      host: 'Stop remote access',
      controller: 'Stop remote control'
    };
    const label = labels[state.mode] || labels.idle;
    if (state.button.textContent !== label) state.button.textContent = label;
    if (state.button.dataset.mode !== state.mode) state.button.dataset.mode = state.mode;
    const pressed = state.mode === 'host' || state.mode === 'controller' ? 'true' : 'false';
    if (state.button.getAttribute('aria-pressed') !== pressed) state.button.setAttribute('aria-pressed', pressed);
    let title = 'End this remote access session.';
    if (state.mode === 'idle') title = 'Let a participant control this device or request control of theirs.';
    else if (state.mode === 'requesting') title = 'Cancel the remote access request.';
    if (state.button.title !== title) state.button.title = title;
  }

  function onRemoteButton(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!currentCall()) {
      flash('Remote access is only available during a video call.');
      return;
    }
    if (!CAN_REQUEST && state.mode !== 'host') {
      flash('Only Nexatech Inbox can start remote access.');
      return;
    }
    if (state.mode === 'host' || state.mode === 'controller') {
      endSession(true);
      return;
    }
    if (state.mode === 'requesting') {
      const id = state.requestId;
      if (id) rawSend({ type: 'control-released', id });
      resetSession();
      flash('Remote access request cancelled.');
      return;
    }
    if (!state.channel || state.channel.readyState !== 'open') {
      flash('Remote access is still connecting. Try again in a moment.');
      return;
    }
    const id = uid();
    state.mode = 'requesting';
    state.requestId = id;
    state.peerRequestId = '';
    if (!sendControl({ type: 'control-request', id, features: FEATURES, fromRole: REMOTE_ROLE })) {
      resetSession();
      flash('Could not request remote access.');
      return;
    }
    updateButton();
    clearTimeout(state.pendingTimer);
    state.pendingTimer = setTimeout(() => {
      if (state.mode === 'requesting' && state.requestId === id) {
        rawSend({ type: 'control-released', id });
        resetSession();
        flash('Remote access request timed out.');
      }
    }, 30000);
  }

  function flash(message) {
    if (!message) return;
    if (!state.toast) {
      const toast = document.createElement('div');
      toast.className = 'nx-remote-toast';
      document.body.appendChild(toast);
      state.toast = toast;
    }
    state.toast.textContent = String(message);
    state.toast.classList.add('nx-remote-toast-show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      if (!state.toast) return;
      state.toast.classList.remove('nx-remote-toast-show');
    }, 3200);
  }

  function isEditable(target) {
    if (!target || target.nodeType !== 1) return false;
    const tag = String(target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function normalizedPoint(call, event) {
    const video = call && call.video;
    if (!video) return null;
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
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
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

  function sendInput(payload) {
    if (state.mode !== 'controller') return false;
    if (payload.type === 'move') {
      const now = performance.now();
      if (state.lastMoveAt && now - state.lastMoveAt < 16) return false;
      state.lastMoveAt = now;
    }
    if (!state.requestId) return false;
    return sendControl({ type: 'control-input', id: state.requestId, event: payload });
  }

  function startControllerInput(call) {
    if (state.inputCleanup && state.boundOverlay === call.overlay) return;
    stopControllerInput();
    state.boundOverlay = call.overlay;
    const cleanups = [];
    const pressed = new Set();
    const keys = new Set();
    const add = (target, name, handler, options) => {
      target.addEventListener(name, handler, options);
      cleanups.push(() => target.removeEventListener(name, handler, options));
    };
    const pointFor = (event) => normalizedPoint(call, event);
    const releaseAll = () => {
      for (const button of pressed) sendInput({ type: 'up', button });
      pressed.clear();
      for (const vk of keys) sendInput({ type: 'key', action: 'up', vk });
      keys.clear();
    };
    add(call.remote, 'pointermove', (event) => {
      if (state.mode !== 'controller') return;
      const point = pointFor(event);
      if (!point) return;
      sendInput({ type: 'move', x: point.x, y: point.y });
    }, { capture: true, passive: true });
    add(call.remote, 'pointerdown', (event) => {
      if (state.mode !== 'controller') return;
      const point = pointFor(event);
      if (!point) return;
      event.preventDefault();
      event.stopPropagation();
      try { call.remote.setPointerCapture(event.pointerId); } catch {}
      sendInput({ type: 'move', x: point.x, y: point.y });
      sendInput({ type: 'down', button: event.button });
      pressed.add(event.button);
    }, { capture: true, passive: false });
    add(call.remote, 'pointerup', (event) => {
      if (state.mode !== 'controller') return;
      event.preventDefault();
      event.stopPropagation();
      try { call.remote.releasePointerCapture(event.pointerId); } catch {}
      sendInput({ type: 'up', button: event.button });
      pressed.delete(event.button);
    }, { capture: true, passive: false });
    add(call.remote, 'pointercancel', () => {
      if (state.mode !== 'controller') return;
      sendInput({ type: 'up', button: 0 });
      pressed.delete(0);
    }, { capture: true });
    add(call.remote, 'click', (event) => {
      if (state.mode !== 'controller') return;
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true });
    add(call.remote, 'wheel', (event) => {
      if (state.mode !== 'controller') return;
      const point = pointFor(event);
      if (!point) return;
      event.preventDefault();
      event.stopPropagation();
      sendInput({ type: 'move', x: point.x, y: point.y });
      sendInput({ type: 'wheel', delta: Math.max(-1200, Math.min(1200, -event.deltaY || 0)) });
    }, { capture: true, passive: false });
    add(call.remote, 'contextmenu', (event) => {
      if (state.mode !== 'controller') return;
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true });
    add(window, 'keydown', (event) => {
      if (state.mode !== 'controller' || isEditable(event.target)) return;
      const printable = typeof event.key === 'string' && Array.from(event.key).length === 1 && event.key >= ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (printable) {
        event.preventDefault();
        event.stopPropagation();
        sendInput({ type: 'char', text: event.key });
        return;
      }
      const vk = vkFor(event);
      if (!vk) return;
      event.preventDefault();
      event.stopPropagation();
      sendInput({ type: 'key', action: 'down', vk });
      keys.add(vk);
    }, true);
    add(window, 'keyup', (event) => {
      if (state.mode !== 'controller' || isEditable(event.target)) return;
      const printable = typeof event.key === 'string' && Array.from(event.key).length === 1 && event.key >= ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (printable) return;
      const vk = vkFor(event);
      if (!vk) return;
      event.preventDefault();
      event.stopPropagation();
      sendInput({ type: 'key', action: 'up', vk });
      keys.delete(vk);
    }, true);
    add(window, 'blur', releaseAll);
    state.inputCleanup = () => {
      releaseAll();
      for (const cleanup of cleanups) {
        try { cleanup(); } catch {}
      }
      state.inputCleanup = null;
      state.boundOverlay = null;
    };
  }

  function stopControllerInput() {
    if (state.inputCleanup) {
      try { state.inputCleanup(); } catch {}
    }
    state.inputCleanup = null;
    state.boundOverlay = null;
  }

  function controllerButton(label, className, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nx-remote-bar-btn ' + (className || '');
    button.textContent = label;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler();
    });
    return button;
  }

  function ensureControllerBar(call) {
    if (state.mode !== 'controller') return;
    if (!call) return;
    call.overlay.classList.add('nx-remote-controlling');
    if (state.controllerBar && state.controllerBar.isConnected) {
      updateControllerBar();
      return;
    }
    const bar = document.createElement('div');
    bar.className = 'nx-remote-controller-bar';
    const status = document.createElement('span');
    status.className = 'nx-remote-bar-status';
    status.textContent = 'Remote control';
    const clipboard = controllerButton('Clipboard on', 'nx-remote-bar-clipboard', () => {
      setClipboardEnabled(!state.clipboardEnabled, true);
    });
    const send = controllerButton('Send file', 'nx-remote-bar-file', () => {
      startOutgoingFile();
    });
    const fullscreen = controllerButton('Fullscreen', 'nx-remote-bar-fullscreen', () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (call.overlay.requestFullscreen) call.overlay.requestFullscreen().catch(() => {});
    });
    const stop = controllerButton('Stop control', 'nx-remote-bar-stop', () => {
      endSession(true);
    });
    const transfer = document.createElement('div');
    transfer.className = 'nx-remote-transfer';
    const transferText = document.createElement('div');
    transferText.className = 'nx-remote-transfer-text';
    const track = document.createElement('div');
    track.className = 'nx-remote-transfer-track';
    const fill = document.createElement('div');
    fill.className = 'nx-remote-transfer-fill';
    track.appendChild(fill);
    transfer.append(transferText, track);
    bar.append(status, clipboard, send, fullscreen, stop);
    call.overlay.append(bar, transfer);
    state.controllerBar = bar;
    state.transferText = transferText;
    state.transferTrack = track;
    state.transferFill = fill;
    state.transferWrap = transfer;
    updateControllerBar();
  }

  function updateControllerBar() {
    const bar = state.controllerBar;
    if (!bar || !bar.isConnected) return;
    const clipboard = bar.querySelector('.nx-remote-bar-clipboard');
    const send = bar.querySelector('.nx-remote-bar-file');
    const fullscreen = bar.querySelector('.nx-remote-bar-fullscreen');
    if (clipboard) {
      const enabled = state.clipboardEnabled && state.peerClipboardEnabled;
      clipboard.textContent = enabled ? 'Clipboard on' : 'Clipboard off';
      clipboard.classList.toggle('nx-remote-bar-muted', !enabled);
    }
    if (send) send.style.display = hasFeature('files') ? '' : 'none';
    if (clipboard) clipboard.style.display = hasFeature('clipboard') ? '' : 'none';
    if (fullscreen) fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  }

  function removeControllerBar() {
    if (state.controllerBar) {
      const overlay = state.controllerBar.parentElement;
      if (overlay) overlay.classList.remove('nx-remote-controlling');
      state.controllerBar.remove();
    }
    if (state.transferWrap) state.transferWrap.remove();
    state.controllerBar = null;
    state.transferText = null;
    state.transferTrack = null;
    state.transferFill = null;
    state.transferWrap = null;
  }

  function updateTransferUi(message, percent) {
    if (!state.transferText || !state.transferWrap) return;
    state.transferWrap.classList.add('nx-remote-transfer-show');
    state.transferText.textContent = String(message || '');
    const value = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    if (state.transferFill) state.transferFill.style.width = value + '%';
  }

  function clearTransferUi() {
    if (state.transferWrap) state.transferWrap.classList.remove('nx-remote-transfer-show');
  }

  function transferLabel(bulk) {
    const kind = bulk.kind === 'clipboard-image' ? 'clipboard image' : (bulk.name || 'file');
    return kind;
  }

  async function startOutgoingFile() {
    if (state.mode !== 'host' && state.mode !== 'controller') return;
    if (!hasFeature('files')) {
      flash('The other device does not support file transfer. Update both apps.');
      return;
    }
    if (state.bulk) {
      flash('A file transfer is already in progress.');
      return;
    }
    let picked;
    try {
      picked = await api.remoteTransfer.pickFile();
    } catch (error) {
      flash((error && error.message) || 'Could not open the file picker.');
      return;
    }
    if (!picked || !picked.ok) {
      if (picked && picked.error) flash(picked.error);
      return;
    }
    startOutgoingBulk({
      kind: 'file',
      token: picked.token,
      name: picked.name,
      size: picked.size,
      mime: picked.mime || 'application/octet-stream',
      hash: picked.hash || ''
    });
  }

  function startOutgoingBulk(meta) {
    if (state.bulk || !meta || !meta.token) {
      if (meta && meta.token) api.remoteTransfer.close(meta.token).catch(() => {});
      return false;
    }
    const bulk = {
      role: 'sender',
      id: uid(),
      kind: meta.kind === 'clipboard-image' ? 'clipboard-image' : 'file',
      token: meta.token,
      name: meta.name || 'file',
      size: Number(meta.size) || 0,
      mime: meta.mime || 'application/octet-stream',
      hash: meta.hash || '',
      sent: 0,
      chunks: 0,
      acked: 0,
      accepted: false,
      canceled: false,
      pumping: false,
      completeTimer: null
    };
    state.bulk = bulk;
    updateTransferUi('Waiting for the other device…', 0);
    if (!sendSession({ type: 'bulk-offer', transferId: bulk.id, kind: bulk.kind, name: bulk.name, size: bulk.size, mime: bulk.mime, hash: bulk.hash })) {
      state.bulk = null;
      api.remoteTransfer.close(bulk.token).catch(() => {});
      clearTransferUi();
      flash('Could not start the file transfer.');
      return false;
    }
    return true;
  }

  async function acceptBulkOffer(packet) {
    if (state.bulk) {
      sendSession({ type: 'bulk-reject', transferId: packet.transferId, reason: 'A transfer is already in progress.' });
      return;
    }
    const kind = packet.kind === 'clipboard-image' ? 'clipboard-image' : 'file';
    if (kind === 'file' && !hasFeature('files')) {
      sendSession({ type: 'bulk-reject', transferId: packet.transferId, reason: 'File transfer is not supported.' });
      return;
    }
    const size = Number(packet.size) || 0;
    if (kind === 'file' ? (size <= 0 || size > 250 * 1024 * 1024) : (size <= 0 || size > 8 * 1024 * 1024)) {
      sendSession({ type: 'bulk-reject', transferId: packet.transferId, reason: 'The file is too large.' });
      return;
    }
    const session = state.session;
    const placeholder = {
      role: 'receiver',
      id: String(packet.transferId || ''),
      kind,
      name: kind === 'clipboard-image' ? 'clipboard.png' : String(packet.name || 'file'),
      size,
      token: '',
      bytes: 0,
      chunks: 0,
      queue: Promise.resolve(),
      canceled: false,
      ending: false
    };
    state.bulk = placeholder;
    updateTransferUi('Receiving ' + transferLabel(placeholder) + '…', 0);
    let result;
    try {
      result = await api.remoteTransfer.beginReceive({
        kind,
        name: placeholder.name,
        size,
        mime: packet.mime || 'application/octet-stream',
        hash: packet.hash || ''
      });
    } catch (error) {
      result = { ok: false, error: error && error.message };
    }
    if (state.session !== session || state.bulk !== placeholder) {
      if (result && result.ok) api.remoteTransfer.cancelReceive(result.token).catch(() => {});
      return;
    }
    if (!result || !result.ok) {
      state.bulk = null;
      sendSession({ type: 'bulk-reject', transferId: placeholder.id, reason: (result && result.error) || 'Could not receive that file.' });
      clearTransferUi();
      return;
    }
    placeholder.token = result.token;
    sendSession({ type: 'bulk-accept', transferId: placeholder.id });
  }

  function receiveBinary(data) {
    const bulk = state.bulk;
    if (!bulk || bulk.role !== 'receiver' || !bulk.token || bulk.canceled) return;
    const length = Number(data && data.byteLength) || 0;
    if (!length) return;
    bulk.queue = bulk.queue.then(async () => {
      if (state.bulk !== bulk || bulk.canceled) return;
      const result = await api.remoteTransfer.writeChunk(bulk.token, data);
      if (!result || !result.ok) throw new Error((result && result.error) || 'Could not save the incoming file.');
      bulk.bytes = result.received;
      bulk.chunks += 1;
      updateTransferUi('Receiving ' + transferLabel(bulk) + '…', bulk.size ? (bulk.bytes / bulk.size) * 100 : 0);
      if (bulk.chunks % ACK_EVERY === 0 || bulk.bytes >= bulk.size) {
        sendSession({ type: 'bulk-ack', transferId: bulk.id, received: bulk.bytes });
      }
    }).catch((error) => {
      receiverFail((error && error.message) || 'Could not receive that file.');
    });
  }

  async function pumpOutgoing() {
    const bulk = state.bulk;
    if (!bulk || bulk.role !== 'sender' || !bulk.accepted || bulk.pumping) return;
    bulk.pumping = true;
    try {
      while (state.bulk === bulk && !bulk.canceled && bulk.sent < bulk.size) {
        const result = await api.remoteTransfer.readChunk(bulk.token, bulk.sent, CHUNK_SIZE);
        if (!result || !result.ok || !result.data || !result.data.byteLength) {
          throw new Error((result && result.error) || 'The file ended before the transfer was complete.');
        }
        while (state.bulk === bulk && !bulk.canceled && state.channel && state.channel.bufferedAmount > MAX_BUFFERED) {
          await delay(20);
        }
        if (state.bulk !== bulk || bulk.canceled) return;
        const data = result.data;
        const payload = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
        if (!sendBinary(payload)) throw new Error('The connection closed during the transfer.');
        bulk.sent += data.byteLength;
        bulk.chunks += 1;
        updateTransferUi('Sending ' + transferLabel(bulk) + '…', bulk.size ? (bulk.sent / bulk.size) * 100 : 0);
        if (bulk.chunks % ACK_EVERY === 0) {
          const target = bulk.sent;
          const startedAt = Date.now();
          while (state.bulk === bulk && !bulk.canceled && bulk.acked < target) {
            if (Date.now() - startedAt > 30000) throw new Error('The file transfer stalled.');
            await delay(20);
          }
        }
      }
      if (state.bulk !== bulk || bulk.canceled) return;
      if (bulk.sent < bulk.size) throw new Error('The file ended before the transfer was complete.');
      sendSession({ type: 'bulk-end', transferId: bulk.id });
      updateTransferUi('Saving ' + transferLabel(bulk) + ' on the other device…', 99);
      bulk.completeTimer = setTimeout(() => {
        if (state.bulk === bulk) failOutgoing('The other device did not confirm the transfer.');
      }, 120000);
    } catch (error) {
      failOutgoing((error && error.message) || 'Could not send that file.');
    } finally {
      if (state.bulk === bulk) bulk.pumping = false;
    }
  }

  function finishIncomingBulk(packet) {
    const bulk = state.bulk;
    if (!bulk || bulk.role !== 'receiver' || bulk.id !== packet.transferId || bulk.ending) return;
    bulk.ending = true;
    updateTransferUi('Finishing ' + transferLabel(bulk) + '…', 99);
    bulk.queue = bulk.queue.then(async () => {
      if (state.bulk !== bulk || bulk.canceled) return;
      const result = await api.remoteTransfer.finishReceive(bulk.token);
      if (!result || !result.ok) throw new Error((result && result.error) || 'Could not save the incoming file.');
      if (result.kind === 'clipboard-image' && result.hash) {
        state.lastRemoteClipboardHash = result.hash;
        state.lastClipboardHash = result.hash;
      }
      sendSession({ type: 'bulk-complete', transferId: bulk.id, ok: true });
      state.bulk = null;
      updateTransferUi(result.kind === 'clipboard-image' ? 'Clipboard image received' : 'File received: ' + result.name, 100);
      setTimeout(() => { if (!state.bulk) clearTransferUi(); }, 3200);
    }).catch((error) => {
      receiverFail((error && error.message) || 'Could not save the incoming file.');
    });
  }

  function failOutgoing(message) {
    const bulk = state.bulk;
    if (!bulk || bulk.role !== 'sender') {
      updateTransferUi(message, 0);
      return;
    }
    bulk.canceled = true;
    clearTimeout(bulk.completeTimer);
    state.bulk = null;
    sendSession({ type: 'bulk-cancel', transferId: bulk.id, reason: message });
    api.remoteTransfer.close(bulk.token).catch(() => {});
    updateTransferUi(message || 'Transfer failed.', 0);
    flash(message || 'Transfer failed.');
  }

  function receiverFail(message) {
    const bulk = state.bulk;
    if (!bulk || bulk.role !== 'receiver') return;
    bulk.canceled = true;
    state.bulk = null;
    sendSession({ type: 'bulk-cancel', transferId: bulk.id, reason: message });
    if (bulk.token) api.remoteTransfer.cancelReceive(bulk.token).catch(() => {});
    updateTransferUi(message || 'Could not receive that file.', 0);
    flash(message || 'Could not receive that file.');
  }

  function cleanupBulk(notifyPeer) {
    const bulk = state.bulk;
    if (!bulk) return;
    state.bulk = null;
    if (notifyPeer && bulk.id) sendSession({ type: 'bulk-cancel', transferId: bulk.id, reason: 'The remote session ended.' });
    if (bulk.role === 'sender') {
      clearTimeout(bulk.completeTimer);
      if (bulk.token) api.remoteTransfer.close(bulk.token).catch(() => {});
    } else if (bulk.token) {
      api.remoteTransfer.cancelReceive(bulk.token).catch(() => {});
    }
    clearTransferUi();
  }

  function injectStyles() {
    if (document.getElementById('nexatech-remote-style')) return;
    const style = document.createElement('style');
    style.id = 'nexatech-remote-style';
    style.textContent = `
      #nexatech-remote-access-btn { white-space: nowrap; }
      #nexatech-remote-access-btn[data-mode="host"],
      #nexatech-remote-access-btn[data-mode="controller"] { background: #0f766e; color: #fff; border-color: #0f766e; }
      #nexatech-remote-access-btn[data-mode="requesting"] { opacity: .92; }
      .nx-remote-modal { position: fixed; inset: 0; z-index: 100000; display: grid; place-items: center; padding: 20px; background: rgba(5, 12, 24, .66); backdrop-filter: blur(8px); }
      .nx-remote-card { width: min(420px, 100%); border: 1px solid rgba(148, 163, 184, .28); border-radius: 18px; padding: 22px; background: #101d31; color: #f8fafc; box-shadow: 0 30px 80px rgba(0, 0, 0, .5); font-family: inherit; }
      .nx-remote-card h3 { margin: 0 0 8px; font-size: 20px; line-height: 1.2; }
      .nx-remote-card p { margin: 0 0 18px; color: #b8c5d8; font-size: 13.5px; line-height: 1.55; }
      .nx-remote-actions { display: flex; justify-content: flex-end; gap: 10px; }
      .nx-remote-btn { border: 1px solid transparent; border-radius: 10px; padding: 10px 16px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
      .nx-remote-deny { background: rgba(148, 163, 184, .14); color: #e2e8f0; border-color: rgba(148, 163, 184, .28); }
      .nx-remote-allow { background: #14b8a6; color: #052e2b; }
      .nx-remote-toast { position: fixed; left: 50%; bottom: 22px; z-index: 100001; max-width: min(460px, 90vw); transform: translate(-50%, 18px); padding: 11px 16px; border-radius: 10px; background: #0f172a; color: #f8fafc; border: 1px solid rgba(148, 163, 184, .3); box-shadow: 0 16px 40px rgba(0, 0, 0, .35); font-size: 13px; opacity: 0; pointer-events: none; transition: opacity .18s ease, transform .18s ease; }
      .nx-remote-toast-show { opacity: 1; transform: translate(-50%, 0); }
      #dm-call-overlay.nx-remote-controlling .dm-call-top,
      #dm-call-overlay.nx-remote-controlling .dm-call-controls,
      #dm-call-overlay.nx-remote-controlling .dm-call-self,
      #dm-call-overlay.nx-remote-controlling .dm-call-remote-cam { display: none !important; }
      #dm-call-overlay.nx-remote-controlling { padding: 0 !important; background: #000 !important; }
      #dm-call-overlay.nx-remote-controlling .dm-call-stage { width: 100% !important; height: 100% !important; max-width: none !important; }
      #dm-call-overlay.nx-remote-controlling .dm-call-remote {
        position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important;
        border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: #000 !important; cursor: default;
      }
      #dm-call-overlay.nx-remote-controlling .dm-call-remote-video {
        width: 100% !important; height: 100% !important; object-fit: contain !important; background: #000;
      }
      #dm-call-overlay.nx-remote-controlling .dm-call-local-screen { display: none !important; }
      #dm-call-overlay.dm-call-sharing .dm-call-stage { width: 100% !important; height: 100% !important; max-width: none !important; }
      #dm-call-overlay.dm-call-sharing:not(.dm-call-local-sharing) .dm-call-remote-video {
        width: 100% !important; height: 100% !important; object-fit: contain !important; background: #000;
      }
      #dm-call-overlay.dm-call-sharing .dm-call-local-screen-video {
        width: 100% !important; height: 100% !important; object-fit: contain !important; background: #000;
      }
      .nx-remote-controller-bar { position: absolute; top: 14px; left: 50%; z-index: 100010; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 24px); padding: 7px 9px; border-radius: 12px; border: 1px solid rgba(148, 163, 184, .32); background: rgba(15, 23, 42, .92); color: #f8fafc; box-shadow: 0 12px 34px rgba(0, 0, 0, .35); backdrop-filter: blur(10px); font: 600 12px/1.2 system-ui, sans-serif; }
      .nx-remote-bar-status { padding: 0 5px; white-space: nowrap; color: #99f6e4; }
      .nx-remote-bar-btn { appearance: none; border: 1px solid rgba(148, 163, 184, .3); border-radius: 8px; padding: 8px 10px; background: rgba(148, 163, 184, .12); color: #f8fafc; font: inherit; cursor: pointer; white-space: nowrap; }
      .nx-remote-bar-btn:hover { background: rgba(148, 163, 184, .22); }
      .nx-remote-bar-btn.nx-remote-bar-muted { opacity: .62; }
      .nx-remote-bar-stop { background: #b4232f; border-color: #b4232f; }
      .nx-remote-transfer { position: absolute; left: 50%; bottom: 18px; z-index: 100010; width: min(430px, calc(100vw - 32px)); transform: translate(-50%, 12px); padding: 10px 12px; border-radius: 10px; background: rgba(15, 23, 42, .94); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, .3); box-shadow: 0 12px 34px rgba(0, 0, 0, .35); font: 600 12px/1.3 system-ui, sans-serif; opacity: 0; pointer-events: none; transition: opacity .18s ease, transform .18s ease; }
      .nx-remote-transfer-show { opacity: 1; transform: translate(-50%, 0); }
      .nx-remote-transfer-text { margin-bottom: 7px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .nx-remote-transfer-track { height: 5px; overflow: hidden; border-radius: 999px; background: rgba(148, 163, 184, .22); }
      .nx-remote-transfer-fill { width: 0%; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #14b8a6, #67e8f9); transition: width .18s ease; }
    `;
    document.head.appendChild(style);
  }

  function hideLegacySupport() {
    for (const selector of ['#inbox-support-btn', '#dm-support-btn', '.dm-support-modal']) {
      document.querySelectorAll(selector).forEach((node) => node.remove());
    }
  }

  function sync() {
    hideLegacySupport();
    const call = currentCall();
    if (!call) {
      if (state.button) {
        state.button.remove();
        state.button = null;
      }
      if (state.modal) closeApproval();
      if (state.mode !== 'idle') endSession(false);
      state.boundOverlay = null;
      removeControllerBar();
      return;
    }
    if (state.mode === 'host' && state.startedShare) {
      const label = hostShareLabel();
      if (label === 'share screen') {
        endSession(true);
        flash('Screen sharing stopped, so remote access ended.');
        return;
      }
    }
    if (state.mode === 'controller') {
      startControllerInput(call);
      ensureControllerBar(call);
    }
    if (state.button && state.button.parentElement !== call.controls) call.controls.appendChild(state.button);
    updateButton();
    updateControllerBar();
  }

  let scheduled = false;
  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      sync();
    });
  }

  injectStyles();
  sync();

  try {
    api.remoteControl.onHostStop?.(() => {
      if (state.mode === 'host') endSession(true);
    });
    api.remoteControl.onHostSendFile?.(() => {
      if (state.mode === 'host') startOutgoingFile();
    });
    api.remoteControl.onHostClipboardSet?.((_event, enabled) => {
      if (state.mode === 'host') setClipboardEnabled(!!enabled, true);
    });
  } catch {}

  document.addEventListener('fullscreenchange', updateControllerBar);

  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  setInterval(scheduleSync, 1000);

  window.addEventListener('pagehide', () => {
    if (state.mode === 'host') {
      disableNative();
      setHostWindowActive(false);
    }
    cleanupBulk(true);
    stopClipboardPolling();
    stopControllerInput();
  });
  window.addEventListener('beforeunload', () => {
    if (state.mode === 'host') {
      disableNative();
      setHostWindowActive(false);
    }
  });
})();

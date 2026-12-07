const { app, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, Notification, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { showTrayBalloon } = require('./electron-tray.cjs');

const MAX_FILE_BYTES = 250 * 1024 * 1024;
const MAX_CLIPBOARD_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_CLIPBOARD_TEXT_BYTES = 64 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024;
const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;

const senderTokens = new Map();
const receiverTokens = new Map();
let getMainWindow = () => null;
let notifyReceive = null;
let registered = false;

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic', 'heif'];
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v'];
const DOCUMENT_EXTENSIONS = ['pdf', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'rtf'];
const MEDIA_TYPES = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', rtf: 'application/rtf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet'
};

function receiveDirectory() {
  return path.join(app.getPath('downloads'), 'Nexatech Remote Receives');
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

async function readClipboardPayload() {
  const items = await clipboard.read();
  if (!Array.isArray(items) || !items.length) return { kind: 'none' };
  let textItem = null;
  for (const item of items) {
    const types = Array.isArray(item && item.types) ? item.types : [];
    const imageType = types.find((type) => type === 'image/png' || type === 'image/jpeg');
    if (imageType) {
      const blob = await item.getType(imageType);
      const raw = Buffer.from(await blob.arrayBuffer());
      const png = imageType === 'image/png' ? raw : nativeImage.createFromBuffer(raw).toPNG();
      if (png && png.length) {
        return { kind: 'image', png, hash: sha256(png), size: png.length, tooLarge: png.length > MAX_CLIPBOARD_IMAGE_BYTES };
      }
    }
    if (!textItem && types.includes('text/plain')) textItem = item;
  }
  if (textItem) {
    const blob = await textItem.getType('text/plain');
    const text = await blob.text();
    if (text) {
      const size = Buffer.byteLength(text, 'utf8');
      return { kind: 'text', text, hash: sha256(Buffer.from(text, 'utf8')), size, tooLarge: size > MAX_CLIPBOARD_TEXT_BYTES };
    }
  }
  return { kind: 'none' };
}

function safeName(value) {
  const base = path.basename(String(value || 'file'));
  const cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 180);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'file';
}

function uniquePath(directory, name) {
  const safe = safeName(name);
  const parsed = path.parse(safe);
  let candidate = path.join(directory, safe);
  let index = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(directory, `${parsed.name || 'file'} (${index})${parsed.extension}`);
    index += 1;
    if (index > 9999) break;
  }
  return candidate;
}

function mimeFor(name) {
  return MEDIA_TYPES[path.extname(String(name || '')).slice(1).toLowerCase()] || 'application/octet-stream';
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value && value.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
  return null;
}

function senderWindow(event) {
  const win = getMainWindow();
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return null;
  return win;
}

function notify(title, body) {
  if (typeof notifyReceive === 'function') {
    try { notifyReceive(title, body); } catch {}
    return;
  }
  if (!showTrayBalloon(title, body) && Notification.isSupported()) {
    try { new Notification({ title: String(title || 'Nexatech'), body: String(body || '') }).show(); } catch {}
  }
}

async function closeSenderToken(token) {
  const entry = senderTokens.get(token);
  if (!entry) return false;
  senderTokens.delete(token);
  try { await entry.handle.close(); } catch {}
  if (entry.tempPath) {
    try { await fsp.unlink(entry.tempPath); } catch {}
  }
  return true;
}

async function cancelReceiverToken(token) {
  const entry = receiverTokens.get(token);
  if (!entry) return false;
  receiverTokens.delete(token);
  try { await entry.handle.close(); } catch {}
  if (entry.tempPath) {
    try { await fsp.unlink(entry.tempPath); } catch {}
  }
  return true;
}

function senderMeta(entry) {
  return {
    ok: true,
    token: entry.token,
    name: entry.name,
    size: entry.size,
    mime: entry.mime || mimeFor(entry.name),
    kind: entry.kind,
    hash: entry.hash || ''
  };
}

async function createSenderFromFile(filePath, { name, kind = 'file', hash = '' } = {}) {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile()) throw new Error('That item is not a file.');
  if (stat.size > MAX_FILE_BYTES) throw new Error('Files must be 250 MB or smaller.');
  const handle = await fsp.open(filePath, 'r');
  const token = crypto.randomUUID();
  const entry = {
    token,
    handle,
    size: stat.size,
    name: safeName(name || path.basename(filePath)),
    mime: mimeFor(name || filePath),
    kind,
    hash,
    tempPath: '',
    createdAt: Date.now()
  };
  senderTokens.set(token, entry);
  return entry;
}

async function pickAttachment(event, kind) {
  const win = senderWindow(event);
  if (!win) return { ok: false, error: 'Attachment picker unavailable.' };
  const media = kind === 'media';
  const result = await dialog.showOpenDialog(win, {
    title: media ? 'Choose a photo or video' : 'Choose a document',
    properties: ['openFile'],
    filters: media
      ? [
          { name: 'Photos and videos', extensions: [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS] },
          { name: 'All files', extensions: ['*'] }
        ]
      : [
          { name: 'Documents', extensions: DOCUMENT_EXTENSIONS },
          { name: 'All files', extensions: ['*'] }
        ]
  });
  if (result.canceled || !result.filePaths.length) return { ok: true, canceled: true, files: [] };
  const files = [];
  for (const filePath of result.filePaths) {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) continue;
    if (stat.size > MAX_ATTACHMENT_BYTES) {
      return { ok: false, error: `${path.basename(filePath)} is larger than the 30 MB attachment limit.` };
    }
    const data = await fsp.readFile(filePath);
    files.push({
      name: path.basename(filePath),
      type: mimeFor(filePath),
      data: new Uint8Array(data)
    });
  }
  if (!files.length) return { ok: false, error: 'That file could not be read.' };
  return { ok: true, files };
}

async function registerIpc(ipcMainRef, options = {}) {
  if (registered) return;
  registered = true;
  getMainWindow = typeof options.getWindow === 'function' ? options.getWindow : () => null;
  notifyReceive = typeof options.notify === 'function' ? options.notify : null;

  ipcMainRef.handle('attachment-pick', async (event, kind) => {
    if (!senderWindow(event)) return { ok: false, error: 'Attachment picker unavailable.' };
    try {
      return await pickAttachment(event, kind === 'document' ? 'document' : 'media');
    } catch (error) {
      return { ok: false, error: error.message || 'Could not open the file picker.' };
    }
  });

  ipcMainRef.handle('remote-transfer-pick-file', async (event) => {
    const win = senderWindow(event);
    if (!win) return { ok: false, error: 'File transfer unavailable.' };
    const result = await dialog.showOpenDialog(win, {
      title: 'Send a file',
      properties: ['openFile'],
      filters: [{ name: 'All files', extensions: ['*'] }]
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    try {
      const entry = await createSenderFromFile(result.filePaths[0]);
      return senderMeta(entry);
    } catch (error) {
      return { ok: false, error: error.message || 'Could not read that file.' };
    }
  });

  ipcMainRef.handle('remote-transfer-begin-clipboard-image', async (event, hash) => {
    if (!senderWindow(event)) return { ok: false, error: 'Clipboard transfer unavailable.' };
    try {
      const payload = await readClipboardPayload();
      if (payload.kind !== 'image' || !payload.png) return { ok: false, error: 'No clipboard image is available.' };
      if (payload.tooLarge) return { ok: false, tooLarge: true, error: 'Clipboard images must be 8 MB or smaller.' };
      if (hash && String(hash) !== payload.hash) return { ok: false, stale: true };
      const tempPath = path.join(app.getPath('temp'), `nexatech-clipboard-${crypto.randomUUID()}.png`);
      await fsp.writeFile(tempPath, payload.png);
      const entry = await createSenderFromFile(tempPath, { name: 'clipboard.png', kind: 'clipboard-image', hash: payload.hash });
      entry.tempPath = tempPath;
      return senderMeta(entry);
    } catch (error) {
      return { ok: false, error: error.message || 'Could not read the clipboard image.' };
    }
  });

  ipcMainRef.handle('remote-transfer-read-chunk', async (event, token, offset, length) => {
    if (!senderWindow(event)) return { ok: false, error: 'File transfer unavailable.' };
    const entry = senderTokens.get(String(token || ''));
    if (!entry) return { ok: false, error: 'That transfer is no longer available.' };
    try {
      const start = Math.max(0, Math.floor(Number(offset) || 0));
      if (start >= entry.size) return { ok: true, data: new Uint8Array(0), eof: true };
      const wanted = Math.max(1, Math.min(MAX_CHUNK_BYTES, Math.floor(Number(length) || MAX_CHUNK_BYTES)));
      const size = Math.min(wanted, entry.size - start);
      const buffer = Buffer.allocUnsafe(size);
      const { bytesRead } = await entry.handle.read(buffer, 0, size, start);
      const data = new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
      return { ok: true, data, eof: start + bytesRead >= entry.size };
    } catch (error) {
      return { ok: false, error: error.message || 'Could not read that file.' };
    }
  });

  ipcMainRef.handle('remote-transfer-close', async (event, token) => {
    if (!senderWindow(event)) return { ok: false };
    return { ok: await closeSenderToken(String(token || '')) };
  });

  ipcMainRef.handle('remote-transfer-begin-receive', async (event, payload = {}) => {
    if (!senderWindow(event)) return { ok: false, error: 'File transfer unavailable.' };
    const kind = payload.kind === 'clipboard-image' ? 'clipboard-image' : 'file';
    const size = Math.floor(Number(payload.size) || 0);
    const limit = kind === 'clipboard-image' ? MAX_CLIPBOARD_IMAGE_BYTES : MAX_FILE_BYTES;
    if (!size || size < 0 || size > limit) {
      return { ok: false, error: kind === 'clipboard-image' ? 'Clipboard images must be 8 MB or smaller.' : 'Files must be 250 MB or smaller.' };
    }
    try {
      const name = kind === 'clipboard-image' ? 'clipboard.png' : safeName(payload.name);
      const directory = kind === 'clipboard-image' ? app.getPath('temp') : receiveDirectory();
      if (kind !== 'clipboard-image') await fsp.mkdir(directory, { recursive: true });
      const finalPath = kind === 'clipboard-image' ? '' : uniquePath(directory, name);
      const tempPath = kind === 'clipboard-image'
        ? path.join(directory, `nexatech-clipboard-${crypto.randomUUID()}.png`)
        : path.join(receiveDirectory(), `.${safeName(name)}.${crypto.randomUUID()}.part`);
      const handle = await fsp.open(tempPath, 'w');
      const token = crypto.randomUUID();
      receiverTokens.set(token, {
        token,
        handle,
        kind,
        name,
        size,
        bytes: 0,
        tempPath,
        finalPath,
        createdAt: Date.now()
      });
      return { ok: true, token };
    } catch (error) {
      return { ok: false, error: error.message || 'Could not prepare that transfer.' };
    }
  });

  ipcMainRef.handle('remote-transfer-write-chunk', async (event, token, value) => {
    if (!senderWindow(event)) return { ok: false, error: 'File transfer unavailable.' };
    const entry = receiverTokens.get(String(token || ''));
    if (!entry) return { ok: false, error: 'That transfer is no longer available.' };
    const buffer = toBuffer(value);
    if (!buffer || !buffer.length) return { ok: false, error: 'The received file data was empty.' };
    if (buffer.length > MAX_CHUNK_BYTES) return { ok: false, error: 'The received file chunk was too large.' };
    if (entry.bytes + buffer.length > entry.size) return { ok: false, error: 'The received file was larger than expected.' };
    try {
      await entry.handle.write(buffer, 0, buffer.length);
      entry.bytes += buffer.length;
      return { ok: true, received: entry.bytes };
    } catch (error) {
      return { ok: false, error: error.message || 'Could not save that file.' };
    }
  });

  ipcMainRef.handle('remote-transfer-finish-receive', async (event, token) => {
    if (!senderWindow(event)) return { ok: false, error: 'File transfer unavailable.' };
    const entry = receiverTokens.get(String(token || ''));
    if (!entry) return { ok: false, error: 'That transfer is no longer available.' };
    if (entry.bytes !== entry.size) return { ok: false, error: 'The file transfer ended before the file was complete.' };
    try { await entry.handle.close(); } catch {}
    if (entry.kind === 'clipboard-image') {
      try {
        const png = await fsp.readFile(entry.tempPath);
        const image = nativeImage.createFromBuffer(png);
        if (!image || image.isEmpty()) throw new Error('The received clipboard image could not be read.');
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
        const hash = sha256(png);
        receiverTokens.delete(entry.token);
        try { await fsp.unlink(entry.tempPath); } catch {}
        return { ok: true, kind: 'clipboard-image', hash, name: entry.name };
      } catch (error) {
        await cancelReceiverToken(entry.token);
        return { ok: false, error: error.message || 'Could not copy the received image.' };
      }
    }
    try {
      await fsp.rename(entry.tempPath, entry.finalPath);
      receiverTokens.delete(entry.token);
      notify('File received', `${path.basename(entry.finalPath)} was saved to Downloads\\Nexatech Remote Receives.`);
      return { ok: true, kind: 'file', path: entry.finalPath, name: path.basename(entry.finalPath), size: entry.size };
    } catch (error) {
      await cancelReceiverToken(entry.token);
      return { ok: false, error: error.message || 'Could not save that file.' };
    }
  });

  ipcMainRef.handle('remote-transfer-cancel-receive', async (event, token) => {
    if (!senderWindow(event)) return { ok: false };
    return { ok: await cancelReceiverToken(String(token || '')) };
  });

  ipcMainRef.handle('remote-clipboard-read', async (event) => {
    if (!senderWindow(event)) return { ok: false, kind: 'none' };
    try {
      const payload = await readClipboardPayload();
      if (payload.kind === 'image') {
        return { ok: true, kind: 'image', hash: payload.hash, size: payload.size, tooLarge: !!payload.tooLarge };
      }
      if (payload.kind === 'text') {
        if (payload.tooLarge) return { ok: true, kind: 'text', tooLarge: true };
        return { ok: true, kind: 'text', text: payload.text, hash: payload.hash };
      }
      return { ok: true, kind: 'none' };
    } catch {
      return { ok: false, kind: 'none' };
    }
  });

  ipcMainRef.handle('remote-clipboard-write-text', async (event, text) => {
    if (!senderWindow(event)) return { ok: false, error: 'Clipboard is unavailable.' };
    const value = String(text || '');
    if (Buffer.byteLength(value, 'utf8') > MAX_CLIPBOARD_TEXT_BYTES) return { ok: false, error: 'Clipboard text is too large.' };
    try {
      await clipboard.writeText(value);
      return { ok: true, hash: sha256(Buffer.from(value, 'utf8')) };
    } catch {
      return { ok: false, error: 'Could not write to the clipboard.' };
    }
  });

  ipcMainRef.handle('remote-transfer-open-folder', async (event) => {
    if (!senderWindow(event)) return { ok: false };
    try {
      await fsp.mkdir(receiveDirectory(), { recursive: true });
      const error = await shell.openPath(receiveDirectory());
      return { ok: !error, error };
    } catch (error) {
      return { ok: false, error: error.message || 'Could not open the received files folder.' };
    }
  });

  ipcMainRef.handle('remote-transfer-cleanup', async (event) => {
    if (!senderWindow(event)) return { ok: false };
    await cleanupAll();
    return { ok: true };
  });

  app.on('before-quit', () => { cleanupAll().catch(() => {}); });
}

async function cleanupAll() {
  const sender = Array.from(senderTokens.keys());
  const receiver = Array.from(receiverTokens.keys());
  await Promise.all([
    ...sender.map((token) => closeSenderToken(token)),
    ...receiver.map((token) => cancelReceiverToken(token))
  ]);
}

module.exports = {
  registerIpc,
  receiveDirectory,
  cleanupAll,
  MAX_FILE_BYTES,
  MAX_CLIPBOARD_IMAGE_BYTES,
  MAX_CLIPBOARD_TEXT_BYTES
};

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.PORT || 8080);
const TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 90 * 1000;
const STATE_FILE = process.env.MN_FITUR_STATE_FILE || path.join(__dirname, 'state.enc');
const STATE_KEY_HEX = process.env.MN_FITUR_STATE_KEY || '';
const stateKey = /^[a-f0-9]{64}$/i.test(STATE_KEY_HEX) ? Buffer.from(STATE_KEY_HEX, 'hex') : null;
const invitations = new Map();
const sessions = new Map();
const history = [];
const usageReports = [];
const USAGE_RETENTION_MS = 48 * 60 * 60 * 1000;

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}
function token() { return crypto.randomBytes(32).toString('base64url'); }
function code6() { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > 65536) { reject(new Error('too_large')); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('bad_json')); } });
    req.on('error', reject);
  });
}
function persist() {
  if (!stateKey) return;
  const plain = Buffer.from(JSON.stringify({ invitations: [...invitations.entries()], sessions: [...sessions.entries()], history, usageReports }));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', stateKey, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const payload = JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
  const temp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(temp, payload, { mode: 0o600 });
  fs.renameSync(temp, STATE_FILE);
  try { fs.chmodSync(STATE_FILE, 0o600); } catch {}
}
function restore() {
  if (!stateKey || !fs.existsSync(STATE_FILE)) return;
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', stateKey, Buffer.from(saved.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(saved.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(saved.data, 'base64')), decipher.final()]);
    const data = JSON.parse(plain.toString('utf8'));
    for (const entry of data.invitations || []) invitations.set(...entry);
    for (const entry of data.sessions || []) sessions.set(...entry);
    history.push(...(data.history || []));
    usageReports.push(...(data.usageReports || []));
  } catch (error) { throw new Error(`State terenkripsi tidak dapat dibuka; periksa MN_FITUR_STATE_KEY: ${error.message}`); }
}
function archive(session, event, now = Date.now()) {
  history.unshift({ sessionId: session.id, hostToken: session.hostToken, hostLabel: session.hostLabel, guestLabel: session.guestLabel,
    connectedAt: session.connectedAt, event, eventAt: now });
  if (history.length > 100) history.length = 100;
}
function cleanup(now = Date.now()) {
  let changed = false;
  const retained = usageReports.filter(item => item.recordedAt >= now - USAGE_RETENTION_MS);
  if (retained.length !== usageReports.length) { usageReports.splice(0, usageReports.length, ...retained); changed = true; }
  for (const [code, inv] of invitations) if (inv.expiresAt <= now) { invitations.delete(code); changed = true; }
  for (const [id, session] of sessions) if (session.expiresAt <= now || session.revoked) {
    archive(session, session.revoked ? 'revoked' : 'expired', now);
    sessions.delete(id); changed = true;
  }
  if (changed) persist();
}
function bearer(req) { const header = req.headers.authorization || ''; return header.startsWith('Bearer ') ? header.slice(7) : ''; }
function findSession(req) {
  const supplied = bearer(req);
  for (const session of sessions.values()) {
    if (!session.revoked && session.expiresAt > Date.now() && (session.hostToken === supplied || session.guestToken === supplied)) return session;
  }
  return null;
}
function deviceStatus(lastSeenAt, now) { return lastSeenAt && now - lastSeenAt <= ONLINE_WINDOW_MS ? 'online' : 'offline'; }
restore();
const server = http.createServer(async (req, res) => {
  try {
    cleanup();
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true, service: 'mn-fitur-pairing' });

    if (req.method === 'POST' && url.pathname === '/v1/invitations') {
      const body = await readBody(req);
      if (typeof body.deviceLabel !== 'string' || body.deviceLabel.trim().length < 1 || body.deviceLabel.trim().length > 60)
        return json(res, 400, { error: 'deviceLabel wajib 1-60 karakter' });
      let code; do { code = code6(); } while (invitations.has(code));
      const hostToken = token(); const now = Date.now();
      invitations.set(code, { code, hostToken, hostLabel: body.deviceLabel.trim(), createdAt: now, expiresAt: now + TTL_MS, guestToken: null, guestLabel: null, status: 'waiting' });
      persist();
      return json(res, 201, { code, deviceToken: hostToken, expiresInSeconds: 600, status: 'waiting' });
    }

    if (req.method === 'POST' && url.pathname === '/v1/invitations/redeem') {
      const body = await readBody(req); const code = String(body.code || ''); const label = String(body.deviceLabel || '').trim();
      const invitation = invitations.get(code);
      if (!/^\d{6}$/.test(code) || !label || label.length > 60) return json(res, 400, { error: 'Kode atau nama perangkat tidak valid' });
      if (!invitation || invitation.expiresAt <= Date.now()) return json(res, 404, { error: 'Undangan tidak ditemukan atau kedaluwarsa' });
      if (invitation.status !== 'waiting') return json(res, 409, { error: 'Undangan sudah digunakan' });
      invitation.guestToken = token(); invitation.guestLabel = label; invitation.status = 'approval_required';
      persist();
      return json(res, 200, { status: invitation.status, deviceToken: invitation.guestToken, message: 'Menunggu persetujuan host' });
    }

    if (req.method === 'GET' && url.pathname === '/v1/invitations/status') {
      const invitation = [...invitations.values()].find(item => item.hostToken === bearer(req));
      if (!invitation) return json(res, 401, { error: 'Token host tidak valid' });
      return json(res, 200, { status: invitation.status, guestLabel: invitation.guestLabel || null, expiresAt: invitation.expiresAt });
    }

    if (req.method === 'GET' && url.pathname === '/v1/invitations/guest-status') {
      const guestToken = bearer(req);
      const paired = [...sessions.values()].find(s => s.guestToken === guestToken && !s.revoked && s.expiresAt > Date.now());
      if (paired) return json(res, 200, { status: 'paired', sessionId: paired.id, expiresAt: paired.expiresAt });
      const invitation = [...invitations.values()].find(item => item.guestToken === guestToken);
      if (!invitation) return json(res, 401, { error: 'Token tamu tidak valid atau sesi sudah berakhir' });
      return json(res, 200, { status: invitation.status, expiresAt: invitation.expiresAt });
    }

    if (req.method === 'POST' && url.pathname === '/v1/invitations/approve') {
      const invitation = [...invitations.values()].find(item => item.hostToken === bearer(req));
      if (!invitation) return json(res, 401, { error: 'Token host tidak valid' });
      if (invitation.status !== 'approval_required' || !invitation.guestToken) return json(res, 409, { error: 'Belum ada perangkat yang menunggu persetujuan' });
      const id = crypto.randomUUID(); const now = Date.now(); const expiresAt = now + SESSION_TTL_MS;
      sessions.set(id, { id, hostToken: invitation.hostToken, guestToken: invitation.guestToken, hostLabel: invitation.hostLabel,
        guestLabel: invitation.guestLabel, hostLastSeenAt: now, guestLastSeenAt: now, connectedAt: now, expiresAt, revoked: false });
      invitations.delete(invitation.code); persist();
      return json(res, 200, { status: 'paired', sessionId: id, deviceToken: invitation.hostToken, expiresAt });
    }

    if (req.method === 'POST' && url.pathname === '/v1/session/heartbeat') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      const supplied = bearer(req); const now = Date.now();
      if (session.hostToken === supplied) session.hostLastSeenAt = now;
      else if (session.guestToken === supplied) session.guestLastSeenAt = now;
      persist();
      return json(res, 200, { status: 'ok', serverTime: now });
    }

    if (req.method === 'GET' && url.pathname === '/v1/session') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      const now = Date.now();
      return json(res, 200, { sessionId: session.id, connectedAt: session.connectedAt, expiresAt: session.expiresAt, status: 'active', devices: [
        { id: 'host', label: session.hostLabel, role: 'host', status: deviceStatus(session.hostLastSeenAt, now), lastSeenAt: session.hostLastSeenAt },
        ...(session.guestToken ? [{ id: 'guest', label: session.guestLabel, role: 'guest', status: deviceStatus(session.guestLastSeenAt, now), lastSeenAt: session.guestLastSeenAt }] : [])
      ] });
    }

    if (req.method === 'DELETE' && url.pathname === '/v1/session/devices/guest') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      if (session.hostToken !== bearer(req)) return json(res, 403, { error: 'Hanya host yang dapat memutus perangkat tamu' });
      if (!session.guestToken) return json(res, 404, { error: 'Perangkat tamu sudah terputus' });
      const now = Date.now(); archive(session, 'guest_disconnected', now);
      session.guestToken = null; session.guestLabel = null; session.guestLastSeenAt = 0;
      persist(); return json(res, 200, { status: 'guest_disconnected' });
    }

    if (req.method === 'POST' && url.pathname === '/v1/session/usage') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      const body = await readBody(req); const supplied = bearer(req);
      const role = session.hostToken === supplied ? 'host' : 'guest';
      const deviceLabel = role === 'host' ? session.hostLabel : session.guestLabel;
      if (body.consent !== true) return json(res, 403, { error: 'Persetujuan berbagi laporan wajib diberikan pada perangkat pengirim' });
      if (!Array.isArray(body.apps) || body.apps.length > 30) return json(res, 400, { error: 'Daftar aplikasi tidak valid (maksimal 30)' });
      const now = Date.now();
      const apps = [];
      for (const item of body.apps) {
        const app = String(item?.app || '').trim(); const durationMs = Number(item?.durationMs);
        if (!app || app.length > 80 || !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 172800000) return json(res, 400, { error: 'Data aplikasi tidak valid' });
        apps.push({ app, durationMs });
      }
      const hoursInput = Array.isArray(body.hours) ? body.hours : [];
      if (hoursInput.length > 48) return json(res, 400, { error: 'Data per jam maksimal 48 baris' });
      const hours = [];
      for (const item of hoursInput) {
        const hourStart = Number(item?.hourStart); const durationMs = Number(item?.durationMs);
        if (!Number.isSafeInteger(hourStart) || hourStart < now - USAGE_RETENTION_MS - 3600000 || hourStart > now + 3600000 || !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 3600000) return json(res, 400, { error: 'Data per jam tidak valid' });
        hours.push({ hourStart, durationMs });
      }
      const report = { sessionId: session.id, role, deviceLabel, recordedAt: now, apps, hours };
      usageReports.push(report); cleanup(now); persist();
      return json(res, 201, { status: 'saved', recordedAt: now, retentionHours: 48 });
    }

    if (req.method === 'DELETE' && url.pathname === '/v1/session/usage') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      const before = usageReports.length;
      for (let index = usageReports.length - 1; index >= 0; index--) if (usageReports[index].sessionId === session.id) usageReports.splice(index, 1);
      persist();
      return json(res, 200, { status: 'deleted', deletedCount: before - usageReports.length });
    }

    if (req.method === 'GET' && url.pathname === '/v1/session/usage') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      const now = Date.now();
      const reports = usageReports.filter(item => item.sessionId === session.id && item.recordedAt >= now - USAGE_RETENTION_MS)
        .sort((a, b) => b.recordedAt - a.recordedAt);
      return json(res, 200, { retentionHours: 48, reports });
    }

    if (req.method === 'GET' && url.pathname === '/v1/session/history') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      return json(res, 200, { history: history.filter(item => item.hostToken === bearer(req)).slice(0, 30) });
    }

    if (req.method === 'DELETE' && url.pathname === '/v1/session') {
      const session = findSession(req); if (!session) return json(res, 401, { error: 'Sesi tidak valid atau sudah dicabut' });
      archive(session, 'revoked'); sessions.delete(session.id); persist();
      return json(res, 200, { status: 'revoked' });
    }
    return json(res, 404, { error: 'Rute tidak ditemukan' });
  } catch (error) {
    if (!res.headersSent) return json(res, error.message === 'too_large' ? 413 : 400,
      { error: error.message === 'too_large' ? 'Body terlalu besar' : 'Permintaan tidak valid' });
  }
});
const cleanupTimer = setInterval(() => cleanup(), 60 * 60 * 1000);
cleanupTimer.unref();

if (require.main === module) server.listen(PORT, '0.0.0.0', () => {
  if (!stateKey) console.warn('Persistence dinonaktifkan: set MN_FITUR_STATE_KEY ke 64 karakter hex untuk menyimpan state terenkripsi.');
  console.log(`MN FITUR pairing API listening on ${PORT}`);
});
module.exports = { server, invitations, sessions, history, usageReports, cleanup, persist, restore };

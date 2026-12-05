'use strict';
// iPhone side of PhoneBridge. Talks only to the Android phone that served this page.

const $ = (id) => document.getElementById(id);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// ---------- pairing key ----------
(function readKey() {
  const k = new URLSearchParams(location.search).get('k');
  if (k) {
    localStorage.setItem('key', k);
    // Keep ?k= in Safari so "Add to Home Screen" carries it; clean it once running from the home screen.
    if (standalone) history.replaceState(null, '', '/' + location.hash);
  }
})();
const key = () => localStorage.getItem('key');

// ---------- views ----------
function show(view) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.v === view));
  if (view === 'sms' && ws && ws.readyState === 1) send({ t: 'sms_list', limit: 400 });
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => show(b.dataset.v)));
function warn(text) {
  const w = $('warn');
  w.textContent = text || '';
  w.classList.toggle('hidden', !text);
}

// ---------- connection ----------
let ws = null, backoff = 1000, pingTimer = null, hello = null, lostTimer = null;

function connect() {
  if (!key()) { show('pair'); $('nav').classList.add('hidden'); return; }
  $('nav').classList.remove('hidden');
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  setConn(false, 'در حال اتصال…');
  ws = new WebSocket(`wss://${location.host}/ws`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => send({ t: 'auth', k: key() });
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { onAudio(e.data); return; }
    onMessage(JSON.parse(e.data));
  };
  ws.onclose = () => {
    setConn(false, 'قطع — تلاش دوباره…');
    clearTimeout(lostTimer);
    lostTimer = setTimeout(() => { if (!ws || ws.readyState !== 1) warn('⚠️ اتصال به گوشی اندروید قطع است. آیفون به هات‌اسپات اندروید وصل است؟ برنامهٔ «پل تلفن» روی اندروید روشن است؟'); }, 6000);
    clearInterval(pingTimer);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 5000);
  };
  ws.onerror = () => {};
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function setConn(on, text) {
  $('dot').classList.toggle('on', on);
  $('conn').textContent = text;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { backoff = 1000; connect(); } });
window.addEventListener('online', () => { backoff = 1000; connect(); });

function onMessage(m) {
  switch (m.t) {
    case 'auth_failed':
      localStorage.removeItem('key');
      warn('کلید اتصال پذیرفته نشد. دوباره QR را از برنامهٔ اندروید اسکن کنید.');
      show('pair');
      break;
    case 'hello':
      hello = m; backoff = 1000;
      clearTimeout(lostTimer); warn('');
      setConn(true, 'متصل به ' + (m.phone || 'اندروید'));
      pingTimer = setInterval(() => send({ t: 'ping' }), 15000);
      $('info').textContent = `گوشی: ${m.phone} — نسخه ${m.version} — آدرس: ${location.host}`;
      if (!document.querySelector('.view.active') || $('pair').classList.contains('active')) show(location.hash === '#sms' ? 'sms' : 'call');
      $('pushCard').classList.toggle('hidden', !!m.localOnly);
      $('offlineCard').classList.toggle('hidden', !m.localOnly);
      if (!m.localOnly) refreshPushState(true);
      updateActivate();
      break;
    case 'call': onCall(m); break;
    case 'missed': addMissed(m); break;
    case 'sms': addSms(m.msg, true); break;
    case 'sms_list': setSmsList(m.items); break;
    case 'sms_status': if (!m.ok) alert('ارسال پیامک ناموفق بود'); break;
    case 'audio_warning': warn(m.message); break;
    case 'audio_stats': onStats(m); break;
    case 'push_ok': $('pushState').textContent = '✅ اعلان‌ها روشن است.'; break;
    case 'error': warn(m.message); break;
  }
}

// ---------- calls ----------
let call = null, timer = null;

function onCall(m) {
  call = m.state === 'ended' ? null : m;
  $('idle').classList.toggle('hidden', !!call);
  $('ringing').classList.toggle('hidden', !(call && call.state === 'ringing'));
  $('active').classList.toggle('hidden', !(call && call.state !== 'ringing'));
  const who = m.name ? `${m.name}\n${m.number}` : m.number;
  clearInterval(timer);
  if (!call) { stopRing(); stopAudio(); warn(''); return; }
  show('call');
  if (call.state === 'ringing') {
    $('rWho').textContent = who; startRing();
    return;
  }
  stopRing();
  $('aWho').textContent = who;
  $('localNote').classList.toggle('hidden', call.remote);
  $('remoteCtl').classList.toggle('hidden', !call.remote);
  const label = { dialing: 'در حال شماره‌گیری…', holding: 'در انتظار', active: '' }[call.state] || '';
  const tick = () => {
    if (call && call.state === 'active' && call.since > 0) {
      const s = Math.max(0, Math.floor((Date.now() - call.since) / 1000));
      $('aState').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    } else $('aState').textContent = label;
  };
  tick(); timer = setInterval(tick, 1000);
  if (call.remote && (call.state === 'active' || call.state === 'dialing')) startAudio(); else stopAudio();
}

$('answerBtn').onclick = () => { unlockAudio(); stopRing(); send({ t: 'answer' }); };
let rejectedAt = 0;
$('rejectBtn').onclick = () => { rejectedAt = Date.now(); stopRing(); send({ t: 'reject' }); };

// ---------- missed calls (kept on the iPhone) ----------
function missedList() { try { return JSON.parse(localStorage.getItem('missed') || '[]'); } catch (_) { return []; } }
function addMissed(m) {
  if (Date.now() - rejectedAt < 8000) return; // rejected on purpose from here
  const list = missedList();
  if (list.some((x) => x.date === m.date)) return;
  list.unshift({ number: m.number, name: m.name, date: m.date });
  localStorage.setItem('missed', JSON.stringify(list.slice(0, 30)));
  renderMissed();
}
function renderMissed() {
  const list = missedList();
  $('missedBox').classList.toggle('hidden', !list.length);
  const box = $('missedList'); box.innerHTML = '';
  for (const m of list) {
    const row = document.createElement('div'); row.className = 'card mrow';
    const t = document.createElement('div');
    const n = document.createElement('b'); n.textContent = m.name || m.number;
    const d = document.createElement('div'); d.className = 'muted'; d.textContent = (m.name ? m.number + ' — ' : '') + fmtDate(m.date);
    t.append(n, d);
    const b = document.createElement('button'); b.textContent = 'تماس';
    b.onclick = () => { unlockAudio(); send({ t: 'dial', n: m.number }); };
    row.append(t, b); box.appendChild(row);
  }
}
$('clearMissed').onclick = () => { localStorage.removeItem('missed'); renderMissed(); };
$('hangupBtn').onclick = () => send({ t: 'hangup' });
$('takeBtn').onclick = () => { unlockAudio(); send({ t: 'take' }); };
$('dialBtn').onclick = () => {
  const n = $('number').value.trim();
  if (!n) return;
  unlockAudio();
  send({ t: 'dial', n });
};

function buildPad(el, onKey) {
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#']) {
    const b = document.createElement('button');
    b.textContent = k;
    b.onclick = () => onKey(k);
    el.appendChild(b);
  }
}
buildPad($('dialpad'), (k) => ($('number').value += k));
buildPad($('dtmfpad'), (k) => send({ t: 'dtmf', d: k }));
$('keysBtn').onclick = () => $('dtmfpad').classList.toggle('hidden');

let muted = false;
$('muteBtn').onclick = () => {
  muted = !muted;
  $('muteBtn').textContent = muted ? 'وصل صدای من' : 'قطع صدای من';
  $('muteBtn').classList.toggle('red', muted);
};

// ---------- audio ----------
let ctx = null, mic = null, micSrc = null, capNode = null, playNode = null, audioOn = false, ringOsc = null;

function setSession(type) {
  // 'playback' rings even with the silent switch on; 'play-and-record' is needed while talking.
  try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (_) {}
}

function unlockAudio() {
  // iOS only lets audio start inside a tap; create/resume the context here.
  if (!audioOn) setSession('playback');
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume();
  keepAwake();
  updateActivate();
}
document.addEventListener('touchend', unlockAudio);
document.addEventListener('click', unlockAudio);

// Show the "tap to enable ringing" screen whenever iOS has suspended our audio.
function updateActivate() {
  const ready = ctx && ctx.state === 'running';
  $('activate').classList.toggle('hidden', !!ready || !key());
}
$('activateBtn').onclick = () => {
  unlockAudio();
  // A short silent buffer fully unlocks output on older iOS versions.
  const b = ctx.createBuffer(1, 1, 22050), src = ctx.createBufferSource();
  src.buffer = b; src.connect(ctx.destination); src.start(0);
  setTimeout(updateActivate, 300);
};
setInterval(updateActivate, 3000);

// Keep the screen on so the page (and its connection) stays alive.
let wakeLock = null;
async function keepAwake() {
  try {
    if ('wakeLock' in navigator && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock.request('screen');
  } catch (_) { /* not supported: the user sets Auto-Lock to Never */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { keepAwake(); updateActivate(); } });

async function startAudio() {
  if (audioOn) return;
  audioOn = true;
  try {
    unlockAudio();
    setSession('play-and-record');
    await ctx.audioWorklet.addModule('/audio-worklet.js');
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (!audioOn) { mic.getTracks().forEach((t) => t.stop()); return; }
    const src = (micSrc = ctx.createMediaStreamSource(mic));
    capNode = new AudioWorkletNode(ctx, 'capture');
    capNode.port.onmessage = (e) => {
      if (!audioOn) return;
      let pk = 0; for (const v of e.data) { const a = v < 0 ? -v : v; if (a > pk) pk = a; }
      if (pk > micPeak) micPeak = pk;
      if (muted || !ws || ws.readyState !== 1) return;
      ws.send(ulawEncode(e.data));
    };
    src.connect(capNode);
    // The capture node must be pulled by the graph; route it through a muted gain.
    const sink = ctx.createGain(); sink.gain.value = 0;
    capNode.connect(sink).connect(ctx.destination);
    playNode = new AudioWorkletNode(ctx, 'player', { outputChannelCount: [1] });
    playNode.connect(ctx.destination);
  } catch (err) {
    audioOn = false;
    warn('دسترسی میکروفون یا صدا ممکن نشد: ' + err.message);
  }
}

function stopAudio() {
  const wasOn = audioOn;
  audioOn = false;
  if (wasOn) setSession('playback');
  if (mic) mic.getTracks().forEach((t) => t.stop());
  mic = null;
  if (micSrc) micSrc.disconnect();
  for (const n of [capNode, playNode]) {
    if (!n) continue;
    n.port.onmessage = null;
    n.port.postMessage('stop'); // lets the processor end so the audio thread goes idle
    n.disconnect();
  }
  micSrc = capNode = playNode = null;
}

function onAudio(buf) {
  if (!playNode) return;
  playNode.port.postMessage(ulawDecode(new Uint8Array(buf)));
}

function startRing() {
  document.body.classList.add('flash');
  if (ringOsc) return;
  if (!ctx || ctx.state !== 'running') { updateActivate(); if (navigator.vibrate) navigator.vibrate([400, 200, 400]); return; }
  const g = ctx.createGain(); g.gain.value = 0;
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
  o1.frequency.value = 440; o2.frequency.value = 480;
  o1.connect(g); o2.connect(g); g.connect(ctx.destination);
  o1.start(); o2.start();
  const t0 = ctx.currentTime;
  for (let i = 0; i < 30; i++) { // 2 s on / 4 s off, like a phone ring
    g.gain.setValueAtTime(0.4, t0 + i * 6);
    g.gain.setValueAtTime(0, t0 + i * 6 + 2);
  }
  ringOsc = [o1, o2, g];
}
function stopRing() {
  document.body.classList.remove('flash');
  if (!ringOsc) return;
  ringOsc[0].stop(); ringOsc[1].stop(); ringOsc[2].disconnect();
  ringOsc = null;
}

// ---------- audio diagnostics & live routing mode ----------
let micPeak = 0, modesShown = false;
const pct = (peak) => Math.min(100, Math.round((Math.log10(1 + peak) / Math.log10(32768)) * 100));
function onStats(m) {
  $('mMic').style.width = pct(micPeak) + '%'; micPeak = 0;
  $('mRx').style.width = (m.rxFrames > 0 ? pct(m.rxPeak) : 0) + '%';
  $('mTx').style.width = pct(m.txPeak) + '%';
  $('outInfo').textContent = 'خروجی صدای شما روی اندروید: ' + (m.out || '—') + (m.rxFrames === 0 ? ' — ⚠️ هیچ صدایی از آیفون به اندروید نمی‌رسد' : '');
  const sel = $('modeSel');
  if (!modesShown && m.modes) {
    sel.innerHTML = '';
    for (const md of m.modes) { const o = document.createElement('option'); o.value = md.id; o.textContent = md.id + '. ' + md.label; sel.appendChild(o); }
    modesShown = true;
  }
  if (document.activeElement !== sel) sel.value = String(m.mode);
}
$('modeSel').onchange = () => send({ t: 'audio_mode', mode: Number($('modeSel').value) });

// G.711 mu-law, matching the Android side.
function ulawEncode(pcm) {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    let s = Math.max(-32635, Math.min(32635, pcm[i]));
    const sign = s < 0 ? 0x80 : 0;
    if (s < 0) s = -s;
    s += 0x84;
    let exp = 7;
    for (let mask = 0x4000; exp > 0 && (s & mask) === 0; mask >>= 1) exp--;
    const mant = (s >> (exp + 3)) & 0x0f;
    out[i] = ~(sign | (exp << 4) | mant) & 0xff;
  }
  return out.buffer;
}
function ulawDecode(u8) {
  const out = new Int16Array(u8.length);
  for (let i = 0; i < u8.length; i++) {
    const u = ~u8[i] & 0xff;
    const exp = (u >> 4) & 7, mant = u & 0x0f;
    let s = (((mant << 3) + 0x84) << exp) - 0x84;
    out[i] = u & 0x80 ? -s : s;
  }
  return out;
}

// ---------- SMS ----------
let smsItems = [], openAddr = null;
const norm = (a) => (a || '').replace(/[^\d+]/g, '').replace(/^\+98/, '0').replace(/^0098/, '0');

function setSmsList(items) { smsItems = items; renderThreads(); if (openAddr) renderThread(); }

function addSms(msg, live) {
  smsItems.unshift(msg);
  renderThreads();
  if (openAddr && norm(openAddr) === norm(msg.addr)) renderThread();
  if (live && !msg.out && document.hidden === false && !$('sms').classList.contains('active')) {
    warn(`پیامک از ${msg.name || msg.addr}: ${msg.body.slice(0, 80)}`);
    setTimeout(() => warn(''), 6000);
  }
}

function renderThreads() {
  const seen = new Map();
  for (const m of smsItems) { const k = norm(m.addr); if (!seen.has(k)) seen.set(k, m); }
  const list = $('threadList');
  list.innerHTML = '';
  for (const m of seen.values()) {
    const d = document.createElement('div');
    d.className = 'card thread';
    const t = document.createElement('div'); t.className = 't';
    const name = document.createElement('b'); name.textContent = m.name || m.addr;
    const when = document.createElement('small'); when.textContent = fmtDate(m.date);
    t.append(name, when);
    const p = document.createElement('div'); p.className = 'p'; p.textContent = (m.out ? 'شما: ' : '') + m.body;
    d.append(t, p);
    d.onclick = () => openThread(m.addr, m.name);
    list.appendChild(d);
  }
  if (!seen.size) list.innerHTML = '<p class="muted">پیامی نیست.</p>';
}

function openThread(addr, name) {
  openAddr = addr;
  $('threads').classList.add('hidden'); $('thread').classList.remove('hidden');
  $('smsTo').classList.toggle('hidden', !!addr);
  $('threadTitle').textContent = addr ? (name || addr) : 'پیامک جدید';
  renderThread();
}

function renderThread() {
  const box = $('msgs'); box.innerHTML = '';
  if (!openAddr) return;
  const msgs = smsItems.filter((m) => norm(m.addr) === norm(openAddr)).slice().reverse();
  for (const m of msgs) {
    const b = document.createElement('div');
    b.className = 'bubble ' + (m.out ? 'out' : 'in');
    b.textContent = m.body;
    const s = document.createElement('small'); s.textContent = fmtDate(m.date);
    b.appendChild(s);
    box.appendChild(b);
  }
  box.lastChild && box.lastChild.scrollIntoView();
}

$('newSmsBtn').onclick = () => openThread(null, null);
$('backBtn').onclick = () => { openAddr = null; $('thread').classList.add('hidden'); $('threads').classList.remove('hidden'); };
$('sendBtn').onclick = () => {
  const to = openAddr || $('smsTo').value.trim();
  const body = $('smsBody').value;
  if (!to || !body.trim()) return;
  send({ t: 'sms_send', to, body, id: String(Date.now()) });
  $('smsBody').value = '';
  if (!openAddr) openThread(to, null);
};

function fmtDate(ms) {
  try { return new Date(ms).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' }); } catch (_) { return ''; }
}

// ---------- push notifications ----------
let swReg = null;
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then((r) => (swReg = r)).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.open) show(e.data.open === '/#sms' ? 'sms' : 'call'); });
}

function b64urlToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function refreshPushState(resend) {
  const st = $('pushState');
  if (!standalone) { st.textContent = 'برای اعلان‌ها: در Safari دکمهٔ Share ← Add to Home Screen را بزنید و برنامه را از صفحهٔ اصلی باز کنید.'; return; }
  if (!('PushManager' in window) || !swReg) return;
  const sub = await swReg.pushManager.getSubscription();
  if (sub) {
    st.textContent = '✅ اعلان‌ها روشن است.';
    if (resend) send({ t: 'push_sub', sub: sub.toJSON() }); // in case Android was reset
  }
}

$('pushBtn').onclick = async () => {
  try {
    if (!standalone) { alert('اول برنامه را به صفحهٔ اصلی اضافه کنید و از آنجا باز کنید.'); return; }
    if (!hello) { alert('اول باید به اندروید وصل باشید.'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { alert('اجازهٔ اعلان داده نشد.'); return; }
    swReg = swReg || (await navigator.serviceWorker.ready);
    const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(hello.vapid) });
    send({ t: 'push_sub', sub: sub.toJSON() });
  } catch (err) { alert('روشن کردن اعلان ناموفق بود: ' + err.message); }
};
$('pushTestBtn').onclick = () => send({ t: 'push_test' });

// ---------- pairing UI ----------
$('pairBtn').onclick = () => {
  const v = $('pairInput').value.trim();
  try {
    const u = new URL(v);
    const k = u.searchParams.get('k');
    if (!k) throw new Error('no key');
    if (u.host !== location.host) { location.href = v; return; }
    localStorage.setItem('key', k);
    warn('');
    connect();
  } catch (_) { alert('لینک معتبر نیست'); }
};
$('forgetBtn').onclick = () => {
  if (!confirm('این آیفون از اندروید جدا شود؟')) return;
  localStorage.removeItem('key');
  if (ws) ws.close();
  show('pair');
};

renderMissed();
connect();
updateActivate();

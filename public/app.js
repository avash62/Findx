firebase.initializeApp(firebaseConfig);
const fbAuth = firebase.auth();
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CATS = ['Electronics', 'Books & study', 'Home & garden', 'Learning', 'Transport', 'Food & care', 'Other'];
const INTENTS = [
  ['HELP_FIX', 'Need help fixing'],
  ['BUY', 'Want to buy'],
  ['SELL', 'Want to sell / give away'],
  ['OFFER_HELP', 'Can help / offer'],
  ['BORROW', 'Want to borrow'],
  ['LEND', 'Can lend']
];
const S = { user: null, posts: [], mine: [], matches: [], inbox: [], filter: 'ALL', type: 'NEED', intent: 'HELP_FIX', here: null, near: false, msgTo: null, profile: null };

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t.h); t.h = setTimeout(() => t.classList.remove('show'), 2800); }
async function api(url, opt = {}) {
  const tk = fbAuth.currentUser ? await fbAuth.currentUser.getIdToken() : '';
  opt.headers = { ...(opt.headers || {}), ...(tk ? { Authorization: 'Bearer ' + tk } : {}) };
  if (opt.json) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(opt.json); }
  const r = await fetch(url, opt), d = await r.json().catch(() => ({}));
  if (!r.ok) { toast(d.error || 'Something went wrong'); throw new Error(d.error); }
  return d;
}
const initials = n => (n || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const tone = n => ['green', 'blue', 'coral', 'yellow'][[...(n || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 4];
const avatar = n => `<div class="avatar avatar-${tone(n)}">${esc(initials(n))}</div>`;
const dist = p => p.distance != null ? p.distance.toFixed(1) + ' km' : 'no location';
const kind = t => `<span class="post-kind kind-${t === 'NEED' ? 'need' : 'have'}">${t === 'NEED' ? 'I NEED' : 'I HAVE'}</span>`;

// ---------- navigation ----------
function show(v) {
  $$('.view').forEach(x => x.classList.toggle('hidden', x.id !== v + '-view'));
  $$('.nav-item').forEach(x => x.classList.toggle('active', x.dataset.view === v));
  if (v === 'messages') loadInbox();
}
document.addEventListener('click', e => {
  const v = e.target.closest('[data-view]'); if (v) show(v.dataset.view);
  if (e.target.closest('[data-close]')) $$('.modal-backdrop').forEach(m => m.classList.add('hidden'));
  const f = e.target.closest('[data-filter]'); if (f) { S.filter = f.dataset.filter; $$('.tab').forEach(t => t.classList.toggle('active', t === f)); renderBoard(); }
});
const open = id => $(id).classList.remove('hidden'), close = id => $(id).classList.add('hidden');
const needLogin = () => { if (S.user) return false; toast('Please log in first'); open('#auth-modal'); return true; };

// ---------- auth ----------
async function doAuth(register) {
  const e = $('#a-email').value, p = $('#a-pass').value, n = $('#a-name').value.trim();
  try {
    if (register) {
      if (!n) return toast('Enter your name to create an account');
      const c = await fbAuth.createUserWithEmailAndPassword(e, p);
      await c.user.updateProfile({ displayName: n }); await c.user.getIdToken(true);
      S.user.name = n; paintUser(); await syncProfile(n);
    } else await fbAuth.signInWithEmailAndPassword(e, p);
    close('#auth-modal');
  } catch (err) { toast(err.message.replace('Firebase: ', '')); }
}
$('#a-login').onclick = () => doAuth(false);
$('#a-register').onclick = () => doAuth(true);
$('.profile-mini').onclick = () => S.user ? (confirm('Log out?') && fbAuth.signOut()) : open('#auth-modal');
$('#top-av').onclick = () => $('.profile-mini').click();
fbAuth.onAuthStateChanged(async u => {
  S.user = u ? { id: u.uid, name: u.displayName || u.email, email: u.email } : null;
  if (u) {
    const profile = await api('/api/profile').catch(() => null);
    if (profile?.displayName && profile.displayName !== u.displayName) { await u.updateProfile({ displayName: profile.displayName }); await u.getIdToken(true); }
    if (profile?.displayName) S.user.name = profile.displayName;
  }
  paintUser(); refresh(); if (!u) open('#auth-modal');
});
async function syncProfile(displayName) {
  const result = await api('/api/profile', { method: 'PATCH', json: { displayName } }).catch(() => null);
  if (result?.displayName) { S.user.name = result.displayName; paintUser(); }
}
function paintUser() {
  const n = S.user?.name;
  if ($('#settings-name')) $('#settings-name').value = n || '';
  if ($('#settings-email')) $('#settings-email').value = S.user?.email || '';
  if ($('#settings-avatar')) $('#settings-avatar').textContent = n ? initials(n) : '?';
  $('#prof-av').textContent = $('#top-av').textContent = n ? initials(n) : '?';
  $('#prof-name').textContent = n || 'Guest'; $('#prof-sub').textContent = n ? 'Click to log out' : 'Click to log in';
  const h = new Date().getHours();
  $('#greet').innerHTML = `Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}${n ? ', ' + esc(n.split(' ')[0]) : ''}<span>.</span>`;
  $('#eyebrow').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase();
}

// ---------- data ----------
async function refresh() {
  const p = new URLSearchParams();
  if (S.here) { p.set('lat', S.here.lat); p.set('lng', S.here.lng); if (S.near) p.set('radius', 5); }
  S.posts = await api('/api/posts?' + p).catch(() => []);
  S.mine = S.user ? await api('/api/posts?mine=1').catch(() => []) : [];
  const open_ = S.mine.filter(x => x.status === 'OPEN').slice(0, 10);
  const lists = await Promise.all(open_.map(x => api(`/api/posts/${x.id}/matches`).then(m => m.map(y => ({ ...y, for_title: x.title }))).catch(() => [])));
  const seen = new Set();
  S.matches = lists.flat().filter(m => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => b.score - a.score);
  if (S.user) loadInbox(true);
  renderAll();
}
async function loadInbox(quiet) {
  S.inbox = S.user ? await api('/api/messages').catch(() => []) : [];
  $('#badge-messages').textContent = S.inbox.filter(m => m.sender_id !== S.user?.id).length;
  if (!quiet) renderInbox();
}

// ---------- render ----------
function postItem(p) {
  return `<div class="post-item" data-id="${esc(p.id)}">${avatar(p.owner)}<div>${kind(p.type)}<span class="intent-label">${esc(p.intent || '')}</span><h3>${esc(p.title)}</h3><p>${esc(p.category)} · ${esc(p.description || 'No details')}${p.location_label ? ' · Near ' + esc(p.location_label) : ''}</p></div>
    <div class="post-side"><span class="distance">${dist(p)}</span><span class="status">${esc(p.owner)}</span></div></div>`;
}
function card(p) {
  const mine = S.user && p.user_id === S.user.id;
  return `<article class="discover-card"><div class="card-top">${kind(p.type)}<span class="distance">${p.score != null ? p.score + '% match' : dist(p)}</span></div>
    ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" style="width:100%;height:130px;object-fit:cover;border-radius:8px;margin-bottom:12px">` : ''}
    <h3>${esc(p.title)}</h3><p><strong class="intent-text">${esc(p.intent || '')}</strong>${p.location_label ? `<br><span class="location-text">⌖ Near ${esc(p.location_label)}</span>` : ''}<br>${esc(p.description || p.category)}${p.for_title ? `<br><em>Matches your post: ${esc(p.for_title)}</em>` : ''}</p>
    <div class="card-footer">${avatar(p.owner)}<span>${esc(p.owner)} · ${esc(p.category)}</span>
    <span style="margin-left:auto;display:flex;gap:6px">${mine
      ? ['RESOLVED', 'UNAVAILABLE', 'COMPLETED'].map(s => `<button class="outline-btn" data-status="${s}" data-id="${esc(p.id)}">${s[0] + s.slice(1).toLowerCase()}</button>`).join('') + `<button class="outline-btn" data-del="${esc(p.id)}">Delete</button>`
      : `<button class="outline-btn" data-contact="${esc(p.id)}" data-to="${esc(p.user_id)}" data-title="${esc(p.title)}">Contact</button>`}</span></div></article>`;
}
function matchRow(m) {
  return `<div class="match-row">${avatar(m.owner)}<div class="match-copy"><strong>${esc(m.title)}</strong><small>${esc(m.owner)} · ${dist(m)}</small></div><span class="score">${m.score}%</span></div>`;
}
function renderBoard() {
  const list = S.posts.filter(p => S.filter === 'ALL' || p.type === S.filter);
  $('#post-list').innerHTML = list.slice(0, 8).map(postItem).join('') || '<p style="color:#8d9991;font-size:12px;padding:18px 0">No posts yet. Create the first one.</p>';
}
function renderDiscover() {
  const q = $('#search').value.toLowerCase(), c = $('#category').value;
  const list = S.posts.filter(p => (c === 'ALL' || p.category === c) && (p.title + ' ' + p.description + ' ' + p.category).toLowerCase().includes(q));
  $('#discover-list').innerHTML = list.map(card).join('') || '<p style="color:#8d9991">Nothing found. Try another keyword or clear the filters.</p>';
}
function renderInbox() {
  $('#message-list').innerHTML = S.inbox.map(m => `<div class="message-row ${m.sender_id !== S.user.id ? 'unread' : ''}">${avatar(m.sender)}<div class="message-copy"><strong>${m.sender_id === S.user.id ? 'You' : esc(m.sender)}</strong><p>${esc(m.text)} · re: ${esc(m.post_title)}</p></div>
    ${m.sender_id !== S.user.id ? `<button class="outline-btn" data-contact="${esc(m.post_id)}" data-to="${esc(m.sender_id)}" data-title="${esc(m.post_title)}">Reply</button>` : ''}<time>${new Date(m.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</time></div>`).join('')
    || '<div class="message-row"><div class="message-copy"><p>No messages yet. Use Contact on a post to start one.</p></div></div>';
}
function renderAll() {
  const n = t => S.posts.filter(p => p.type === t).length;
  $('#st-needs').textContent = n('NEED'); $('#st-offers').textContent = n('HAVE');
  $('#st-matches').textContent = $('#ms-count').textContent = S.matches.length;
  $('#st-mine').textContent = S.mine.filter(p => p.status === 'OPEN').length;
  $('#badge-matches').textContent = S.matches.length; $('#chip-matches').textContent = S.matches.length + ' matches';
  $('#tc-all').textContent = S.posts.length; $('#tc-need').textContent = n('NEED'); $('#tc-have').textContent = n('HAVE');
  $('#match-list').innerHTML = S.matches.slice(0, 3).map(matchRow).join('') || '<p style="font-size:11px;color:#829186">Post a need or an offer and matches show up here.</p>';
  $('#all-match-list').innerHTML = S.matches.map(card).join('') || '<p style="color:#8d9991">No matches yet. Create a post in the same category as someone else\'s.</p>';
  renderBoard(); renderDiscover();
}

// ---------- actions ----------
document.addEventListener('click', async e => {
  const c = e.target.closest('[data-contact]'), s = e.target.closest('[data-status]'), d = e.target.closest('[data-del]'), pi = e.target.closest('.post-item');
  if (c) { if (needLogin()) return; S.msgTo = { post: c.dataset.contact, to: c.dataset.to }; $('#msg-title').textContent = 'Re: ' + c.dataset.title; $('#msg-text').value = ''; open('#msg-modal'); }
  else if (s) { await api(`/api/posts/${s.dataset.id}/status`, { method: 'PATCH', json: { status: s.dataset.status } }); toast('Post marked ' + s.dataset.status.toLowerCase()); refresh(); }
  else if (d && confirm('Delete this post?')) { await api('/api/posts/' + d.dataset.del, { method: 'DELETE' }); refresh(); }
  else if (pi) {
    const p = S.posts.find(x => x.id === pi.dataset.id);
    if (!p || (S.user && p.user_id === S.user.id) || needLogin()) return;
    S.msgTo = { post: p.id, to: p.user_id }; $('#msg-title').textContent = 'Re: ' + p.title; $('#msg-text').value = ''; open('#msg-modal');
  }
});
$('#msg-send').onclick = async () => {
  const text = $('#msg-text').value.trim(); if (!text) return toast('Write a message first');
  await api(`/api/posts/${S.msgTo.post}/messages`, { method: 'POST', json: { text, to: S.msgTo.to } });
  close('#msg-modal'); toast('Message sent'); loadInbox();
};
['#new-post', '#new-post-2'].forEach(id => $(id).onclick = () => { if (!needLogin()) open('#modal'); });
$('#close-modal').onclick = () => close('#modal');
$('#type-toggle').onclick = e => { const t = e.target.dataset.t; if (!t) return; S.type = t; [...$('#type-toggle').children].forEach(b => b.classList.toggle('active', b.dataset.t === t)); };
$('#new-intent').onchange = e => {
  S.intent = e.target.value;
  if (['SELL', 'OFFER_HELP', 'LEND'].includes(S.intent)) {
    S.type = 'HAVE';
    $$('#type-toggle button').forEach(b => b.classList.toggle('active', b.dataset.t === 'HAVE'));
  } else {
    S.type = 'NEED';
    $$('#type-toggle button').forEach(b => b.classList.toggle('active', b.dataset.t === 'NEED'));
  }
};
$('#use-location').onclick = () => navigator.geolocation?.getCurrentPosition(p => { S.here = { lat: p.coords.latitude, lng: p.coords.longitude }; toast('Location added for distance matching'); }, () => toast('Location permission was not available'));
$('#save-profile').onclick = async () => { const n = $('#settings-name').value.trim(); if (n.length < 2) return toast('Choose a display name with at least 2 characters'); try { await fbAuth.currentUser.updateProfile({ displayName: n }); await fbAuth.currentUser.getIdToken(true); await syncProfile(n); $('#settings-name').value = S.user.name; toast('Profile saved'); } catch (e) { toast(e.message.replace('Firebase: ', '')); } };
$('#photo-input').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  if (f.size > 5e6) { e.target.value = ''; return toast('Photo must be under 5 MB'); }
  $('#photo-preview img').src = URL.createObjectURL(f); $('#photo-preview').classList.remove('hidden');
};
$('#remove-photo').onclick = e => { e.preventDefault(); $('#photo-input').value = ''; $('#photo-preview').classList.add('hidden'); };
$('#publish').onclick = async () => {
  const title = $('#new-title').value.trim(); if (!title) return toast('Add a title first');
  const fd = new FormData();
  fd.set('type', S.type); fd.set('intent', $('#new-intent').value); fd.set('category', $('#new-cat').value); fd.set('title', title); fd.set('description', $('#new-desc').value); fd.set('location_label', $('#new-location').value.trim());
  if (S.here) { fd.set('lat', S.here.lat); fd.set('lng', S.here.lng); }
  const f = $('#photo-input').files[0]; if (f) fd.set('image', f);
  await api('/api/posts', { method: 'POST', body: fd });
  close('#modal'); $('#new-title').value = $('#new-desc').value = $('#new-location').value = ''; $('#remove-photo').click(); toast('Post published'); refresh();
};
$('#search').oninput = renderDiscover; $('#category').onchange = renderDiscover;
$('#near-btn').onclick = () => {
  if (!S.here) return toast('Allow location access to filter by distance');
  S.near = !S.near; $('#near-btn').style.cssText = S.near ? 'background:#dff0e5;color:#2d6a4f' : ''; refresh();
};

// ---------- start ----------
$('#new-cat').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
$('#new-intent').innerHTML = INTENTS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
$('#category').innerHTML = '<option value="ALL">All categories</option>' + CATS.map(c => `<option>${c}</option>`).join('');
navigator.geolocation?.getCurrentPosition(p => { S.here = { lat: p.coords.latitude, lng: p.coords.longitude }; refresh(); }, () => {});
paintUser();

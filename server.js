const express = require('express'), admin = require('firebase-admin'), multer = require('multer'),
  path = require('path'), fs = require('fs'), crypto = require('crypto');

admin.initializeApp(); // Cloud Run: automatic. Local: set GOOGLE_APPLICATION_CREDENTIALS to your key file.
const db = admin.firestore();
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5e6 } });

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ---------- helpers ----------
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });
async function verify(req) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const d = await admin.auth().verifyIdToken(t);
  return { id: d.uid, name: cleanName(d.name, d.email || 'Community member'), email: d.email || '' };
}
async function auth(req, res, next) {
  try { req.user = await verify(req); next(); } catch { res.status(401).json({ error: 'Please log in' }); }
}
const toPost = d => ({ id: d.id, ...d.data() });
const cleanName = (value, fallback = 'Community member') => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 60) || fallback;
function km(a, b) {
  if ([a.lat, a.lng, b.lat, b.lng].some(v => v == null)) return null;
  const r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}
const words = s => new Set((s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []);
// score = 40*(same category) + 40*(keyword overlap) + 20*(closeness within 10 km)
function score(a, b) {
  const wa = words(a.title + ' ' + a.description), wb = words(b.title + ' ' + b.description);
  const common = [...wa].filter(w => wb.has(w)).length;
  const kw = Math.min(1, (common / Math.max(1, Math.min(wa.size, wb.size))) * 2);
  const d = km(a, b);
  return Math.round((a.category === b.category ? 40 : 0) + 40 * kw + (d != null && d <= 10 ? 20 * (1 - d / 10) : 0));
}
async function saveImage(f) {
  if (!f) return null;
  const name = crypto.randomUUID() + path.extname(f.originalname).toLowerCase();
  if (process.env.SUPABASE_URL) { // cloud object storage (Supabase Storage)
    const bucket = process.env.SUPABASE_BUCKET || 'post-images', base = process.env.SUPABASE_URL;
    const r = await fetch(`${base}/storage/v1/object/${bucket}/${name}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_KEY, 'Content-Type': f.mimetype },
      body: f.buffer,
    });
    if (!r.ok) throw new Error('Image upload failed: ' + await r.text());
    return `${base}/storage/v1/object/public/${bucket}/${name}`;
  }
  fs.mkdirSync('uploads', { recursive: true }); // local fallback for development
  fs.writeFileSync(path.join('uploads', name), f.buffer);
  return '/uploads/' + name;
}

// ---------- profiles (Firestore collection: profiles) ----------
app.get('/api/profile', auth, wrap(async (req, res) => {
  const ref = db.collection('profiles').doc(req.user.id);
  const snap = await ref.get();
  const profile = snap.exists ? snap.data() : {};
  res.json({ id: req.user.id, email: req.user.email, displayName: cleanName(profile.displayName || req.user.name, req.user.email) });
}));
app.patch('/api/profile', auth, wrap(async (req, res) => {
  const displayName = cleanName(req.body.displayName, '');
  if (displayName.length < 2) return res.status(400).json({ error: 'Display name must be at least 2 characters' });
  await db.collection('profiles').doc(req.user.id).set({ displayName, updated_at: new Date().toISOString() }, { merge: true });
  const posts = await db.collection('posts').where('user_id', '==', req.user.id).get();
  const batch = db.batch();
  posts.docs.forEach(doc => batch.update(doc.ref, { owner: displayName }));
  const messages = await db.collection('messages').where('sender_id', '==', req.user.id).get();
  messages.docs.forEach(doc => batch.update(doc.ref, { sender: displayName }));
  if (!posts.empty || !messages.empty) await batch.commit();
  res.json({ displayName });
}));

// ---------- posts (Firestore collection: posts) ----------
app.get('/api/posts', wrap(async (req, res) => {
  const { type, category, q, lat, lng, radius, mine } = req.query;
  let snap;
  if (mine) {
    let u; try { u = await verify(req); } catch { return res.json([]); }
    snap = await db.collection('posts').where('user_id', '==', u.id).get();
  } else snap = await db.collection('posts').where('status', '==', 'OPEN').get();
  let out = snap.docs.map(toPost).sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (type) out = out.filter(p => p.type === type);
  if (category) out = out.filter(p => p.category === category);
  if (q) out = out.filter(p => (p.title + ' ' + p.description).toLowerCase().includes(q.toLowerCase()));
  if (lat && lng) {
    const here = { lat: +lat, lng: +lng };
    out = out.map(p => ({ ...p, distance: km(here, p) }))
      .filter(p => !radius || (p.distance != null && p.distance <= +radius))
      .sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
  }
  res.json(out.slice(0, 200));
}));
app.post('/api/posts', auth, upload.single('image'), wrap(async (req, res) => {
  const b = req.body;
  if (!['NEED', 'HAVE'].includes(b.type) || !b.title || !b.category) return res.status(400).json({ error: 'Type, category and title are required' });
  const num = v => (v === '' || v == null || isNaN(+v) ? null : +v);
  const post = {
    user_id: req.user.id, owner: req.user.name, type: b.type, intent: b.intent || (b.type === 'NEED' ? 'Need help' : 'Can help'), category: b.category, title: b.title,
    description: b.description || '', location_label: b.location_label || '', image_url: await saveImage(req.file), lat: num(b.lat), lng: num(b.lng),
    available_from: b.available_from || null, available_to: b.available_to || null,
    status: 'OPEN', created_at: new Date().toISOString(),
  };
  const ref = await db.collection('posts').add(post);
  res.json({ id: ref.id, ...post });
}));
async function ownPost(req, res) {
  const d = await db.collection('posts').doc(req.params.id).get();
  if (!d.exists || d.data().user_id !== req.user.id) { res.status(403).json({ error: 'Not your post' }); return null; }
  return d.ref;
}
app.patch('/api/posts/:id/status', auth, wrap(async (req, res) => {
  if (!['OPEN', 'RESOLVED', 'UNAVAILABLE', 'COMPLETED'].includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' });
  const ref = await ownPost(req, res); if (!ref) return;
  await ref.update({ status: req.body.status }); res.json({ ok: true });
}));
app.delete('/api/posts/:id', auth, wrap(async (req, res) => {
  const ref = await ownPost(req, res); if (!ref) return;
  await ref.delete(); res.json({ ok: true });
}));
app.get('/api/posts/:id/matches', wrap(async (req, res) => {
  const d = await db.collection('posts').doc(req.params.id).get();
  if (!d.exists) return res.status(404).json({ error: 'Not found' });
  const post = toPost(d);
  const snap = await db.collection('posts').where('status', '==', 'OPEN').get();
  const out = snap.docs.map(toPost).filter(p => p.type !== post.type && p.user_id !== post.user_id)
    .map(p => ({ ...p, score: score(post, p), distance: km(post, p) }))
    .filter(p => p.score >= 40).sort((a, b) => b.score - a.score).slice(0, 10);
  res.json(out);
}));

// ---------- messages (Firestore collection: messages) ----------
app.post('/api/posts/:id/messages', auth, wrap(async (req, res) => {
  const d = await db.collection('posts').doc(req.params.id).get();
  if (!d.exists || !req.body.text) return res.status(400).json({ error: 'Message text is required' });
  await db.collection('messages').add({
    post_id: d.id, post_title: d.data().title, sender_id: req.user.id, sender: req.user.name,
    receiver_id: req.body.to || d.data().user_id, text: req.body.text, created_at: new Date().toISOString(),
  });
  res.json({ ok: true });
}));
app.get('/api/messages', auth, wrap(async (req, res) => {
  const [a, b] = await Promise.all([
    db.collection('messages').where('sender_id', '==', req.user.id).get(),
    db.collection('messages').where('receiver_id', '==', req.user.id).get(),
  ]);
  const map = new Map();
  [...a.docs, ...b.docs].forEach(d => map.set(d.id, { id: d.id, ...d.data() }));
  res.json([...map.values()].sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, 100));
}));

app.get('/health', (_, res) => res.send('ok'));
const port = process.env.PORT || 8080;
app.listen(port, () => console.log('FindX running on :' + port));

const app = $('#app'), tabs = $('#tabs');
const TABS = { overview: 'Overview', posts: 'Posts', new: '+ New post', comments: 'Comments', trash: 'Trash', settings: 'Settings' };
const MAX = 50 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'];
let recovering = false, dirty = false, current = 'overview';

function must({ data, error }) { if (error) throw error; return data; }
async function fetchAll(build) {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(await build().range(from, from + 999));
    all = all.concat(rows);
    if (rows.length < 1000) return all;
  }
}
const allPosts = () => fetchAll(() => db.from('posts').select('*').order('publish_at', { ascending: false }).order('id'));
const statusOf = p => p.status === 'draft' ? 'Draft' : new Date(p.publish_at) > new Date() ? 'Scheduled' : 'Published';
const name = p => esc(p.title || p.body.slice(0, 60) || '(media post)');
// Karachi time <-> datetime-local box
const toInput = d => new Date(+new Date(d) + 5 * 36e5).toISOString().slice(0, 16);
const fromInput = v => new Date(v + ':00+05:00').toISOString();

async function removeFiles(paths) {
  if (paths.length) must(await db.storage.from('media').remove(paths));
}

async function show(tab, arg) {
  if (dirty && !confirm('Changes save nahi hui. Phir bhi page chhorna hai?')) return;
  dirty = false; current = tab;
  $$('button', tabs).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  app.innerHTML = '<p class="empty">Loading…</p>';
  try { await views[tab](arg); }
  catch (e) { if (current === tab) app.innerHTML = `<div class="card empty">Error: ${esc(e.message)}</div>`; }
}
const stale = tab => current !== tab;
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

const views = {
  async overview(days = 7) {
    const posts = (await allPosts()).filter(p => !p.deleted_at);
    const total = must(await db.from('comments').select('id', { count: 'exact', head: true }).then(r => ({ data: r.count, error: r.error })));
    const pending = must(await db.from('comments').select('id', { count: 'exact', head: true }).eq('approved', false).then(r => ({ data: r.count, error: r.error })));
    const stats = must(await db.rpc('daily_stats', { p_days: days }));
    if (stale('overview')) return;
    const sum = k => posts.reduce((n, p) => n + p[k], 0);
    const max = Math.max(1, ...stats.flatMap(d => [Number(d.likes), Number(d.views)]));
    const top = [...posts].sort((a, b) => b.like_count - a.like_count).slice(0, 5);
    app.innerHTML = `<div class="stats">${[['Total posts', posts.length], ['Likes', sum('like_count')], ['Views', sum('view_count')], ['Comments', total], ['Pending comments', pending]].map(([l, v]) => `<div class="card"><span class="meta">${l}</span><b>${v}</b></div>`).join('')}</div>
      <div class="card"><h3>Last ${days} days</h3><div class="row"><button data-days="7">7 days</button><button data-days="30">30 days</button>
      <span class="meta"><span style="color:var(--accent)">■</span> Views <span style="color:var(--like)">■</span> Likes · highest: ${max}</span></div>
      <div class="chart">${stats.map(d => `<div class="day" title="${d.day}: ${d.views} views, ${d.likes} likes"><i style="height:${d.views / max * 100}%"></i><i class="l" style="height:${d.likes / max * 100}%"></i></div>`).join('')}</div>
      <div class="meta">${stats[0]?.day || ''} → ${stats.at(-1)?.day || ''}</div></div>
      <div class="card"><h3>Top 5 liked posts</h3>${top.map(p => `<div class="comment" dir="auto">♥ ${p.like_count} · ${name(p)}</div>`).join('') || '<p class="meta">Abhi koi post nahi.</p>'}</div>`;
    $$('[data-days]').forEach(b => b.onclick = () => show('overview', +b.dataset.days));
  },

  async posts() {
    const posts = (await allPosts()).filter(p => !p.deleted_at);
    if (stale('posts')) return;
    app.innerHTML = `<div class="filters"><input type="search" id="q" placeholder="Search…" aria-label="Search">
      <select id="st" aria-label="Status"><option value="">All status</option><option>Published</option><option>Draft</option><option>Scheduled</option></select></div>
      <div class="card scroll"><table><thead><tr><th>Post</th><th>Status</th><th>Date</th><th>Likes</th><th>Views</th><th>Actions</th></tr></thead><tbody id="rows"></tbody></table></div>`;
    const draw = () => {
      const q = $('#q').value.toLowerCase(), st = $('#st').value;
      $('#rows').innerHTML = posts.filter(p => (!st || statusOf(p) === st) && (p.title + ' ' + p.body + ' ' + p.category).toLowerCase().includes(q))
        .map(p => `<tr><td dir="auto">${p.pinned ? '📌 ' : ''}${name(p)}</td><td>${statusOf(p)}</td><td>${fmtDate(p.publish_at)}</td><td>${p.like_count}</td><td>${p.view_count}</td>
        <td><div class="row"><button data-edit="${p.id}">Edit</button><button class="danger" data-del="${p.id}">Delete</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Koi post nahi mili.</td></tr>';
    };
    $('#q').oninput = draw; $('#st').onchange = draw; draw();
    $('#rows').onclick = async e => {
      const { edit, del } = e.target.dataset;
      if (edit) show('new', posts.find(p => p.id === edit));
      if (del && confirm('Is post ko Trash mein bhejna hai?')) {
        const { error } = await db.from('posts').update({ deleted_at: new Date().toISOString() }).eq('id', del);
        if (error) return toast(error.message, true);
        toast('Post Trash mein chali gayi'); show('posts');
      }
    };
  },

  async new(post) {
    let media = (post?.media || []).map(m => ({ ...m }));
    const original = post?.media || [];
    app.innerHTML = `<form class="card" id="form"><h2>${post ? 'Edit post' : 'New post'}</h2>
      <label for="title">Title</label><input id="title" maxlength="200" dir="auto">
      <label for="body">Text</label><textarea id="body" rows="7" maxlength="20000" dir="auto"></textarea>
      <label for="category">Category</label><input id="category" maxlength="50">
      <label for="files">Photos / videos (JPG, PNG, WEBP, GIF, MP4, WEBM — 50 MB tak)</label><input type="file" id="files" multiple accept="${TYPES.join(',')}">
      <label for="yt">YouTube link</label><div class="row"><input id="yt" style="flex:1;width:auto"><button type="button" id="addYt">Add video</button></div>
      <div id="media"></div>
      <label for="status">Status</label><select id="status"><option value="draft">Draft</option><option value="published">Publish now</option><option value="scheduled">Schedule</option></select>
      <div id="whenBox" hidden><label for="when">Publish time (Pakistan time)</label><input type="datetime-local" id="when"></div>
      <label class="check"><input type="checkbox" id="pinned"> Pin to top</label>
      <p class="meta" id="progress" role="status"></p>
      <div class="row"><button class="primary" id="save">Save</button><button type="button" id="prev">Preview</button><button type="button" id="cancel">Cancel</button></div></form>`;
    if (post) {
      $('#title').value = post.title; $('#body').value = post.body; $('#category').value = post.category; $('#pinned').checked = post.pinned;
      const s = statusOf(post); $('#status').value = s === 'Scheduled' ? 'scheduled' : s.toLowerCase();
      if (s === 'Scheduled') $('#when').value = toInput(post.publish_at);
    }
    const syncWhen = () => $('#whenBox').hidden = $('#status').value !== 'scheduled';
    $('#status').onchange = syncWhen; syncWhen();
    $('#form').oninput = () => dirty = true;

    let replaceAt = -1;
    const picker = Object.assign(document.createElement('input'), { type: 'file', accept: TYPES.join(',') });
    const fromFile = f => {
      if (!TYPES.includes(f.type)) { toast(f.name + ': ye file type allowed nahi', true); return null; }
      if (f.size > MAX) { toast(f.name + ': 50 MB se bari hai. YouTube link use karein.', true); return null; }
      return { type: f.type.startsWith('image') ? 'image' : 'video', url: URL.createObjectURL(f), file: f };
    };
    const draw = () => $('#media').innerHTML = media.map((m, i) => `<div class="mediaItem">
      ${m.type === 'image' ? `<img src="${esc(safeUrl(m.url))}" alt="">` : m.type === 'video' ? `<video src="${esc(safeUrl(m.url))}" muted></video>` : ''}
      <span>${m.type === 'youtube' ? 'YouTube: ' + m.id : m.type}${m.file ? ' (new)' : ''}</span>
      <button type="button" data-a="up" data-i="${i}" aria-label="Move up">↑</button><button type="button" data-a="down" data-i="${i}" aria-label="Move down">↓</button>
      <button type="button" data-a="rep" data-i="${i}">Replace</button><button type="button" class="danger" data-a="rm" data-i="${i}">Remove</button></div>`).join('');
    draw();
    $('#files').onchange = e => { media.push(...[...e.target.files].map(fromFile).filter(Boolean)); e.target.value = ''; dirty = true; draw(); };
    picker.onchange = () => { const m = picker.files[0] && fromFile(picker.files[0]); if (m) { media[replaceAt] = m; dirty = true; draw(); } picker.value = ''; };
    $('#addYt').onclick = () => {
      const id = youtubeId($('#yt').value);
      if (!id) return toast('Sahi YouTube link daalein', true);
      media.push({ type: 'youtube', id }); $('#yt').value = ''; dirty = true; draw();
    };
    $('#media').onclick = e => {
      const { a, i } = e.target.dataset; if (!a) return;
      const n = +i;
      if (a === 'rep') { replaceAt = n; return picker.click(); }
      if (a === 'rm') { if (!confirm('Ye media hatani hai?')) return; media.splice(n, 1); }
      const to = a === 'up' ? n - 1 : a === 'down' ? n + 1 : -1;
      if (to >= 0 && to < media.length) [media[n], media[to]] = [media[to], media[n]];
      dirty = true; draw();
    };
    $('#cancel').onclick = () => show('posts');

    const fields = () => ({ title: $('#title').value.trim(), body: $('#body').value.trim(), category: $('#category').value.trim(), pinned: $('#pinned').checked });
    $('#prev').onclick = () => {
      const f = fields();
      $('#previewBody').innerHTML = `<div class="card"><span class="tag">${esc(f.category || 'No category')}</span><h2 dir="auto">${esc(f.title)}</h2><div class="text" dir="auto">${esc(f.body)}</div>${mediaHtml(media)}</div>`;
      $('#preview').showModal();
    };

    $('#form').onsubmit = async e => {
      e.preventDefault();
      const f = fields(), choice = $('#status').value;
      if (!f.title && !f.body && !media.length) return toast('Post khali hai', true);
      let publish_at = new Date().toISOString();
      if (choice === 'scheduled') {
        if (!$('#when').value || new Date(fromInput($('#when').value)) <= new Date()) return toast('Aane wala time chunein', true);
        publish_at = fromInput($('#when').value);
      } else if (post && statusOf(post) === 'Published') publish_at = post.publish_at;
      const btn = $('#save'), progress = $('#progress'), uploaded = [];
      btn.disabled = true;
      try {
        const final = [];
        const total = media.filter(m => m.file).length;
        for (const m of media) {
          if (!m.file) { final.push(m); continue; }
          progress.textContent = `File ${uploaded.length + 1} / ${total} upload ho rahi hai…`;
          const file = await compress(m.file);
          const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm' }[file.type];
          const path = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
          must(await db.storage.from('media').upload(path, file, { contentType: file.type, cacheControl: '31536000' }));
          uploaded.push(path);
          final.push({ type: m.type, path, url: db.storage.from('media').getPublicUrl(path).data.publicUrl });
        }
        progress.textContent = 'Save ho raha hai…';
        // like_count / view_count nahi bhejte, is liye edit par likes aur comments mehfooz rehte hain
        const row = { ...f, media: final, status: choice === 'draft' ? 'draft' : 'published', publish_at };
        must(await (post ? db.from('posts').update(row).eq('id', post.id).select('id').single() : db.from('posts').insert(row).select('id').single()));
        const keep = new Set(final.map(m => m.path));
        await removeFiles(original.filter(m => m.path && !keep.has(m.path)).map(m => m.path)).catch(() => toast('Purani file storage se delete nahi hui', true));
        dirty = false; toast('Post save ho gayi'); show('posts');
      } catch (err) {
        await removeFiles(uploaded).catch(() => {});
        toast('Save nahi hua: ' + err.message, true);
        progress.textContent = ''; btn.disabled = false;
      }
    };
  },

  async comments() {
    const list = must(await db.from('comments').select('*, posts(title)').order('approved').order('created_at', { ascending: false }).limit(200));
    if (stale('comments')) return;
    app.innerHTML = list.map(c => `<div class="card"><b dir="auto">${esc(c.name)}</b> <span class="tag">${c.approved ? 'Approved' : 'Pending'}</span>
      <div class="meta">${fmtDate(c.created_at)} · Post: ${esc(c.posts?.title || '(untitled)')}</div><div class="text" dir="auto">${esc(c.body)}</div>
      <div class="row">${c.approved ? '' : `<button class="primary" data-ok="${c.id}">Approve</button>`}<button class="danger" data-del="${c.id}">Delete</button></div></div>`).join('') || '<div class="card empty">Koi comment nahi.</div>';
    $$('[data-ok],[data-del]', app).forEach(b => b.onclick = async () => {
      const { ok, del } = b.dataset;
      if (del && !confirm('Comment delete karna hai?')) return;
      const { error } = ok ? await db.from('comments').update({ approved: true }).eq('id', ok) : await db.from('comments').delete().eq('id', del);
      if (error) return toast(error.message, true);
      toast(ok ? 'Comment approve ho gaya' : 'Comment delete ho gaya'); show('comments');
    });
  },

  async trash() {
    const posts = (await allPosts()).filter(p => p.deleted_at);
    if (stale('trash')) return;
    app.innerHTML = posts.map(p => `<div class="card"><b dir="auto">${name(p)}</b><div class="meta">Deleted: ${fmtDate(p.deleted_at)}</div>
      <div class="row"><button data-restore="${p.id}">Restore</button><button class="danger" data-forever="${p.id}">Delete forever</button></div></div>`).join('') || '<div class="card empty">Trash khali hai.</div>';
    $$('[data-restore]', app).forEach(b => b.onclick = async () => {
      const { error } = await db.from('posts').update({ deleted_at: null }).eq('id', b.dataset.restore);
      if (error) return toast(error.message, true);
      toast('Post wapas aa gayi'); show('trash');
    });
    $$('[data-forever]', app).forEach(b => b.onclick = async () => {
      if (!confirm('Hamesha ke liye delete? Photos, videos, likes aur comments sab khatam ho jayenge.')) return;
      b.disabled = true;
      try {
        const p = posts.find(x => x.id === b.dataset.forever);
        await removeFiles(p.media.filter(m => m.path).map(m => m.path));
        must(await db.from('posts').delete().eq('id', p.id));
        toast('Post hamesha ke liye delete ho gayi'); show('trash');
      } catch (e) { b.disabled = false; toast(e.message, true); }
    });
  },

  async settings() {
    const s = must(await db.from('settings').select('*').eq('id', 1).single());
    if (stale('settings')) return;
    const keys = ['site_name', 'about', 'contact', 'facebook', 'youtube', 'instagram'];
    app.innerHTML = `<form class="card" id="sform"><h2>Website settings</h2>
      <label for="site_name">Site name</label><input id="site_name" required maxlength="80">
      <label for="logo">Logo (photo)</label><input type="file" id="logo" accept="image/jpeg,image/png,image/webp">
      <label for="about">About text</label><textarea id="about" rows="4"></textarea>
      <label for="contact">Contact details</label><textarea id="contact" rows="3"></textarea>
      <label for="facebook">Facebook link</label><input type="url" id="facebook">
      <label for="youtube">YouTube link</label><input type="url" id="youtube">
      <label for="instagram">Instagram link</label><input type="url" id="instagram">
      <div class="row"><button class="primary">Save settings</button></div></form>
      <form class="card" id="pform"><h2>Password change</h2><label for="pw">New password (kam az kam 8 characters)</label><input type="password" id="pw" minlength="8" required autocomplete="new-password">
      <div class="row"><button class="primary">Change password</button></div></form>`;
    keys.forEach(k => $('#' + k).value = s[k]);
    $('#sform').onsubmit = async e => {
      e.preventDefault();
      const btn = $('button', e.target); btn.disabled = true;
      try {
        const row = Object.fromEntries(keys.map(k => [k, $('#' + k).value.trim()]));
        const file = $('#logo').files[0];
        if (file) {
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX) throw new Error('Logo JPG, PNG ya WEBP ho');
          const small = await compress(file);
          const path = `logo-${Date.now()}`;
          must(await db.storage.from('media').upload(path, small, { contentType: small.type }));
          row.logo_url = db.storage.from('media').getPublicUrl(path).data.publicUrl;
        }
        must(await db.from('settings').update(row).eq('id', 1));
        const old = s.logo_url.split('/media/')[1];
        if (file && old) await removeFiles([old]).catch(() => {});
        if (row.logo_url) s.logo_url = row.logo_url;
        $('#logo').value = '';
        toast('Settings save ho gayi');
      } catch (err) { toast(err.message, true); }
      btn.disabled = false;
    };
    $('#pform').onsubmit = async e => {
      e.preventDefault();
      const { error } = await db.auth.updateUser({ password: $('#pw').value });
      if (error) return toast(error.message, true);
      e.target.reset(); toast('Password badal gaya');
    };
  }
};

// Photo ko chhota karta hai taake storage kam lage (GIF aur video waise hi rehte hain)
async function compress(file) {
  if (!file.type.startsWith('image') || file.type === 'image/gif') return file;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.82));
    return blob && blob.type === 'image/webp' && blob.size < file.size ? blob : file;
  } catch { return file; }
}

function loginScreen() {
  tabs.hidden = true; $('#logout').hidden = true; dirty = false;
  app.innerHTML = `<form class="card" id="login" style="max-width:400px;margin:auto"><h2>Admin login</h2>
    <label for="email">Email</label><input type="email" id="email" required autocomplete="username">
    <label for="password">Password</label><input type="password" id="password" required autocomplete="current-password">
    <div class="row"><button class="primary">Login</button><button type="button" id="forgot">Forgot password?</button></div></form>`;
  $('#login').onsubmit = async e => {
    e.preventDefault();
    const { error } = await db.auth.signInWithPassword({ email: $('#email').value, password: $('#password').value });
    if (error) return toast(error.message, true);
    start();
  };
  $('#forgot').onclick = async () => {
    const email = $('#email').value;
    if (!email) return toast('Pehle email likhein', true);
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0].split('?')[0] });
    toast(error ? error.message : 'Reset link email par bhej diya', !!error);
  };
}

function newPasswordScreen() {
  tabs.hidden = true;
  app.innerHTML = `<form class="card" id="reset"><h2>Naya password</h2><label for="np">New password</label><input type="password" id="np" minlength="8" required><div class="row"><button class="primary">Save</button></div></form>`;
  $('#reset').onsubmit = async e => {
    e.preventDefault();
    const { error } = await db.auth.updateUser({ password: $('#np').value });
    if (error) return toast(error.message, true);
    recovering = false; toast('Password badal gaya'); start();
  };
}

async function start() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return loginScreen();
  if (recovering) return newPasswordScreen();
  const { data: ok } = await db.rpc('is_admin');
  if (!ok) { await db.auth.signOut(); loginScreen(); return toast('Ye account admin nahi hai', true); }
  tabs.hidden = false; $('#logout').hidden = false;
  tabs.innerHTML = Object.entries(TABS).map(([k, v]) => `<button data-tab="${k}">${v}</button>`).join('');
  tabs.onclick = e => e.target.dataset.tab && show(e.target.dataset.tab);
  show('overview');
}

if (!db) app.innerHTML = setupError();
else {
  recovering = location.hash.includes('type=recovery');
  db.auth.onAuthStateChange(event => {
    if (event === 'PASSWORD_RECOVERY') { recovering = true; setTimeout(newPasswordScreen); }
  });
  $('#logout').onclick = async () => { await db.auth.signOut(); loginScreen(); };
  start();
}

const PAGE = 10;
const app = $('#app');
let settings = { site_name: 'GK Creative' }, liked = new Set(), filters = { q: '', cat: '', date: '' }, offset = 0, run = 0;

function uuid() {
  return crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}
let visitor;
try { visitor = localStorage.getItem('visitor'); if (!visitor) localStorage.setItem('visitor', visitor = uuid()); } catch { visitor = uuid(); }

// Admin login ho tab bhi public page par sirf live posts dikhein
const livePosts = () => db.from('posts').select('*').eq('status', 'published').is('deleted_at', null).lte('publish_at', new Date().toISOString());

function postCard(p, full) {
  const long = !full && p.body.length > 400;
  return `<article class="card" data-id="${p.id}">
    <div class="meta">${p.pinned ? '📌 Pinned · ' : ''}<a href="#/post/${p.id}">${fmtDate(p.publish_at)}</a> ${p.category ? `<span class="tag">${esc(p.category)}</span>` : ''}</div>
    ${p.title ? `<h2 dir="auto">${esc(p.title)}</h2>` : ''}
    <div class="text" dir="auto">${esc(long ? p.body.slice(0, 400) + '…' : p.body)}</div>
    ${long ? `<a href="#/post/${p.id}">Read more</a>` : ''}
    ${mediaHtml(p.media)}
    <div class="row">
      <button data-like class="${liked.has(p.id) ? 'liked' : ''}" aria-pressed="${liked.has(p.id)}">♥ <span data-count>${p.like_count}</span> Like</button>
      <a class="btn" href="#/post/${p.id}">💬 Comments</a>
      <button data-share="wa">WhatsApp</button><button data-share="fb">Facebook</button><button data-share="x">X</button><button data-share="copy">Copy Link</button>
    </div></article>`;
}

app.addEventListener('click', async e => {
  const card = e.target.closest('[data-id]'); if (!card) return;
  const id = card.dataset.id;
  const like = e.target.closest('[data-like]');
  if (like) {
    like.disabled = true;
    const count = $('[data-count]', like), was = liked.has(id), old = +count.textContent;
    const paint = (on, n) => { like.classList.toggle('liked', on); like.setAttribute('aria-pressed', on); count.textContent = n; on ? liked.add(id) : liked.delete(id); };
    paint(!was, Math.max(old + (was ? -1 : 1), 0));
    const { data, error } = await db.rpc('toggle_like', { p_post: id, p_visitor: visitor });
    if (error) { paint(was, old); toast(error.message, true); } else paint(data.liked, data.count);
    like.disabled = false;
  }
  const share = e.target.closest('[data-share]');
  if (share) {
    const link = location.href.split('#')[0] + '#/post/' + id, u = encodeURIComponent(link);
    if (share.dataset.share === 'copy') {
      try { await navigator.clipboard.writeText(link); toast('Link copy ho gaya'); } catch { prompt('Copy this link:', link); }
    } else {
      open({ wa: 'https://wa.me/?text=', fb: 'https://www.facebook.com/sharer/sharer.php?u=', x: 'https://twitter.com/intent/tweet?url=' }[share.dataset.share] + u, '_blank', 'noopener');
    }
  }
});

async function loadFeed(reset) {
  const mine = ++run;
  const list = $('#list'), more = $('#more');
  if (reset) { offset = 0; list.innerHTML = '<p class="empty">Loading…</p>'; }
  more.hidden = true;
  let q = livePosts().order('pinned', { ascending: false }).order('publish_at', { ascending: false }).order('id').range(offset, offset + PAGE);
  const term = filters.q.replace(/[%_,()"\\*]/g, ' ').trim();
  if (term) q = q.or(`title.ilike.%${term}%,body.ilike.%${term}%`);
  if (filters.cat) q = q.eq('category', filters.cat);
  if (filters.date) {
    const start = new Date(filters.date + 'T00:00:00+05:00');
    q = q.gte('publish_at', start.toISOString()).lt('publish_at', new Date(+start + 864e5).toISOString());
  }
  const { data, error } = await q;
  if (mine !== run || !list.isConnected) return;
  if (error) { list.innerHTML = '<div class="card empty">Posts load nahi hui. Page reload karein.</div>'; return; }
  if (reset) list.innerHTML = '';
  const page = data.slice(0, PAGE);
  list.insertAdjacentHTML('beforeend', page.map(p => postCard(p)).join(''));
  offset += page.length;
  more.hidden = data.length <= PAGE;
  if (!offset) list.innerHTML = '<div class="card empty">Abhi koi post nahi mili.</div>';
}

async function home() {
  app.innerHTML = `<div class="filters">
    <input type="search" id="q" placeholder="Search posts…" aria-label="Search">
    <select id="cat" aria-label="Category"><option value="">All categories</option></select>
    <input type="date" id="date" aria-label="Date"><button id="clear">Clear</button></div>
    <div id="list"></div><div class="empty"><button id="more" hidden>Load more</button></div>`;
  $('#q').value = filters.q; $('#date').value = filters.date;
  let timer;
  $('#q').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { filters.q = e.target.value; if ($('#list')) loadFeed(true); }, 350); };
  $('#date').onchange = e => { filters.date = e.target.value; loadFeed(true); };
  $('#cat').onchange = e => { filters.cat = e.target.value; loadFeed(true); };
  $('#clear').onclick = () => { filters = { q: '', cat: '', date: '' }; home(); };
  $('#more').onclick = () => loadFeed(false);
  loadFeed(true);
  const { data } = await livePosts().select('category').neq('category', '').limit(1000);
  const sel = $('#cat'); if (!sel) return;
  [...new Set((data || []).map(r => r.category))].sort().forEach(c => sel.add(new Option(c, c)));
  sel.value = filters.cat;
}

async function postPage(id) {
  app.innerHTML = '<p class="empty">Loading…</p>';
  const here = location.hash;
  const { data: p } = /^[0-9a-f-]{36}$/i.test(id) ? await livePosts().eq('id', id).maybeSingle() : { data: null };
  if (location.hash !== here) return;
  if (!p) return notFound();
  document.title = (p.title || 'Post') + ' | ' + settings.site_name;
  const { data: comments } = await db.from('comments').select('name,body,created_at').eq('post_id', id).eq('approved', true).order('created_at');
  if (location.hash !== here) return;
  app.innerHTML = postCard(p, true) + `<section class="card"><h3>Comments (${(comments || []).length})</h3>
    ${(comments || []).map(c => `<div class="comment"><b dir="auto">${esc(c.name)}</b> <span class="meta">${fmtDate(c.created_at)}</span><div class="text" dir="auto">${esc(c.body)}</div></div>`).join('') || '<p class="meta">Pehla comment aap karein.</p>'}
    <form id="cform"><label for="cname">Name</label><input id="cname" maxlength="60" required>
    <label for="cbody">Comment</label><textarea id="cbody" rows="3" maxlength="1000" required></textarea>
    <input class="hp" id="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="row"><button class="primary">Send comment</button></div></form></section>`;
  $('#cform').onsubmit = async e => {
    e.preventDefault();
    const form = e.target, btn = $('button', form), name = $('#cname').value.trim(), body = $('#cbody').value.trim();
    if ($('#website').value) return form.reset();
    if (!name || !body) return toast('Name aur comment likhein', true);
    btn.disabled = true;
    const { error } = await db.rpc('add_comment', { p_post: id, p_name: name, p_body: body });
    btn.disabled = false;
    if (error) return toast(error.message, true);
    form.reset(); toast('Comment bhej diya. Admin ki approval ke baad nazar aaye ga.');
  };
  db.rpc('add_view', { p_post: id, p_visitor: visitor }).then(() => {});
}

const textPage = (title, text) => app.innerHTML = `<div class="card"><h2>${title}</h2><div class="text" dir="auto">${esc(text)}</div></div>`;
const notFound = () => app.innerHTML = '<div class="card empty"><h2>404</h2><p>Ye page nahi mila.</p><a href="#/">Home par jayein</a></div>';

function route() {
  run++;
  const [, page = '', id] = location.hash.split('/');
  document.title = settings.site_name;
  scrollTo(0, 0);
  if (!page) home();
  else if (page === 'post') postPage(id || '');
  else if (page === 'about') textPage('About', settings.about || 'About ki maloomat jald add hongi.');
  else if (page === 'contact') textPage('Contact', settings.contact || 'Contact ki maloomat jald add hongi.');
  else if (page === 'privacy') textPage('Privacy Policy', `We do not require visitors to create an account.

Likes and views: a random ID is saved in your browser so that we can count one like per browser and count views.

Comments: the name and comment you submit are stored and shown publicly after approval.

Spam protection: a hashed form of your IP address is kept for a short time to limit repeated requests.

Third parties: this site uses Supabase to store data. Embedded YouTube videos and shared links are subject to those services' own policies.

To ask for your comment to be removed, use the details on the Contact page.`);
  else notFound();
}

(async () => {
  if (!db) { app.innerHTML = setupError(); return; }
  const [s, mine] = await Promise.all([db.from('settings').select('*').eq('id', 1).maybeSingle(), db.rpc('my_likes', { p_visitor: visitor })]);
  if (s.data) settings = s.data;
  liked = new Set(mine.data || []);
  $('#siteName').textContent = settings.site_name;
  if (safeUrl(settings.logo_url)) $('.brand').insertAdjacentHTML('afterbegin', `<img src="${esc(settings.logo_url)}" alt="Logo">`);
  $('#social').innerHTML = ['facebook', 'youtube', 'instagram'].filter(k => /^https?:/i.test(settings[k] || '')).map(k => `<a href="${esc(settings[k])}" target="_blank" rel="noopener">${k[0].toUpperCase() + k.slice(1)}</a>`).join('');
  addEventListener('hashchange', route);
  route();
  db.channel('likes').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'posts' }, ({ new: p }) => {
    const el = $(`[data-id="${p.id}"] [data-count]`); if (el) el.textContent = p.like_count;
  }).subscribe();
})();

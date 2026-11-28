const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = u => /^(https?:|blob:)/i.test(u || '') ? u : '';
const TZ = 'Asia/Karachi';
const fmtDate = d => new Date(d).toLocaleString('en-PK', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' });
const configured = !/PASTE_/.test(CONFIG.SUPABASE_URL + CONFIG.SUPABASE_KEY);
const db = configured && window.supabase ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY) : null;

function setupError() {
  return `<div class="card empty"><h2>Setup baqi hai</h2><p>${!configured
    ? 'config.js mein Supabase URL aur key paste karein (GUIDE.txt dekhein).'
    : 'Supabase library load nahi hui. Internet check karke page reload karein.'}</p></div>`;
}
function youtubeId(url) {
  const m = String(url).trim().match(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})(?:[?&#/].*)?$/);
  return m ? m[1] : null;
}
function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
}
function mediaHtml(media) {
  const item = m => {
    if (m.type === 'youtube' && /^[\w-]{11}$/.test(m.id)) return `<iframe class="video" src="https://www.youtube-nocookie.com/embed/${m.id}" title="Video" loading="lazy" allowfullscreen></iframe>`;
    if (m.type === 'video') return `<video class="video" src="${esc(safeUrl(m.url))}" controls preload="metadata" playsinline></video>`;
    if (m.type === 'image') return `<img src="${esc(safeUrl(m.url))}" alt="Post photo" loading="lazy" data-zoom>`;
    return '';
  };
  const images = (media || []).filter(m => m.type === 'image');
  const others = (media || []).filter(m => m.type !== 'image');
  return (images.length ? `<div class="gallery n${Math.min(images.length, 2)}">${images.map(item).join('')}</div>` : '') + others.map(item).join('');
}
document.addEventListener('click', e => {
  if (e.target.matches('img[data-zoom]')) {
    const box = document.createElement('div');
    box.className = 'lightbox';
    box.innerHTML = `<img src="${esc(e.target.src)}" alt="Full photo"><button aria-label="Close">✕</button>`;
    box.onclick = () => box.remove();
    document.body.append(box);
  }
  if (e.target.closest('[data-theme-toggle]')) {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch {}
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('.lightbox')?.remove(); });
(() => {
  let t; try { t = localStorage.getItem('theme'); } catch {}
  document.documentElement.dataset.theme = t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
})();

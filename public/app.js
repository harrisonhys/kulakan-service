const $ = (id) => document.getElementById(id);
let token = null;
let mode = 'daily';
const rupiah = (value) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value ?? 0);
const escapeHtml = (value) => String(value ?? '—').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const localDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
async function api(path) {
  const response = await fetch('/api/v1' + path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) { if (response.status === 401) signOut('Sesi berakhir. Silakan masuk kembali.'); throw new Error(body.error?.message || 'Data belum dapat dimuat.'); }
  return body.data;
}
function signOut(message = '') { token = null; $('dashboard').hidden = true; $('login').hidden = false; $('logout').hidden = true; $('login-message').textContent = message; $('profile').replaceChildren(); $('report').replaceChildren(); }
async function login(credential) {
  $('login-message').textContent = 'Sedang masuk...';
  try {
    const response = await fetch('/web/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id_token: credential }) });
    const body = await response.json();
    if (!response.ok || !body.data?.tokens?.access_token) throw new Error(body.error?.message || 'Login belum berhasil. Silakan coba lagi.');
    token = body.data.tokens.access_token;
    const me = await api('/me');
    $('login').hidden = true; $('dashboard').hidden = false; $('logout').hidden = false;
    $('greeting').textContent = (me.user.name || 'pemilik toko') + '.';
    $('today').textContent = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    if (!me.store) { $('profile').innerHTML = '<div class="empty">Profil toko belum tersedia. Lengkapi profil toko di aplikasi Kulakan untuk melihat laporan.</div>'; $('report').innerHTML = '<div class="empty">Laporan tersedia setelah toko dibuat.</div>'; return; }
    const s = me.store;
    $('profile').innerHTML = `<div class="store-mark">✳</div><div class="store-title"><small>PROFIL TOKO</small><h3>${escapeHtml(s.nama_toko)}</h3><span>● &nbsp; TOKO AKTIF</span></div><div class="profile-detail"><small>PEMILIK</small><strong>${escapeHtml(s.nama_pemilik)}</strong></div><div class="profile-detail"><small>NOMOR TELEPON</small><strong>${escapeHtml(s.no_hp)}</strong></div><div class="profile-detail address"><small>ALAMAT</small><strong>${escapeHtml(s.alamat)}</strong></div>`;
    await loadReport();
  } catch (error) { $('login-message').textContent = error.message || 'Login belum berhasil.'; }
}
async function loadReport() {
  if (!token || !$('profile').querySelector('.store-title')) return;
  $('report').innerHTML = '<div class="empty">Memuat laporan...</div>';
  try {
    const value = $('period').value;
    const result = await api(`/reports/${mode}?${mode === 'daily' ? 'date' : 'month'}=${encodeURIComponent(value)}`);
    const s = result.ringkasan;
    const cards = [['PENJUALAN', rupiah(s.penjualan), 'Total penjualan'], ['LABA SEDERHANA', rupiah(s.laba_sederhana), 'Penjualan dikurangi modal'], ['TRANSAKSI', new Intl.NumberFormat('id-ID').format(s.jumlah_transaksi), 'Jumlah transaksi'], ['PENERIMAAN TUNAI', rupiah(s.total_penerimaan_tunai), 'Penjualan tunai & cicilan']];
    $('report').innerHTML = `<div class="metrics">${cards.map((c, i) => `<article class="metric ${i === 0 ? 'featured' : ''}"><div class="metric-top"><span>${c[0]}</span><span>${['↗','✳','◫','↗'][i]}</span></div><strong>${c[1]}</strong><p>${c[2]}</p></article>`).join('')}</div><div class="report-detail"><div><p class="overline">RINCIAN PERIODE</p><h3>Lebih dekat dengan<br>angka tokomu.</h3></div><div class="detail-list">${[['Modal barang terjual', s.modal_barang_terjual],['Penjualan tunai', s.tunai_penjualan],['Utang baru', s.utang_baru],['Cicilan diterima', s.cicilan_diterima]].map(([label, value]) => `<div><span>${label}</span><strong>${rupiah(value)}</strong></div>`).join('')}</div></div>`;
  } catch (error) { if (token) $('report').innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}
function setMode(next) { mode = next; $('daily').classList.toggle('active', mode === 'daily'); $('monthly').classList.toggle('active', mode === 'monthly'); $('period').type = mode === 'daily' ? 'date' : 'month'; $('period').value = mode === 'daily' ? localDate() : localDate().slice(0, 7); $('period-label').textContent = mode === 'daily' ? 'Pilih tanggal' : 'Pilih bulan'; loadReport(); }
$('logout').onclick = () => signOut('Anda telah keluar.');
$('daily').onclick = () => setMode('daily'); $('monthly').onclick = () => setMode('monthly'); $('period').onchange = () => { if ($('period').value) loadReport(); };
$('period').value = localDate();
fetch('/web/config').then(r => r.json()).then(config => {
  if (!config.googleClientId) throw new Error('Login belum dikonfigurasi. Hubungi pengelola layanan.');
  const start = () => { if (!window.google?.accounts?.id) { $('login-message').textContent = 'Login Google tidak dapat dimuat. Periksa koneksi dan muat ulang halaman.'; return; } google.accounts.id.initialize({ client_id: config.googleClientId, callback: (response) => login(response.credential) }); google.accounts.id.renderButton($('google-button'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 280, locale: 'id' }); $('login-message').textContent = ''; };
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
}).catch(error => { $('login-message').textContent = error.message; });

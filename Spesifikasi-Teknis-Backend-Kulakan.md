# Spesifikasi Teknis Backend Kulakan

| Atribut | Nilai |
| --- | --- |
| Versi dokumen | 1.1 |
| Tanggal | 28 November 2026 |
| Produk | Kulakan — kasir, persediaan, dan catatan utang pelanggan warung |
| Dasar produk | PRD Kulakan versi 1.0, 20 November 2026, pemilik produk Sylva Aulia |
| Backend bisnis | Bun + Express + TypeScript; executable standalone untuk production |
| Driver SQLite | bun:sqlite bawaan Bun; tanpa addon SQLite npm |
| Container production | Multi-stage build, executable tunggal, distroless nonroot; batas ukuran pada bagian 14.9 |
| Penyimpanan bisnis | SQLite pada server backend |
| Autentikasi | Service Google Authentication terpisah, mengikuti dokumen yang diberikan |
| Client | Aplikasi mobile; kontrak dapat digunakan Flutter |
| Status | Rancangan implementasi; perbedaan sumber dan dependensi auth dinyatakan eksplisit |

## 1. Sumber dan cara membaca dokumen

1. [PRD Kulakan](https://docs.google.com/document/d/1cgtSN107Mzw81-VJGAVh9Op_0xrzj963/edit#heading=h.6b9m5mmf6sdt).
2. [PRD service autentikasi terpisah](https://drive.google.com/file/d/1ecXw0FljkzQtHoAztASeBGopOT20OTMS/view): Google Authentication Backend untuk Flutter, versi 1.0, 14 November 2026.
3. Tujuh belas PDF mockup yang dilampirkan, dipetakan pada bagian 4. PDF merupakan acuan layar yang dibaca; dokumen ini tidak mengklaim telah memeriksa file Figma yang dapat diedit.

**Urutan keputusan:** instruksi menggunakan service auth terpisah mengubah rancangan auth tertanam pada PRD Kulakan. Instruksi terbaru menetapkan Bun menggantikan runtime Node.js untuk backend bisnis, wajib dapat dibangun menjadi executable native platform dan dikemas dalam container ringan. Express dan TypeScript tetap digunakan. Runtime service auth eksternal tidak diubah melalui spesifikasi bisnis ini. Kebutuhan bisnis mengikuti PRD, detail interaksi mengikuti mockup, dan keputusan teknis tambahan dijelaskan sebagai keputusan rancangan dalam dokumen ini. Endpoint atau fitur auth yang belum tercantum dalam dokumen service auth tidak dianggap sudah tersedia.

### 1.1 Perbedaan sumber dan penyelesaiannya

| Topik | Temuan sumber | Keputusan spesifikasi |
| --- | --- | --- |
| Runtime dan distribusi | PRD awal menyebut Node.js/Express | Bun/Express/TypeScript sesuai instruksi terbaru; production menjalankan executable hasil bun build --compile; container tanpa Node.js terpisah atau node_modules |
| Penyimpanan identitas | PRD Kulakan menempatkan users, sessions, refresh_tokens di database aplikasi | Semua kredensial dan sesi dimiliki service auth. Kulakan hanya menyimpan penghubung identitas terverifikasi dan data bisnis |
| Email/password | PRD Kulakan P0 dan mockup menampilkan login, registrasi, lupa/ubah password; dokumen auth secara eksplisit mengecualikan email/password | Harus diperluas di service auth untuk memenuhi seluruh P0 PRD. Jalur Google dapat dikembangkan lebih dahulu; rilis hanya Google adalah pengurangan lingkup yang memerlukan keputusan produk, bukan kesetaraan dengan seluruh P0 |
| Verifikasi request bisnis | Dokumen auth memeriksa sesi dalam databasenya sendiri | Kulakan memanggil GET /api/v1/auth/me pada setiap request terlindungi agar pencabutan sesi berlaku pada request berikutnya |
| Identitas pengguna baru | is_new_user dari auth hanya berarti pengguna baru di service auth | Onboarding Kulakan ditentukan oleh keberadaan toko lokal; pengguna auth lama masih dapat belum mempunyai toko |
| Status jatuh tempo | Layar detail menulis Belum lunas walau tanggal jatuh tempo hari ini | Backend mengikuti PRD: sisa > 0 dan jatuh_tempo <= tanggal lokal hari ini menghasilkan jatuh_tempo |
| Restore | Mockup menyebut mengganti data pada perangkat ini | Data otoritatif ada di server. Restore mengganti data bisnis toko tersebut di server dan memengaruhi semua perangkat pemilik |
| Harga dan jumlah | Uang INTEGER rupiah, kuantitas REAL pada PRD | Tetap dipenuhi; operasi kuantitas dikonversi ke kelipatan 0,001 dan perhitungan uang memakai integer, bukan perkalian floating point langsung |
| Detail pelanggan | Mockup mempunyai Ubah pelanggan; daftar API PRD belum memuat update | Ditambahkan PUT /customers/:id |
| Utang manual | Mockup meminta tanggal belanja; body PRD belum memuatnya | Ditambahkan tanggal_belanja sebagai tanggal bisnis; created_at tetap waktu pencatatan server |

## 2. Lingkup dan batas sistem

### 2.1 Lingkup backend bisnis

- Penghubung identitas auth, onboarding, profil pemilik dan toko.
- Produk kemasan/curah, barcode, favorit, nonaktifkan, stok menipis.
- Stok awal, stok masuk/keluar manual, dan riwayat otomatis penjualan.
- Transaksi tunai, utang penuh, dan pembayaran awal dengan sisa utang.
- Struk, riwayat transaksi, pencarian serta pagination.
- Pelanggan, utang manual, cicilan per tagihan, saldo dan status turunan.
- Beranda, laporan harian/bulanan, grafik enam hari, rekap piutang.
- Cadangan/pemulihan per toko P1, backup operasional, audit dan health check.

### 2.2 Di luar MVP

Multi-cabang, beberapa pengguna/role per toko, QRIS/payment gateway, printer thermal otomatis, WhatsApp otomatis, sinkronisasi offline, refund/void transaksi, diskon/pajak, pembukuan biaya toko, Redis, dan banyak replica backend. Keranjang sebelum checkout berada di client dan tidak mereservasi stok.

Cetak/bagikan struk dan buka WhatsApp dilakukan client dari data API. Scan kamera dan decode barcode dilakukan client; backend mencari string barcode. Nonaktifkan produk menggantikan penghapusan fisik.

## 3. Arsitektur dan kepemilikan data

```mermaid
flowchart TD
    M["Aplikasi mobile"] -->|"Login, refresh, logout"| A["Auth service"]
    A --> AD["auth.sqlite"]
    M -->|"Bearer access token"| K["Kulakan API"]
    K -->|"GET auth/me tiap request"| A
    K --> D["kulakan.sqlite"]
    K --> B["Cadangan per toko"]
```

| Komponen | Tanggung jawab | Data yang tidak dimiliki |
| --- | --- | --- |
| Auth service | Verifikasi Google, pengguna identitas, JWT, refresh rotation, logout, status akun/sesi; perluasan email/password | Produk, transaksi, pelanggan, stok, utang |
| Kulakan API | Otorisasi toko, semua aturan bisnis, laporan, backup/restore bisnis | Password, Google sub, secret JWT, refresh token, tabel sesi auth |
| Mobile | Google Sign-In, secure storage, single-flight refresh, keranjang, scan, tampilan, cetak/bagikan | Kewenangan menentukan harga final, pemilik toko, total dan sisa utang |

MVP menjalankan satu proses Kulakan dan satu proses auth dengan database serta volume terpisah. Satu proses berarti tidak memakai cluster atau PM2 multi-worker untuk masing-masing layanan. Tidak ada query langsung dari Kulakan ke auth.sqlite, foreign key lintas database, ataupun pembagian JWT_SECRET ke service bisnis.

### 3.1 Alur bootstrap dan request

1. Mobile login langsung ke AUTH_BASE_URL/api/v1/auth/google dan menerima access/refresh token.
2. Mobile memanggil GET KULAKAN_BASE_URL/api/v1/me dengan access token aplikasi.
3. Kulakan memanggil GET AUTH_BASE_URL/api/v1/auth/me menggunakan Bearer token yang sama. Service auth menjalankan verifikasi JWT dan pemeriksaan pengguna/sesi sesuai dokumennya.
4. Dari response terverifikasi data.user.id, Kulakan memastikan satu app_users berdasarkan pasangan auth_issuer dan auth_user_id. auth_issuer merupakan konfigurasi server, tidak berasal dari request.
5. Jika belum ada toko, GET /me mengembalikan needs_onboarding=true dan store=null. Client membuka Lengkapi informasi.
6. PUT /stores/me membuat toko atau memperbarui data toko. UNIQUE(user_id) menjamin satu pengguna satu toko, termasuk dua request onboarding bersamaan.
7. Semua operasi bisnis memperoleh store_id dari app_users dan stores; input store_id/user_id/owner_id pada payload ditolak.

```mermaid
sequenceDiagram
    participant M as Mobile
    participant K as Kulakan API
    participant A as Auth service
    participant D as SQLite bisnis
    M->>K: POST transactions + Bearer
    K->>A: GET auth/me + Bearer
    alt Identitas dan sesi valid
        A-->>K: 200 data.user.id
        K->>D: Resolve toko dan BEGIN IMMEDIATE
        K->>D: Transaksi, item, stok, utang, idempotensi
        D-->>K: COMMIT
        K-->>M: 201 data struk
    else Sesi tidak valid atau auth gagal
        A-->>K: 401, 403, atau kegagalan
        K-->>M: Error; tanpa mutasi bisnis
    end
```

Tidak ada panggilan jaringan, generate PDF, atau pengiriman pesan di dalam transaksi SQLite. Logout yang berbarengan dengan request yang sudah lolos pemeriksaan tidak membatalkan transaksi berjalan; jaminannya berlaku untuk request baru setelah pencabutan sesi.

### 3.2 Kontrak adapter auth yang sudah tersedia

| Endpoint pada auth service | Request | Response berhasil |
| --- | --- | --- |
| POST /api/v1/auth/google | {id_token, device_name?} | 200 data.user, data.tokens, data.is_new_user |
| POST /api/v1/auth/refresh | {refresh_token} | 200 data.tokens |
| GET /api/v1/auth/me | Bearer access token | 200 data.user |
| POST /api/v1/auth/logout | {refresh_token} | 204, body kosong |

Struktur data.user: id, email nullable, email_verified boolean, name nullable, picture_url nullable, created_at ISO UTC. Kulakan hanya mempercayai id setelah response auth valid; nama/email bukan kunci penghubung akun.

Token mengikuti service auth: access JWT HS256 900 detik, klaim sub/sid/jti/iat/exp/iss/aud; refresh opaque dengan rotasi dan batas absolut sesi 30 hari. Penentuan issuer/audience serta pemeriksaan semua klaim menjadi tanggung jawab auth. Konfigurasi JWT_AUDIENCE instance auth harus mencakup API aplikasi Kulakan. Kontrak /auth/me yang tersedia dipakai sebagai pemeriksaan online; ini bukan klaim bahwa endpoint OAuth introspection RFC 7662 sudah tersedia.

Adapter memiliki timeout total awal 2.000 ms, tanpa retry otomatis dan tanpa cache hasil autentikasi. Jangan follow redirect ke host lain dengan header Authorization. Gunakan URL auth tetap dari konfigurasi, HTTPS atau transport privat yang terkontrol. Jangan menerima header identitas dari client seperti X-User-Id.

| Hasil auth upstream | Hasil Kulakan | Efek client |
| --- | --- | --- |
| 200 dengan schema data.user.id valid | Lanjutkan resolve toko | — |
| 401 ACCESS_TOKEN_EXPIRED | 401 ACCESS_TOKEN_EXPIRED | Refresh sekali melalui auth lalu ulangi request dengan idempotency key sama |
| 401 lainnya | 401 UNAUTHENTICATED | Login ulang |
| 403 ACCOUNT_DISABLED | 403 ACCOUNT_DISABLED | Hentikan akses |
| 429 | 503 AUTH_SERVICE_UNAVAILABLE, Retry-After jika valid | Coba lagi; jangan hapus sesi |
| Timeout, DNS, TLS, 5xx, body/schema tidak valid | 503 AUTH_SERVICE_UNAVAILABLE | Coba lagi; jangan hapus sesi |

Kulakan menghasilkan request_id sendiri dan meneruskannya sebagai X-Request-ID untuk korelasi bila auth mendukungnya. Jangan menyalin body error upstream secara buta. Target auth rate limit 20/menit pada dokumen sumber berlaku gabungan login/refresh/logout, bukan GET /auth/me. GET /auth/me dari Kulakan harus diizinkan dengan kapasitas yang sesuai.

### 3.3 Perluasan auth untuk kesesuaian PRD Kulakan

Berikut **kontrak usulan baru**, bukan fitur terverifikasi pada service auth saat ini. Implementasinya berada di repositori/database auth, bukan Kulakan:

| Prioritas | Endpoint usulan auth | Payload / hasil |
| --- | --- | --- |
| P0 | POST /api/v1/auth/register | {nama_lengkap, no_hp, email?, username?, password}; minimal email atau username; 201 user dan tokens dengan envelope auth |
| P0 | POST /api/v1/auth/login | {identifier, password, device_name?}; 200 user/tokens; kredensial salah 401 generik |
| P1 | POST /api/v1/auth/password/forgot | {email}; selalu 202 generik; token reset dikirim lewat saluran pemulihan terverifikasi |
| P1 | POST /api/v1/auth/password/reset | {reset_token, new_password}; 204; token sekali pakai dan sesi lama dicabut |
| P1 | PUT /api/v1/auth/password | Bearer + {current_password, new_password}; 204; kebijakan sesi ditentukan dan didokumentasikan oleh auth |

Auth perlu migrasi google_sub menjadi nullable untuk akun lokal, menambah identifier dan hash password; identifier dinormalisasi dan diberi unique constraint yang sesuai. Jangan auto-link akun Google dan lokal hanya karena email sama. Sediakan linking dengan bukti kepemilikan kedua akun pada fase tersendiri atau tolak konflik secara jelas. Password usulan minimal 12 karakter, maksimal 128; hashing argon2id atau kebijakan hash service auth yang disetujui. Token reset acak, hanya hash tersimpan, TTL usulan 15 menit. Penyedia email reset belum diberikan dan menjadi dependensi P1.

Tombol ubah password untuk akun Google murni disembunyikan/ditandai tidak tersedia hingga auth mendukung set password dengan verifikasi tambahan. Jangan meminta password Google. Identitas toko (nama pemilik/HP) disimpan di Kulakan; perubahan nama toko tidak mengubah profil provider Google.

## 4. Pemetaan semua layar mockup

| PDF mockup | Kebutuhan API | Detail penting |
| --- | --- | --- |
| Akun · 01 Logo Kulakan.pdf | Tidak perlu API | Splash dan tombol Mulai di client |
| Akun · 02 Login Kulakan.pdf | Endpoint auth pada bagian 3 | Google tersedia pada kontrak sumber; email, register, reset membutuhkan perluasan |
| Akun · 03 Lengkapi informasi.pdf | GET /me; PUT /stores/me | Nama pemilik, HP, nama toko, alamat |
| Ringkasan · Beranda.pdf | GET /dashboard | Penjualan/laba hari ini, jumlah transaksi, tunai, utang baru, menipis, pengingat, transaksi terakhir |
| Penjualan · Kasir.pdf | GET /products; GET /products/barcode/:code | Semua/favorit/curah, stok, kuantitas desimal, keranjang lokal |
| Penjualan · Scan barcode.pdf | GET /products/barcode/:code | Kode string; scan/kamera/senter di client; fallback ketik |
| Penjualan · Pembayaran.pdf | POST /transactions | Tunai atau utang, uang diterima, kembalian, pelanggan dan jatuh tempo |
| Penjualan · Struk transaksi.pdf | GET /transactions/:id | Snapshot toko/item, status pembayaran terkini, uang/kembalian, bagikan/cetak di client |
| Penjualan · Riwayat transaksi.pdf | GET /transactions | Pencarian nomor/pelanggan, periode, metode, total seluruh hasil filter, muat lainnya |
| Persediaan · Stok produk.pdf | GET /products | Total produk aktif, stok/unit, menipis <= batas minimum |
| Persediaan · Detail dan edit produk.pdf | POST/GET/PUT /products; PATCH /products/:id/status | Jenis barang, harga jual/modal, unit, batas, barcode, favorit; stok existing tidak diedit langsung |
| Persediaan · Stok masuk dan keluar.pdf | POST/GET /stock-movements | Sumber/alasan, tanggal, catatan, preview client, saldo final server |
| Utang · Daftar pelanggan.pdf | GET /customers; POST /customers; GET /debts | Filter status pelanggan, saldo, pelanggan berutang, jatuh tempo hari ini |
| Utang · Detail pelanggan.pdf | GET/PUT /customers/:id; GET /debts?customer_id= | Utang aktif, histori cicilan/pelunasan, nomor HP untuk WhatsApp |
| Utang · Catat utang atau cicilan.pdf | POST /debts; POST /debts/:id/payments | Cicilan dipilih untuk satu tagihan; tanggal belanja/bayar; preview sisa dan status |
| Laporan · Penjualan dan laba.pdf | GET /reports/daily, monthly, sales-trend | Harga modal snapshot, grafik 6 hari, rekap piutang; cicilan bukan penjualan |
| Pengaturan · Toko dan akun.pdf | GET/PUT /stores/me; GET/POST /backup; POST /restore; auth logout/password | Cadangan terakhir, unduh salinan, pemulihan setelah konfirmasi; label data server |

Data nominal/nama/tanggal pada mockup adalah ilustrasi layar. Nama toko Warung Berkah dan Warung Adzqia yang berbeda tidak menjadi seed wajib atau ketentuan bisnis.

## 5. Konvensi kontrak API

### 5.1 Transport dan response

- Base bisnis: KULAKAN_BASE_URL/api/v1. Base auth terpisah: AUTH_BASE_URL/api/v1.
- JSON UTF-8, snake_case, field tidak dikenal ditolak. Body bisnis maksimal 256 KiB; endpoint tanpa body tidak memerlukan Content-Type.
- Authorization: Bearer <app_access_token>. Google ID token tidak dikirim ke API bisnis.
- UUID v4 untuk ID; contoh identifier dalam dokumen bersifat ilustratif.
- Timestamp API ISO 8601 UTC; database Unix epoch detik. Tanggal bisnis YYYY-MM-DD, bulan YYYY-MM; zona toko tetap Asia/Jakarta untuk MVP.
- Uang JSON integer rupiah. Boolean JSON true/false, bukan string. Nullable ditulis null.
- Semua endpoint bisnis JSON memakai Cache-Control: no-store. Download backup memakai attachment dan no-store.
- Sukses baca/update 200; create 201; 204 hanya bila memang tanpa body. POST /transactions mengembalikan struk setelah commit.

Response tunggal:

```json
{
  "data": {"id": "09cda920-2cbe-4c4a-9d82-df77df698f31"},
  "request_id": "70fc28c4-19d2-4671-af1f-5c7d3c31df3b"
}
```

Response daftar:

```json
{
  "data": [],
  "meta": {"page": 1, "limit": 20, "total": 0, "total_pages": 0},
  "summary": {},
  "request_id": "70fc28c4-19d2-4671-af1f-5c7d3c31df3b"
}
```

page >= 1, limit default 20/maksimum 100. Urutan deterministik created_at DESC, id DESC kecuali disebut lain. Semua summary dihitung atas seluruh hasil filter, bukan hanya halaman aktif. Summary dan daftar dibaca dalam satu read transaction untuk snapshot konsisten. Filter/sort memakai allowlist. q maksimal 100 karakter; parameter SQL dibinding dan karakter wildcard pencarian diperlakukan sebagai literal.

### 5.2 Idempotensi dan konkurensi

Header Idempotency-Key wajib pada POST /products, /customers, /stock-movements, /transactions, /debts, /debts/:id/payments, /backup, dan commit /restore. Gunakan UUID baru per niat operasi, simpan di client sebelum request dikirim.

- Kunci unik dalam store_id + route_key + key; route_key mencakup resource ID pada endpoint cicilan.
- Hash payload JSON tervalidasi yang sudah dinormalisasi, path dan metode. Header token/request_id tidak masuk hash.
- Kunci sama/body sama: kembalikan resource/status HTTP yang sudah dibuat; jangan membuat stok/utang/cicilan lagi. Header Idempotency-Replayed: true; request_id response adalah request saat ini.
- Kunci sama/body berbeda: 409 IDEMPOTENCY_CONFLICT.
- Commit resource dan idempotency record dilakukan pada transaksi SQLite yang sama. Simpan respons bisnis tanpa token dan request_id. Timeout sesudah commit tetap dapat dipulihkan dengan key sama.
- Catatan mutasi bisnis disimpan sepanjang data toko masih ada, tidak dihapus setelah waktu pendek lalu diam-diam membolehkan double checkout. Metadata backup mengikuti retensi backup; kunci yang sudah kedaluwarsa tetap menjadi tombstone 409 IDEMPOTENCY_KEY_RETIRED.
- Kegagalan sebelum commit tidak menyimpan hasil sukses; key dapat dipakai ulang setelah request diperbaiki hanya bila belum ada record. Client lebih aman membuat key baru ketika isi operasi berubah.
- Semua penulisan memakai BEGIN IMMEDIATE. SQLITE_BUSY melewati timeout menjadi 503 SERVICE_UNAVAILABLE. Jangan retry mutasi tanpa key yang sama.

PUT /stores/me pada pembuatan awal dilindungi unique user_id; update produk/pelanggan/toko memakai version integer. Create version=1, update wajib membawa version terakhir, lalu UPDATE ... WHERE version=:version; konflik 409 VERSION_CONFLICT. Stok berubah melalui service stok tanpa mengubah version metadata produk. Checkout selalu memeriksa stok dan harga terbaru.

## 6. Model data dan skema SQLite

### 6.1 Aturan penyimpanan

Semua tabel bisnis memiliki store_id kecuali app_users dan stores. Kolom store_id pada child mempermudah filter dan composite foreign key mencegah relasi silang toko. ID, waktu, nilai version dan revision diisi server. Tidak ada tabel sesi/kredensial dalam kulakan.sqlite.

Kuantitas REAL dinormalisasi tepat ke tiga tempat desimal. Gunakan integer milli-unit selama kalkulasi. Kemasan hanya kelipatan 1 unit, curah kelipatan 0,001; jumlah/stok/batas 0 sampai 1.000.000 unit, jumlah mutasi harus > 0. Uang per unit 0 sampai Rp1.000.000.000, nilai agregat yang disimpan maksimal Rp1.000.000.000.000. Tolak nilai non-finite, presisi berlebih, atau overflow; jangan clamp diam-diam.

SQL berikut adalah skema awal implementasi. Validasi lintas baris, rentang, immutable field, serta perhitungan bisnis tetap diterapkan pada service dalam satu transaksi. Migrasi disimpan bernomor dan dicatat di schema_migrations.

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = FULL;

CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE app_users (
  id TEXT PRIMARY KEY,
  auth_issuer TEXT NOT NULL,
  auth_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(auth_issuer, auth_user_id)
);

CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES app_users(id),
  nama_pemilik TEXT NOT NULL,
  no_hp TEXT NOT NULL,
  nama_toko TEXT NOT NULL,
  alamat TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  data_revision INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  nama_produk TEXT NOT NULL,
  jenis_barang TEXT NOT NULL CHECK(jenis_barang IN ('kemasan','curah')),
  satuan TEXT NOT NULL,
  harga_jual INTEGER NOT NULL CHECK(harga_jual BETWEEN 0 AND 1000000000),
  harga_modal INTEGER NOT NULL CHECK(harga_modal BETWEEN 0 AND 1000000000),
  stok REAL NOT NULL DEFAULT 0 CHECK(stok BETWEEN 0 AND 1000000),
  batas_stok_menipis REAL NOT NULL DEFAULT 0
    CHECK(batas_stok_menipis BETWEEN 0 AND 1000000),
  barcode TEXT,
  is_favorit INTEGER NOT NULL DEFAULT 0 CHECK(is_favorit IN (0,1)),
  is_aktif INTEGER NOT NULL DEFAULT 1 CHECK(is_aktif IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(store_id, id)
);
CREATE UNIQUE INDEX ux_products_barcode
  ON products(store_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX ix_products_store_name ON products(store_id, nama_produk);
CREATE INDEX ix_products_store_active ON products(store_id, is_aktif);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  nama TEXT NOT NULL,
  no_hp TEXT,
  alamat TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(store_id, id)
);
CREATE INDEX ix_customers_store_name ON customers(store_id, nama);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  customer_id TEXT,
  no_transaksi TEXT NOT NULL UNIQUE,
  total INTEGER NOT NULL CHECK(total BETWEEN 0 AND 1000000000000),
  modal_total INTEGER NOT NULL CHECK(modal_total BETWEEN 0 AND 1000000000000),
  metode_bayar TEXT NOT NULL CHECK(metode_bayar IN ('tunai','utang')),
  uang_diterima INTEGER NOT NULL CHECK(uang_diterima BETWEEN 0 AND 1000000000000),
  pembayaran_awal INTEGER NOT NULL CHECK(pembayaran_awal BETWEEN 0 AND total),
  kembalian INTEGER NOT NULL CHECK(kembalian >= 0),
  utang_awal INTEGER NOT NULL CHECK(utang_awal = total - pembayaran_awal),
  toko_snapshot TEXT NOT NULL,
  pelanggan_snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(store_id, id),
  FOREIGN KEY(store_id, customer_id) REFERENCES customers(store_id, id)
);
CREATE INDEX ix_transactions_store_time ON transactions(store_id, created_at);
CREATE INDEX ix_transactions_store_customer ON transactions(store_id, customer_id);

CREATE TABLE transaction_item (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  nama_produk TEXT NOT NULL,
  jenis_barang TEXT NOT NULL,
  satuan TEXT NOT NULL,
  jumlah REAL NOT NULL CHECK(jumlah > 0 AND jumlah <= 1000000),
  harga_satuan INTEGER NOT NULL CHECK(harga_satuan >= 0),
  harga_modal INTEGER NOT NULL CHECK(harga_modal >= 0),
  subtotal INTEGER NOT NULL CHECK(subtotal BETWEEN 0 AND 1000000000000),
  modal_subtotal INTEGER NOT NULL CHECK(modal_subtotal BETWEEN 0 AND 1000000000000),
  UNIQUE(store_id, transaction_id, product_id),
  FOREIGN KEY(store_id, transaction_id) REFERENCES transactions(store_id, id),
  FOREIGN KEY(store_id, product_id) REFERENCES products(store_id, id)
);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  transaction_id TEXT,
  tipe TEXT NOT NULL CHECK(tipe IN ('masuk','keluar')),
  sumber TEXT NOT NULL CHECK(sumber IN ('stok_awal','manual','penjualan')),
  jumlah REAL NOT NULL CHECK(jumlah > 0 AND jumlah <= 1000000),
  stok_sebelum REAL NOT NULL CHECK(stok_sebelum >= 0),
  stok_sesudah REAL NOT NULL CHECK(stok_sesudah BETWEEN 0 AND 1000000),
  tanggal TEXT NOT NULL,
  alasan_sumber TEXT NOT NULL,
  catatan TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(store_id, product_id) REFERENCES products(store_id, id),
  FOREIGN KEY(store_id, transaction_id) REFERENCES transactions(store_id, id),
  CHECK((sumber = 'penjualan' AND transaction_id IS NOT NULL AND tipe = 'keluar')
    OR (sumber <> 'penjualan' AND transaction_id IS NULL))
);
CREATE INDEX ix_stock_product_date ON stock_movements(store_id, product_id, tanggal);
CREATE UNIQUE INDEX ux_stock_sale
  ON stock_movements(store_id, transaction_id, product_id)
  WHERE transaction_id IS NOT NULL;

CREATE TABLE debts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  transaction_id TEXT,
  no_utang TEXT NOT NULL UNIQUE,
  nominal INTEGER NOT NULL CHECK(nominal > 0 AND nominal <= 1000000000000),
  sisa INTEGER NOT NULL CHECK(sisa >= 0 AND sisa <= nominal),
  tanggal_belanja TEXT NOT NULL,
  jatuh_tempo TEXT NOT NULL,
  catatan TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(store_id, id),
  UNIQUE(store_id, transaction_id),
  FOREIGN KEY(store_id, customer_id) REFERENCES customers(store_id, id),
  FOREIGN KEY(store_id, transaction_id) REFERENCES transactions(store_id, id)
);
CREATE INDEX ix_debts_customer ON debts(store_id, customer_id);
CREATE INDEX ix_debts_due ON debts(store_id, jatuh_tempo, sisa);

CREATE TABLE debt_payments (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  debt_id TEXT NOT NULL,
  nominal INTEGER NOT NULL CHECK(nominal > 0 AND nominal <= 1000000000000),
  tanggal_bayar TEXT NOT NULL,
  metode TEXT NOT NULL CHECK(metode = 'tunai'),
  sumber TEXT NOT NULL CHECK(sumber IN ('awal_kasir','cicilan')),
  catatan TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(store_id, debt_id) REFERENCES debts(store_id, id)
);
CREATE INDEX ix_payments_debt_date ON debt_payments(store_id, debt_id, tanggal_bayar);
CREATE UNIQUE INDEX ux_debt_initial_payment ON debt_payments(store_id, debt_id)
  WHERE sumber = 'awal_kasir';

CREATE TABLE document_counters (
  store_id TEXT NOT NULL REFERENCES stores(id),
  jenis TEXT NOT NULL CHECK(jenis IN ('TRX','UTG')),
  tanggal TEXT NOT NULL,
  last_value INTEGER NOT NULL CHECK(last_value > 0),
  PRIMARY KEY(store_id, jenis, tanggal)
);

CREATE TABLE idempotency_records (
  store_id TEXT NOT NULL REFERENCES stores(id),
  route_key TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  http_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(store_id, route_key, key)
);

CREATE TABLE backups (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  status TEXT NOT NULL CHECK(status IN ('pending','ready','failed','expired')),
  format_version INTEGER NOT NULL,
  data_revision INTEGER NOT NULL,
  size_bytes INTEGER,
  sha256 TEXT,
  file_key TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  UNIQUE(store_id, id)
);

CREATE TABLE restore_requests (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  backup_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expected_revision INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(store_id, backup_id) REFERENCES backups(store_id, id)
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  store_id TEXT REFERENCES stores(id),
  actor_user_id TEXT NOT NULL REFERENCES app_users(id),
  action TEXT NOT NULL,
  resource_id TEXT,
  request_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

metadata_json hanya berisi konteks teknis yang diperlukan, bukan token/password atau salinan lengkap data pelanggan. Snapshot toko/pelanggan menggunakan JSON tervalidasi. Akses SQL selain migrasi hanya melalui repository dan parameter binding.

### 6.2 Invariant yang wajib dipertahankan

| Data | Invariant |
| --- | --- |
| Stok | stok = jumlah masuk - jumlah keluar dalam milli-unit; tidak negatif; setiap perubahan mempunyai movement |
| Transaksi | total = SUM(item.subtotal), modal_total = SUM(item.modal_subtotal); harga/item/toko snapshot tidak berubah |
| Pembayaran awal | pembayaran_awal = MIN(uang_diterima, total); kembalian = MAX(uang_diterima-total, 0) untuk tunai |
| Utang kasir | debts.nominal = transactions.total; pembayaran awal > 0 dicatat sekali sebagai debt_payments.sumber=awal_kasir |
| Sisa utang | debts.sisa = nominal - SUM(debt_payments.nominal); cache saldo diperbarui atomik |
| Status utang | Derivasi sisa dan tanggal lokal; tidak ada kolom status utang yang diedit client |
| Status transaksi | lunas bila utang_awal=0 atau debts.sisa=0; selain itu belum_lunas; dihitung saat baca |
| Kepemilikan | Semua child mengacu parent pada store_id yang sama |
| Revisi toko | data_revision naik satu kali pada setiap commit mutasi bisnis termasuk restore; backup metadata saja tidak menaikkannya |

Kolom status transaksi pada rancangan awal PRD diganti nilai turunan agar pelunasan cicilan tidak meninggalkan status transaksi lama. Tidak ada endpoint edit/hapus transaksi, movement, debt atau payment pada MVP.

### 6.3 Presisi kuantitas dan uang

Parse input desimal sebagai teks desimal tervalidasi atau dengan library decimal; jangan menggunakan pembulatan floating point untuk mengesahkan presisi yang tidak valid. Setelah tervalidasi, quantity_milli merupakan integer.

```text
quantity_milli = jumlah × 1000           // konversi desimal eksak
subtotal = floor((harga_satuan × quantity_milli + 500) / 1000)
modal_subtotal = floor((harga_modal × quantity_milli + 500) / 1000)
total = sum(subtotal setiap baris)
laba = total - sum(modal_subtotal setiap baris)
```

Perkalian dilakukan dengan BigInt atau decimal library; hasil akhir dibatasi ke rentang kontrak lalu diserialisasi menjadi JSON integer. Ini pembulatan half-up per baris ke rupiah, berlaku juga modal. Contoh 0,125 kg × Rp14.000 = Rp1.750; Rp3.333 × 0,5 = Rp1.667. Agregasi laporan menggunakan hasil baris yang tersimpan agar konsisten dengan struk. Laba boleh negatif jika harga jual di bawah harga modal.

SQL update stok menggunakan milli-unit dan guarded update, misalnya:

```sql
UPDATE products
SET stok = (CAST(ROUND(stok * 1000) AS INTEGER) - :qty_milli) / 1000.0,
    updated_at = :now
WHERE id = :id AND store_id = :store_id AND is_aktif = 1
  AND CAST(ROUND(stok * 1000) AS INTEGER) >= :qty_milli;
```

Pastikan affected rows=1. Jangan memakai perbandingan epsilon yang mengizinkan stok negatif. Perubahan jenis_barang atau satuan setelah ada movement ditolak 409 PRODUCT_UNIT_LOCKED; harga/nama/favorit/barcode tetap dapat diubah.

## 7. Kontrak identitas aplikasi dan toko

### 7.1 GET /me

Terlindungi auth tetapi boleh dipanggil sebelum toko ada. Contoh response data:

```json
{
  "user": {
    "id": "0a749670-25b3-4447-a5ea-203d0aa02303",
    "auth_user_id": "1057039c-c1d1-438c-8623-fc2247fbfb39",
    "email": "pemilik@example.com",
    "name": "Mariana"
  },
  "store": null,
  "needs_onboarding": true
}
```

Nama/email diambil dari response auth terkini dan tidak dipakai untuk otorisasi. Jangan expose auth secret/sid/google_sub. GET /me boleh memastikan app_users ada dengan upsert aman; tidak otomatis membuat toko kosong.

### 7.2 GET /stores/me dan PUT /stores/me

GET mengembalikan toko, version dan data_revision. Jika belum ada toko, 404 STORE_NOT_FOUND. Endpoint bisnis lain menolak 409 STORE_SETUP_REQUIRED sampai onboarding selesai.

Payload onboarding:

```json
{
  "nama_pemilik": "Mariana",
  "no_hp": "085710386548",
  "nama_toko": "Warung Adzqia",
  "alamat": "Kp. Lengis Warung Menteng"
}
```

PUT pertama mengembalikan 201; update berikutnya wajib menyertakan version dan mengembalikan 200. Dua request create bersamaan: hanya satu toko dibuat; yang kalah 409 VERSION_CONFLICT dan client membaca toko yang sudah ada. Nama pemilik/toko 1–100 karakter, alamat 1–500, nomor HP dinormalisasi ke E.164 Indonesia (+62) dengan validasi nomor 8–15 digit. Format tampilan nomor ditangani client. Zona Asia/Jakarta tetap dan tidak menerima override client pada MVP.

Nama/HP/alamat merupakan identitas usaha untuk struk. Update toko tidak mengubah snapshot struk transaksi sebelumnya.

## 8. Produk, barcode, dan stok

### 8.1 Endpoint produk

| Method | Path / query | Hasil |
| --- | --- | --- |
| GET | /products?q=&filter=semua&is_aktif=true&page=1&limit=20 | Daftar, meta, summary total_produk/produk_menipis |
| POST | /products | 201 produk dan stok awal tercatat |
| GET | /products/barcode/:code | 200 satu produk aktif; tidak ditemukan 404 |
| GET | /products/:id | Detail termasuk status_stok dan lima movement terakhir |
| PUT | /products/:id | Ganti metadata produk secara penuh dengan version |
| PATCH | /products/:id/status | {is_aktif, version}; 200 produk |

filter menerima semua/favorit/curah/menipis; selain itu 400. is_aktif default true, pengelolaan bisa meminta false atau all. Produk nonaktif tidak dapat dijual/ditambah/dikurangi stok manual sebelum diaktifkan kembali. Tetap boleh dibaca untuk riwayat. Deklarasikan route barcode sebelum /:id.

Payload POST:

```json
{
  "nama_produk": "Beras medium",
  "jenis_barang": "curah",
  "harga_jual": 14000,
  "harga_modal": 11000,
  "satuan": "kg",
  "stok_awal": 20,
  "batas_stok_menipis": 5,
  "barcode": null,
  "is_favorit": true
}
```

Nama 1–150 karakter, satuan 1–20; trim whitespace tepi. Barcode nullable atau string 1–64 karakter ASCII alfanumerik dan tanda '-'/'_'/'.'; trim, string kosong menjadi null, nol di depan dipertahankan. Barcode tidak wajib untuk curah maupun produk tanpa label. Unique per toko termasuk produk nonaktif, sehingga kode tidak diam-diam merujuk dua produk bersejarah. Sama antar toko diperbolehkan.

Create menyimpan produk stok=0 lalu movement masuk sumber=stok_awal jika stok_awal>0 dan memperbarui saldo dalam satu transaksi. Stok awal nol tidak menghasilkan movement jumlah nol. PUT memakai field POST kecuali stok_awal, ditambah version; field stok/stok_awal pada update ditolak. is_favorit dan jenis_barang adalah field terpisah meski mockup menggabungkan label favorit/barang curah.

Response produk memuat id, seluruh metadata, stok, status_stok cukup/menipis, version, created_at, updated_at. status_stok=menipis bila stok<=batas_stok_menipis.

### 8.2 Pergerakan stok

POST /stock-movements, Idempotency-Key wajib:

```json
{
  "product_id": "348e0164-e399-4785-8a4d-535f052fa001",
  "tipe": "masuk",
  "jumlah": 10,
  "tanggal": "2026-11-28",
  "alasan_sumber": "Pembelian dari pemasok",
  "catatan": "Dari Toko Sumber Rezeki"
}
```

tanggal tidak boleh masa depan; sumber selalu manual, transaction_id selalu null dan tidak dapat dikirim client. Alasan 1–200 karakter, catatan nullable maksimal 1.000. Movement tanggal lampau memengaruhi saldo saat dicatat, bukan melakukan rekalkulasi histori stok pada tanggal lampau. created_at server merekam urutan pencatatan sebenarnya. Client mendapat 201 movement termasuk stok_sebelum/stok_sesudah dan produk terkini.

GET /stock-movements?product_id=&tipe=&from=&to=&page=&limit= mengembalikan sumber, tanggal, waktu pencatatan, alasan, nomor transaksi jika otomatis dan saldo sebelum/sesudah. Filter tanggal mengacu tanggal bisnis movement. Semua query dibatasi store_id. Stok masuk tidak otomatis mengubah harga_modal; pemilik mengubah metadata harga secara terpisah. MVP memakai harga modal terakhir yang disalin saat penjualan, bukan FIFO atau rata-rata bergerak.

## 9. Kasir, checkout, riwayat dan struk

### 9.1 POST /transactions

Idempotency-Key wajib. Satu transaksi maksimal 100 produk berbeda. Tolak product_id duplikat agar harga/pembulatan dan satu movement per produk jelas. Server mengambil harga dari database; client tidak mengirim subtotal, modal, kembalian atau status.

```json
{
  "customer_id": null,
  "metode_bayar": "tunai",
  "uang_diterima": 50000,
  "items": [
    {"product_id": "348e0164-e399-4785-8a4d-535f052fa001", "jumlah": 2},
    {"product_id": "db213235-b61b-4925-9001-be427e75990d", "jumlah": 1}
  ],
  "expected_total": 43000
}
```

expected_total adalah tambahan rancangan opsional untuk mendeteksi harga berubah saat keranjang terbuka. Bila ada dan berbeda dengan hasil server, 409 PRICE_CHANGED dengan total terkini; tidak ada mutasi. Client menampilkan harga baru, meminta pengguna menyelesaikan pembayaran lagi, lalu memakai key baru karena payload berubah.

| Mode | Validasi | Penyimpanan |
| --- | --- | --- |
| tunai | uang_diterima >= total; customer opsional; jatuh_tempo tidak dikirim | pembayaran_awal=total; kembalian=uang_diterima-total; utang_awal=0; tanpa debt |
| utang penuh | uang_diterima=0; customer dan jatuh_tempo wajib; total>0 | satu debt nominal=total, sisa=total; tanpa payment awal nol |
| utang sebagian | 0<uang_diterima<total; customer dan jatuh_tempo wajib | satu debt nominal=total; payment awal=uang_diterima; sisa=total-uang_diterima; kembalian=0 |

Metode utang dengan uang_diterima>=total ditolak 400; client memakai tunai. Tunai kurang dari total ditolak 400 sampai client secara eksplisit memilih utang. Transaksi total nol hanya boleh tunai; tidak membuat utang nol. jatuh_tempo utang kasir minimal tanggal hari ini di Asia/Jakarta. Tanggal checkout selalu waktu server, tidak dapat dibackdate.

### 9.2 Algoritma commit

1. Autentikasi online, resolve toko, validasi payload dan idempotency header.
2. BEGIN IMMEDIATE; cek idempotensi sebelum perubahan data.
3. Ambil pelanggan/semua produk dengan store_id yang sama. Produk hilang atau lintas toko 404; nonaktif 409 PRODUCT_INACTIVE.
4. Validasi kemasan/curah, stok setiap item, total/modal dengan rumus bagian 6. Jika expected_total berbeda, rollback.
5. Ambil counter toko/tanggal lokal dalam transaksi. Nomor disimpan sebagai TRX-<store_uuid>-<YYYYMMDD>-<nomor minimum 3 digit>; label UI boleh menyingkat tetapi nomor penuh unik lintas toko. Jangan memakai COUNT()+1.
6. Insert transaksi dan snapshot toko/pelanggan; insert transaction_item dengan nama, jenis, satuan, harga jual/modal snapshot.
7. Guarded update stok setiap produk; affected rows wajib satu. Insert satu movement keluar sumber penjualan per item dengan transaction_id.
8. Bila mode utang, buat nomor UTG dengan pola counter yang sama, insert debt dan initial payment bila >0. Set sisa secara konsisten. Pastikan debt customer sama dengan transaksi.
9. Tambah data_revision, audit event dan idempotency response dalam transaksi yang sama.
10. COMMIT, lalu 201. Error di langkah mana pun memicu rollback seluruh penjualan, counter, movement dan utang.

### 9.3 Contoh hasil checkout

Berikut isi data pada envelope response; ID ilustratif:

```json
{
  "id": "c11834b0-8561-4c5a-9459-65dc8f454cea",
  "no_transaksi": "TRX-9f93f5de-c892-4594-a586-4485e779a252-20261128-012",
  "created_at": "2026-11-28T02:41:00.000Z",
  "toko": {"nama_toko": "Warung Berkah", "alamat": "Jl. Melati No. 12", "no_hp": "+6281234567890"},
  "pelanggan": {"id": null, "nama": "Umum"},
  "metode_bayar": "tunai",
  "status": "lunas",
  "items": [
    {"product_id": "348e0164-e399-4785-8a4d-535f052fa001", "nama_produk": "Beras medium", "jumlah": 2, "satuan": "kg", "harga_satuan": 14000, "subtotal": 28000},
    {"product_id": "db213235-b61b-4925-9001-be427e75990d", "nama_produk": "Gula pasir", "jumlah": 1, "satuan": "kg", "harga_satuan": 15000, "subtotal": 15000}
  ],
  "total": 43000,
  "uang_diterima": 50000,
  "pembayaran_awal": 43000,
  "kembalian": 7000,
  "utang_awal": 0,
  "debt": null
}
```

### 9.4 Riwayat dan detail

GET /transactions?q=&from=2026-11-28&to=2026-11-28&metode=semua&page=1&limit=20.

- q mencari no_transaksi atau nama pelanggan snapshot; metode semua/tunai/utang mengacu metode saat checkout, bukan status lunas sekarang.
- from/to tanggal lokal inklusif, default hari ini; maksimum rentang 366 hari. Konversi menjadi interval UTC [awal hari from, awal hari setelah to).
- Ringkasan: jumlah_transaksi, penjualan, pembayaran_awal, utang_baru. Ringkasan mengikuti seluruh filter.
- Setiap baris: id, no_transaksi, created_at, pelanggan, jumlah_jenis_produk, total, metode_bayar, status saat ini.
- GET /transactions/:id mengembalikan detail struk seperti contoh, ditambah debt {id,no_utang,nominal,sisa,jatuh_tempo,status} jika ada.
- Struk mempertahankan nama toko, pelanggan dan harga saat penjualan. Status/sisa pembayaran adalah informasi terkini dan diberi label demikian bila dicetak ulang. Pembayaran awal dan kembalian tidak ditulis ulang saat debt dilunasi.

## 10. Pelanggan, piutang, dan cicilan

Dalam UI digunakan istilah utang pelanggan; dari sudut toko merupakan piutang. Tidak ada bunga, denda otomatis atau alokasi cicilan lintas tagihan pada MVP.

### 10.1 Pelanggan

| Method | Endpoint | Kontrak |
| --- | --- | --- |
| GET | /customers?q=&status=belum_lunas&page=&limit= | Nama/HP, saldo, tanggal jatuh tempo aktif terdekat, status, summary |
| POST | /customers | {nama,no_hp?,alamat?}; Idempotency-Key; 201 |
| GET | /customers/:id | Profil, agregat saldo, utang aktif, 10 payment terakhir, 10 utang lunas terakhir |
| PUT | /customers/:id | {nama,no_hp,alamat,version}; 200 |

Nama 1–100, HP nullable dan dinormalisasi seperti toko, alamat nullable maksimal 500. HP tidak unique karena boleh nomor keluarga bersama. GET /customers tanpa status mencakup semua pelanggan termasuk tanpa utang, sehingga dapat dipakai pada pemilihan customer checkout.

Status filter pelanggan: belum_lunas = mempunyai minimal satu debt sisa>0 (termasuk jatuh tempo); jatuh_tempo = mempunyai debt sisa>0 jatuh_tempo<=hari ini; lunas = punya histori debt dan tidak ada debt tersisa. Pelanggan tanpa debt tidak masuk filter lunas. Summary memuat total_sisa_utang global toko, jumlah_pelanggan_berutang global, jumlah_pelanggan_jatuh_tempo_hari_ini global, dan jumlah_pelanggan_hasil_filter. Hitung jumlah pelanggan berbeda, bukan jumlah tagihan.

Detail pelanggan mengembalikan next_due_date, total_sisa_utang, jumlah_tagihan_aktif, overdue_balance dan jumlah_jatuh_tempo_hari_ini. Daftar lengkap diperoleh melalui GET /debts?customer_id=...; histori pembayaran lengkap melalui GET /debt-payments?customer_id=...&page=... (tambahan untuk pagination layar detail).

### 10.2 Daftar dan detail utang

GET /debts?customer_id=&status=belum_lunas&q=&page=&limit=. q mencari nomor debt atau nama/HP pelanggan. status:

| Nilai | Aturan |
| --- | --- |
| lunas | sisa=0 |
| jatuh_tempo | sisa>0 dan jatuh_tempo<=today |
| belum_lunas | sisa>0, mencakup jatuh tempo untuk tab belum lunas |
| semua | Seluruh tagihan |

Nilai status pada setiap resource adalah enum eksklusif lunas/jatuh_tempo/belum_lunas. Dengan demikian filter belum_lunas berarti himpunan utang terbuka, meski status resource bisa jatuh_tempo. Response juga mempunyai due_today boolean dan days_until_due integer untuk label Hari ini/7 hari lagi.

GET /debts/:id mengembalikan profil pelanggan ringkas, relasi transaksi nullable, nominal, paid_total, sisa, tanggal_belanja, jatuh_tempo, status, catatan, created_at dan 20 payment terbaru. GET /debt-payments?debt_id=&customer_id=&page=&limit= memberikan riwayat penuh; filter keduanya harus konsisten bila keduanya dikirim.

### 10.3 Utang manual

POST /debts, Idempotency-Key:

```json
{
  "customer_id": "b77a940b-1601-489e-8c6b-e3286c9b38d3",
  "nominal": 150000,
  "tanggal_belanja": "2026-11-20",
  "jatuh_tempo": "2026-11-28",
  "catatan": "Belanja sembako yang belum tercatat"
}
```

nominal>0, tanggal_belanja<=hari ini dan jatuh_tempo>=tanggal_belanja. Utang historis boleh sudah jatuh tempo. tanggal_belanja tambahan opsional, default hari ini. transaction_id tidak diterima dari client dan selalu null untuk jalur ini. Server membuat nominal=sisa dan nomor debt; 201 detail debt. Utang manual tidak menambah penjualan/laba dan tidak mengurangi stok. Bila belanja sudah dicatat di kasir sebagai utang, jangan buat ulang lewat form utang manual.

### 10.4 Cicilan

POST /debts/:id/payments, Idempotency-Key:

```json
{
  "nominal": 25000,
  "tanggal_bayar": "2026-11-28",
  "metode": "tunai",
  "catatan": "Cicilan kedua Bu Siti"
}
```

tanggal_bayar default hari ini, tidak boleh sebelum tanggal_belanja atau sesudah hari ini. nominal>0 dan <=sisa. metode hanya tunai untuk MVP. Kasir pembayaran awal dibuat internal dengan sumber=awal_kasir; endpoint cicilan selalu sumber=cicilan dan client tidak dapat mengubahnya.

Dalam BEGIN IMMEDIATE, baca debt scoped toko; guarded update sisa=sisa-nominal WHERE sisa>=nominal; insert payment; tambah revision/audit/idempotensi; commit. Affected rows harus satu. Dua cicilan berbeda yang bersamaan tidak boleh membuat sisa negatif. Bila sisa sudah nol, 409 DEBT_ALREADY_PAID. Nominal melebihi sisa 400 VALIDATION_ERROR sesuai PRD.

Response 201 data {payment:{...},debt:{id,nominal,paid_total,sisa,status,jatuh_tempo},customer_summary:{id,total_sisa_utang}}. Setelah pelunasan, status struk asal otomatis terbaca lunas. Tidak ada perubahan item, stok, penjualan atau modal.

### 10.5 Pengingat WhatsApp

Client memakai no_hp terformat internasional, nama pelanggan, nama toko, sisa dan jatuh tempo dari detail terbaru untuk menyusun tautan WhatsApp. Client melakukan URL encoding pesan dan pengguna mengonfirmasi pengiriman. API tidak mengirim pesan, tidak mencatat status pesan terkirim dari pembukaan tautan, dan tidak membutuhkan token WhatsApp.

## 11. Dashboard dan laporan

### 11.1 Definisi metrik

Hari/bulan memakai Asia/Jakarta. Waktu checkout UTC dikonversi menjadi batas UTC untuk SQL; jangan memakai tanggal UTC sebagai tanggal toko. Agregasi transaksi memakai transaksi committed. Cicilan memakai tanggal_bayar bisnis, utang manual memakai tanggal_belanja, audit memakai created_at.

| Field | Definisi |
| --- | --- |
| penjualan | SUM(transactions.total) periode, termasuk tunai dan utang |
| modal_barang_terjual | SUM(transaction_item.modal_subtotal) periode transaksi |
| laba_sederhana | penjualan-modal_barang_terjual; belum termasuk biaya toko, rusak/hilang atau pajak |
| jumlah_transaksi | COUNT transaksi; jangan dihitung dari hasil JOIN item |
| tunai_penjualan | SUM(transactions.pembayaran_awal) periode checkout; tunai bersih tanpa uang kembalian, termasuk uang muka transaksi utang |
| utang_baru | SUM(transactions.utang_awal) periode checkout, bukan sisa terkini |
| cicilan_diterima | SUM(debt_payments.nominal) dengan sumber=cicilan dalam periode tanggal_bayar |
| total_penerimaan_tunai | tunai_penjualan+cicilan_diterima; bukan penjualan baru |
| saldo_piutang_saat_ini | SUM(debts.sisa) saat response dibuat |

Identitas kontrol: penjualan=tunai_penjualan+utang_baru. Pembayaran awal transaksi utang tidak dijumlahkan lagi sebagai cicilan_diterima. Jangan menjumlahkan transaksi dan pembayaran melalui satu JOIN banyak-ke-banyak yang menggandakan nilai; agregasikan tiap sumber terlebih dahulu.

### 11.2 GET /dashboard

Parameter date opsional default hari ini, harus tanggal valid. Isi data:

```json
{
  "tanggal": "2026-11-28",
  "timezone": "Asia/Jakarta",
  "ringkasan": {
    "penjualan": 486000,
    "modal_barang_terjual": 378000,
    "laba_sederhana": 108000,
    "jumlah_transaksi": 12,
    "tunai_penjualan": 401000,
    "utang_baru": 85000
  },
  "stok_menipis": {"total": 2, "items": []},
  "utang_jatuh_tempo": {"total_tagihan": 1, "total_pelanggan": 1, "total_sisa": 125000, "items": []},
  "transaksi_terakhir": [],
  "as_of": "2026-11-28T02:41:00.000Z",
  "data_revision": 81
}
```

items menipis maksimal 5 produk aktif; pengingat maksimal 5 tagihan diurut jatuh_tempo ASC, id ASC dan memuat customer_id/nama, debt_id, sisa, jatuh_tempo, due_today. Transaksi terakhir maksimal 5 berdasarkan created_at/id DESC. Nilai total bukan panjang item yang dibatasi. Stok/piutang pada dashboard adalah kondisi saat baca; date hanya memfilter ringkasan penjualan, dan label ini harus jelas di UI.

### 11.3 GET /reports/daily?date=YYYY-MM-DD

data memuat tanggal, timezone, ringkasan metrik bagian 11.1, piutang {nominal_tercatat,pembayaran_awal_utang,cicilan_diterima}, as_of dan data_revision. Tidak ada data menghasilkan uang/jumlah nol, bukan null atau 404. Grafik diperoleh dari endpoint trend.

### 11.4 GET /reports/monthly?month=YYYY-MM

data memuat bulan, ringkasan penjualan/modal/laba/jumlah/tunai_penjualan/utang_baru/cicilan_diterima, daily_breakdown seluruh tanggal kalender bulan, dan piutang sebagai berikut:

| Field rekap piutang | Makna |
| --- | --- |
| saldo_awal | Seluruh nominal debt sebelum awal bulan dikurangi pembayaran sebelum awal bulan |
| nominal_tercatat | Nominal penuh semua debt tanggal_belanja dalam bulan, termasuk manual dan debt kasir |
| pembayaran_awal_utang | Payment sumber awal_kasir dengan tanggal_bayar dalam bulan |
| cicilan_diterima | Payment sumber cicilan dalam bulan, termasuk utang dari bulan sebelumnya |
| saldo_akhir | saldo_awal+nominal_tercatat-pembayaran_awal_utang-cicilan_diterima sampai akhir bulan |
| jumlah_pelanggan_berutang_akhir | Customer berbeda dengan saldo positif pada akhir periode |
| saldo_saat_ini | SUM(debts.sisa) sekarang, diberi as_of terpisah agar tidak tertukar dengan saldo akhir bulan historis |

Untuk bulan berjalan, saldo_akhir berarti hingga hari ini. Backdate utang/cicilan dapat mengubah laporan historis, sementara created_at dan audit mempertahankan waktu input sebenarnya. Ini sifat pencatatan tanggal bisnis MVP, bukan periode akuntansi yang dikunci.

Contoh kontrol: saldo_awal=100.000, nominal_tercatat=150.000, pembayaran_awal_utang=50.000, cicilan_diterima=25.000 menghasilkan saldo_akhir=175.000. Nilai utang_baru penjualan pada kasus debt baru tersebut adalah 100.000; jangan menyamakannya dengan nominal penuh debt 150.000.

### 11.5 GET /reports/sales-trend?days=6&end_date=YYYY-MM-DD

days default 6, rentang 1–31; end_date default hari ini. data {timezone,points:[{tanggal,penjualan,jumlah_transaksi}],as_of}. Urut tanggal ASC dan zero-fill hari tanpa transaksi. Grafik mockup menggunakan enam hari termasuk end_date. Nama hari disusun client dari tanggal, bukan string kalender yang hardcode.

## 12. Cadangan dan pemulihan

Fitur P1 ini mempunyai dua jalur berbeda: cadangan pengguna per toko dan backup operasional database oleh operator. Jangan mengirim database gabungan seluruh toko ke satu pemilik.

### 12.1 Cadangan pengguna per toko

Format file JSON UTF-8 bertanda tangan server, nama kulakan-backup-<tanggal>-<backup_uuid>.json. Isi manifest format_version, backup_id, store_id, auth_issuer, auth_user_id, created_at, data_revision, checksum payload, key_id dan signature HMAC-SHA256. Payload berisi profil toko bisnis, products, customers, transactions, transaction_item, stock_movements, debts, debt_payments, document_counters serta idempotency_records bisnis yang terkait data snapshot. Tidak menyertakan auth user credential/sessions/token, restore token, secret konfigurasi, metadata backup, atau audit historis.

HMAC memakai BACKUP_SIGNING_KEY terpisah dari kredensial auth dan hanya tersedia di server. SHA-256 mendeteksi kerusakan; HMAC memastikan file berasal dari server. Backup tidak dienkripsi oleh format HMAC; batasi akses penyimpanan dan gunakan enkripsi volume/storage bila tersedia. Retensi salinan server 7 hari, file salinan yang diunduh menjadi tanggung jawab pemilik.

| Endpoint | Hasil |
| --- | --- |
| GET /backup | 200 data.latest nullable dan daftar metadata cadangan toko, pagination |
| POST /backup | Idempotency-Key; 201 metadata cadangan ready atau error terstruktur |
| GET /backup/:id/download | Attachment hanya backup ready milik toko, tanpa path internal |
| POST /restore | Dua fase dry_run dan commit dijelaskan di bawah |

POST /backup memakai read transaction untuk snapshot konsisten. Reservasi backup_id/pending serta idempotency key dilakukan lebih dahulu pada transaksi pendek; record pending tidak boleh dianggap hasil siap diunduh. Baca snapshot, tulis file sementara dengan batas ukuran, fsync/rename atomik, lalu ubah status ready. Respons 201 hanya setelah ready. Retry key yang masih pending menghasilkan 409 OPERATION_IN_PROGRESS; siap mengembalikan backup yang sama. Startup recovery menandai pending yang terputus sebagai failed, menghapus file sementara, dan retry dengan key sama dapat melanjutkan backup_id yang sama. Jangan membiarkan record ready menunjuk file yang belum selesai.

Batas rancangan awal 25 MiB per ekspor; bila terlampaui 413 BACKUP_TOO_LARGE dan arahkan operator memakai prosedur backup administratif. Batas ini bukan hasil ukuran data yang telah diukur. Cadangan otomatis harian berjalan tanpa input pengguna dan tercatat latest setelah sukses.

### 12.2 Restore dua fase dan konfirmasi

MVP memulihkan cadangan ready yang masih tersedia di server dengan backup_id. Upload file cadangan dari perangkat belum menjadi endpoint MVP; salinan unduhan untuk pemulihan di luar retensi membutuhkan prosedur operator yang memverifikasi signature dan kepemilikan yang sama.

Preview, POST /restore:

```json
{"backup_id":"8049fc16-e617-4ba2-8bca-3ef8b2bb312e","dry_run":true}
```

Server mengautentikasi, memastikan backup milik store dan principal yang sama, memeriksa signature/checksum, versi format, hubungan parent/child, saldo stok, jumlah transaksi dan sisa debt di database sementara. Response 200 data {restore_request_id,confirmation_token,expires_at,expected_revision,summary,warnings}. Token acak disimpan sebagai hash, TTL 5 menit, satu kali pakai, terikat toko/backup/revision. summary memuat jumlah setiap jenis data saat ini dan setelah restore. Cache-Control no-store, tidak dicatat di log.

Client menampilkan: “Pemulihan mengganti produk, transaksi, stok, dan utang toko di server pada semua perangkat. Data setelah tanggal cadangan akan hilang.” Pengguna mengonfirmasi sebelum client mengirim commit:

```json
{
  "backup_id": "8049fc16-e617-4ba2-8bca-3ef8b2bb312e",
  "dry_run": false,
  "restore_request_id": "b1b050f1-314d-4d9f-8a16-ebf89ab2ff24",
  "confirmation_token": "<token-preview>",
  "expected_revision": 81,
  "confirm": true
}
```

Idempotency-Key wajib pada commit. Server membatasi satu operasi restore per toko, membuat cadangan pengaman kondisi saat ini, memverifikasi file sebelum membuka write transaction, lalu BEGIN IMMEDIATE dan memeriksa ulang expected_revision serta token. Bila revisi berubah setelah preview, 409 RESTORE_STALE_PREVIEW dan minta preview baru; jangan menimpa transaksi yang masuk diam-diam.

Hapus data bisnis hanya dengan store_id target dalam urutan child ke parent, masukkan snapshot parent ke child, pertahankan app_users, stores.id/user_id, metadata backup dan audit. Profil toko bisnis boleh dipulihkan, version/revision tidak boleh mundur. Untuk idempotency_records, pertahankan key di luar snapshot sebagai tombstone 409 IDEMPOTENCY_KEY_RETIRED; pulihkan hasil replay yang sesuai snapshot. Ini mencegah retry dari perangkat lain menghidupkan transaksi yang dibuang restore. Counter memakai maksimum nilai sebelum restore dan snapshot agar nomor dokumen tidak terpakai ulang.

Sebelum commit, periksa foreign_key_check dan seluruh invariant saldo/jumlah scoped toko. Naikkan revision dari nilai terkini, tandai token consumed, tulis audit/idempotensi restore lalu commit. Jika gagal, rollback semua penggantian. Replay commit yang sama harus diperiksa sebelum menolak confirmation_token yang sudah consumed. Tidak ada restore file SQLite mentah atau eksekusi SQL dari upload client. Setelah sukses 200 data {restored_at,data_revision,requires_reload:true}; semua perangkat harus membaca ulang data dan mengosongkan keranjang lama. Sesi auth tidak berubah.

### 12.3 Backup operasional

Operator mengambil snapshot kulakan.sqlite menggunakan VACUUM INTO melalui bun:sqlite; SQLite mendokumentasikannya sebagai alternatif Online Backup API untuk snapshot konsisten database hidup. Jalankan pada koneksi khusus di luar transaksi aplikasi, dengan path sementara baru yang dibuat server, lalu verifikasi integrity_check/foreign_key_check, sinkronkan file dan rename atomik. Jangan menyalin file .sqlite saja saat WAL aktif dan jangan memanggil API backup() yang tidak didokumentasikan bun:sqlite. Operasi sinkron ini dijadwalkan pada jam sepi melalui mode CLI executable yang sama; bukan pada request checkout. Auth service mempunyai backup sendiri. Simpan di lokasi terpisah, retensi 7 hari. Target awal RPO 24 jam/RTO 1 jam adalah sasaran yang harus diuji.

Restore operasional seluruh database hanya melalui prosedur operator saat layanan maintenance, bukan POST /restore milik pemilik toko. Uji pada database terpisah: integrity_check, foreign_key_check, jumlah data dan invariant saldo. Backup identity/sesi auth tidak tercampur dengan ekspor bisnis per toko.

## 13. Error, validasi, dan keamanan

### 13.1 Format error

```json
{
  "error": {
    "code": "STOCK_INSUFFICIENT",
    "message": "Stok Beras medium tidak cukup.",
    "details": [{"field": "items[0].jumlah", "available": 1.5}]
  },
  "request_id": "70fc28c4-19d2-4671-af1f-5c7d3c31df3b"
}
```

details opsional, hanya memuat data yang boleh diakses pemilik. Tidak membocorkan keberadaan produk toko lain. Query by ID yang bukan milik toko mengembalikan 404 NOT_FOUND.

| HTTP | Code | Makna |
| --- | --- | --- |
| 400 | VALIDATION_ERROR | Body, query, tanggal, presisi, cicilan berlebih atau key wajib tidak valid |
| 401 | UNAUTHENTICATED / ACCESS_TOKEN_EXPIRED | Mengikuti pemetaan adapter auth |
| 403 | ACCOUNT_DISABLED | Akun tidak aktif |
| 404 | NOT_FOUND / STORE_NOT_FOUND | Resource tidak ada pada scope pengguna |
| 409 | STORE_SETUP_REQUIRED | Belum menyelesaikan profil toko |
| 409 | STOCK_INSUFFICIENT | Seluruh checkout/mutasi stok dibatalkan |
| 409 | BARCODE_DUPLICATE | Barcode dipakai produk toko yang sama |
| 409 | PRODUCT_INACTIVE / PRODUCT_UNIT_LOCKED | Produk tidak dapat dioperasikan dengan cara tersebut |
| 409 | PRICE_CHANGED / VERSION_CONFLICT | Data sudah berubah; baca ulang |
| 409 | IDEMPOTENCY_CONFLICT / IDEMPOTENCY_KEY_RETIRED | Key berbeda payload atau hasil lama dibuang restore/retensi |
| 409 | DEBT_ALREADY_PAID | Tagihan sudah lunas |
| 409 | OPERATION_IN_PROGRESS / RESTORE_STALE_PREVIEW | Operasi belum selesai atau preview tidak lagi valid |
| 400 | BACKUP_INVALID / RESTORE_CONFIRMATION_INVALID | File/schema/signature atau konfirmasi salah/kedaluwarsa |
| 413 | PAYLOAD_TOO_LARGE / BACKUP_TOO_LARGE | Ukuran melewati batas |
| 415 | UNSUPPORTED_MEDIA_TYPE | Endpoint dengan body mengharuskan JSON |
| 429 | RATE_LIMITED | Sertakan Retry-After |
| 503 | AUTH_SERVICE_UNAVAILABLE | Identitas tidak dapat diperiksa; tidak ada fallback mengizinkan request |
| 503 | SERVICE_UNAVAILABLE | DB sibuk/belum siap atau layanan maintenance |
| 500 | INTERNAL_ERROR | Pesan umum; detail hanya log teredaksi |

### 13.2 Kontrol implementasi

- Middleware berurutan: request ID, batas body/content type, redaksi log, rate limit, auth adapter, store resolver, schema validation, handler, error mapper.
- Parameterized query dan allowlist order/filter; validasi UUID/tanggal/enum dan integer di batas API.
- Akses bisnis selalu store_id server. Composite FK dan test lintas toko menjadi pertahanan tambahan, bukan pengganti filter query.
- Rate limit bisnis usulan 120 request/menit per pengguna terverifikasi dan 300/menit/IP sebelum auth; backup 5/jam/toko, restore preview 5/jam/toko. Nilai dapat dituning dan memory limiter sesuai satu proses. Hindari men-throttle /health dari probe tepercaya.
- HTTPS saat deployment, Helmet, konfigurasi trust proxy hanya proxy yang dipercaya, non-root, permission file database/backup terbatas.
- CORS allowlist hanya bila ada client web; CORS tidak menggantikan autentikasi aplikasi mobile.
- Jangan log Authorization, id_token, refresh_token, password, confirmation_token, atau isi backup. Nama/HP/alamat pelanggan tidak dicatat dalam access log.
- Jangan menerima path file, callback URL, host auth atau URL download arbitrary dari client.
- Setiap perubahan stok, checkout, debt/payment, perubahan profil serta backup/restore mempunyai audit event dengan user internal, request_id, resource_id, action, waktu dan ringkasan aman.

## 14. Implementasi, konfigurasi dan operasional

### 14.1 Struktur modul

| Direktori | Isi |
| --- | --- |
| src/config | Validasi environment dan konfigurasi tetap |
| src/main.ts | Entrypoint tunggal untuk server, migrate, backup, selftest, healthcheck dan version |
| src/infra/auth | HTTP adapter ke auth service, pemetaan error, schema response |
| src/infra/db | Koneksi SQLite, migrasi, transaksi, repository bersama |
| src/middleware | request_id, require_auth, require_store, rate limit, validation, error handler |
| src/modules/profile | Penghubung app_users, GET /me, toko/onboarding |
| src/modules/products | CRUD metadata, barcode, favorit, status |
| src/modules/inventory | Satu service perubahan stok dan ledger movement |
| src/modules/sales | Checkout, numbering, struk dan history |
| src/modules/customers | Profil dan agregat pelanggan |
| src/modules/debts | Debt, pembayaran, saldo dan status |
| src/modules/reports | Query agregasi, rentang tanggal, dashboard |
| src/modules/backups | Snapshot, file signing, preview/commit restore |
| src/shared | Uang/kuantitas, waktu, idempotensi, error dan audit |
| migrations | File SQL bernomor |
| scripts | Backup operasional, retensi, pemeriksaan rekonsiliasi |
| tests/integration | Test dengan SQLite sementara dan auth test double |
| docs | OpenAPI dan panduan integrasi mobile |

Controller hanya mengolah HTTP dan schema, service menjalankan aturan/transaction boundary, repository berisi SQL scoped toko. Sales/debt/inventory menerima satu transaction context agar tidak membuka transaksi terpisah yang menyebabkan commit parsial.

### 14.2 Runtime dan dependensi

Runtime wajib Bun; TypeScript strict dan Express tetap menjadi framework HTTP. Gunakan bun:sqlite bawaan untuk prepared statement, transaksi dan akses file SQLite. Jangan memasang better-sqlite3, sqlite3, node-gyp, atau addon .node lain untuk kebutuhan database. Validator dapat memakai Zod; logger dapat memakai Pino ke stdout tanpa transport worker/dynamic module, atau logger JSON sederhana yang lolos uji executable.

Dependency manager dan test runner menggunakan Bun. Commit bun.lock, pin versi Bun stabil yang dipilih pada CI/development/builder, dan gunakan bun install --frozen-lockfile. Berkas .bun-version serta packageManager harus menunjuk versi yang sama. Dokumen ini tidak menetapkan nomor versi atau digest rekaan; image builder dan runtime wajib dipin ke digest nyata saat implementasi. Build production tidak memakai tag latest.

bun:sqlite bersifat sinkron. Gunakan db.transaction(callback).immediate() dengan callback sinkron; seluruh await ke auth dan I/O dilakukan sebelum atau sesudah callback. Jangan memberi async callback karena transaksi tidak melindungi kerja setelah await. Gunakan binding posisi atau nama secara konsisten dengan mode strict dan versi Bun yang dipin. Angka uang/kuantitas tetap mengikuti bagian 6.

Express berjalan menggunakan kompatibilitas node:http Bun. Kompatibilitas setiap middleware, graceful shutdown, streaming download, timeout auth dan rate limiter wajib diuji melalui executable hasil build, bukan diasumsikan dari hasil development. Tidak diperlukan migrasi framework ke Elysia/Hono untuk perubahan runtime ini.

### 14.3 Environment Kulakan

| Variabel | Default / syarat |
| --- | --- |
| NODE_ENV | development/production |
| PORT | 3001; berbeda dari port auth pada mesin yang sama |
| HOST | 0.0.0.0 di container; server harus menerima koneksi selain loopback |
| DATABASE_PATH | ./data/kulakan.sqlite; persisten saat deployment |
| AUTH_BASE_URL | Wajib; origin service auth tepercaya, tanpa input client |
| AUTH_ISSUER_ID | Wajib; identitas instance auth stabil untuk namespace app_users |
| AUTH_TIMEOUT_MS | 2000 |
| STORE_TIMEZONE | Asia/Jakarta; hanya nilai ini untuk MVP |
| BODY_LIMIT_KIB | 256 |
| BUSINESS_RATE_LIMIT_PER_MINUTE | 120 |
| PRE_AUTH_IP_LIMIT_PER_MINUTE | 300 |
| BACKUP_DIR | Wajib saat P1; lokasi privat persisten |
| BACKUP_SIGNING_KEY | Wajib saat P1; acak minimal 32 byte, bukan JWT_SECRET |
| BACKUP_KEY_ID | Wajib saat P1; identifikasi key; simpan key lama selama backup masih dapat dipulihkan |
| BACKUP_RETENTION_DAYS | 7 |
| BACKUP_MAX_SIZE_MIB | 25 |
| TRUST_PROXY | Default nonaktif; nilai eksplisit sesuai reverse proxy |
| LOG_LEVEL | info |

GOOGLE_WEB_CLIENT_ID, JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE, ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_DAYS dan konfigurasi password/reset hanya berada di service auth. Kulakan tidak memerlukan client secret Google. .env.example hanya placeholder. Startup gagal jelas pada konfigurasi wajib kosong, migrasi gagal, volume tidak dapat ditulis, atau auth URL tidak valid; gangguan auth sementara sesudah start dipetakan 503 tanpa menghapus data.

### 14.4 Deployment dan pemantauan

- Gunakan volume lokal persisten untuk data SQLite beserta WAL/SHM; jangan taruh pada NFS. SQLite tetap mempunyai satu writer pada saat bersamaan.
- Migrasi sebelum readiness aktif, jangan menghapus database saat restart. Simpan database, backup, dan .env di luar Git/image.
- GET /health/live publik: 200 jika proses hidup; tidak membocorkan konfigurasi.
- GET /health/ready publik: 200 bila migrasi dan akses DB siap, 503 saat maintenance/gagal. Tambahkan probe dependensi auth dengan timeout pendek; hasil pemeriksaan /health/ready auth boleh dicache 10 detik agar probe tidak membebani upstream. Ini cache health, bukan cache otorisasi.
- Graceful shutdown menghentikan request baru, menyelesaikan transaksi berjalan dalam batas yang ditentukan, lalu menutup koneksi.
- Pantau request count, p95, error 4xx/5xx, durasi auth, SQLITE_BUSY, waktu checkout, ukuran DB/WAL/disk, backup terakhir, restore gagal dan selisih rekonsiliasi.
- Log terstruktur memuat event/request_id/method/route/status/duration/store_id bila tersedia, tanpa body sensitif. Retensi awal 14 hari sebagai keputusan operasional pilot.
- Rekonsiliasi harian memeriksa stok vs movement, debt.sisa vs nominal-payment, dan total transaksi vs item; laporkan pelanggaran tanpa mengubah saldo otomatis.

### 14.5 Target performa

Target PRD p95 endpoint baca <300 ms pada 20 request bersamaan. Ukur end-to-end Kulakan termasuk panggilan auth, bukan hanya SQL. Catat hardware, versi runtime/driver, dataset, warmup, durasi, rute yang diuji, latency auth, dan error rate. Gunakan dataset awal uji minimal 1.000 produk, 10.000 transaksi, dan 1.000 debt pada beberapa toko; ini fixture pengujian usulan, bukan data pengguna yang sudah tersedia.

Target ini belum dibenchmark. Pemanggilan /auth/me setiap request dapat menjadi faktor utama latency dan ketergantungan availability. Bila target tidak tercapai, ukur lebih dahulu; pilihan fase berikutnya adalah endpoint validasi internal terautentikasi atau JWT asimetris plus mekanisme pencabutan sesi yang memiliki jaminan eksplisit. Jangan mengganti pemeriksaan sesi dengan decode token atau cache yang membuat logout tertunda tanpa perubahan kontrak.

### 14.6 Build executable native platform

Arti build native pada spesifikasi ini adalah satu executable OS/arsitektur hasil **bun build --compile**, dapat dieksekusi tanpa instalasi Bun atau Node.js terpisah. Executable tersebut menyertakan runtime Bun dan kode aplikasi yang dibundel; ini tidak menjanjikan seluruh JavaScript menjadi machine code AOT ataupun binary Linux sepenuhnya statis. AOT/trim eksperimental bukan persyaratan atau default production.

| Artefak | Target build | Pemakaian |
| --- | --- | --- |
| kulakan-linux-amd64 | bun-linux-x64 | Server/container Linux amd64 berbasis glibc |
| kulakan-linux-arm64 | bun-linux-arm64 | Server/container Linux arm64 berbasis glibc |
| kulakan-darwin-arm64 | bun-darwin-arm64 | Development/smoke test macOS Apple Silicon bila diperlukan |

Linux amd64 dan arm64 merupakan target wajib. Executable macOS tidak dipakai di container Linux. Musl/Alpine dapat dievaluasi sebagai varian terpisah dengan target bun-linux-*-musl dan uji ulang; jangan mencampur executable glibc dengan Alpine atau menganggap FROM scratch pasti kompatibel.

Script package.json yang harus tersedia saat implementasi:

```json
{
  "scripts": {
    "dev": "bun --watch src/main.ts",
    "start": "bun src/main.ts serve",
    "typecheck": "tsc --noEmit",
    "test": "bun test",
    "build:native:amd64": "bun build --compile --minify --env=disable --target=bun-linux-x64 ./src/main.ts --outfile dist/kulakan-linux-amd64",
    "build:native:arm64": "bun build --compile --minify --env=disable --target=bun-linux-arm64 ./src/main.ts --outfile dist/kulakan-linux-arm64"
  }
}
```

Jalankan typecheck dan test sebelum build; --compile sendiri bukan pemeriksaan tipe. --env=disable mencegah substitusi environment saat bundle. Secret autentikasi dan signing backup wajib dibaca saat proses berjalan, tidak di-inline melalui --define, .env builder atau build argument. Source map jika dibuat hanya menjadi artefak debug privat, tidak dimasukkan ke image production.

Migrations harus dapat diakses setelah direktori source dihapus. Buat registry import statis untuk setiap SQL dan embed sebagai teks:

```ts
import migration001 from "../../migrations/001_initial.sql" with { type: "text" };

export const migrations = [
  { version: 1, sql: migration001 },
];
```

Registry versi berikutnya ditambahkan eksplisit dan diperiksa CI. Jangan mengandalkan scan filesystem cwd/migrations pada production. Jangan mengimpor/menanam kulakan.sqlite sebagai database read-only dalam executable: buka DATABASE_PATH pada volume writable. Semua module runtime harus diimpor secara statis; plugin, dynamic require(path), SQLite extension atau logger transport tambahan hanya boleh dipakai setelah lolos test pada executable tanpa node_modules.

Entrypoint wajib mendukung mode berikut. Mode dipilih sebelum membuka database/menjalankan server agar healthcheck tidak mengubah data.

| Command executable | Perilaku |
| --- | --- |
| kulakan serve, atau tanpa argumen | Validasi konfigurasi, buka DB, migrasi, lalu listen HOST/PORT |
| kulakan migrate | Migrasi dengan registry embedded, exit 0 atau nonzero |
| kulakan backup | Snapshot operasional VACUUM INTO ke BACKUP_DIR, verifikasi, exit; hanya operator |
| kulakan selftest --directory=/tmp | SQLite sementara, migrasi embedded, transaksi/rollback, backup dan integrity check; tanpa auth eksternal, hapus fixture |
| kulakan healthcheck | HTTP GET loopback PORT ke /api/v1/health/live, timeout 2 detik, exit 0 hanya bila 200 |
| kulakan version | Versi aplikasi, Bun, commit/build ID dan platform, tanpa membuka DB |

Health publik pada deployment menggunakan /api/v1/health/live dan /api/v1/health/ready; penulisan singkat /health/* pada bagian sebelumnya adalah path relatif base /api/v1. Healthcheck internal menggunakan fetch bawaan executable, bukan curl, wget atau shell yang harus dipasang di image. Selftest adalah mode CLI lokal, tidak tersedia sebagai endpoint HTTP production.

### 14.7 Container production ringan

Gunakan multi-stage build: builder memiliki Bun dan dependency build, final image berisi executable Kulakan serta library OS/CA yang dibutuhkan. Pilihan awal runtime **gcr.io/distroless/cc-debian13:nonroot**, dengan tag/digest yang diverifikasi pada waktu implementasi. Varian cc memberi library glibc/C++ minimal yang mungkin dibutuhkan Bun; final image tidak memasukkan instalasi Bun kedua. Resolusi libc, sertifikat TLS dan zona Asia/Jakarta harus dibuktikan pada smoke test Linux.

Template Dockerfile yang menjadi kontrak implementasi, dengan dua build argument wajib berupa referensi image yang telah dipin. Template ini membutuhkan source backend, package.json, bun.lock dan tsconfig.json yang akan dibuat pada tahap pengembangan; dokumen spesifikasi bukan source aplikasi yang sudah tersedia.

```dockerfile
# syntax=docker/dockerfile:1
ARG BUN_IMAGE
ARG RUNTIME_IMAGE

FROM --platform=$BUILDPLATFORM ${BUN_IMAGE} AS build
ARG TARGETARCH
WORKDIR /src
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
COPY migrations ./migrations
RUN bun run typecheck
RUN case "$TARGETARCH" in \
      amd64) compile_target=bun-linux-x64 ;; \
      arm64) compile_target=bun-linux-arm64 ;; \
      *) exit 1 ;; \
    esac && \
    mkdir -p /out/data /out/backups && \
    chmod 0750 /out/data /out/backups && \
    bun build --compile --minify --env=disable \
      --target="$compile_target" ./src/main.ts --outfile /out/kulakan

FROM ${RUNTIME_IMAGE} AS runtime
WORKDIR /app
COPY --from=build --chown=65532:65532 /out/kulakan /app/kulakan
COPY --from=build --chown=65532:65532 /out/data /data
COPY --from=build --chown=65532:65532 /out/backups /backups
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    DATABASE_PATH=/data/kulakan.sqlite \
    BACKUP_DIR=/backups
USER 65532:65532
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD ["/app/kulakan", "healthcheck"]
ENTRYPOINT ["/app/kulakan"]
CMD ["serve"]
```

BUN_IMAGE diisi oven/bun:<versi-stabil-yang-dipin>-debian@sha256:<digest-nyata>; RUNTIME_IMAGE diisi gcr.io/distroless/cc-debian13:nonroot@sha256:<digest-nyata>. Placeholder tidak dianggap digest valid. Untuk multi-platform, gunakan digest manifest index yang mencakup platform yang dibangun, atau digest per arsitektur yang tepat. CI menyimpan versi dan digest bersama artefak hasil build.

Builder tidak memakai --production saat install karena tsc dan tipe TypeScript diperlukan ketika build; seluruh node_modules tersebut tetap hanya di stage build. Final image tidak memuat source, test fixture, package manager, compiler, .env, database produksi, dependency cache atau direktori node_modules. Gunakan .dockerignore minimal:

```text
.git
.env
.env.*
node_modules
dist
coverage
data
backups
*.sqlite
*.sqlite-*
*.db
*.db-*
```

Tidak ada RUN pada stage distroless karena shell tidak tersedia. ENTRYPOINT/HEALTHCHECK harus berbentuk exec array. Tidak perlu PM2, npm start, node, supervisor, shell entrypoint atau healthcheck binary tambahan. Proses Kulakan menjadi PID 1 dan menangani SIGTERM sendiri.

### 14.8 Batas filesystem dan resource container

- Root filesystem read-only; mount writable /data untuk SQLite/WAL/SHM dan /backups untuk cadangan. Mount harus bisa ditulis UID/GID 65532; permission mount host tetap harus diatur operator meski directory pada image sudah dimiliki nonroot.
- Gunakan tmpfs /tmp terbatas untuk temporary file/selftest. Jangan menulis DB ke filesystem image atau tmpfs.
- Jalankan satu instance service terhadap satu volume SQLite; restart tidak menghapus volume. Readiness dimatikan sebelum graceful shutdown dan write transaction diselesaikan sebelum koneksi ditutup.
- Drop seluruh Linux capability dan aktifkan no-new-privileges. Tidak membutuhkan privileged container.
- Titik awal alokasi resource: request 128 MiB/100m CPU, limit 256 MiB/500m CPU. Ini budget pilot yang harus diuji; bila beban valid melampaui budget, catat hasil lalu sesuaikan secara eksplisit. Jangan memakai limit ini sebagai klaim pemakaian aktual.
- Backup operasional CLI dijalankan sebagai job terjadwal dengan executable yang sama dan volume yang sama; bukan replica API atau process manager tambahan dalam container server.
- Auth tetap layanan terpisah. Ukuran image Kulakan di bawah tidak termasuk image auth, volume database, backup atau memori browser/client.

### 14.9 Kriteria terukur untuk build dan ukuran image

| Aspek | Syarat penerimaan |
| --- | --- |
| Build native | CI menghasilkan executable Linux amd64 dan arm64 dengan checksum SHA-256 |
| Executable mandiri | Dapat menjalankan version/selftest/serve tanpa source, node_modules, instalasi Node.js atau executable Bun terpisah |
| Ukuran executable | Budget maksimum 120 MiB per target, diukur dari byte file; build gagal bila terlampaui |
| Ukuran final image | Budget maksimum 200 MiB uncompressed per arsitektur dari docker image inspect .Size; bukan ukuran builder atau ukuran multi-arch index |
| Transfer registry | Catat total compressed layer per platform sebagai metrik terpisah; jangan menyebutnya ukuran uncompressed |
| Isi image | Hanya executable dan dependensi OS; tanpa node_modules, npm, source, build cache atau secret |
| Runtime minimum | Smoke test nonroot/read-only rootfs berhasil dengan volume persisten dan /tmp terbatas |
| SQLite | Embedded migration, WAL, BEGIN IMMEDIATE/rollback, concurrent checkout/payment, VACUUM INTO dan restart persistence lulus |
| Integrasi | Express routes/middleware, TLS fetch auth, response streaming, healthcheck, SIGTERM dan Asia/Jakarta lulus pada executable Linux |
| Memori dan latency | Laporkan idle/peak RSS, startup, p95 dan error rate pada uji 20 concurrent; tidak mengklaim Bun pasti meningkatkan TPS |

Budget ukuran adalah batas penerimaan implementasi, bukan hasil pengukuran image Kulakan yang sudah dibangun. Jika gagal, periksa dependency/asset yang ikut terbundel dan baseline runtime. Jangan menghapus sertifikat, melemahkan validasi auth, atau mengganti target libc secara asal untuk mengejar ukuran. Penambahan dependency yang membutuhkan node_modules runtime berarti kontrak executable mandiri tidak terpenuhi.

Pipeline CI wajib berurutan: frozen install, typecheck, bun test, build tiap arsitektur, jalankan selftest executable pada runner target, build final image, audit filesystem/ukur ukuran, smoke test HTTP dengan auth stub terkontrol, restart dengan volume yang sama, lalu load test. Cross-compilation berhasil saja tidak membuktikan executable bisa berjalan pada target; gunakan runner Linux sesuai arsitektur atau emulasi yang dicatat, dan ukur performa pada hardware native.

Contoh pengukuran setelah image tersedia:

```sh
docker image inspect kulakan:amd64 --format '{{.Size}}'
docker image inspect kulakan:arm64 --format '{{.Size}}'
docker run --rm --read-only --tmpfs /tmp:rw,size=64m \
  --cap-drop=ALL --security-opt=no-new-privileges \
  kulakan:amd64 selftest --directory=/tmp
```

Nilai .Size dibandingkan dengan 209715200 byte. Ukuran file executable dibandingkan dengan 125829120 byte. Pengujian serve memerlukan konfigurasi auth dan mount /data serta /backups yang valid; uji selftest tidak mengakses data produksi.

### 14.10 Validasi yang dilakukan saat revisi dokumen

Pada penyusunan revisi ini, probe TypeScript terpisah berhasil dibangun dengan bun build --compile --minify dan dieksekusi langsung pada macOS arm64 menggunakan Bun lokal 1.1.42. Probe membuat seluruh 15 tabel SQL dokumen, menjalankan transaksi immediate, menghasilkan snapshot VACUUM INTO dan membaca backup dengan integrity_check=ok. Executable probe berukuran 55.501.590 byte; ini hanya probe lokal, bukan ukuran backend Kulakan atau container Linux, dan versi Bun lokal tersebut bukan versi production yang ditetapkan.

Source implementasi backend belum dibuat pada tugas penyusunan spesifikasi. Build lengkap Express, executable Linux, dan ukuran container belum diuji karena akses Docker daemon pada sesi ini dibatasi. Bagian 14.6–14.9 serta acceptance criteria berikut menjadi persyaratan pengembangan dan CI, bukan laporan build production yang telah lulus.

## 15. Acceptance criteria dan pengujian

Test integrasi memakai bun test, database SQLite file sementara melalui bun:sqlite, migrasi sebenarnya, jam yang dapat dikontrol dan stub auth melalui HTTP. Gunakan koneksi terpisah untuk skenario concurrent writer. Test driver/backup dilakukan dengan file, tidak hanya database memory. Jalankan smoke/integrasi juga terhadap executable Linux hasil compile; lulus pada bun src/main.ts saja belum cukup. Test Google/signature/refresh tetap tanggung jawab service auth dan diverifikasi pada pengujian lintas service.

| ID | Skenario | Hasil wajib |
| --- | --- | --- |
| AC-01 | Google login baru dan berulang | Auth mengembalikan identitas stabil; Kulakan hanya membuat satu app_user |
| AC-02 | Dua bootstrap/onboarding serentak | Satu penghubung identitas dan satu toko, tanpa duplicate data |
| AC-03 | Auth user lama belum punya toko Kulakan | needs_onboarding=true walau is_new_user auth=false |
| AC-04 | JWT hilang, invalid, expired, akun disabled | 401/403 tepat; tanpa mutasi bisnis |
| AC-05 | Logout sesi lalu request baru ke Kulakan | Ditolak meskipun access JWT belum expired; sesi device lain tetap berlaku sesuai auth |
| AC-06 | Auth timeout/500/schema rusak | 503, tidak ada fallback identitas, client tidak membuang refresh token |
| AC-07 | Semua resource milik toko lain | 404 dan tidak ada data bocor; termasuk backup/download/debt/customer/filter/history |
| AC-08 | Barcode duplikat satu toko dan sama antar toko | Satu toko 409; beda toko diperbolehkan; leading zero terjaga |
| AC-09 | Tambah produk stok awal | Produk dan movement konsisten; stok awal nol tanpa movement nol |
| AC-10 | Update produk existing mencoba mengubah stok | 400; perubahan stok hanya lewat movement |
| AC-11 | Barang curah 0,125 dan kemasan 0,5 | Curah diterima; kemasan pecahan ditolak; presisi >3 desimal ditolak |
| AC-12 | Tunai Rp43.000 dibayar Rp50.000 | Total 43.000, kembalian 7.000, stok/movement benar, tanpa debt |
| AC-13 | Gagal setelah item/stok pertama tersimpan | Seluruh transaksi, movement, counter dan debt rollback |
| AC-14 | Dua checkout memperebutkan stok terakhir | Maksimal satu berhasil; lainnya 409; stok tidak negatif |
| AC-15 | Utang penuh dan sebagian | Debt nominal penuh; pembayaran awal dicatat sekali; sisa dan nomor konsisten |
| AC-16 | Tunai kurang dari total tanpa memilih utang | 400 tanpa menyimpan penjualan/utang |
| AC-17 | Key sama diulang setelah response checkout hilang | Satu transaksi, satu pengurangan stok, resource yang sama |
| AC-18 | Key sama body berbeda | 409 tanpa mutasi tambahan |
| AC-19 | Cicilan melunasi dan melebihi sisa | Pelunasan sisa nol, status lunas; kelebihan 400 |
| AC-20 | Dua cicilan serentak melebihi saldo gabungan | Saldo tidak negatif, hanya operasi yang valid commit |
| AC-21 | Cicilan diulang dengan key sama | Tidak mengurangi saldo dua kali |
| AC-22 | Utang manual dan cicilan | Tidak mengubah stok, penjualan atau modal |
| AC-23 | Jatuh tempo hari ini/lewat dan sisa nol | jatuh_tempo untuk terbuka; lunas selalu menang bila sisa nol |
| AC-24 | Nonaktifkan dan ubah harga/nama produk | Kasir tidak menjual produk nonaktif; struk/modal lama tetap snapshot |
| AC-25 | Modal/harga × jumlah menghasilkan pecahan rupiah | Half-up per baris konsisten antara struk dan laporan |
| AC-26 | Dashboard/rekap pada transaksi beberapa item dan payment | Tidak ada duplikasi JOIN; cicilan tidak menjadi penjualan |
| AC-27 | Transaksi dekat 00.00 WIB dan batas bulan | Masuk hari/bulan toko yang benar; grafik zero-fill enam hari |
| AC-28 | Partial payment dan debt bulan lalu dibayar bulan ini | Tunai awal tidak dihitung dua kali; saldo awal/akhir rekonsiliasi |
| AC-29 | Daftar lebih dari satu halaman | Total/summary seluruh filter benar, urutan stabil |
| AC-30 | Version produk/toko/pelanggan sudah lama | 409 VERSION_CONFLICT, perubahan baru tidak tertimpa |
| AC-31 | Restart backend | Data, counter, idempotensi dan penghubung auth tetap ada |
| AC-32 | Backup saat penjualan aktif | Snapshot konsisten hanya satu toko; tanpa token/kredensial |
| AC-33 | File backup rusak/signature salah/toko berbeda | Restore ditolak sebelum penggantian data |
| AC-34 | Transaksi masuk sesudah preview restore | Commit ditolak RESTORE_STALE_PREVIEW |
| AC-35 | Restore sukses/gagal di tengah jalan | Toko lain utuh; sukses sesuai snapshot; gagal rollback seluruh penggantian |
| AC-36 | Retry transaksi yang dibuang restore | Key lama ditolak tombstone, tidak membuat ulang penjualan |
| AC-37 | Log/error/database bisnis diperiksa | Tidak berisi password, Google token, refresh token atau JWT secret |
| AC-38 | Load 20 concurrent request baca | p95 diukur terhadap target 300 ms termasuk auth; hasil nyata dilaporkan |
| AC-39 | Email/password P0 pada integrasi penuh | Lulus setelah service auth diperluas; tidak dinyatakan lulus pada Google-only |
| AC-40 | Restore operasional di DB terpisah | integrity_check/FK/invariant saldo dan relasi lulus |
| AC-41 | Build Linux amd64 dan arm64 | Kedua executable dan image target berhasil; versi/digest/checksum tercatat |
| AC-42 | Executable dipindahkan tanpa source/node_modules | version, embedded migration, selftest dan serve berhasil pada target |
| AC-43 | Ukur ukuran hasil release | Executable <=120 MiB; final image uncompressed <=200 MiB per arsitektur; CI menolak pelanggaran |
| AC-44 | Container nonroot dan rootfs read-only | Server/SQLite/backup bekerja pada mount yang benar; tidak perlu shell atau Bun/Node terpisah |
| AC-45 | Express/auth TLS/streaming dijalankan dari executable | Kontrak HTTP sama, CA/timeout/Asia-Jakarta berfungsi pada Linux |
| AC-46 | Bun transaksi dan VACUUM INTO | Callback sinkron menjaga rollback; backup konsisten; file sementara tidak dipublikasikan sebagai siap |
| AC-47 | SIGTERM, healthcheck dan restart container | Shutdown selesai terkontrol, readiness sesuai, data dan idempotensi tetap ada pada volume |
| AC-48 | Pengukuran resource dan isi image | Idle/peak RSS/startup/p95 dilaporkan; tidak ada node_modules, cache build atau secret dalam final layer |

Skenario P0 mencakup AC-01 sampai AC-31, AC-37 sampai AC-39, AC-41 sampai AC-48 dan backup operasional dasar. Fitur backup/restore pengguna P1 memerlukan AC-32 sampai AC-36; uji pemulihan operasional AC-40 dilakukan sebelum pilot data nyata. Hasil probe lokal terbatas dicatat pada bagian 14.10; tabel ini merupakan kriteria implementasi aplikasi lengkap, bukan klaim seluruh skenario telah dijalankan.

## 16. Tahap pengerjaan dan hasil implementasi

1. **Fondasi:** Bun/TypeScript/Express, bun:sqlite dan migrasi embedded, environment, request ID, error, auth HTTP adapter, health, logging, volume; buat build executable dan smoke test sejak tahap ini.
2. **Identitas bisnis:** GET /me, onboarding toko, isolasi query/composite FK, version dan idempotensi.
3. **Produk/stok:** Metadata/barcode/favorit, produk nonaktif, normalisasi curah, movement dan rekonsiliasi.
4. **Kasir:** Harga/modal snapshot, counter, checkout atomik, full/partial debt, struk/history, retry idempotent.
5. **Pelanggan/utang:** Profil, status/due date, payment, histori dan agregat saldo.
6. **Laporan:** Dashboard, harian/bulanan/trend, cash vs revenue, batas zona waktu.
7. **Integrasi auth lengkap:** Email/password P0 pada service auth; pengujian lintas service dan mobile. Google dapat diuji lebih awal, tetapi tidak menggantikan kebutuhan ini.
8. **P1:** Password recovery/change pada auth, backup/restore per toko dan konfirmasi, latihan pemulihan.
9. **Penerimaan:** Test integrasi Bun, concurrent checkout/payment, executable Linux amd64/arm64, container distroless nonroot, batas ukuran, load terukur, dokumentasi dan smoke test Android nyata.

Deliverable pengembangan: source Bun/TypeScript dan bun.lock, versi Bun yang dipin, migrasi SQL beserta registry embedded, executable Linux amd64/arm64 dan checksum, Dockerfile multi-stage/.dockerignore, image distroless beserta digest/laporan ukuran, pipeline CI dan hasil smoke/resource test, .env.example, panduan menjalankan kedua service, OpenAPI dengan server bisnis/auth terpisah dan capability auth yang tersedia/usulan, contoh request/response/cURL, suite integrasi, mode CLI backup/retensi/rekonsiliasi, serta panduan deployment dan restore.

### 16.1 Keputusan yang masih perlu ditetapkan saat implementasi

| Input / keputusan | Dampak | Default rancangan |
| --- | --- | --- |
| URL environment auth/Kulakan dan identitas issuer | Penghubung akun serta konektivitas | Placeholder sampai deployment tersedia |
| Dukungan email/password di auth | Kelengkapan P0 PRD/mockup | Perluasan auth wajib untuk menerima seluruh P0 |
| Penyedia reset email | Lupa password P1 | Belum ditentukan; tidak membuat endpoint yang mengaku mengirim email tanpa provider |
| Format kode transaksi di UI | Lebar nomor pada mockup | Nomor penuh unik server; UI boleh format pendek dengan store context |
| Pemulihan file unduhan setelah retensi | Fitur import dari perangkat | Jalur operator; endpoint upload mandiri fase berikutnya |
| Infrastruktur dan hardware | Target latency/backup | Satu proses per service, volume lokal persisten, benchmark saat implementasi |
| Versi Bun dan digest image yang dipin | Reproducibility, kompatibilitas libc/CPU dan ukuran | Isi referensi image nyata pada implementasi; build release tidak memakai latest |

## 17. Referensi teknis

Referensi berikut mendasari batas teknologi, bukan menyatakan bahwa angka operasional atau implementasi telah diuji:

- [SQLite — Transactions](https://www.sqlite.org/lang_transaction.html): transaksi eksplisit, satu writer, BEGIN IMMEDIATE dan penanganan kontensi.
- [SQLite — Write-Ahead Logging](https://www.sqlite.org/wal.html): perilaku WAL dan batas filesystem satu host.
- [SQLite — Online Backup API](https://www.sqlite.org/backup.html): snapshot database berjalan melalui API backup.
- [SQLite — VACUUM INTO](https://www.sqlite.org/lang_vacuum.html): alternatif snapshot konsisten yang dipakai melalui bun:sqlite untuk backup operasional.
- [Bun — Standalone executable](https://bun.sh/docs/compiler/executables): --compile, target OS/arsitektur dan bundling runtime.
- [Bun — SQLite](https://bun.com/docs/runtime/sqlite): driver bawaan, prepared statement dan transaksi sinkron/immediate.
- [Bun — Express](https://bun.com/guides/ecosystem/express): menjalankan Express pada runtime Bun.
- [Bun — Docker](https://bun.com/guides/ecosystem/docker): alur container dan tahap install/build terpisah.
- [Distroless — dokumentasi resmi](https://github.com/GoogleContainerTools/distroless): varian runtime, nonroot, tanpa shell dan exec entrypoint.
- [RFC 7662 — OAuth 2.0 Token Introspection](https://www.rfc-editor.org/rfc/rfc7662.html): referensi pola pemeriksaan token online; rancangan ini memakai /auth/me yang sudah didokumentasikan, bukan menambahkan klaim endpoint introspection yang belum tersedia.

Detail Google verification, HS256, rotasi refresh dan TTL mengikuti dokumen service auth yang ditautkan pada bagian 1. Implementasi aktual service auth belum diaudit melalui source code pada penyusunan dokumen ini.

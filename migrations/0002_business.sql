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

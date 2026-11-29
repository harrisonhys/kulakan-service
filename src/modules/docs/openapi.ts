/* eslint-disable @typescript-eslint/no-explicit-any */
type S = Record<string, any>;

const ref = (n: string): S => ({ $ref: `#/components/schemas/${n}` });
const obj = (properties: S, required?: string[], extra: S = {}): S => ({
  type: "object",
  properties,
  ...(required ? { required } : {}),
  additionalProperties: false,
  ...extra,
});
const str = (extra: S = {}): S => ({ type: "string", ...extra });
const int = (extra: S = {}): S => ({ type: "integer", ...extra });
const num = (extra: S = {}): S => ({ type: "number", ...extra });
const bool = (): S => ({ type: "boolean" });
const arr = (items: S): S => ({ type: "array", items });
const nullable = (s: S): S => ({ ...s, nullable: true });
const uuid = str({ format: "uuid" });
const date = str({ format: "date", example: "2026-11-28" });
const dateTime = str({ format: "date-time" });
const loose = (description?: string): S => ({ type: "object", ...(description ? { description } : {}) });

const envelope = (data: S, list = false): S => ({
  type: "object",
  properties: {
    data,
    ...(list
      ? {
          meta: obj({ page: int(), limit: int(), total: int(), total_pages: int() }),
          summary: loose("Ringkasan atas seluruh hasil filter"),
        }
      : {}),
    request_id: uuid,
  },
});

const pageParams = [
  { name: "page", in: "query", schema: int({ minimum: 1, default: 1 }) },
  { name: "limit", in: "query", schema: int({ minimum: 1, maximum: 100, default: 20 }) },
];
const query = (name: string, schema: S, description?: string): S => ({ name, in: "query", schema, ...(description ? { description } : {}) });
const pathId = (name = "id"): S => ({ name, in: "path", required: true, schema: uuid });
const idemHeader: S = {
  name: "Idempotency-Key",
  in: "header",
  required: true,
  schema: str({ minLength: 8, maxLength: 128, pattern: "^[A-Za-z0-9_-]+$" }),
  description: "UUID baru per niat operasi. Ulangi key yang sama saat retry setelah timeout.",
};
const errRef = (d: string): S => ({ description: d, content: { "application/json": { schema: ref("Error") } } });

type Op = {
  tag: string;
  summary: string;
  description?: string;
  params?: S[];
  body?: S;
  idem?: boolean;
  public?: boolean;
  status?: string;
  ok?: S;
  okDescription?: string;
  list?: boolean;
  errors?: Record<string, string>;
};

function op(o: Op): S {
  const status = o.status ?? "200";
  const responses: S = {
    [status]: {
      description: o.okDescription ?? "Berhasil",
      ...(o.ok ? { content: { "application/json": { schema: envelope(o.ok, o.list) } } } : {}),
    },
    ...(o.public
      ? {}
      : {
          401: errRef("UNAUTHENTICATED atau ACCESS_TOKEN_EXPIRED"),
          403: errRef("ACCOUNT_DISABLED"),
          429: errRef("RATE_LIMITED"),
          503: errRef("AUTH_SERVICE_UNAVAILABLE atau SERVICE_UNAVAILABLE"),
        }),
  };
  if (o.body || o.params?.some((p) => p.in === "query")) responses["400"] = errRef("VALIDATION_ERROR");
  for (const [code, d] of Object.entries(o.errors ?? {})) responses[code] = errRef(d);
  return {
    tags: [o.tag],
    summary: o.summary,
    ...(o.description ? { description: o.description } : {}),
    ...(o.public ? { security: [] } : { security: [{ bearerAuth: [] }] }),
    parameters: [...(o.idem ? [idemHeader] : []), ...(o.params ?? [])],
    ...(o.body ? { requestBody: { required: true, content: { "application/json": { schema: o.body } } } } : {}),
    responses,
  };
}

const notFound = { 404: "NOT_FOUND" };
const conflict = (...codes: string[]) => ({ 409: codes.join(" / ") });

const phoneDesc = "Nomor Indonesia, dinormalisasi ke E.164 (+62...).";

const schemas: S = {
  Error: obj({
    error: obj({ code: str({ example: "VALIDATION_ERROR" }), message: str(), details: arr(loose()) }),
    request_id: uuid,
  }),
  Store: obj({
    id: uuid, nama_pemilik: str(), no_hp: str(), nama_toko: str(), alamat: str(), timezone: str({ example: "Asia/Jakarta" }),
    version: int(), data_revision: int(), created_at: dateTime, updated_at: dateTime,
  }),
  StoreInput: obj(
    {
      nama_pemilik: str({ minLength: 1, maxLength: 100 }),
      no_hp: str({ description: phoneDesc, example: "085710386548" }),
      nama_toko: str({ minLength: 1, maxLength: 100 }),
      alamat: str({ minLength: 1, maxLength: 500 }),
      version: int({ minimum: 1, description: "Wajib saat memperbarui toko yang sudah ada; jangan dikirim saat membuat." }),
    },
    ["nama_pemilik", "no_hp", "nama_toko", "alamat"],
  ),
  Product: obj({
    id: uuid, nama_produk: str(), jenis_barang: str({ enum: ["kemasan", "curah"] }), satuan: str(), harga_jual: int(), harga_modal: int(),
    stok: num(), batas_stok_menipis: num(), barcode: nullable(str()), is_favorit: bool(), is_aktif: bool(),
    status_stok: str({ enum: ["cukup", "menipis"] }), version: int(), created_at: dateTime, updated_at: dateTime,
  }),
  ProductCreate: obj(
    {
      nama_produk: str({ minLength: 1, maxLength: 150 }),
      jenis_barang: str({ enum: ["kemasan", "curah"] }),
      harga_jual: int({ minimum: 0, maximum: 1000000000 }),
      harga_modal: int({ minimum: 0, maximum: 1000000000 }),
      satuan: str({ minLength: 1, maxLength: 20 }),
      stok_awal: num({ default: 0, description: "Kemasan: bilangan bulat. Curah: maks 3 desimal. 0..1.000.000." }),
      batas_stok_menipis: num({ default: 0 }),
      barcode: nullable(str({ maxLength: 64, description: "ASCII alfanumerik dan - _ . ; string kosong menjadi null." })),
      is_favorit: bool(),
    },
    ["nama_produk", "jenis_barang", "harga_jual", "harga_modal", "satuan"],
  ),
  ProductUpdate: obj(
    {
      nama_produk: str(), jenis_barang: str({ enum: ["kemasan", "curah"] }), harga_jual: int(), harga_modal: int(), satuan: str(),
      batas_stok_menipis: num(), barcode: nullable(str()), is_favorit: bool(), version: int({ minimum: 1 }),
    },
    ["nama_produk", "jenis_barang", "harga_jual", "harga_modal", "satuan", "version"],
  ),
  Movement: obj({
    id: uuid, product_id: uuid, tipe: str({ enum: ["masuk", "keluar"] }), sumber: str({ enum: ["stok_awal", "manual", "penjualan"] }),
    jumlah: num(), stok_sebelum: num(), stok_sesudah: num(), tanggal: date, alasan_sumber: str(), catatan: nullable(str()),
    no_transaksi: nullable(str()), created_at: dateTime,
  }),
  MovementInput: obj(
    {
      product_id: uuid, tipe: str({ enum: ["masuk", "keluar"] }), jumlah: num({ description: "> 0" }),
      tanggal: { ...date, description: "Default hari ini; tidak boleh masa depan." },
      alasan_sumber: str({ minLength: 1, maxLength: 200 }), catatan: nullable(str({ maxLength: 1000 })),
    },
    ["product_id", "tipe", "jumlah", "alasan_sumber"],
  ),
  Customer: obj({
    id: uuid, nama: str(), no_hp: nullable(str()), alamat: nullable(str()), total_sisa_utang: int(), jumlah_tagihan_aktif: int(),
    next_due_date: nullable(date), status: str({ enum: ["tanpa_utang", "belum_lunas", "jatuh_tempo", "lunas"] }),
    version: int(), created_at: dateTime, updated_at: dateTime,
  }),
  CustomerInput: obj(
    { nama: str({ minLength: 1, maxLength: 100 }), no_hp: nullable(str({ description: phoneDesc })), alamat: nullable(str({ maxLength: 500 })), version: int({ minimum: 1, description: "Wajib pada PUT" }) },
    ["nama"],
  ),
  Debt: obj({
    id: uuid, no_utang: str(), customer: obj({ id: uuid, nama: nullable(str()), no_hp: nullable(str()) }), transaction_id: nullable(uuid),
    no_transaksi: nullable(str()), nominal: int(), paid_total: int(), sisa: int(), tanggal_belanja: date, jatuh_tempo: date,
    status: str({ enum: ["lunas", "jatuh_tempo", "belum_lunas"] }), due_today: bool(), days_until_due: int(), catatan: nullable(str()), created_at: dateTime,
  }),
  DebtInput: obj(
    { customer_id: uuid, nominal: int({ minimum: 1 }), tanggal_belanja: { ...date, description: "Default hari ini; tidak boleh masa depan." }, jatuh_tempo: { ...date, description: ">= tanggal_belanja" }, catatan: nullable(str({ maxLength: 1000 })) },
    ["customer_id", "nominal", "jatuh_tempo"],
  ),
  Payment: obj({
    id: uuid, debt_id: uuid, no_utang: str(), nominal: int(), tanggal_bayar: date, metode: str({ enum: ["tunai"] }),
    sumber: str({ enum: ["awal_kasir", "cicilan"] }), catatan: nullable(str()), created_at: dateTime,
  }),
  PaymentInput: obj(
    { nominal: int({ minimum: 1, description: "<= sisa utang" }), tanggal_bayar: { ...date, description: "Default hari ini; >= tanggal_belanja dan <= hari ini." }, metode: str({ enum: ["tunai"] }), catatan: nullable(str({ maxLength: 1000 })) },
    ["nominal"],
  ),
  CheckoutInput: obj(
    {
      customer_id: nullable(uuid),
      metode_bayar: str({ enum: ["tunai", "utang"] }),
      uang_diterima: int({ minimum: 0, description: "tunai: >= total. utang: 0 sampai < total (uang muka)." }),
      jatuh_tempo: { ...date, description: "Wajib untuk utang (>= hari ini); tidak boleh dikirim untuk tunai." },
      items: { type: "array", minItems: 1, maxItems: 100, items: obj({ product_id: uuid, jumlah: num() }, ["product_id", "jumlah"]) },
      expected_total: int({ description: "Opsional. Jika beda dengan hitungan server: 409 PRICE_CHANGED." }),
    },
    ["metode_bayar", "uang_diterima", "items"],
  ),
  Receipt: obj({
    id: uuid, no_transaksi: str(), created_at: dateTime,
    toko: obj({ nama_toko: str(), alamat: str(), no_hp: str() }), pelanggan: obj({ id: nullable(uuid), nama: str() }),
    metode_bayar: str({ enum: ["tunai", "utang"] }), status: str({ enum: ["lunas", "belum_lunas"] }),
    items: arr(obj({ product_id: uuid, nama_produk: str(), jenis_barang: str(), jumlah: num(), satuan: str(), harga_satuan: int(), subtotal: int() })),
    total: int(), uang_diterima: int(), pembayaran_awal: int(), kembalian: int(), utang_awal: int(),
    debt: nullable(obj({ id: uuid, no_utang: str(), nominal: int(), sisa: int(), jatuh_tempo: date, status: str() })),
  }),
  Backup: obj({
    id: uuid, status: str({ enum: ["ready"] }), format_version: int(), data_revision: int(), size_bytes: nullable(int()), sha256: nullable(str()),
    filename: str(), created_at: dateTime, expires_at: dateTime,
  }),
  RestorePreviewRequest: obj({ backup_id: uuid, dry_run: { type: "boolean", enum: [true] } }, ["backup_id", "dry_run"]),
  RestoreCommitRequest: obj(
    {
      backup_id: uuid, dry_run: { type: "boolean", enum: [false] }, restore_request_id: uuid, confirmation_token: str(),
      expected_revision: int(), confirm: { type: "boolean", enum: [true] },
    },
    ["backup_id", "dry_run", "restore_request_id", "confirmation_token", "expected_revision", "confirm"],
  ),
};

const tags = [
  "Health", "Profil & Toko", "Produk", "Stok", "Kasir", "Pelanggan", "Utang & Cicilan", "Dashboard & Laporan", "Cadangan",
];
const [H, PR, P, ST, K, C, D, R, B] = tags as [string, string, string, string, string, string, string, string, string];

const dateParam = (name: string, d: string) => query(name, date, d);

export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "Kulakan API",
    version: "0.2.0",
    description: [
      "Backend bisnis Kulakan (kasir, persediaan, utang pelanggan).",
      "",
      "**Autentikasi:** login dilakukan di service Google Auth terpisah. Kirim access token sebagai `Authorization: Bearer <token>`. Setiap request divalidasi online ke service auth.",
      "",
      "**Konvensi:** JSON snake_case, field tidak dikenal ditolak (400). Uang berupa integer rupiah. Tanggal bisnis `YYYY-MM-DD` zona Asia/Jakarta. Semua response `/api/v1` memakai `Cache-Control: no-store`.",
      "",
      "**Idempotensi:** endpoint pembuatan wajib `Idempotency-Key`. Key sama + isi sama mengembalikan hasil awal (header `Idempotency-Replayed: true`); isi berbeda: 409 `IDEMPOTENCY_CONFLICT`.",
      "",
      "**Konkurensi:** update produk/pelanggan/toko wajib membawa `version`; konflik: 409 `VERSION_CONFLICT`.",
      "",
      "**Alur awal:** `GET /me` → bila `needs_onboarding` isi `PUT /stores/me` → endpoint lain.",
    ].join("\n"),
  },
  servers: [{ url: "/api/v1", description: "API bisnis" }],
  tags: tags.map((name) => ({ name })),
  paths: {
    "/health/live": {
      get: { ...op({ tag: H, summary: "Proses hidup", public: true, ok: loose() }), servers: [{ url: "/" }] },
    },
    "/health/ready": {
      get: {
        ...op({
          tag: H, summary: "Database siap dan status service auth", public: true, ok: loose(),
          description: "503 bila database tidak siap. Status auth di-cache 10 detik dan tidak memengaruhi kode HTTP.",
          errors: { 503: "Database belum siap" },
        }),
        servers: [{ url: "/" }],
      },
    },

    "/me": { get: op({ tag: PR, summary: "Identitas pengguna dan status onboarding", description: "Dapat dipanggil sebelum toko ada. Membuat penghubung `app_users` bila belum ada.", ok: obj({ user: loose(), store: nullable(ref("Store")), needs_onboarding: bool() }) }) },
    "/stores/me": {
      get: op({ tag: PR, summary: "Toko milik pengguna", ok: ref("Store"), errors: { 404: "STORE_NOT_FOUND" } }),
      put: op({
        tag: PR, summary: "Buat toko (onboarding) atau perbarui", body: ref("StoreInput"), ok: ref("Store"), status: "200",
        description: "Tanpa `version` dan toko belum ada: 201. Toko sudah ada: `version` wajib, 200. Dua create bersamaan: yang kalah 409 VERSION_CONFLICT.",
        errors: { 404: "STORE_NOT_FOUND (version dikirim tetapi toko belum ada)", ...conflict("VERSION_CONFLICT") },
      }),
    },

    "/products": {
      get: op({
        tag: P, summary: "Daftar produk", list: true, ok: arr(ref("Product")),
        params: [
          query("q", str({ maxLength: 100 }), "Cari nama atau barcode (literal)"),
          query("filter", str({ enum: ["semua", "favorit", "curah", "menipis"], default: "semua" })),
          query("is_aktif", str({ enum: ["true", "false", "all"], default: "true" })),
          ...pageParams,
        ],
        errors: { 409: "STORE_SETUP_REQUIRED" },
      }),
      post: op({ tag: P, summary: "Tambah produk (dengan stok awal)", idem: true, body: ref("ProductCreate"), status: "201", ok: ref("Product"), errors: conflict("BARCODE_DUPLICATE", "IDEMPOTENCY_CONFLICT", "STORE_SETUP_REQUIRED") }),
    },
    "/products/barcode/{code}": {
      get: op({ tag: P, summary: "Cari produk aktif berdasarkan barcode", params: [{ name: "code", in: "path", required: true, schema: str() }], ok: ref("Product"), errors: notFound }),
    },
    "/products/{id}": {
      get: op({ tag: P, summary: "Detail produk + 5 pergerakan stok terakhir", params: [pathId()], ok: ref("Product"), errors: notFound }),
      put: op({
        tag: P, summary: "Ganti metadata produk", params: [pathId()], body: ref("ProductUpdate"), ok: ref("Product"),
        description: "Stok tidak dapat diubah di sini. Jenis/satuan terkunci setelah ada pergerakan stok.",
        errors: { ...notFound, ...conflict("VERSION_CONFLICT", "BARCODE_DUPLICATE", "PRODUCT_UNIT_LOCKED") },
      }),
    },
    "/products/{id}/status": {
      patch: op({ tag: P, summary: "Aktifkan / nonaktifkan produk", params: [pathId()], body: obj({ is_aktif: bool(), version: int({ minimum: 1 }) }, ["is_aktif", "version"]), ok: ref("Product"), errors: { ...notFound, ...conflict("VERSION_CONFLICT") } }),
    },

    "/stock-movements": {
      get: op({
        tag: ST, summary: "Riwayat pergerakan stok", list: true, ok: arr(ref("Movement")),
        params: [query("product_id", uuid), query("tipe", str({ enum: ["masuk", "keluar"] })), dateParam("from", "Tanggal bisnis awal (inklusif)"), dateParam("to", "Tanggal bisnis akhir (inklusif)"), ...pageParams],
      }),
      post: op({
        tag: ST, summary: "Catat stok masuk/keluar manual", idem: true, body: ref("MovementInput"), status: "201", ok: loose("Movement + produk terkini"),
        errors: { ...notFound, ...conflict("STOCK_INSUFFICIENT", "PRODUCT_INACTIVE", "IDEMPOTENCY_CONFLICT") },
      }),
    },

    "/transactions": {
      get: op({
        tag: K, summary: "Riwayat transaksi", list: true, ok: arr(obj({ id: uuid, no_transaksi: str(), created_at: dateTime, pelanggan: loose(), jumlah_jenis_produk: int(), total: int(), metode_bayar: str(), status: str({ enum: ["lunas", "belum_lunas"] }) })),
        description: "from/to default hari ini, maksimum rentang 366 hari. `metode` mengacu metode saat checkout.",
        params: [query("q", str({ maxLength: 100 }), "No. transaksi atau nama pelanggan"), dateParam("from", "Tanggal lokal awal"), dateParam("to", "Tanggal lokal akhir"), query("metode", str({ enum: ["semua", "tunai", "utang"], default: "semua" })), ...pageParams],
      }),
      post: op({
        tag: K, summary: "Checkout (tunai, utang penuh, atau utang sebagian)", idem: true, body: ref("CheckoutInput"), status: "201", ok: ref("Receipt"),
        description: "Server menghitung harga, total, kembalian, dan sisa utang. Atomik: gagal di tengah membatalkan seluruh penjualan.",
        errors: { ...notFound, ...conflict("STOCK_INSUFFICIENT", "PRICE_CHANGED", "PRODUCT_INACTIVE", "IDEMPOTENCY_CONFLICT", "IDEMPOTENCY_KEY_RETIRED") },
      }),
    },
    "/transactions/{id}": { get: op({ tag: K, summary: "Detail transaksi / struk", params: [pathId()], ok: ref("Receipt"), errors: notFound }) },

    "/customers": {
      get: op({
        tag: C, summary: "Daftar pelanggan", list: true, ok: arr(ref("Customer")),
        description: "Tanpa `status` mencakup semua pelanggan (cocok untuk pemilihan di kasir). Summary global: total_sisa_utang, jumlah_pelanggan_berutang, jumlah_pelanggan_jatuh_tempo_hari_ini, jumlah_pelanggan_hasil_filter.",
        params: [query("q", str({ maxLength: 100 })), query("status", str({ enum: ["belum_lunas", "jatuh_tempo", "lunas"] })), ...pageParams],
      }),
      post: op({ tag: C, summary: "Tambah pelanggan", idem: true, body: ref("CustomerInput"), status: "201", ok: ref("Customer"), errors: conflict("IDEMPOTENCY_CONFLICT") }),
    },
    "/customers/{id}": {
      get: op({ tag: C, summary: "Detail pelanggan + agregat utang", params: [pathId()], ok: ref("Customer"), errors: notFound }),
      put: op({ tag: C, summary: "Ubah pelanggan", params: [pathId()], body: ref("CustomerInput"), ok: ref("Customer"), errors: { ...notFound, ...conflict("VERSION_CONFLICT") } }),
    },

    "/debts": {
      get: op({
        tag: D, summary: "Daftar utang", list: true, ok: arr(ref("Debt")),
        description: "`status=belum_lunas` berarti semua tagihan terbuka (termasuk yang jatuh tempo).",
        params: [query("customer_id", uuid), query("status", str({ enum: ["belum_lunas", "jatuh_tempo", "lunas", "semua"], default: "belum_lunas" })), query("q", str({ maxLength: 100 })), ...pageParams],
      }),
      post: op({ tag: D, summary: "Catat utang manual", idem: true, body: ref("DebtInput"), status: "201", ok: ref("Debt"), description: "Tidak mengubah stok, penjualan, atau laba.", errors: { ...notFound, ...conflict("IDEMPOTENCY_CONFLICT") } }),
    },
    "/debts/{id}": { get: op({ tag: D, summary: "Detail utang + 20 pembayaran terbaru", params: [pathId()], ok: ref("Debt"), errors: notFound }) },
    "/debts/{id}/payments": {
      post: op({
        tag: D, summary: "Catat cicilan", idem: true, params: [pathId()], body: ref("PaymentInput"), status: "201",
        ok: obj({ payment: ref("Payment"), debt: loose(), customer_summary: loose() }),
        errors: { ...notFound, ...conflict("DEBT_ALREADY_PAID", "IDEMPOTENCY_CONFLICT") },
      }),
    },
    "/debt-payments": {
      get: op({ tag: D, summary: "Riwayat pembayaran", list: true, ok: arr(ref("Payment")), params: [query("debt_id", uuid), query("customer_id", uuid), ...pageParams], errors: notFound }),
    },

    "/dashboard": { get: op({ tag: R, summary: "Beranda", description: "`date` hanya memfilter ringkasan penjualan; stok menipis dan utang jatuh tempo adalah kondisi saat ini.", params: [dateParam("date", "Default hari ini")], ok: loose() }) },
    "/reports/daily": { get: op({ tag: R, summary: "Laporan harian", params: [dateParam("date", "Default hari ini")], ok: loose() }) },
    "/reports/monthly": { get: op({ tag: R, summary: "Laporan bulanan + rekap piutang", params: [query("month", str({ pattern: "^\\d{4}-\\d{2}$", example: "2026-11" }), "Default bulan ini")], ok: loose() }) },
    "/reports/sales-trend": {
      get: op({ tag: R, summary: "Tren penjualan harian (zero-fill)", params: [query("days", int({ minimum: 1, maximum: 31, default: 6 })), dateParam("end_date", "Default hari ini")], ok: loose() }),
    },

    "/backup": {
      get: op({ tag: B, summary: "Daftar cadangan toko", list: true, ok: obj({ latest: nullable(ref("Backup")), backups: arr(ref("Backup")) }), params: pageParams, errors: { 503: "Fitur cadangan belum dikonfigurasi" } }),
      post: op({ tag: B, summary: "Buat cadangan toko", idem: true, status: "201", ok: ref("Backup"), errors: { 413: "BACKUP_TOO_LARGE", ...conflict("IDEMPOTENCY_CONFLICT") } }),
    },
    "/backup/{id}/download": {
      get: {
        ...op({ tag: B, summary: "Unduh file cadangan (JSON bertanda tangan)", params: [pathId()], errors: notFound }),
        responses: {
          200: { description: "Attachment JSON", content: { "application/json": { schema: loose() } } },
          404: errRef("NOT_FOUND"),
          401: errRef("UNAUTHENTICATED"),
        },
      },
    },
    "/restore": {
      post: op({
        tag: B, summary: "Pulihkan cadangan (dua fase)",
        description: "Fase 1 `dry_run:true` mengembalikan `confirmation_token` (5 menit, sekali pakai) dan ringkasan. Fase 2 `dry_run:false` memerlukan `Idempotency-Key`, token, `expected_revision` dan `confirm:true`. Mengganti data bisnis toko di server untuk semua perangkat.",
        params: [{ ...idemHeader, required: false, description: "Wajib pada fase commit (dry_run:false)." }],
        body: { oneOf: [ref("RestorePreviewRequest"), ref("RestoreCommitRequest")] },
        ok: loose("Preview: restore_request_id, confirmation_token, expires_at, expected_revision, summary, warnings. Commit: restored_at, data_revision, requires_reload."),
        errors: { 400: "BACKUP_INVALID / RESTORE_CONFIRMATION_INVALID", ...notFound, ...conflict("RESTORE_STALE_PREVIEW", "IDEMPOTENCY_KEY_RETIRED") },
      }),
    },
  },
  components: {
    securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Access token dari service Google Auth." } },
    schemas,
  },
};

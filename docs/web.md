# Halaman web Kulakan

Halaman profil dan laporan tersedia di `/` pada server Kulakan. Siapkan service autentikasi yang menyediakan `POST /api/v1/auth/google` dan `GET /api/v1/auth/me`, lalu atur `AUTH_BASE_URL`, `AUTH_ISSUER_ID`, dan `GOOGLE_WEB_CLIENT_ID` di environment server. Client ID harus berupa OAuth 2.0 Web client yang diterima oleh service autentikasi; tambahkan origin halaman (misalnya `http://localhost:3001`) ke Authorized JavaScript origins pada konfigurasi Google. Jalankan migrasi dan server sesuai konfigurasi proyek, kemudian buka origin tersebut di browser. Gunakan HTTPS untuk deployment publik.

Toko harus sudah dibuat melalui aplikasi atau API sebelum laporan dapat ditampilkan. Access token disimpan hanya di memori halaman; ketika halaman dimuat ulang atau sesi kedaluwarsa, pengguna perlu masuk kembali. Tombol keluar menghapus token dari halaman, tetapi tidak mencabut sesi pada service autentikasi.

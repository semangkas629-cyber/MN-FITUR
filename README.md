# MN FITUR v0.3.0 — dashboard laporan penggunaan lokal

Aplikasi Android Kotlin + Jetpack Compose. Minimum SDK 33, target/compile SDK 35, Java 17.

## Fitur aplikasi
- Dashboard perangkat dan laporan penggunaan aplikasi lokal melalui Usage Access yang diaktifkan pengguna. Laporan menampilkan total waktu tercatat dan indikator perbandingan aplikasi teratas.
- Pairing REST API: host membuat kode, tamu memindai QR atau memasukkan kode, host menyetujui, dan sesi dapat dicabut.
- Token pairing disimpan terenkripsi dengan AES-GCM dan Android Keystore.
- Daftar perangkat menampilkan peran host/tamu dan status online/offline berdasarkan heartbeat.
- Aplikasi mengirim heartbeat setiap 45 detik selama sesi aktif dan layar aplikasi masih berjalan. Server menganggap perangkat online jika heartbeat diterima dalam 90 detik terakhir.
- Host dapat memutus perangkat tamu secara individual; sesi host tetap aktif. Tamu yang diputus tidak dapat lagi memakai token sesi tersebut.
- Endpoint riwayat menyimpan hingga 100 peristiwa terakhir di server dan menampilkan maksimal 30 entri untuk host yang sedang terautentikasi.
- Backend Node.js tanpa dependensi eksternal.

## Menjalankan tes backend
Butuh Node.js 20 atau lebih baru:
```bash
cd backend
npm test
npm start
```

## Penyimpanan backend terenkripsi
Backend dapat menyimpan undangan, sesi, dan riwayat ke file terenkripsi AES-256-GCM. Sebelum menjalankan server, atur environment variable:
```bash
# Buat key 32 byte (64 karakter hex) dan simpan sebagai secret di hosting:
MN_FITUR_STATE_KEY=<64-karakter-hex-rahasia>
# Opsional: lokasi file state terenkripsi
MN_FITUR_STATE_FILE=/lokasi/aman/mn-fitur-state.enc
```
Jika `MN_FITUR_STATE_KEY` tidak valid atau tidak tersedia, persistence dinonaktifkan dan state hanya berada di memori. Jangan menaruh key di source code, APK, repository, atau membagikannya. Kehilangan key membuat file state tidak dapat dipulihkan. File state ditulis dengan permission terbatas pada sistem yang mendukung permission POSIX.

## Menjalankan pairing dua HP
1. Deploy folder `backend/` ke server Node.js yang dapat diakses kedua HP dan pasang HTTPS.
2. Atur `MN_FITUR_STATE_KEY` di secret/environment hosting agar state tersimpan terenkripsi.
3. Buka MN FITUR pada kedua HP dan masukkan URL backend HTTPS yang sama.
4. Di HP host, buat undangan dan bagikan QR/kode.
5. Di HP tamu, pindai QR atau masukkan kode, lalu kirim permintaan.
6. Host memeriksa nama perangkat dan menyetujuinya.
7. Saat aplikasi berjalan, kedua perangkat mengirim heartbeat setiap 45 detik. Status menjadi offline setelah tidak ada heartbeat selama 90 detik.
8. Host dapat menekan **Putuskan** pada perangkat tamu untuk memutus tamu saja, atau **Cabut sesi / putuskan** untuk mencabut seluruh sesi.

## Endpoint tambahan (fitur backend pairing)
- `POST /v1/session/heartbeat` — memperbarui heartbeat perangkat yang terautentikasi.
- `DELETE /v1/session/devices/guest` — hanya host yang boleh memutus perangkat tamu.
- `GET /v1/session/history` — membaca riwayat untuk host dari sesi aktif.

## Batasan keamanan dan implementasi
- Backend tetap MVP: belum memiliki database eksternal, rate limiting, proteksi brute force, audit log operasional, rotasi/recovery token, maupun high availability.
- File state terenkripsi melindungi data saat tersimpan, tetapi deployment tetap harus memakai HTTPS, secret manager, backup aman, dan pembatasan akses server.
- Heartbeat Android berjalan saat aplikasi masih hidup/terkomposisi. Android dapat menunda pekerjaan jaringan saat aplikasi di latar belakang atau perangkat masuk mode hemat daya; status offline berarti server tidak menerima heartbeat dalam jendela 90 detik, bukan bukti perangkat mati.
- Riwayat saat ini adalah riwayat event sesi yang disimpan server, bukan log seluruh aktivitas perangkat.
- Pairing hanya menghubungkan identitas sesi. Lokasi, kamera, mikrofon, dan berbagi layar belum diimplementasikan. Fitur pemantauan lanjutan harus transparan, meminta izin Android, menampilkan indikator, dan menyediakan kontrol berhenti yang jelas.
- Build APK dan pengujian runtime pada perangkat nyata masih perlu dilakukan di Android Studio.

## Build Android
Buka proyek di Android Studio yang mendukung Android Gradle Plugin 8.7.3, pasang Android SDK 35, lalu jalankan `:app:assembleDebug`. APK debug akan berada di `app/build/outputs/apk/debug/` setelah build berhasil.


## Catatan v0.3.0 — laporan penggunaan
- Laporan 24 jam dibaca langsung di perangkat melalui Android UsageStatsManager setelah pengguna mengaktifkan Usage Access dari pengaturan Android.
- Dialog laporan menampilkan total waktu foreground yang tercatat dan bar perbandingan aplikasi teratas. Angka ini merupakan agregasi UsageStats Android dan bukan pengukuran aktivitas server.
- Data laporan **belum dikirim atau disinkronkan ke perangkat Host**. Tidak ada endpoint upload laporan pada versi ini. Pengiriman lintas perangkat memerlukan persetujuan eksplisit, pengaturan retensi, dan mekanisme hapus data sebelum diaktifkan.
- Versi aplikasi dinaikkan menjadi 0.3.0 (versionCode 11).

## v0.3.1 — laporan bersama 48 jam
- Grafik/ringkasan lokal membaca Usage Access untuk rentang 48 jam terakhir.
- Kedua peran (host dan tamu) dapat memilih persetujuan pada perangkat masing-masing untuk mengirim ringkasan penggunaan ke sesi tertaut.
- Kedua perangkat dapat membaca laporan bersama melalui `GET /v1/session/usage`.
- Laporan server otomatis dibersihkan setelah 48 jam saat API menerima request berikutnya; laporan disimpan dalam state terenkripsi bila `MN_FITUR_STATE_KEY` dikonfigurasi.
- Persetujuan bersifat per perangkat dan tidak otomatis mengaktifkan pengiriman. Cabut persetujuan dengan mematikan checkbox; laporan yang sudah dikirim akan kedaluwarsa otomatis setelah 48 jam.
- Data penggunaan hanya mencakup nama aplikasi dan durasi foreground; tidak mengumpulkan isi pesan, kata sandi, atau aktivitas layar.


## v0.3.2 — Aktivasi izin laporan secara opsional
- Fitur laporan aktivitas memiliki sakelar ON/OFF dan tersimpan pada perangkat.
- Saat OFF, aplikasi tidak menjalankan pembacaan UsageStats atau pengiriman laporan; tampilan laporan lokal dan bersama dibersihkan dari layar.
- Saat ON, pengguna diarahkan ke pengaturan Usage Access Android bila izin belum diberikan. Izin khusus ini tetap harus disetujui pengguna melalui Android.
- Data lokal hanya dibaca ketika pengguna meminta/memperbarui laporan atau menekan tombol bagikan; tidak ada pengambilan berkala di latar belakang.
- Berbagi ke perangkat tertaut tetap memerlukan persetujuan terpisah pada perangkat pengirim.


## v0.3.3 — Grafik dan pengelolaan laporan bersama
- Laporan bersama menyimpan ringkasan durasi per jam untuk rentang 48 jam.
- Dashboard membandingkan laporan terbaru Host dan Tamu serta total gabungan tanpa menjumlahkan snapshot lama berulang kali.
- Grafik batang 48 jam menampilkan durasi gabungan per jam.
- Host maupun Tamu dapat menghapus seluruh laporan sesi bersama melalui konfirmasi.
- Backend membersihkan laporan yang melewati 48 jam saat menerima permintaan dan melalui timer berkala setiap jam.
- Pengambilan laporan tetap opsional; pembacaan lokal hanya dilakukan ketika fitur aktif dan izin Usage Access tersedia.

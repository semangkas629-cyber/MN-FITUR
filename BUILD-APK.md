# Build APK MN FITUR

## Cara otomatis (disarankan)

Project ini menyertakan workflow GitHub Actions di `.github/workflows/build-debug-apk.yml`.

1. Upload/push seluruh folder project ke repository GitHub milik Anda.
2. Buka tab **Actions** pada repository.
3. Pilih **Build MN FITUR debug APK** lalu tekan **Run workflow** (atau tunggu build berjalan setelah push ke branch `main`/`master`).
4. Setelah status workflow **Success**, buka hasil run dan unduh artifact **MN-FITUR-debug-apk**.
5. Ekstrak artifact ZIP. File di dalamnya bernama `app-debug.apk`.
6. Pindahkan APK ke perangkat Android dan izinkan instalasi dari sumber tersebut bila Android memintanya.

APK debug ditandatangani otomatis oleh Android Gradle Plugin untuk pengujian. Jangan distribusikan sebagai rilis produksi.

## Build lokal dengan Android Studio

- Gunakan JDK 17.
- Install Android SDK Platform 35 dan Build Tools 35.0.0.
- Buka folder project ini di Android Studio, tunggu Gradle Sync selesai.
- Pilih **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
- Hasil debug APK: `app/build/outputs/apk/debug/app-debug.apk`.

## Catatan

Target project: Android 13+ (minSdk 33), compile/target SDK 35, versi aplikasi 0.3.3.
Workflow membuat **debug APK**, bukan release APK. Untuk rilis publik diperlukan konfigurasi signing key/release tersendiri dan pengujian di perangkat nyata.

<img src="app/logo.svg" width="96" alt="Logo Bengkel Bata">

# Bengkel Bata

Simulator rakit bata 3D di browser. Isinya 7.651 bentuk part dari pustaka LDraw, sambungan yang menempel seperti aslinya, motor dan gir yang berputar, mode pose, 16 set dengan panduan langkah, dan pengambil set resmi dari [LDraw Official Model Repository](https://library.ldraw.org/omr) (OMR).

## Menjalankan

**Online:** nyalakan GitHub Pages (Settings, Pages, branch `main`, folder `/ (root)`). Aplikasinya langsung jalan tanpa server. Set resmi bisa dicari dan dilihat di sana. Tanpa perantara, berkasnya diunduh dulu lalu dimasukkan sendiri, karena situs OMR tidak mengizinkan situs lain membacanya langsung. Untuk impor sekali klik, lihat bagian berikut.

### Impor sekali klik di versi online

Folder `worker/` berisi perantara kecil untuk Cloudflare Workers. Ia hanya meneruskan berkas model dari OMR.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zer0braincell-001/brick-builder/tree/main/worker)

Setelah jadi, isi alamatnya di `app/js/config.js`. Kalau situsnya pindah alamat, ubah `ALLOWED` di `worker/wrangler.jsonc`.

**Di komputer sendiri:** set resmi masuk dengan sekali klik. Butuh [Node.js](https://nodejs.org) 18 atau lebih baru. Tidak ada paket yang perlu dipasang.

```
npm start
```

Di Windows, cukup klik dua kali `start.cmd`. Jendela hitamnya jangan ditutup selama aplikasinya dipakai.

Buka http://localhost:5178. Kalau port itu terpakai: `PORT=5180 npm start` (di PowerShell: `$env:PORT=5180; npm start`).

## Mengambil set resmi

1. Klik **Set**, lalu **Set resmi (OMR)**.
2. Cari nama, nomor, atau tahun, lalu klik **Lihat** untuk melihat gambarnya.
3. Klik **Impor**. Setnya masuk ke **Koleksi saya**, siap dirakit atau dibuka.

Saat pertama kali dijalankan, server menyusun daftar sekitar 1.500 set. Ini makan waktu kira-kira satu menit karena halamannya dibaca pelan-pelan supaya tidak membebani situs LDraw. Daftar disimpan di `.cache/` dan diperbarui seminggu sekali. Setiap model juga cukup diunduh sekali. Untuk memaksa pembaruan, buka http://localhost:5178/api/omr/refresh.

OMR tidak punya API publik. Server membaca halaman daftarnya dan mengambil model dari alamat yang dipakai penampil 3D situs itu, jadi bagian ini bisa rusak kalau situsnya berubah. Pembacanya ada di `omr.mjs`.

Server hanya menerima koneksi dari komputer ini. Versi online memakai daftar set yang disimpan di `app/data/omr.json`. Untuk memperbaruinya: `node tools/omr-index.mjs`.

## Isi repo

| Folder | Isi |
|---|---|
| `app/` | Aplikasinya: HTML dan JavaScript biasa, tanpa proses build |
| `app/js/library.js` | Membaca data part, membuat mesh, mencocokkan sambungan |
| `app/js/world.js` | Model, tabrakan, penempelan, sendi, berkas LDraw |
| `app/js/motion.js` | Motor, gir, dan roda |
| `app/js/app.js` | Tampilan dan interaksi |
| `app/data/` | Part dan set yang sudah dikemas |
| `server.mjs`, `omr.mjs` | Server lokal dan konektor OMR |
| `tools/library/` | Membuat ulang data part |
| `tools/sets/` | Membuat dan memeriksa set bawaan |

## Memperbarui part

Data sekarang berasal dari rilis LDraw 2026-11 ([repo resminya](https://github.com/ldraw-org/official-library)) ditambah part tidak resmi sampai Januari 2023. Part yang dipakai set tapi jarang dicari orang (bagian dalam, cetakan lama, segmen selang, stiker) ikut dikemas, tapi tidak muncul di daftar. Bentuk khusus yang tertanam di berkas set dibaca langsung dari berkasnya. Part bermotif cetak memakai bentuk polosnya.

Untuk memakai yang terbaru:

1. Unduh `complete.zip` dari [halaman pembaruan LDraw](https://library.ldraw.org/updates?latest), lalu ekstrak.
2. `git clone https://github.com/RolandMelkert/LDCadShadowLibrary`
3. `pip install numpy`
4. `python3 tools/library/build.py --ldraw ldraw --shadow LDCadShadowLibrary`

## Tes

```
npm test
```

## Lisensi

Data part dan sambungan punya lisensi sendiri dan harus tetap dicantumkan sumbernya. Lihat [NOTICE.md](NOTICE.md). Lisensi untuk kode aplikasinya belum ditentukan.

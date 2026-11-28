# Akses billing dari luar jaringan (PC tetap menyala)

Aplikasi tetap berjalan di PC Anda di `http://localhost:3000`. Yang ditambahkan hanya
sebuah terowongan dari internet ke port tersebut. **PC harus menyala dan tidak sleep.**

Pilih salah satu opsi di bawah. Keduanya gratis.

---

## Opsi A — Tailscale Funnel (paling cepat)

Kelebihan: tidak mengubah DNS `kaliwarunet.my.id`, tidak perlu pindah nameserver,
tidak perlu membuka port di router. Alamat yang dipakai: `https://<nama-pc>.<tailnet>.ts.net`.

Catatan: Funnel masih berstatus beta, tetapi tersedia di semua paket Tailscale
termasuk yang gratis.

### Langkah

1. Install [Tailscale for Windows](https://tailscale.com/download/windows), lalu login.
2. Di admin console:
   - **DNS** → aktifkan **MagicDNS** dan **HTTPS**.
   - **Access Controls** → klik **Add Funnel to policy**.
3. Pastikan aplikasi billing berjalan di `http://localhost:3000`.
4. Buka **PowerShell sebagai Administrator** di folder proyek, lalu jalankan:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\deploy\tailscale\setup-funnel.ps1 -Port 3000
   ```

   Skrip ini mengecek login Tailscale, menyalakan Funnel, dan menampilkan statusnya.
5. Buka alamat `https://<nama-pc>.<tailnet>.ts.net` dari HP memakai **data seluler**
   (bukan WiFi yang sama dengan PC).
6. Set di `.env`:

   ```env
   TRUST_PROXY="true"
   ```

   Lalu restart aplikasi billing.

### Menghentikan / mengubah

```powershell
# Lihat konfigurasi
tailscale serve status

# Hapus Funnel
tailscale funnel reset

# Ganti port target
powershell -ExecutionPolicy Bypass -File .\deploy\tailscale\setup-funnel.ps1 -Port 3000
```

---

## Opsi B — Cloudflare Tunnel (memakai domain sendiri)

Hasil akhir: `https://billing.kaliwarunet.my.id`.

**Penting:** saat ini `kaliwarunet.my.id` mengarah ke GitHub Pages
(`185.199.109.153`) dan `www` ke `richopctn.github.io` untuk halaman isolir.
**Jangan arahkan hostname utama ke tunnel.** Cukup daftarkan subdomain `billing`.

### Langkah

1. Buat akun Cloudflare, **Add Site** → `kaliwarunet.my.id`.
2. Ganti nameserver domain di registrar ke nameserver yang diberikan Cloudflare.
   Tunggu sampai status domain menjadi **Active**. Record A/CNAME lama akan diimpor;
   biarkan tetap ada.
3. Download [`cloudflared.exe`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
   dan simpan misalnya di `C:\cloudflared\cloudflared.exe`.
4. Pastikan aplikasi billing berjalan di `http://localhost:3000`.
5. Buka **PowerShell sebagai Administrator** di folder proyek:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\deploy\cloudflared\install-tunnel.ps1 `
     -Hostname billing.kaliwarunet.my.id `
     -TunnelName billing `
     -CloudflaredPath C:\cloudflared\cloudflared.exe
   ```

   Skrip melakukan: login Cloudflare, membuat tunnel, menulis
   `%USERPROFILE%\.cloudflared\config.yml`, menambahkan record DNS `billing`, dan
   memasang `cloudflared` sebagai Windows service.
6. Set di `.env`:

   ```env
   TRUST_PROXY="true"
   ```

   Lalu restart aplikasi billing.
7. Uji dari HP memakai data seluler: `https://billing.kaliwarunet.my.id`.

### Opsi proteksi tambahan

Cloudflare Zero Trust (Free, hingga 50 user) bisa mewajibkan OTP email sebelum
membuka halaman login. Aktifkan **Access → Applications → Add an application →
Self-hosted** untuk hostname `billing.kaliwarunet.my.id`.

### Kalau gagal

- `cloudflared tunnel list` — pastikan tunnel bernama `billing` ada.
- `cloudflared tunnel route dns billing billing.kaliwarunet.my.id --overwrite-dns`
  — jika record DNS sudah ada.
- `cloudflared --config %USERPROFILE%\.cloudflared\config.yml tunnel run billing`
  — jalankan foreground untuk melihat error.
- `cloudflared service status` — cek service Windows.

### Implementasi yang aktif di PC ini

Detail tunnel (ID, token, path file, dan nameserver) sengaja **tidak dicantumkan di
repositori publik**. Simpan informasi tersebut secara lokal, misalnya di catatan
pribadi atau dashboard Cloudflare Anda. Prinsipnya:

- Tunnel dibuat lewat dashboard Cloudflare (**Networking → Tunnels → Create Tunnel**)
  dengan mode remot, sehingga tidak perlu `cert.pem` dan tidak perlu hak Administrator
  untuk `service install`.
- Route hostname billing diarahkan ke `http://localhost:3000`.
- Token disimpan di luar repo (misalnya `%USERPROFILE%\.cloudflared\tunnel-token.txt`)
  dengan akses hanya untuk user saat ini.
- Proses dijalankan otomatis saat PC reboot memakai `cloudflared tunnel run --token-file ...`.

Agar tunnel + billing hidup otomatis setelah PC reboot (tanpa perlu login user),
jalankan **PowerShell sebagai Administrator** sekali:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\setup-boot-autostart.ps1
```

Skrip itu juga mengurutkan ulang DNS resolver PC agar tidak lagi menggunakan
resolver lama yang masih mengembalikan IP GitHub Pages.
---

## Sebelum dibuka ke publik

1. **Ganti password admin bawaan segera setelah login.**
   Setelah login, gunakan menu **Manajemen admin → Ubah password saya**. Bisa juga
   lewat CLI:

   ```bash
   npm run admin:password -- NAMA_ADMIN password-baru-anda
   ```

   `ADMIN_PASSWORD` di `.env` hanya dipakai saat `npm run seed`, jadi tidak wajib
   diubah, namun sebaiknya disamakan.
2. Jangan pernah expose port `3000` ke internet. Akses hanya lewat Funnel/Tunnel.
3. Pastikan Windows tidak sleep saat PC ditinggal.
4. Backup database tetap berjalan otomatis ke `backups/`; sebaiknya salin juga ke
   penyimpanan lain secara berkala.
5. Redirect isolir `IP_SERVER_BILLING:8081` tetap berfungsi karena aplikasinya masih di PC.
   Halaman `https://kaliwarunet.my.id/isolir.html` tidak terpengaruh oleh tunnel.

---

## Verifikasi cepat

Dari HP dengan data seluler:

| URL | Diharapkan |
| --- | --- |
| `https://<nama-pc>.<tailnet>.ts.net` atau `https://billing.kaliwarunet.my.id` | Halaman login billing |
| `/api/health` atau halaman utama | Status 200 / tampil |
| `https://kaliwarunet.my.id/isolir.html` | Halaman isolir tetap normal |

Jika halaman login muncul tetapi traffic tidak live, cek `TRUST_PROXY="true"` dan
restart aplikasi.

---

## Menu billing yang tersedia

Selain Dashboard, Pelanggan, Pembayaran, Paket, Router, dan Log aktivitas, sidebar
sekarang memuat:

| Menu | Fungsi |
| --- | --- |
| **Tagihan & invoice** | Menampilkan tagihan per pelanggan (lunas / jatuh tempo / belum bayar), detail invoice, dan cetak/simpan PDF. Identitas ISP, rekening, dan catatan invoice diambil dari Pengaturan aplikasi. |
| **Laporan keuangan** | Filter rentang tanggal, grafik pendapatan harian, ringkasan per bank dan per pelanggan, serta ekspor CSV. Hanya pembayaran berstatus `APPROVED` yang dihitung sebagai pendapatan. |
| **Backup & pulihkan** | Membuat backup database/semua router, mengunduh atau menghapus arsip, dan memulihkan database dari file `.db`. Secara default akun admin **tidak** ditimpa agar tidak terkunci; centang opsi hanya jika ingin memulihkan akun juga. |
| **Pengaturan aplikasi** | Nama/alamat/telepon ISP, rekening transfer, instruksi pembayaran, prefix nomor invoice, dan status lingkungan (isolasi, backup, Telegram, proxy). Perubahan disimpan ke tabel `Setting`, bukan `.env`. |
| **Manajemen admin** | Tambah/edit/hapus akun admin, ubah role, dan ubah password akun yang sedang login. Akun admin utama sengaja tidak bisa dihapus dari UI. |

Catatan pemulihan: restore hanya mengganti data di database aplikasi. Queue dan
address-list RouterOS **tidak** diubah, jadi nama queue dan IP static pelanggan
tetap aman. Setelah restore, jalankan sinkronisasi pelanggan bila perlu.

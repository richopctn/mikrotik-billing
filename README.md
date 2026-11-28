# MikroTik Billing

Sistem billing pelanggan **static IP** yang terintegrasi dengan **MikroTik RouterOS 6 dan RouterOS 7** melalui **API socket** (port 8728 / API-SSL 8729). Dibangun dengan **Node.js + TypeScript + Express + Prisma**.

## Fitur

- Manajemen **router MikroTik** (multi-router), koneksi diuji lewat API socket.
- Manajemen **paket** (harga, masa aktif, `max-limit`, burst).
- Manajemen **pelanggan static IP**: kode unik, IP, router, paket, status, masa aktif.
- **Auto provisioning** ke RouterOS:
  - aktif → masuk `address-list` aktif + `queue simple` aktif;
  - expired/suspend → keluar dari list aktif, masuk `address-list` expired, queue di-disable;
  - hapus pelanggan → entri router dibersihkan.
- **Pembayaran manual** dengan upload bukti bayar dan verifikasi admin.
- Pembayaran disetujui → masa aktif diperpanjang otomatis **tanpa memotong** sisa masa aktif.
- **Job jatuh tempo** otomatis tiap 60 detik (bisa diatur).
- Endpoint **publik** untuk pelanggan mengirim bukti bayar memakai kode pelanggan.
- Dashboard ringkas dengan **traffic live** (rate uplink/interface dan pelanggan teraktif dari `/interface/print` + `/queue/simple/print`, di-poll tiap 5 detik).
- Audit log, autentikasi JWT, password router dienkripsi AES-256-GCM.
- UI web sederhana di `public/`.

## Arsitektur singkat

```
Browser / API client
        |
   Express (JWT)
        |
   Services (Prisma -> SQLite/MySQL/Postgres)
        |
   MikroTik provisioner
        |
   node-routeros (API socket 8728 / API-SSL 8729)
        |
   ROS 6 / ROS 7
   /ip/firewall/address-list  +  /queue/simple
```

ROS 6 dan ROS 7 sama-sama mendukung menu `/ip/firewall/address-list` dan `/queue/simple` lewat protokol API, sehingga satu implementasi provisioner dipakai untuk keduanya.

## Persiapan

### 1. Prasyarat

- Node.js **>= 18.18** (disarankan Node 20)
- npm
- Router MikroTik dengan API service aktif
- Git (untuk push ke GitHub)

### 2. Siapkan user API di MikroTik

Masuk lewat WinBox/SSH dan jalankan:

```routeros
/user group add name=billing policy=read,write,api
/user add name=billing password="GANTI_PASSWORD" group=billing

/ip service set api disabled=no port=8728
# Batasi akses hanya dari IP server billing (disarankan):
/ip service set api address=10.0.0.2/32
```

Untuk **API-SSL** (disarankan, terutama ROS 7):

```routeros
/ip service set api-ssl disabled=no port=8729
/ip service set api-ssl address=10.0.0.2/32
```

Siapkan juga address-list dan rule firewall contoh:

```routeros
/ip firewall address-list
add list=billing-active address=192.168.1.10 comment="contoh pelanggan aktif"
add list=billing-expired address=192.168.1.11 comment="contoh pelanggan expired"

/ip firewall filter
add chain=forward action=drop src-address-list=billing-expired \
    place-before=0 comment="Billing: blokir pelanggan expired"
```

> Sesuaikan rule firewall dengan topologi Anda. Aplikasi hanya mengelola isi address-list dan queue, bukan seluruh konfigurasi firewall.

### 3. Install aplikasi

```bash
cd mikrotik-billing
npm install
cp .env.example .env
```

Generate kunci rahasia:

```bash
# ENCRYPTION_KEY (harus 64 hex karakter)
openssl rand -hex 32

# JWT_SECRET (minimal 32 karakter)
openssl rand -base64 48
```

Edit `.env`, minimal ganti `JWT_SECRET`, `ENCRYPTION_KEY`, `ADMIN_PASSWORD`, dan `DATABASE_URL` bila perlu.

```bash
npx prisma generate
npx prisma migrate dev --name init
npm run seed
npm run dev
```

Buka `http://localhost:3000`, login dengan `ADMIN_USERNAME` / `ADMIN_PASSWORD` dari `.env`.

## Konfigurasi di aplikasi

1. Menu **Router** → tambahkan router:
   - Nama, host/IP, port (8728 untuk API, 8729 untuk API-SSL)
   - User & password API
   - Centang **Use TLS** bila memakai API-SSL
   - Nama address-list aktif/expired dan prefix queue
   - Klik **Test** untuk memastikan koneksi berhasil
2. **Import dari router yang sudah ada** (opsional):
   - Menu **Router** → klik **Import** pada baris router.
   - Aplikasi membaca `/queue/simple/print` dan menampilkan preview: nama queue, IP host (`/32`), paket hasil konversi `max-limit`, dan kode pelanggan.
   - Queue yang sudah dikelola billing, target bukan IP host, IP yang sudah ada, queue nonaktif, dan nama yang jelas merupakan server/perangkat tidak dicentang secara default.
   - Centang yang ingin diimpor lalu klik **Import terpilih**. Nama queue lama tetap dipakai sehingga tombol **Sinkron** tidak membuat queue duplikat.
   - Paket otomatis dibuat per `max-limit` dengan harga `Rp0` dan masa aktif `30 hari`; silakan diedit kemudian.
3. Menu **Paket** → tambahkan paket: harga (Rupiah), lama hari, `max-limit`.
   - `max-limit` dikirim apa adanya ke RouterOS, contoh `10M/20M`.
4. Menu **Pelanggan** → tambahkan pelanggan dengan kode unik, nama, IP statis, router, dan paket.
5. Pembayaran masuk lewat menu **Pembayaran** (admin) atau endpoint publik pelanggan.
6. Set pembayaran **Approve** → masa aktif bertambah dan router tersinkron otomatis.

## Isolir pelanggan

Saat pelanggan di-**Suspend** atau statusnya menjadi **EXPIRED**, aplikasi selalu memindahkan IP dari `billing-active` ke `billing-expired` dan menonaktifkan queue.

Ada dua mode isolir:

### 1. Firewall + NAT (default)

Dipakai kalau `HOTSPOT_INTERFACE` kosong:

1. Pasang aturan firewall berprefix `BILLING-ISOLIR` (DNS + halaman isolir + drop).
2. Tambah DNS static domain isolir yang hanya berlaku untuk `billing-expired`.
3. Redirect request **HTTP** ke halaman isolir lewat server redirect port `8081`.
4. HTTPS tetap diblokir (tidak bisa di-redirect tanpa sertifikat).

### 2. Hotspot / captive portal

Dipakai kalau `HOTSPOT_INTERFACE` diisi, misalnya `KALIWARU.NET`:

1. Server Hotspot `billing-hotspot` dibuat otomatis pada interface tersebut.
2. Pelanggan **ACTIVE** mendapat `ip-binding type=bypassed` sehingga internet tetap normal dan IP statis tidak berubah.
3. Pelanggan **SUSPENDED/EXPIRED** binding-nya dihapus, sehingga Hotspot menampilkan halaman isolir saat perangkat mendeteksi captive portal.
4. Domain dan IP halaman isolir dimasukkan ke `walled garden`.
5. `hotspot/login.html` disalin dari server redirect aplikasi dan langsung melempar ke halaman isolir.
6. Probe captive portal HTTPS ke port `64875` hanya di-drop untuk source yang ada di `billing-expired`, supaya OS jatuh ke probe HTTP. Perangkat backbone/infra tidak masuk address-list tersebut dan tidak terkena rule ini.

Mode ini membuat popup isolir lebih bisa diandalkan saat perangkat connect WiFi. HTTPS yang diketik langsung tetap tidak bisa di-redirect; yang muncul adalah halaman captive portal saat connect.

Secara default halaman isolir adalah `https://kaliwarunet.my.id/isolir.html`. Bisa diganti lewat `.env`:

```env
ISOLATION_URL="https://kaliwarunet.my.id/isolir.html"
ISOLATION_ALLOWED_LIST="billing-isolir-allowed"
# ISOLATION_IPS="185.199.108.153,185.199.109.153"
ISOLATION_REDIRECT_ADDRESS="192.168.1.5"
ISOLATION_REDIRECT_PORT=8081

# Kosongkan untuk mode firewall/NAT. Isi untuk mode Hotspot.
HOTSPOT_INTERFACE=""
HOTSPOT_PROFILE="default"
```

Kalau `ISOLATION_IPS` dikosongkan, aplikasi akan resolve IP domain tersebut otomatis. Isi `ISOLATION_REDIRECT_ADDRESS` dengan IP server aplikasi yang bisa dijangkau router agar server redirect dan halaman login Hotspot bisa diakses router.

## Contoh API

Login:

```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}'
```

Ganti `admin123` sesuai `.env`. Simpan `data.token`, lalu:

```bash
curl http://localhost:3000/api/dashboard \
  -H 'Authorization: Bearer <TOKEN>'

curl http://localhost:3000/api/traffic \
  -H 'Authorization: Bearer <TOKEN>'

curl http://localhost:3000/api/customers \
  -H 'Authorization: Bearer <TOKEN>'

curl -X POST http://localhost:3000/api/customers/1/sync \
  -H 'Authorization: Bearer <TOKEN>'
```

 kirim bukti bayar publik (multipart):

```bash
curl -X POST http://localhost:3000/api/public/payments \
  -F 'code=PLG001' \
  -F 'amount=150000' \
  -F 'bankName=BCA' \
  -F 'referenceNo=TRX123' \
  -F 'proof=@bukti.jpg'
```

## Endpoint utama

| Method | Endpoint | Keterangan |
| --- | --- | --- |
| POST | `/api/auth/login` | Login admin |
| GET | `/api/auth/me` | Data admin |
| GET/POST | `/api/routers` | Daftar/tambah router |
| POST | `/api/routers/:id/test` | Test koneksi API |
| GET/POST | `/api/plans` | Daftar/tambah paket |
| GET/POST | `/api/customers` | Daftar/tambah pelanggan (search, status, routerId, page, limit) |
| GET | `/api/customers/stats` | Jumlah pelanggan per status |
| POST | `/api/customers/:id/{sync,activate,suspend}` | Aksi pelanggan |
| GET/POST | `/api/payments` | Daftar/tambah pembayaran |
| POST | `/api/payments/:id/{approve,reject}` | Verifikasi pembayaran |
| POST | `/api/public/payments` | Kirim bukti bayar publik |
| GET | `/api/dashboard` | Ringkasan |
| GET | `/api/traffic` | Traffic live (rate uplink/interface + top pelanggan) |
| GET | `/api/audit-logs` | Log aktivitas |

Semua endpoint kecuali `/api/auth/login` dan `/api/public/payments` memerlukan header `Authorization: Bearer <TOKEN>`.

## Docker

```bash
cp .env.example .env
# edit .env dulu
docker compose up -d --build
```

Volume `./prisma` menyimpan database SQLite dan `./uploads` menyimpan bukti bayar.

## Push ke GitHub

Buat repository kosong di GitHub, lalu dari folder proyek:

```bash
git init
git remote add origin https://github.com/USERNAME/mikrotik-billing.git
git add .
git commit -m "Initial commit: MikroTik billing ROS6/ROS7"
git branch -M main
git push -u origin main
```

File `.env`, database, dan upload sudah masuk `.gitignore`.

## Catatan keamanan

- Ganti `JWT_SECRET`, `ENCRYPTION_KEY`, dan password admin bawaan sebelum dipakai.
- Gunakan API-SSL (8729) bila memungkinkan dan batasi `address` service API di RouterOS.
- Buat user API khusus dengan policy minimal (`read,write,api`), jangan pakai `admin`.
- Simpan bukti bayar di luar web root bila memakai reverse proxy yang tidak aman.
- Untuk produksi, pertimbangkan database PostgreSQL/MySQL dan HTTPS di reverse proxy.

## Pengembangan

```bash
npm run typecheck
npm test
npm run build
```

## Rencana lanjutan

- Payment gateway (Midtrans/Xendit) sebagai adapter.
- Notifikasi WhatsApp/Telegram saat jatuh tempo.
- Portal pelanggan login untuk melihat tagihan & riwayat bayar.
- Opsi PPPoE/hotspot selain static IP.

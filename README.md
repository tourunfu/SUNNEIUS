# 🎮 Game Kuis Impostor Tajwid (Multiplayer)

Game kuis edukatif bertema deduksi sosial multiplayer (seperti Among Us) untuk belajar hukum Tajwid & Tahsin. Proyek ini dibangun menggunakan **Node.js (Express)** untuk backend server, **Socket.io** untuk sinkronisasi posisi pemain secara real-time, dan **HTML5 Canvas** untuk grafis frontend yang responsif.

---

## 🌟 Fitur Utama

- **Real-time Multiplayer:** Main bersama teman menggunakan sistem room dengan kode unik.
- **Edukasi Tajwid:** Menyelesaikan tugas-tugas kuis Tajwid (Pilihan Ganda ABCD, Menyambung Kabel Materi, Tebak Huruf Mad, Sakelar Saklar Listrik).
- **Responsive di Semua Perangkat:** Tampilan adaptif *fullscreen* penuh di HP, Tablet (iPad), maupun Laptop/PC.
- **Kontrol Virtual Joystick:** Joystick virtual intuitif di pojok kiri bawah layar dan tombol aksi di pojok kanan bawah khusus untuk perangkat layar sentuh.
- **Sistem Ventilasi Interaktif:** Impostor dapat masuk ke ventilasi, memilih ventilasi tujuan melalui panah visual di layar, dan bersembunyi dari pantauan Crewmate.
- **Voice Chat Terintegrasi:** Fitur diskusi suara (Voice Chat) berbasis WebRTC peer-to-peer.

---

## ⚙️ Persyaratan Sistem (Prerequisites)

Sebelum menjalankan game ini, pastikan Anda sudah menginstal:
- [Node.js](https://nodejs.org/) (Versi 18.0.0 atau yang lebih baru)

---

## 🚀 Cara Menjalankan Secara Lokal

1. **Unduh atau Kloning Repositori:**
   ```bash
   git clone <url-repositori-github-anda>
   cd <nama-folder-proyek>
   ```

2. **Instal Dependensi:**
   Instal semua paket Express dan Socket.io yang terdaftar di `package.json`:
   ```bash
   npm install
   ```

3. **Jalankan Server:**
   Mulai server Node.js:
   ```bash
   npm start
   ```

4. **Buka di Browser:**
   Buka peramban (browser) dan akses alamat berikut:
   `http://localhost:3000`

---

## 🌐 Cara Deploy ke Internet Menggunakan GitHub

Karena game ini memiliki server backend (Node.js & Websockets), game ini **tidak bisa** di-deploy langsung di layanan statis seperti *GitHub Pages*. Namun, Anda dapat men-deploy-nya secara gratis ke penyedia hosting Node.js yang terintegrasi langsung dengan GitHub (misalnya **Render.com** atau **Railway.app**).

### Langkah-langkah Deploy ke Render.com (Direkomendasikan & Gratis):

1. **Push Proyek Anda ke GitHub:**
   - Buat repositori baru di akun GitHub Anda (misal: `kuis-impostor-tajwid`).
   - Jalankan perintah git berikut di folder proyek lokal Anda:
     ```bash
     git init
     git add .
     git commit -m "Initial commit"
     git branch -M main
     git remote add origin <url-repositori-github-anda>
     git push -u origin main
     ```

2. **Daftar/Masuk ke Render:**
   - Buka laman [Render.com](https://render.com/) dan masuk menggunakan akun GitHub Anda.

3. **Buat Web Service Baru:**
   - Klik tombol **"New +"** lalu pilih **"Web Service"**.
   - Hubungkan Render dengan akun GitHub Anda dan pilih repositori `kuis-impostor-tajwid` yang baru saja Anda push.

4. **Konfigurasi Build & Run Settings:**
   Render akan mendeteksi proyek Node.js secara otomatis. Sesuaikan pengaturan berikut:
   - **Name:** `kuis-impostor-tajwid` (atau nama lain pilihan Anda)
   - **Region:** Pilih wilayah terdekat (misal: Singapore)
   - **Branch:** `main`
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Pilih **Free** (Gratis)

5. **Deploy!**
   - Klik **"Create Web Service"**. Render akan mengkloning repositori Anda dari GitHub, menginstal dependensi, dan menjalankan server.
   - Setelah proses selesai, Render akan memberikan tautan publik (misal: `https://kuis-impostor-tajwid.onrender.com`) yang bisa langsung dibagikan ke teman-teman untuk dimainkan bersama.

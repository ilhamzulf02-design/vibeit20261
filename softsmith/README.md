# SoftSmith

Aplikasi manajemen stok, batch kedaluwarsa (FEFO), kasir, keuangan, statistik, notifikasi, kotak saran, dan AI Assistant untuk UMKM.

## Struktur Folder
- `backend/`: Express REST API, Prisma ORM (PostgreSQL), Gemini AI Agent, Resend & Telegram forwarding, Vitest + Supertest.
- `frontend/`: HTML/CSS/JS statis tanpa build step, siap deploy ke Vercel atau Netlify.

## Menjalankan Lokal

### 1. Backend
```powershell
cd backend
npm install
npx prisma generate
# Buat database "softsmith" di PostgreSQL lokal terlebih dahulu, lalu:
npx prisma migrate dev --name init
npm run seed
npm run dev
```
API aktif di `http://localhost:3000`. Akun demo setelah seed: `demo@softsmith.id` / `demo1234`.

### 2. Testing Backend
```powershell
# Unit test (tanpa DB)
npm run test:unit

# Full test termasuk integrasi PostgreSQL
$env:RUN_DB_TESTS="1"; npm test
```

### 3. Frontend
Buka folder `frontend/` menggunakan static server (misalnya `npx serve .` atau VS Code Live Server di port `5500`), lalu buka `http://localhost:5500/index.html`.
Frontend otomatis mengarah ke `http://localhost:3000` saat dijalankan di localhost, dan ke `https://softsmith-api.onrender.com` di production (ubah di `frontend/js/config.js`).

## Deploy Gratis
1. **Neon**: buat database PostgreSQL, salin `DATABASE_URL` (dengan `?sslmode=require`).
2. **Render**: buat Web Service dari folder `backend/` (gunakan `render.yaml`), isi semua secret di Environment Variables.
3. **Vercel / Netlify**: deploy folder `frontend/`.
4. **cron-job.org**:
   - Job 1: `GET https://<render-url>/api/health` tiap 10 menit (anti cold start).
   - Job 2: `POST https://<render-url>/api/cron/check-expiry` dengan header `X-Cron-Secret: <secret>` setiap hari jam `00:05`.
5. **Backup DB sebelum demo**:
   ```powershell
   pg_dump "$env:DATABASE_URL" > backup.sql
   ```

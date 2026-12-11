# RideWith — Chauffeur-Driven Car Rental Booking

Full-stack app: React + TypeScript + Vite + Tailwind CSS + Supabase (custom schema `rental_mobil`) + Netlify-ready.

## Fitur
- Customer booking: pilih mobil, split schedule (multi-tanggal), kalkulasi otomatis 12 jam/sesi + buffer 1 jam, checkout atomik, e-ticket.
- Admin: matrix timeline mingguan + assign sopir per slot.
- Driver: tugas harian, sisa waktu 12 jam, update status `SCHEDULED -> ON_GOING -> COMPLETED`.

## Setup
1. `npm install`
2. Copy `.env.example` ke `.env` lalu isi `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`
3. Jalankan `supabase/migration.sql` di Supabase SQL Editor
4. Tambahkan `rental_mobil` ke **Project Settings > API > Exposed schemas** (wajib, karena client pakai `db.schema='rental_mobil'`)
5. `npm run dev`

## Deploy (Netlify)
- Build: `npm run build`
- Publish: `dist`
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- `netlify.toml` sudah termasuk SPA redirect untuk `/admin` dan `/driver/:driverId`.

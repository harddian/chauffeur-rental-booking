# RideWith — Chauffeur-Driven Car Rental Booking

Full-stack app: React + TypeScript + Vite + Tailwind CSS + Supabase (custom schema ental_mobil) + Netlify-ready.

## Fitur
- Customer booking: pilih mobil, split schedule (multi-tanggal), kalkulasi otomatis 12 jam/sesi + buffer 1 jam, checkout atomik, e-ticket.
- Admin: matrix timeline mingguan + assign sopir per slot.
- Driver: tugas harian, sisa waktu 12 jam, update status SCHEDULED -> ON_GOING -> COMPLETED.

## Setup
1. 
pm install
2. Copy .env.example ke .env lalu isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY
3. Jalankan supabase/migration.sql di Supabase SQL Editor
4. Tambahkan ental_mobil ke **Project Settings > API > Exposed schemas** (wajib, karena client pakai db.schema='rental_mobil')
5. 
pm run dev

## Keamanan (PENTING untuk production)
- Jalankan juga supabase/security_hardening.sql setelah migration.
- Buat user admin di Supabase Auth, lalu daftarkan ke ental_mobil.admin_users.
- Route /admin diproteksi login Supabase Auth + allowlist admin.
- Route driver menggunakan token aman: /driver/:token (bukan ID berurutan) via RPC get_driver_tasks.
- Jangan pernah commit kredensial. Hanya VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY yang boleh ada di build; SUPABASE_SERVICE_ROLE_KEY hanya untuk server-side/Netlify Functions, bukan client.
- Repo ini publik: jangan menaruh email pribadi, nomor HP asli, token, atau data pelanggan di kode/SQL seed.

## Deploy (Netlify)
- Build: 
pm run build
- Publish: dist
- Env: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
- 
etlify.toml sudah termasuk SPA redirect untuk /admin dan /driver/:token.

## Catatan audit
- Harga dihitung ulang di server (RPC create_booking_with_schedules) dari cars.flat_rate_12h, bukan dari nilai frontend.
- Validasi overlap (termasuk buffer 1 jam) dilakukan atomik di server; cek ketersediaan client juga memakai RPC check_car_availability.

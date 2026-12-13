-- Security hardening for rental_mobil (run AFTER migration.sql)
-- Purpose: tighten RLS/policies, close anon write holes, prevent price manipulation,
-- add driver access tokens (anti-IDOR), add admin role support, and add DB-level
-- defenses against race-condition double booking / invalid payloads.

-- 0) Extensions
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1) Driver access token (use in /driver/:token instead of sequential ID)
ALTER TABLE rental_mobil.drivers
  ADD COLUMN IF NOT EXISTS access_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS idx_drivers_access_token ON rental_mobil.drivers(access_token);

-- 1b) Duration-based pricing support (4/6/8/10/24 jam)
ALTER TABLE rental_mobil.cars ADD COLUMN IF NOT EXISTS rate_4h numeric(12,2);
ALTER TABLE rental_mobil.cars ADD COLUMN IF NOT EXISTS rate_6h numeric(12,2);
ALTER TABLE rental_mobil.cars ADD COLUMN IF NOT EXISTS rate_8h numeric(12,2);
ALTER TABLE rental_mobil.cars ADD COLUMN IF NOT EXISTS rate_10h numeric(12,2);
ALTER TABLE rental_mobil.cars ADD COLUMN IF NOT EXISTS rate_24h numeric(12,2);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='rental_mobil' AND table_name='cars' AND column_name='flat_rate_12h') THEN
    ALTER TABLE rental_mobil.cars ALTER COLUMN flat_rate_12h DROP NOT NULL;
  END IF;
END $$;
ALTER TABLE rental_mobil.booking_schedules ADD COLUMN IF NOT EXISTS duration_hours int;
UPDATE rental_mobil.booking_schedules
SET duration_hours = COALESCE(duration_hours, GREATEST(1, LEAST(24, ROUND(EXTRACT(EPOCH FROM (end_at - start_at))/3600.0)::int)))
WHERE duration_hours IS NULL;
ALTER TABLE rental_mobil.booking_schedules ALTER COLUMN duration_hours SET DEFAULT 24;
ALTER TABLE rental_mobil.booking_schedules ALTER COLUMN duration_hours SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_schedules_duration_hours_check') THEN
    ALTER TABLE rental_mobil.booking_schedules ADD CONSTRAINT booking_schedules_duration_hours_check CHECK (duration_hours IN (4,6,8,10,12,24));
  END IF;
END $$;
ALTER TABLE rental_mobil.booking_schedules DROP CONSTRAINT IF EXISTS chk_schedule_window;
ALTER TABLE rental_mobil.booking_schedules ADD CONSTRAINT chk_schedule_window CHECK (end_at = start_at + make_interval(hours => duration_hours));

-- Optional PIN for driver self-login (phone + PIN). Keep nullable.
ALTER TABLE rental_mobil.drivers
  ADD COLUMN IF NOT EXISTS login_pin text;

-- 2) Admin allowlist (link Supabase Auth users to admin role)
CREATE TABLE IF NOT EXISTS rental_mobil.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE rental_mobil.admin_users ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION rental_mobil.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM rental_mobil.admin_users au WHERE au.user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION rental_mobil.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.is_admin() TO anon, authenticated, service_role;

-- 2b) Super admin: only a super admin can list/add admins from the admin page.
ALTER TABLE rental_mobil.admin_users
  ADD COLUMN IF NOT EXISTS is_super_admin boolean NOT NULL DEFAULT false;

-- Promote the intended owner account to super admin after it is registered in Supabase Auth.
-- Run this manually (replace the email with YOUR super admin account):
--   UPDATE rental_mobil.admin_users SET is_super_admin = true
--   WHERE user_id = (SELECT id FROM auth.users WHERE lower(email) = lower('admin@yourdomain.com'));

CREATE OR REPLACE FUNCTION rental_mobil.is_super_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM rental_mobil.admin_users au
    WHERE au.user_id = auth.uid() AND au.is_super_admin = true
  );
$$;
REVOKE ALL ON FUNCTION rental_mobil.is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.is_super_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION rental_mobil.list_admins()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
BEGIN
  IF NOT rental_mobil.is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super admin yang dapat melihat daftar admin';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'user_id', au.user_id,
      'email', COALESCE(au.email, u.email),
      'is_super_admin', au.is_super_admin,
      'created_at', au.created_at
    ) ORDER BY au.is_super_admin DESC, au.created_at)
    FROM rental_mobil.admin_users au
    LEFT JOIN auth.users u ON u.id = au.user_id
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION rental_mobil.list_admins() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.list_admins() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION rental_mobil.add_admin(p_email text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
DECLARE
  v_email text;
  v_user auth.users%ROWTYPE;
BEGIN
  IF NOT rental_mobil.is_super_admin() THEN
    RAISE EXCEPTION 'Hanya super admin yang dapat menambahkan admin';
  END IF;

  v_email := lower(btrim(coalesce(p_email, '')));
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' THEN
    RAISE EXCEPTION 'Format email tidak valid';
  END IF;

  SELECT * INTO v_user FROM auth.users WHERE lower(email) = v_email LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun % belum ada. Buat dulu di Supabase > Authentication > Users, lalu tambahkan lagi.', v_email;
  END IF;

  IF EXISTS (SELECT 1 FROM rental_mobil.admin_users WHERE user_id = v_user.id) THEN
    RAISE EXCEPTION 'Email % sudah terdaftar sebagai admin', v_email;
  END IF;

  INSERT INTO rental_mobil.admin_users (user_id, email, is_super_admin)
  VALUES (v_user.id, v_email, false);

  RETURN jsonb_build_object('user_id', v_user.id, 'email', v_email, 'is_super_admin', false);
END;
$$;
REVOKE ALL ON FUNCTION rental_mobil.add_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.add_admin(text) TO authenticated, service_role;


-- 3) Drop overly-permissive demo policies
DROP POLICY IF EXISTS "public manage cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "public manage drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "public read drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "public read bookings" ON rental_mobil.bookings;
DROP POLICY IF EXISTS "public insert bookings" ON rental_mobil.bookings;
DROP POLICY IF EXISTS "public read schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "public insert schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "public update schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "public read cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin read admin_users" ON rental_mobil.admin_users;
DROP POLICY IF EXISTS "public read active cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin read all cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin insert cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin update cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin delete cars" ON rental_mobil.cars;
DROP POLICY IF EXISTS "admin read drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "admin insert drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "admin update drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "admin delete drivers" ON rental_mobil.drivers;
DROP POLICY IF EXISTS "admin read bookings" ON rental_mobil.bookings;
DROP POLICY IF EXISTS "admin read schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "admin update schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "admin insert schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "admin delete schedules" ON rental_mobil.booking_schedules;
DROP POLICY IF EXISTS "admin manage bookings" ON rental_mobil.bookings;

-- 4) CARS: public can read active cars only; only admin can write
CREATE POLICY "public read active cars" ON rental_mobil.cars
  FOR SELECT TO anon, authenticated
  USING (is_active = true);
CREATE POLICY "admin read all cars" ON rental_mobil.cars
  FOR SELECT TO authenticated
  USING (rental_mobil.is_admin());
CREATE POLICY "admin insert cars" ON rental_mobil.cars
  FOR INSERT TO authenticated
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin update cars" ON rental_mobil.cars
  FOR UPDATE TO authenticated
  USING (rental_mobil.is_admin())
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin delete cars" ON rental_mobil.cars
  FOR DELETE TO authenticated
  USING (rental_mobil.is_admin());

-- 5) DRIVERS: no direct public read (contains phone/access token). Admin only.
CREATE POLICY "admin read drivers" ON rental_mobil.drivers
  FOR SELECT TO authenticated
  USING (rental_mobil.is_admin());
CREATE POLICY "admin insert drivers" ON rental_mobil.drivers
  FOR INSERT TO authenticated
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin update drivers" ON rental_mobil.drivers
  FOR UPDATE TO authenticated
  USING (rental_mobil.is_admin())
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin delete drivers" ON rental_mobil.drivers
  FOR DELETE TO authenticated
  USING (rental_mobil.is_admin());

-- 6) BOOKINGS / SCHEDULES: no direct anon read/write.
--    Customer checkout uses RPC (SECURITY DEFINER). Admin reads via authenticated policies.
CREATE POLICY "admin read bookings" ON rental_mobil.bookings
  FOR SELECT TO authenticated
  USING (rental_mobil.is_admin());
CREATE POLICY "admin read schedules" ON rental_mobil.booking_schedules
  FOR SELECT TO authenticated
  USING (rental_mobil.is_admin());
CREATE POLICY "admin update schedules" ON rental_mobil.booking_schedules
  FOR UPDATE TO authenticated
  USING (rental_mobil.is_admin())
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin insert schedules" ON rental_mobil.booking_schedules
  FOR INSERT TO authenticated
  WITH CHECK (rental_mobil.is_admin());
CREATE POLICY "admin delete schedules" ON rental_mobil.booking_schedules
  FOR DELETE TO authenticated
  USING (rental_mobil.is_admin());
CREATE POLICY "admin manage bookings" ON rental_mobil.bookings
  FOR ALL TO authenticated
  USING (rental_mobil.is_admin())
  WITH CHECK (rental_mobil.is_admin());

CREATE POLICY "admin read admin_users" ON rental_mobil.admin_users
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR rental_mobil.is_admin());

-- 7) Revoke direct table privileges from anon/authenticated (least privilege)
REVOKE ALL ON TABLE rental_mobil.cars FROM anon, authenticated;
REVOKE ALL ON TABLE rental_mobil.drivers FROM anon, authenticated;
REVOKE ALL ON TABLE rental_mobil.bookings FROM anon, authenticated;
REVOKE ALL ON TABLE rental_mobil.booking_schedules FROM anon, authenticated;
REVOKE ALL ON TABLE rental_mobil.admin_users FROM anon, authenticated;

GRANT SELECT ON TABLE rental_mobil.cars TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rental_mobil.cars TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rental_mobil.drivers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rental_mobil.bookings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rental_mobil.booking_schedules TO authenticated;
GRANT SELECT ON TABLE rental_mobil.admin_users TO authenticated;

-- 8) Public booking lookup by code + phone (limited fields) for e-ticket page
CREATE OR REPLACE FUNCTION rental_mobil.get_booking_public(p_booking_code text, p_phone text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT jsonb_build_object(
    'booking', jsonb_build_object(
      'booking_code', b.booking_code,
      'customer_name', b.customer_name,
      'total_sessions', b.total_sessions,
      'total_amount', b.total_amount,
      'payment_status', b.payment_status,
      'created_at', b.created_at
    ),
    'schedules', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'service_date', s.service_date,
        'start_at', s.start_at,
        'end_at', s.end_at,
        'pickup_location', s.pickup_location,
        'session_status', s.session_status,
        'car_name', c.name,
        'car_plate', c.plate_number,
        'driver_name', d.name
      ) ORDER BY s.start_at)
      FROM rental_mobil.booking_schedules s
      JOIN rental_mobil.cars c ON c.id = s.car_id
      LEFT JOIN rental_mobil.drivers d ON d.id = s.driver_id
      WHERE s.booking_id = b.id
    ), '[]'::jsonb)
  )
  FROM rental_mobil.bookings b
  WHERE b.booking_code = trim(p_booking_code)
    AND regexp_replace(b.customer_phone, '[^0-9]', '', 'g') = regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g')
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION rental_mobil.get_booking_public(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.get_booking_public(text, text) TO anon, authenticated, service_role;

-- 9) Driver task lookup/update by access token (anti-IDOR vs sequential /driver/:id)
CREATE OR REPLACE FUNCTION rental_mobil.get_driver_tasks(p_access_token uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT jsonb_build_object(
    'driver', jsonb_build_object('id', d.id, 'name', d.name, 'phone', d.phone, 'status', d.status),
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'booking_id', s.booking_id,
        'service_date', s.service_date,
        'duration_hours', s.duration_hours,
        'start_at', s.start_at,
        'end_at', s.end_at,
        'pickup_location', s.pickup_location,
        'notes', s.notes,
        'session_status', s.session_status,
        'customer_name', b.customer_name,
        'customer_phone', b.customer_phone,
        'car_name', c.name,
        'car_plate', c.plate_number
      ) ORDER BY s.start_at)
      FROM rental_mobil.booking_schedules s
      JOIN rental_mobil.bookings b ON b.id = s.booking_id
      JOIN rental_mobil.cars c ON c.id = s.car_id
      WHERE s.driver_id = d.id
        AND s.service_date = (now() AT TIME ZONE 'Asia/Jakarta')::date
        AND s.session_status IN ('SCHEDULED','ON_GOING','COMPLETED')
    ), '[]'::jsonb)
  )
  FROM rental_mobil.drivers d
  WHERE d.access_token = p_access_token
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION rental_mobil.driver_update_task_status(p_access_token uuid, p_schedule_id bigint, p_new_status text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
DECLARE
  v_driver_id bigint;
  v_schedule rental_mobil.booking_schedules%ROWTYPE;
BEGIN
  IF p_new_status NOT IN ('ON_GOING','COMPLETED') THEN
    RAISE EXCEPTION 'Status tidak valid';
  END IF;

  SELECT id INTO v_driver_id FROM rental_mobil.drivers WHERE access_token = p_access_token;
  IF v_driver_id IS NULL THEN
    RAISE EXCEPTION 'Token driver tidak valid';
  END IF;

  SELECT * INTO v_schedule FROM rental_mobil.booking_schedules WHERE id = p_schedule_id AND driver_id = v_driver_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tugas tidak ditemukan';
  END IF;

  IF v_schedule.session_status = 'SCHEDULED' AND p_new_status <> 'ON_GOING' THEN
    RAISE EXCEPTION 'Transisi status tidak valid';
  END IF;
  IF v_schedule.session_status = 'ON_GOING' AND p_new_status <> 'COMPLETED' THEN
    RAISE EXCEPTION 'Transisi status tidak valid';
  END IF;
  IF v_schedule.session_status IN ('COMPLETED','CANCELLED') THEN
    RAISE EXCEPTION 'Sesi sudah final';
  END IF;

  UPDATE rental_mobil.booking_schedules SET session_status = p_new_status WHERE id = p_schedule_id;
  UPDATE rental_mobil.drivers SET status = CASE WHEN p_new_status = 'ON_GOING' THEN 'ON_TRIP' ELSE 'AVAILABLE' END WHERE id = v_driver_id;

  RETURN jsonb_build_object('ok', true, 'schedule_id', p_schedule_id, 'status', p_new_status);
END;
$$;
REVOKE ALL ON FUNCTION rental_mobil.get_driver_tasks(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION rental_mobil.driver_update_task_status(uuid, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.get_driver_tasks(uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION rental_mobil.driver_update_task_status(uuid, bigint, text) TO anon, authenticated, service_role;

-- 10) Lock down function execution: checkout stays public, but direct table insert is no longer possible for anon
REVOKE ALL ON FUNCTION rental_mobil.create_booking_with_schedules(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.create_booking_with_schedules(text, text, jsonb) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION rental_mobil.check_car_availability(bigint, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.check_car_availability(bigint, timestamptz, timestamptz) TO anon, authenticated, service_role;

-- 10b) Defense-in-depth: DB-level anti double-booking (race condition) for active schedules
ALTER TABLE rental_mobil.booking_schedules
  DROP CONSTRAINT IF EXISTS booking_schedules_no_overlap;
ALTER TABLE rental_mobil.booking_schedules
  ADD CONSTRAINT booking_schedules_no_overlap
  EXCLUDE USING gist (
    car_id WITH =,
    tstzrange(start_at, buffer_end_at, '[)') WITH &&
  )
  WHERE (session_status IN ('SCHEDULED','ON_GOING'));

-- 10c) Server-side validation trigger (prevents tampered/invalid rows even via privileged paths)
CREATE OR REPLACE FUNCTION rental_mobil.validate_booking_schedule()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.start_at IS NULL OR NEW.end_at IS NULL OR NEW.buffer_end_at IS NULL THEN
    RAISE EXCEPTION 'Waktu jadwal tidak lengkap';
  END IF;
  IF NEW.duration_hours IS NULL OR NEW.duration_hours NOT IN (4,6,8,10,12,24) THEN
    RAISE EXCEPTION 'Durasi tidak valid (4/6/8/10/12/24 jam)';
  END IF;
  IF NEW.end_at <> NEW.start_at + make_interval(hours => NEW.duration_hours) THEN
    RAISE EXCEPTION 'Durasi sesi tidak sesuai';
  END IF;
  IF NEW.buffer_end_at <> NEW.end_at + interval '1 hour' THEN
    RAISE EXCEPTION 'Buffer harus tepat 1 jam setelah selesai';
  END IF;
  NEW.service_date := (NEW.start_at AT TIME ZONE 'Asia/Jakarta')::date;
  IF length(btrim(coalesce(NEW.pickup_location,''))) < 3 THEN
    RAISE EXCEPTION 'Alamat jemput tidak valid';
  END IF;
  IF length(coalesce(NEW.pickup_location,'')) > 300 THEN
    RAISE EXCEPTION 'Alamat jemput terlalu panjang';
  END IF;
  IF NEW.notes IS NOT NULL AND length(NEW.notes) > 500 THEN
    RAISE EXCEPTION 'Catatan terlalu panjang';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_validate_booking_schedule ON rental_mobil.booking_schedules;
CREATE TRIGGER trg_validate_booking_schedule
BEFORE INSERT OR UPDATE ON rental_mobil.booking_schedules
FOR EACH ROW EXECUTE FUNCTION rental_mobil.validate_booking_schedule();

-- 10d) Harden checkout RPC (server-side price calculation + strict input validation)
CREATE OR REPLACE FUNCTION rental_mobil.create_booking_with_schedules(
  p_customer_name text,
  p_customer_phone text,
  p_schedules jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
DECLARE
  v_booking rental_mobil.bookings%ROWTYPE;
  v_item jsonb;
  v_car_id bigint;
  v_service_date date;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_buffer_end_at timestamptz;
  v_pickup text;
  v_notes text;
  v_rate numeric(12,2);
  v_total numeric(12,2) := 0;
  v_count int := 0;
  v_code text;
  v_len int;
  v_name text;
  v_phone text;
  v_duration int;
  i int;
  j int;
BEGIN
  v_name := btrim(coalesce(p_customer_name,''));
  v_phone := regexp_replace(coalesce(p_customer_phone,''), '[^0-9+]', '', 'g');

  IF length(v_name) < 2 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'Nama pelanggan tidak valid';
  END IF;
  IF length(regexp_replace(v_phone, '[^0-9]', '', 'g')) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'Nomor HP tidak valid';
  END IF;
  IF p_schedules IS NULL OR jsonb_typeof(p_schedules) <> 'array' THEN
    RAISE EXCEPTION 'Payload jadwal tidak valid';
  END IF;

  v_len := jsonb_array_length(p_schedules);
  IF v_len < 1 OR v_len > 31 THEN
    RAISE EXCEPTION 'Jumlah sesi tidak valid (maks 31)';
  END IF;

  -- Intra-payload overlap check (same car, dynamic duration + 1h buffer)
  FOR i IN 0 .. v_len - 2 LOOP
    FOR j IN i + 1 .. v_len - 1 LOOP
      IF ((p_schedules->i)->>'car_id')::bigint = ((p_schedules->j)->>'car_id')::bigint THEN
        IF ((p_schedules->i)->>'start_at')::timestamptz < (((p_schedules->j)->>'start_at')::timestamptz + make_interval(hours => COALESCE(((p_schedules->j)->>'duration_hours')::int, 12) + 1))
           AND (((p_schedules->i)->>'start_at')::timestamptz + make_interval(hours => COALESCE(((p_schedules->i)->>'duration_hours')::int, 12) + 1)) > ((p_schedules->j)->>'start_at')::timestamptz THEN
          RAISE EXCEPTION 'Jadwal bentrok antar sesi untuk mobil yang sama';
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  -- Pass 1: validate + lock cars + compute totals (no booking insert yet)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_schedules)
  LOOP
    v_car_id := (v_item->>'car_id')::bigint;
    v_service_date := (v_item->>'service_date')::date;
    v_start_at := (v_item->>'start_at')::timestamptz;
    v_duration := COALESCE((v_item->>'duration_hours')::int, 12);
    v_pickup := btrim(coalesce(v_item->>'pickup_location',''));

    IF v_car_id IS NULL OR v_service_date IS NULL OR v_start_at IS NULL OR length(v_pickup) < 3 THEN
      RAISE EXCEPTION 'Data jadwal tidak lengkap';
    END IF;
    IF length(v_pickup) > 300 THEN
      RAISE EXCEPTION 'Alamat jemput terlalu panjang';
    END IF;
    IF v_duration NOT IN (4,6,8,10,24) THEN
      RAISE EXCEPTION 'Durasi tidak valid. Pilih 4,6,8,10,12 jam atau 1 hari (24 jam).';
    END IF;

    -- lock car row to serialize availability checks per car
    SELECT CASE v_duration
      WHEN 4 THEN COALESCE(rate_4h, flat_rate_12h)
      WHEN 6 THEN COALESCE(rate_6h, flat_rate_12h)
      WHEN 8 THEN COALESCE(rate_8h, flat_rate_12h)
      WHEN 10 THEN COALESCE(rate_10h, flat_rate_12h)
      WHEN 12 THEN COALESCE(flat_rate_12h, rate_10h)
      WHEN 24 THEN COALESCE(rate_24h, flat_rate_12h)
    END
    INTO v_rate
    FROM rental_mobil.cars WHERE id = v_car_id AND is_active = true FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Mobil tidak ditemukan / tidak aktif';
    END IF;
    IF v_rate IS NULL OR v_rate <= 0 THEN
      RAISE EXCEPTION 'Tarif mobil untuk durasi ini belum diatur';
    END IF;

    v_end_at := v_start_at + make_interval(hours => v_duration);
    v_buffer_end_at := v_end_at + interval '1 hour';

    -- overlap validation (includes 1-hour buffer) against existing active schedules
    IF EXISTS (
      SELECT 1 FROM rental_mobil.booking_schedules s
      WHERE s.car_id = v_car_id
        AND s.session_status IN ('SCHEDULED','ON_GOING')
        AND v_start_at < s.buffer_end_at
        AND v_buffer_end_at > s.start_at
    ) THEN
      RAISE EXCEPTION 'Jadwal bentrok untuk mobil yang dipilih. Silakan pilih jam/tanggal lain.';
    END IF;

    -- server-side total calculation (never trust client)
    v_total := v_total + v_rate;
    v_count := v_count + 1;
  END LOOP;

  v_code := 'RWC-' || to_char(now() AT TIME ZONE 'Asia/Jakarta', 'YYYYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0');

  -- Insert booking with FINAL totals (satisfies check constraints)
  INSERT INTO rental_mobil.bookings (booking_code, customer_name, customer_phone, total_sessions, total_amount, payment_status)
  VALUES (v_code, v_name, v_phone, v_count, v_total, 'PENDING')
  RETURNING * INTO v_booking;

  -- Pass 2: insert schedules (trigger + exclusion constraint enforce integrity/race safety)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_schedules)
  LOOP
    v_car_id := (v_item->>'car_id')::bigint;
    v_start_at := (v_item->>'start_at')::timestamptz;
    v_duration := COALESCE((v_item->>'duration_hours')::int, 12);
    v_service_date := (v_start_at AT TIME ZONE 'Asia/Jakarta')::date;
    v_pickup := btrim(coalesce(v_item->>'pickup_location',''));
    v_notes := nullif(left(btrim(coalesce(v_item->>'notes','')), 500), '');
    v_end_at := v_start_at + make_interval(hours => v_duration);
    v_buffer_end_at := v_end_at + interval '1 hour';

    INSERT INTO rental_mobil.booking_schedules (
      booking_id, car_id, service_date, duration_hours, start_at, end_at, buffer_end_at, pickup_location, notes, session_status
    ) VALUES (
      v_booking.id, v_car_id, v_service_date, v_duration, v_start_at, v_end_at, v_buffer_end_at, v_pickup, v_notes, 'SCHEDULED'
    );
  END LOOP;

  RETURN jsonb_build_object(
    'booking_id', v_booking.id,
    'booking_code', v_booking.booking_code,
    'total_sessions', v_booking.total_sessions,
    'total_amount', v_booking.total_amount,
    'payment_status', v_booking.payment_status
  );
END;
$$;

-- 11) Driver assignments list (all assigned to this driver, not only today)
CREATE OR REPLACE FUNCTION rental_mobil.get_driver_assignments(p_access_token uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT jsonb_build_object(
    'driver', jsonb_build_object('id', d.id, 'name', d.name, 'phone', d.phone, 'status', d.status),
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'booking_id', s.booking_id,
        'service_date', s.service_date,
        'duration_hours', s.duration_hours,
        'start_at', s.start_at,
        'end_at', s.end_at,
        'pickup_location', s.pickup_location,
        'notes', s.notes,
        'session_status', s.session_status,
        'customer_name', b.customer_name,
        'customer_phone', b.customer_phone,
        'car_name', c.name,
        'car_plate', c.plate_number
      ) ORDER BY s.start_at DESC)
      FROM rental_mobil.booking_schedules s
      JOIN rental_mobil.bookings b ON b.id = s.booking_id
      JOIN rental_mobil.cars c ON c.id = s.car_id
      WHERE s.driver_id = d.id
        AND s.session_status IN ('SCHEDULED','ON_GOING','COMPLETED')
    ), '[]'::jsonb)
  )
  FROM rental_mobil.drivers d
  WHERE d.access_token = p_access_token
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION rental_mobil.get_driver_assignments(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.get_driver_assignments(uuid) TO anon, authenticated, service_role;

-- Driver login (phone + optional PIN) without manual token links
CREATE OR REPLACE FUNCTION rental_mobil.driver_login(p_phone text, p_pin text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
DECLARE
  v_driver rental_mobil.drivers%ROWTYPE;
  v_phone text;
BEGIN
  v_phone := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
  IF length(v_phone) < 8 THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Nomor HP tidak valid');
  END IF;

  SELECT * INTO v_driver
  FROM rental_mobil.drivers d
  WHERE regexp_replace(d.phone, '[^0-9]', '', 'g') = v_phone
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Nomor HP tidak terdaftar sebagai driver');
  END IF;

  IF v_driver.login_pin IS NOT NULL AND v_driver.login_pin <> '' THEN
    IF coalesce(trim(p_pin), '') <> v_driver.login_pin THEN
      RETURN jsonb_build_object('ok', false, 'message', 'PIN salah');
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'access_token', v_driver.access_token, 'name', v_driver.name);
END;
$$;
REVOKE ALL ON FUNCTION rental_mobil.driver_login(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.driver_login(text, text) TO anon, authenticated, service_role;

-- NOTE:
-- - Create an admin user in Supabase Auth, then run:
--   insert into rental_mobil.admin_users (user_id, email)
--   select id, email from auth.users where email = 'admin@yourdomain.com';
-- - Drivers can login at /driver using their registered phone (+ optional PIN).
-- - /driver/:token remains supported as fallback.

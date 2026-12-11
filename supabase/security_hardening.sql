-- Security hardening for rental_mobil (run AFTER migration.sql)
-- Purpose: tighten RLS/policies, close anon write holes, prevent price manipulation,
-- add driver access tokens (anti-IDOR), and add admin role support.

-- 1) Driver access token (use in /driver/:token instead of sequential ID)
ALTER TABLE rental_mobil.drivers
  ADD COLUMN IF NOT EXISTS access_token uuid NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS idx_drivers_access_token ON rental_mobil.drivers(access_token);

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
GRANT EXECUTE ON FUNCTION rental_mobil.is_admin() TO anon, authenticated, service_role;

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

-- 7) Revoke direct table privileges from anon/authenticated (RLS is not enough if you want least privilege)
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
    AND regexp_replace(b.customer_phone, '[^0-9]', '', 'g') = regexp_replace(p_phone, '[^0-9]', '', 'g')
  LIMIT 1;
$$;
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

GRANT EXECUTE ON FUNCTION rental_mobil.get_driver_tasks(uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION rental_mobil.driver_update_task_status(uuid, bigint, text) TO anon, authenticated, service_role;

-- 10) Lock down function execution: checkout stays public, but direct table insert is no longer possible for anon
REVOKE ALL ON FUNCTION rental_mobil.create_booking_with_schedules(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rental_mobil.create_booking_with_schedules(text, text, jsonb) TO anon, authenticated, service_role;

-- NOTE:
-- - Create an admin user in Supabase Auth, then run:
--   insert into rental_mobil.admin_users (user_id, email)
--   select id, email from auth.users where email = 'admin@yourdomain.com';
-- - Give drivers their /driver/<access_token> link (do not expose access_token publicly).
-- Add convenient driver login (phone + optional PIN) without manual token links
ALTER TABLE rental_mobil.drivers
  ADD COLUMN IF NOT EXISTS login_pin text;

-- Returns access_token when phone (+pin if set) matches. Generic null on failure.
CREATE OR REPLACE FUNCTION rental_mobil.driver_login(p_phone text, p_pin text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = rental_mobil, public
AS 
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
;

GRANT EXECUTE ON FUNCTION rental_mobil.driver_login(text, text) TO anon, authenticated, service_role;

-- 11) Driver assignments list (all assigned to this driver, not only today)
CREATE OR REPLACE FUNCTION rental_mobil.get_driver_assignments(p_access_token uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = rental_mobil, public
AS 
  SELECT jsonb_build_object(
    'driver', jsonb_build_object('id', d.id, 'name', d.name, 'phone', d.phone, 'status', d.status),
    'tasks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'booking_id', s.booking_id,
        'service_date', s.service_date,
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
;
GRANT EXECUTE ON FUNCTION rental_mobil.get_driver_assignments(uuid) TO anon, authenticated, service_role;

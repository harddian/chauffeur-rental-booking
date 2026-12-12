-- RideWith / Chauffeur-Driven Car Rental Booking
-- IMPORTANT (Supabase Dashboard): After running this migration, go to
-- Project Settings -> API -> "Exposed schemas" and ADD: rental_mobil
-- (keep public if you use it). This is required because the app uses:
-- supabase client option { db: { schema: "rental_mobil" } }.
-- Also ensure the anon key can access the schema via the grants below.

CREATE SCHEMA IF NOT EXISTS rental_mobil;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ============ TABLES ============
CREATE TABLE IF NOT EXISTS rental_mobil.cars (
  id              bigserial PRIMARY KEY,
  name            text NOT NULL,
  plate_number    text NOT NULL UNIQUE,
  capacity        int NOT NULL DEFAULT 4,
  luggage         int NOT NULL DEFAULT 2,
  flat_rate_12h   numeric(12,2), -- legacy (deprecated)
  rate_4h         numeric(12,2) NOT NULL DEFAULT 0,
  rate_6h         numeric(12,2) NOT NULL DEFAULT 0,
  rate_8h         numeric(12,2) NOT NULL DEFAULT 0,
  rate_10h        numeric(12,2) NOT NULL DEFAULT 0,
  rate_24h        numeric(12,2) NOT NULL DEFAULT 0, -- 1 hari
  image_url       text,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Upgrade path for existing DBs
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

CREATE TABLE IF NOT EXISTS rental_mobil.drivers (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  phone       text NOT NULL,
  status      text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','OFF_DUTY','ON_TRIP')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rental_mobil.bookings (
  id              bigserial PRIMARY KEY,
  booking_code    text NOT NULL UNIQUE,
  customer_name   text NOT NULL,
  customer_phone  text NOT NULL,
  total_sessions  int NOT NULL CHECK (total_sessions > 0),
  total_amount    numeric(12,2) NOT NULL CHECK (total_amount >= 0),
  payment_status  text NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN ('PENDING','PAID','CANCELLED')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rental_mobil.booking_schedules (
  id               bigserial PRIMARY KEY,
  booking_id       bigint NOT NULL REFERENCES rental_mobil.bookings(id) ON DELETE CASCADE,
  car_id           bigint NOT NULL REFERENCES rental_mobil.cars(id),
  driver_id        bigint REFERENCES rental_mobil.drivers(id),
  service_date     date NOT NULL,
  duration_hours   int NOT NULL DEFAULT 24 CHECK (duration_hours IN (4,6,8,10,12,24)),
  start_at         timestamptz NOT NULL,
  end_at           timestamptz NOT NULL,         -- start_at + duration_hours
  buffer_end_at    timestamptz NOT NULL,         -- end_at + 1 hour (no-overlap buffer)
  pickup_location  text NOT NULL,
  notes            text,
  session_status   text NOT NULL DEFAULT 'SCHEDULED'
                   CHECK (session_status IN ('SCHEDULED','ON_GOING','COMPLETED','CANCELLED')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_schedule_window CHECK (end_at = start_at + make_interval(hours => duration_hours)),
  CONSTRAINT chk_schedule_buffer CHECK (buffer_end_at = end_at + interval '1 hour')
);

-- Upgrade path for existing DBs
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

-- Race-condition safety: prevents concurrent double-booking for same car+active window.
ALTER TABLE rental_mobil.booking_schedules
  DROP CONSTRAINT IF EXISTS booking_schedules_no_overlap;
ALTER TABLE rental_mobil.booking_schedules
  ADD CONSTRAINT booking_schedules_no_overlap
  EXCLUDE USING gist (
    car_id WITH =,
    tstzrange(start_at, buffer_end_at, '[)') WITH &&
  )
  WHERE (session_status IN ('SCHEDULED','ON_GOING'));

-- Helpful indexes for availability checks / dashboards
CREATE INDEX IF NOT EXISTS idx_schedules_car_time
  ON rental_mobil.booking_schedules (car_id, start_at, buffer_end_at);
CREATE INDEX IF NOT EXISTS idx_schedules_driver_date
  ON rental_mobil.booking_schedules (driver_id, service_date);
CREATE INDEX IF NOT EXISTS idx_schedules_booking
  ON rental_mobil.booking_schedules (booking_id);

-- ============ GRANTS (schema exposure) ============
GRANT USAGE ON SCHEMA rental_mobil TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA rental_mobil TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA rental_mobil TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA rental_mobil GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA rental_mobil GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated, service_role;

-- ============ ROW LEVEL SECURITY (demo-friendly) ============
-- NOTE: For production, tighten these policies (e.g. auth, admin role).
ALTER TABLE rental_mobil.cars ENABLE ROW LEVEL SECURITY;
ALTER TABLE rental_mobil.drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE rental_mobil.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE rental_mobil.booking_schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public read cars" ON rental_mobil.cars;
CREATE POLICY "public read cars" ON rental_mobil.cars FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read drivers" ON rental_mobil.drivers;
CREATE POLICY "public read drivers" ON rental_mobil.drivers FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "public read bookings" ON rental_mobil.bookings;
CREATE POLICY "public read bookings" ON rental_mobil.bookings FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public insert bookings" ON rental_mobil.bookings;
CREATE POLICY "public insert bookings" ON rental_mobil.bookings FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "public read schedules" ON rental_mobil.booking_schedules;
CREATE POLICY "public read schedules" ON rental_mobil.booking_schedules FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public insert schedules" ON rental_mobil.booking_schedules;
CREATE POLICY "public insert schedules" ON rental_mobil.booking_schedules FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "public update schedules" ON rental_mobil.booking_schedules;
CREATE POLICY "public update schedules" ON rental_mobil.booking_schedules FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

-- Admin demo (manage fleet/driver assignment). Tighten in production.
DROP POLICY IF EXISTS "public manage cars" ON rental_mobil.cars;
CREATE POLICY "public manage cars" ON rental_mobil.cars FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "public manage drivers" ON rental_mobil.drivers;
CREATE POLICY "public manage drivers" ON rental_mobil.drivers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ============ AVAILABILITY CHECK (overlap + 1h buffer) ============
-- Conflict rule (active only: SCHEDULED/ON_GOING):
--   new_start_at < existing_buffer_end_at AND new_buffer_end_at > existing_start_at
CREATE OR REPLACE FUNCTION rental_mobil.check_car_availability(
  p_car_id bigint,
  p_start_at timestamptz,
  p_buffer_end_at timestamptz
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = rental_mobil, public
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM rental_mobil.booking_schedules s
    WHERE s.car_id = p_car_id
      AND s.session_status IN ('SCHEDULED','ON_GOING')
      AND p_start_at < s.buffer_end_at
      AND p_buffer_end_at > s.start_at
  );
$$;

-- ============ ATOMIC CHECKOUT (booking + schedules in one transaction) ============
-- p_schedules items: {car_id, service_date, start_at, duration_hours, pickup_location, notes}
-- server computes end_at/buffer_end_at and validates availability.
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

GRANT EXECUTE ON FUNCTION rental_mobil.check_car_availability(bigint, timestamptz, timestamptz) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION rental_mobil.create_booking_with_schedules(text, text, jsonb) TO anon, authenticated, service_role;

-- ============ SEED DATA (for quick testing) ============
INSERT INTO rental_mobil.cars (name, plate_number, capacity, luggage, flat_rate_12h, rate_4h, rate_6h, rate_8h, rate_10h, rate_24h, image_url, is_active) VALUES
('Toyota Kijang Innova Zenix', 'B 1234 UZH', 6, 2, 650000, 300000, 400000, 500000, 600000, 1200000, 'https://images.unsplash.com/photo-1542362567-b07e54358753?auto=format&fit=crop&w=1200&q=70', true),
('Toyota Avanza',             'B 5678 KLM', 6, 2, 500000, 250000, 325000, 400000, 475000,  900000, 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=70', true),
('Toyota HiAce Commuter',     'B 7788 RWC', 10, 4,1100000, 550000, 700000, 850000,1000000, 1900000, 'https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=1200&q=70', true),
('Toyota Alphard',            'B 9001 ALP', 6, 3, 1800000, 900000,1200000,1450000,1650000, 3200000, 'https://images.unsplash.com/photo-1619767886558-efdc259cde1a?auto=format&fit=crop&w=1200&q=70', true)
ON CONFLICT (plate_number) DO UPDATE SET
  rate_4h = EXCLUDED.rate_4h,
  rate_6h = EXCLUDED.rate_6h,
  rate_8h = EXCLUDED.rate_8h,
  rate_10h = EXCLUDED.rate_10h,
  rate_24h = EXCLUDED.rate_24h,
  flat_rate_12h = EXCLUDED.flat_rate_12h;

INSERT INTO rental_mobil.drivers (name, phone, status)
SELECT v.name, v.phone, v.status
FROM (VALUES
  ('Budi Prasetyo',   '0812-1111-2222', 'AVAILABLE'),
  ('Agus Santoso',    '0813-3333-4444', 'AVAILABLE'),
  ('Rudi Darmawan',   '0812-5555-6666', 'AVAILABLE')
) AS v(name, phone, status)
WHERE NOT EXISTS (
  SELECT 1 FROM rental_mobil.drivers d WHERE d.name = v.name AND d.phone = v.phone
);



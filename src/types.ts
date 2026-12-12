export type SessionStatus = 'SCHEDULED' | 'ON_GOING' | 'COMPLETED' | 'CANCELLED';

export type DurationHours = 4 | 6 | 8 | 10 | 12 | 24; // 12 legacy support

export interface Car {
  id: number;
  name: string;
  plate_number: string;
  capacity: number;
  luggage: number;
  // Legacy field (kept for backward compatibility with older DB rows)
  flat_rate_12h?: number | null;
  rate_4h: number;
  rate_6h: number;
  rate_8h: number;
  rate_10h: number;
  rate_24h: number; // 1 hari
  image_url: string | null;
  is_active: boolean;
}

export interface Driver {
  id: number;
  name: string;
  phone: string;
  status: 'AVAILABLE' | 'OFF_DUTY' | 'ON_TRIP';
}

export interface Booking {
  id: number;
  booking_code: string;
  customer_name: string;
  customer_phone: string;
  total_sessions: number;
  total_amount: number;
  payment_status: 'PENDING' | 'PAID' | 'CANCELLED';
  created_at: string;
}

export interface BookingSchedule {
  id: number;
  booking_id: number;
  car_id: number;
  driver_id: number | null;
  service_date: string; // YYYY-MM-DD
  duration_hours: number;
  start_at: string;
  end_at: string;
  buffer_end_at: string;
  pickup_location: string;
  notes: string | null;
  session_status: SessionStatus;
  // joined
  bookings?: Booking;
  cars?: Car;
  drivers?: Driver | null;
}

export interface ScheduleDraft {
  date: string; // YYYY-MM-DD
  pickupTime: string; // HH:MM
  durationHours: DurationHours;
  pickupLocation: string;
  notes: string;
}

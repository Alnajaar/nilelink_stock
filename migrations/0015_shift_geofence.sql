-- 0015: shift geofence & business location
--
-- Enables business owners to configure store location and geofence radius.
-- Restricts shift clock-in to within geofence range when enabled.

ALTER TABLE tenants ADD COLUMN location_lat REAL;
ALTER TABLE tenants ADD COLUMN location_lng REAL;
ALTER TABLE tenants ADD COLUMN geofence_radius_meters INTEGER NOT NULL DEFAULT 100;
ALTER TABLE tenants ADD COLUMN require_location_for_shift INTEGER NOT NULL DEFAULT 0 CHECK (require_location_for_shift IN (0, 1));

ALTER TABLE time_entries ADD COLUMN clock_in_lat REAL;
ALTER TABLE time_entries ADD COLUMN clock_in_lng REAL;
ALTER TABLE time_entries ADD COLUMN clock_in_distance_meters REAL;

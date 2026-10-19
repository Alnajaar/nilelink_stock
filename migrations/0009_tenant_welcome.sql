-- Per-tenant editable welcome screen shown to returning (logged-in) users.
-- Super admins and the cafe owner can customize the copy and image.

ALTER TABLE tenants ADD COLUMN welcome_json TEXT NOT NULL DEFAULT '';

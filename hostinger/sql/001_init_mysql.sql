-- Consolidated MySQL 8 baseline for the final post-0032 contract shape.
-- Money is always *_minor BIGINT, quantities are *_milli BIGINT, rates are *_bps INT.
-- No JSON sale documents: sale children are normalized into append-only tables.

CREATE TABLE tenants (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  admin_email VARCHAR(255) NOT NULL,
  admin_phone VARCHAR(64) NULL,
  city VARCHAR(191) NULL,
  plan_id VARCHAR(191) NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED')),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  created_at VARCHAR(35) NOT NULL,
  paid_until VARCHAR(35) NULL,
  organization_id VARCHAR(191) NOT NULL,
  is_multi_branch TINYINT(1) NOT NULL DEFAULT 0 CHECK (is_multi_branch IN (0, 1)),
  welcome_json LONGTEXT NOT NULL DEFAULT ('{}'),
  trial_start VARCHAR(35) NULL,
  trial_end VARCHAR(35) NULL,
  grandfathered TINYINT(1) NOT NULL DEFAULT 0 CHECK (grandfathered IN (0, 1)),
  plan_snapshot_json LONGTEXT NULL,
  default_language VARCHAR(8) NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ar')),
  location_lat DECIMAL(10, 7) NULL,
  location_lng DECIMAL(10, 7) NULL,
  geofence_radius_meters INT NOT NULL DEFAULT 100 CHECK (geofence_radius_meters >= 0),
  require_location_for_shift TINYINT(1) NOT NULL DEFAULT 0 CHECK (require_location_for_shift IN (0, 1)),
  business_type VARCHAR(32) NOT NULL DEFAULT 'coffee_shop'
    CHECK (business_type IN ('coffee_shop', 'restaurant', 'supermarket')),
  KEY tenants_plan_idx (plan_id),
  KEY tenants_organization_idx (organization_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE plans (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  billing_period VARCHAR(16) NOT NULL CHECK (billing_period IN ('monthly', 'quarterly', 'annual', 'lifetime')),
  max_terminals INT NOT NULL CHECK (max_terminals > 0),
  max_items INT NOT NULL CHECK (max_items > 0),
  max_branches INT NOT NULL CHECK (max_branches > 0),
  max_employees INT NOT NULL DEFAULT 3 CHECK (max_employees > 0),
  description LONGTEXT NOT NULL,
  features_json LONGTEXT NOT NULL DEFAULT ('[]'),
  entitlements_json LONGTEXT NOT NULL DEFAULT ('{}'),
  term_discounts_json LONGTEXT NOT NULL DEFAULT ('{}'),
  published TINYINT(1) NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  popular TINYINT(1) NOT NULL DEFAULT 0 CHECK (popular IN (0, 1)),
  badge VARCHAR(191) NULL,
  ideal_for LONGTEXT NULL,
  updated_at VARCHAR(35) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  password_salt VARCHAR(255) NOT NULL,
  role VARCHAR(24) NOT NULL CHECK (role IN ('platform_admin', 'owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff')),
  tenant_id VARCHAR(191) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  employee_id VARCHAR(191) NULL,
  created_at VARCHAR(35) NOT NULL,
  email_verified TINYINT(1) NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  verification_token_hash CHAR(64) NULL,
  verification_expires_at VARCHAR(35) NULL,
  verification_sent_at VARCHAR(35) NULL,
  language VARCHAR(8) NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ar')),
  numerals VARCHAR(8) NOT NULL DEFAULT 'latn' CHECK (numerals IN ('latn', 'arab')),
  calendar VARCHAR(32) NOT NULL DEFAULT 'gregory' CHECK (calendar IN ('gregory', 'islamic-umalqura')),
  google_id VARCHAR(191) NULL,
  CONSTRAINT users_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT users_platform_scope_chk CHECK (
    (role = 'platform_admin' AND tenant_id IS NULL) OR
    (role <> 'platform_admin' AND tenant_id IS NOT NULL)
  ),
  UNIQUE KEY users_email_uq (email),
  UNIQUE KEY users_google_id_uq (google_id),
  KEY users_verification_token_idx (verification_token_hash),
  KEY users_tenant_role_idx (tenant_id, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  expires_at VARCHAR(35) NOT NULL,
  CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  KEY sessions_expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employees (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  user_id VARCHAR(191) NOT NULL,
  name VARCHAR(255) NOT NULL,
  pin_hash VARCHAR(255) NOT NULL,
  pin_salt VARCHAR(255) NOT NULL,
  pin_lookup_hash CHAR(64) NOT NULL,
  role VARCHAR(24) NOT NULL CHECK (role IN ('admin', 'manager', 'teamlead', 'cashier', 'staff')),
  pay_type VARCHAR(16) NOT NULL DEFAULT 'hourly' CHECK (pay_type IN ('hourly', 'salary')),
  pay_rate_minor BIGINT NOT NULL DEFAULT 0 CHECK (pay_rate_minor >= 0),
  pay_period VARCHAR(16) NOT NULL DEFAULT 'monthly'
    CHECK (pay_period IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'annual')),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  active TINYINT(1) NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  permissions_json LONGTEXT NOT NULL DEFAULT ('{}'),
  failed_pin_attempts INT NOT NULL DEFAULT 0 CHECK (failed_pin_attempts >= 0),
  pin_locked_until VARCHAR(35) NULL,
  CONSTRAINT employees_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT employees_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY employees_id_uq (tenant_id, id),
  UNIQUE KEY employees_user_uq (user_id),
  UNIQUE KEY employees_pin_lookup_uq (tenant_id, pin_lookup_hash),
  KEY employees_tenant_active_idx (tenant_id, active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employee_invites (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  employee_id VARCHAR(191) NULL,
  invite_name VARCHAR(255) NULL,
  token_hash CHAR(64) NOT NULL,
  role VARCHAR(24) NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'manager', 'teamlead', 'cashier', 'staff')),
  expires_at VARCHAR(35) NOT NULL,
  requires_setup TINYINT(1) NOT NULL DEFAULT 1 CHECK (requires_setup IN (0, 1)),
  used_at VARCHAR(35) NULL,
  revoked TINYINT(1) NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_by VARCHAR(191) NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT invites_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  UNIQUE KEY invites_token_uq (token_hash),
  KEY invites_tenant_created_idx (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employee_email_verifications (
  employee_id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  email VARCHAR(255) NOT NULL,
  token_hash CHAR(64) NULL,
  expires_at VARCHAR(35) NULL,
  sent_at VARCHAR(35) NULL,
  verified_at VARCHAR(35) NULL,
  last_error VARCHAR(255) NULL,
  send_count INT NOT NULL DEFAULT 0 CHECK (send_count >= 0),
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT employee_verifications_employee_fk FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT employee_verifications_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  UNIQUE KEY employee_verifications_tenant_email_uq (tenant_id, email),
  KEY employee_verifications_token_idx (token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE time_entries (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  employee_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  clock_in VARCHAR(35) NOT NULL,
  clock_out VARCHAR(35) NULL,
  open_shift_tenant_id VARCHAR(191) GENERATED ALWAYS AS (
    CASE WHEN clock_out IS NULL THEN tenant_id ELSE NULL END
  ) STORED,
  open_shift_employee_id VARCHAR(191) GENERATED ALWAYS AS (
    CASE WHEN clock_out IS NULL THEN employee_id ELSE NULL END
  ) STORED,
  break_minutes INT NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  break_started_at VARCHAR(35) NULL,
  notes LONGTEXT NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('open', 'submitted', 'approved', 'rejected')),
  approved_by VARCHAR(191) NULL,
  approved_at VARCHAR(35) NULL,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  pay_type VARCHAR(16) NULL CHECK (pay_type IN ('hourly', 'salary')),
  pay_rate_minor BIGINT NULL CHECK (pay_rate_minor IS NULL OR pay_rate_minor >= 0),
  pay_period VARCHAR(16) NULL,
  currency VARCHAR(8) NULL,
  overtime_minutes INT NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  overtime_status VARCHAR(16) NOT NULL DEFAULT 'none'
    CHECK (overtime_status IN ('none', 'requested', 'approved', 'rejected')),
  overtime_requested_at VARCHAR(35) NULL,
  overtime_reviewed_by VARCHAR(191) NULL,
  overtime_reviewed_at VARCHAR(35) NULL,
  clock_in_lat DECIMAL(10, 7) NULL,
  clock_in_lng DECIMAL(10, 7) NULL,
  clock_in_distance_meters DECIMAL(12, 3) NULL,
  clock_source VARCHAR(16) NULL CHECK (clock_source IN ('web', 'mobile', 'pos', 'kiosk', 'qr', 'missed_punch')),
  schedule_id VARCHAR(191) NULL,
  scheduled_start VARCHAR(35) NULL,
  scheduled_end VARCHAR(35) NULL,
  late_minutes INT NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  early_minutes INT NOT NULL DEFAULT 0 CHECK (early_minutes >= 0),
  CONSTRAINT time_entries_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT time_entries_employee_fk FOREIGN KEY (tenant_id, employee_id)
    REFERENCES employees(tenant_id, id),
  UNIQUE KEY time_entries_one_open_shift (open_shift_tenant_id, open_shift_employee_id),
  KEY time_entries_period_idx (tenant_id, clock_in, employee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE employee_time_audit (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  entry_id VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191) NOT NULL,
  action VARCHAR(64) NOT NULL,
  previous_json LONGTEXT NULL,
  current_json LONGTEXT NOT NULL,
  reason LONGTEXT NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT employee_time_audit_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT employee_time_audit_entry_fk FOREIGN KEY (entry_id) REFERENCES time_entries(id) ON DELETE CASCADE,
  KEY employee_time_audit_entry_idx (entry_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_items (
  tenant_id VARCHAR(191) NOT NULL,
  id VARCHAR(191) NOT NULL,
  name VARCHAR(255) NOT NULL,
  current_stock_milli BIGINT NOT NULL DEFAULT 0 CHECK (current_stock_milli >= 0),
  data_json LONGTEXT NOT NULL DEFAULT ('{}'),
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT inventory_items_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, id),
  UNIQUE KEY inventory_items_tenant_name_uq (tenant_id, name),
  KEY inventory_items_tenant_idx (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_catalog_search (
  tenant_id VARCHAR(191) NOT NULL,
  product_id VARCHAR(191) NOT NULL,
  name VARCHAR(255) NOT NULL,
  name_en VARCHAR(255) NULL,
  name_ar VARCHAR(255) NULL,
  sku VARCHAR(191) NULL,
  category VARCHAR(191) NULL,
  brand VARCHAR(191) NULL,
  supplier_id VARCHAR(191) NULL,
  archived TINYINT(1) NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  search_text LONGTEXT NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT catalog_search_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, product_id),
  KEY catalog_search_category_idx (tenant_id, category, name),
  KEY catalog_search_supplier_idx (tenant_id, supplier_id),
  KEY catalog_search_updated_idx (tenant_id, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_product_codes (
  tenant_id VARCHAR(191) NOT NULL,
  code_type VARCHAR(16) NOT NULL CHECK (code_type IN ('sku', 'barcode')),
  code VARCHAR(191) NOT NULL,
  product_id VARCHAR(191) NOT NULL,
  CONSTRAINT product_codes_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, code_type, code),
  KEY product_codes_product_idx (tenant_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_price_history (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  product_id VARCHAR(191) NOT NULL,
  supplier_id VARCHAR(191) NULL,
  sell_price_minor BIGINT NULL CHECK (sell_price_minor IS NULL OR sell_price_minor >= 0),
  cost_minor BIGINT NULL CHECK (cost_minor IS NULL OR cost_minor >= 0),
  invoice_no VARCHAR(191) NULL,
  effective_date VARCHAR(35) NOT NULL,
  recorded_by VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT price_history_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY price_history_product_idx (tenant_id, product_id, effective_date),
  KEY price_history_supplier_idx (tenant_id, supplier_id, effective_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_receiving_batches (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  product_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  batch_number VARCHAR(191) NOT NULL,
  expiry_date VARCHAR(35) NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  supplier_id VARCHAR(191) NULL,
  invoice_no VARCHAR(191) NULL,
  recorded_by VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT receiving_batches_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY receiving_batches_product_idx (tenant_id, product_id, expiry_date),
  KEY receiving_batches_expiry_idx (tenant_id, expiry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_count_variance (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  product_id VARCHAR(191) NOT NULL,
  system_qty_milli BIGINT NOT NULL,
  counted_qty_milli BIGINT NOT NULL,
  variance_qty_milli BIGINT NOT NULL,
  count_type VARCHAR(16) NOT NULL CHECK (count_type IN ('night', 'week', 'cycle')),
  notes LONGTEXT NOT NULL,
  counted_by VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT count_variance_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY count_variance_tenant_idx (tenant_id, created_at),
  KEY count_variance_product_idx (tenant_id, product_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inventory_events (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191) NOT NULL,
  action_type VARCHAR(64) NOT NULL,
  payload_json LONGTEXT NOT NULL DEFAULT ('{}'),
  occurred_at VARCHAR(35) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT inventory_events_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY inventory_events_tenant_idx (tenant_id, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sync_operations (
  tenant_id VARCHAR(191) NOT NULL,
  operation_id VARCHAR(191) NOT NULL,
  result_json LONGTEXT NOT NULL DEFAULT ('{}'),
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT sync_operations_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (tenant_id, operation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE site_content (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  draft_json LONGTEXT NOT NULL DEFAULT ('{}'),
  published_json LONGTEXT NOT NULL DEFAULT ('{}'),
  version INT NOT NULL DEFAULT 1,
  updated_by VARCHAR(191) NOT NULL,
  updated_at VARCHAR(35) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_events (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NULL,
  actor_id VARCHAR(191) NOT NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(191) NOT NULL,
  details_json LONGTEXT NOT NULL DEFAULT ('{}'),
  created_at VARCHAR(35) NOT NULL,
  KEY audit_events_tenant_idx (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE auth_attempts (
  subject_hash CHAR(64) NOT NULL PRIMARY KEY,
  window_started_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE email_verification_sends (
  subject_hash CHAR(64) NOT NULL PRIMARY KEY,
  window_started_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE rate_limits (
  scope VARCHAR(64) NOT NULL,
  subject_hash CHAR(64) NOT NULL,
  window_started_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  PRIMARY KEY (scope, subject_hash),
  KEY rate_limits_expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cache_entries (
  namespace VARCHAR(64) NOT NULL,
  cache_key VARCHAR(255) NOT NULL,
  payload_json LONGTEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (namespace, cache_key),
  KEY cache_entries_expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_audit_log (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  actor_id VARCHAR(191) NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NULL,
  entity_id VARCHAR(191) NULL,
  details_json LONGTEXT NOT NULL DEFAULT ('{}'),
  created_at VARCHAR(35) NOT NULL,
  KEY admin_audit_log_created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE license_codes (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  plan_id VARCHAR(191) NOT NULL,
  term_months INT NOT NULL CHECK (term_months > 0),
  amount_minor BIGINT NOT NULL DEFAULT 0 CHECK (amount_minor >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  code_hash CHAR(64) NOT NULL,
  code_hint VARCHAR(191) NOT NULL,
  issued_by VARCHAR(191) NOT NULL,
  issued_at VARCHAR(35) NOT NULL,
  expires_at VARCHAR(35) NOT NULL,
  used_at VARCHAR(35) NULL,
  used_by VARCHAR(191) NULL,
  revoked_at VARCHAR(35) NULL,
  emailed_to VARCHAR(255) NULL,
  note LONGTEXT NULL,
  UNIQUE KEY license_codes_hash_uq (code_hash),
  KEY license_codes_tenant_idx (tenant_id, issued_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE renewal_requests (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  requested_by VARCHAR(191) NOT NULL,
  plan_id VARCHAR(191) NOT NULL,
  term_months INT NOT NULL CHECK (term_months > 0),
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  note LONGTEXT NULL,
  created_at VARCHAR(35) NOT NULL,
  resolved_at VARCHAR(35) NULL,
  resolved_by VARCHAR(191) NULL,
  KEY renewal_requests_status_idx (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tenant_invoices (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
  currency VARCHAR(8) NOT NULL,
  plan_id VARCHAR(191) NULL,
  term_months INT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('paid', 'pending', 'void')),
  issued_at VARCHAR(35) NOT NULL,
  paid_at VARCHAR(35) NULL,
  note LONGTEXT NULL,
  created_by VARCHAR(191) NULL,
  KEY tenant_invoices_tenant_idx (tenant_id, issued_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE support_tickets (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  ticket_number VARCHAR(191) NOT NULL,
  tenant_id VARCHAR(191) NULL,
  user_id VARCHAR(191) NULL,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  category VARCHAR(191) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  message LONGTEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  locale VARCHAR(8) NOT NULL DEFAULT 'en',
  app_version VARCHAR(64) NULL,
  role VARCHAR(24) NULL,
  branch VARCHAR(191) NULL,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  UNIQUE KEY support_tickets_number_uq (ticket_number),
  KEY support_tickets_status_idx (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE support_ticket_replies (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  ticket_id VARCHAR(191) NOT NULL,
  author_id VARCHAR(191) NULL,
  author_role VARCHAR(16) NOT NULL CHECK (author_role IN ('user', 'platform')),
  body LONGTEXT NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT ticket_replies_ticket_fk FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE,
  KEY ticket_replies_ticket_idx (ticket_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE password_reset_tokens (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  expires_at VARCHAR(35) NOT NULL,
  CONSTRAINT password_reset_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  KEY password_reset_expiry_idx (expires_at),
  KEY password_reset_user_idx (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE workforce_schedules (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  employee_id VARCHAR(191) NULL,
  name VARCHAR(255) NOT NULL,
  days_json LONGTEXT NOT NULL DEFAULT ('[]'),
  start_time VARCHAR(16) NOT NULL,
  end_time VARCHAR(16) NOT NULL,
  color VARCHAR(32) NULL,
  active TINYINT(1) NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  effective_date VARCHAR(35) NULL,
  created_by VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT schedules_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY schedules_tenant_idx (tenant_id, branch_id, active),
  KEY schedules_employee_idx (tenant_id, employee_id, effective_date),
  KEY schedules_date_idx (tenant_id, effective_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE workforce_shift_swaps (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  schedule_id VARCHAR(191) NOT NULL,
  from_employee_id VARCHAR(191) NOT NULL,
  to_employee_id VARCHAR(191) NOT NULL,
  effective_date VARCHAR(35) NOT NULL,
  reason LONGTEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by VARCHAR(191) NOT NULL,
  reviewed_by VARCHAR(191) NULL,
  reviewed_at VARCHAR(35) NULL,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT shift_swaps_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY shift_swaps_tenant_idx (tenant_id, status, created_at),
  KEY shift_swaps_employee_idx (tenant_id, from_employee_id, effective_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE workforce_time_reviews (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  employee_id VARCHAR(191) NOT NULL,
  entry_id VARCHAR(191) NULL,
  kind VARCHAR(32) NOT NULL CHECK (kind IN ('missed_clock_in', 'missed_clock_out', 'correction')),
  clock_in VARCHAR(35) NOT NULL,
  clock_out VARCHAR(35) NOT NULL,
  break_minutes INT NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  reason LONGTEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by VARCHAR(191) NOT NULL,
  reviewed_by VARCHAR(191) NULL,
  reviewed_at VARCHAR(35) NULL,
  created_at VARCHAR(35) NOT NULL,
  updated_at VARCHAR(35) NOT NULL,
  CONSTRAINT time_reviews_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  KEY time_reviews_queue_idx (tenant_id, status, created_at),
  KEY time_reviews_employee_idx (tenant_id, employee_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_branches (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  name VARCHAR(255) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT pos_branches_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  UNIQUE KEY pos_branches_tenant_id_uq (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER tenants_create_pos_branch AFTER INSERT ON tenants
FOR EACH ROW INSERT INTO pos_branches (id, tenant_id, name, created_at)
VALUES (NEW.id, NEW.id, NEW.name, NEW.created_at);

CREATE TABLE pos_settings (
  tenant_id VARCHAR(191) NOT NULL PRIMARY KEY,
  require_active_shift TINYINT(1) NOT NULL DEFAULT 0 CHECK (require_active_shift IN (0, 1)),
  allow_negative_stock TINYINT(1) NOT NULL DEFAULT 0 CHECK (allow_negative_stock IN (0, 1)),
  refund_manager_limit_minor BIGINT NOT NULL DEFAULT 0 CHECK (refund_manager_limit_minor >= 0),
  max_discount_bps INT NOT NULL DEFAULT 1000 CHECK (max_discount_bps >= 0 AND max_discount_bps <= 10000),
  tax_rounding VARCHAR(16) NOT NULL DEFAULT 'half_up' CHECK (tax_rounding = 'half_up'),
  tax_on_discounted_base TINYINT(1) NOT NULL DEFAULT 1 CHECK (tax_on_discounted_base IN (0, 1)),
  receipt_paper VARCHAR(8) NOT NULL DEFAULT '80mm' CHECK (receipt_paper IN ('58mm', '80mm', 'a4')),
  receipt_footer LONGTEXT NOT NULL,
  tax_number VARCHAR(191) NOT NULL,
  last_change_json LONGTEXT NULL,
  CONSTRAINT pos_settings_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_registers (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  name VARCHAR(255) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT registers_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT registers_user_fk FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT registers_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  UNIQUE KEY pos_registers_tenant_id_uq (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_register_sessions (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  register_id VARCHAR(191) NOT NULL,
  opened_by VARCHAR(191) NOT NULL,
  opened_at VARCHAR(35) NOT NULL,
  opening_float_minor BIGINT NOT NULL CHECK (opening_float_minor >= 0),
  closed_by VARCHAR(191) NULL,
  closed_at VARCHAR(35) NULL,
  open_session_tenant_id VARCHAR(191) GENERATED ALWAYS AS (
    CASE WHEN closed_at IS NULL THEN tenant_id ELSE NULL END
  ) STORED,
  open_session_register_id VARCHAR(191) GENERATED ALWAYS AS (
    CASE WHEN closed_at IS NULL THEN register_id ELSE NULL END
  ) STORED,
  counted_cash_minor BIGINT NULL CHECK (counted_cash_minor IS NULL OR counted_cash_minor >= 0),
  blind_count TINYINT(1) NOT NULL DEFAULT 0 CHECK (blind_count IN (0, 1)),
  CONSTRAINT register_sessions_user_fk FOREIGN KEY (opened_by) REFERENCES users(id),
  CONSTRAINT register_sessions_closed_by_fk FOREIGN KEY (closed_by) REFERENCES users(id),
  CONSTRAINT register_sessions_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT register_sessions_register_fk FOREIGN KEY (tenant_id, register_id) REFERENCES pos_registers(tenant_id, id),
  CONSTRAINT register_sessions_close_pair_chk CHECK (
    (closed_at IS NULL AND closed_by IS NULL) OR (closed_at IS NOT NULL AND closed_by IS NOT NULL)
  ),
  UNIQUE KEY pos_register_sessions_tenant_id_uq (tenant_id, id),
  UNIQUE KEY pos_one_open_session_per_register (open_session_tenant_id, open_session_register_id),
  KEY pos_sessions_branch_idx (tenant_id, branch_id, opened_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_pin_sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  user_id VARCHAR(191) NOT NULL,
  employee_id VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  expires_at VARCHAR(35) NOT NULL,
  revoked_at VARCHAR(35) NULL,
  CONSTRAINT pin_sessions_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT pin_sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT pin_sessions_employee_fk FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
  CONSTRAINT pin_sessions_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  KEY pos_pin_sessions_expiry_idx (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_manager_overrides (
  nonce VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191) NOT NULL,
  approver_id VARCHAR(191) NOT NULL,
  permission VARCHAR(64) NOT NULL,
  reason LONGTEXT NOT NULL,
  expires_at VARCHAR(35) NOT NULL,
  consumed_at VARCHAR(35) NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT manager_overrides_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
  CONSTRAINT manager_overrides_actor_fk FOREIGN KEY (actor_id) REFERENCES users(id),
  CONSTRAINT manager_overrides_approver_fk FOREIGN KEY (approver_id) REFERENCES users(id),
  CONSTRAINT manager_overrides_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sales (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  register_session_id VARCHAR(191) NOT NULL,
  cashier_id VARCHAR(191) NOT NULL,
  shift_id VARCHAR(191) NULL,
  device_id VARCHAR(191) NOT NULL,
  device_sequence BIGINT NOT NULL CHECK (device_sequence > 0),
  client_sale_id VARCHAR(191) NOT NULL,
  client_payload_hash CHAR(64) NOT NULL,
  currency VARCHAR(8) NOT NULL,
  customer VARCHAR(255) NULL,
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor BIGINT NOT NULL CHECK (tax_minor >= 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT sales_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT sales_cashier_fk FOREIGN KEY (cashier_id) REFERENCES users(id),
  CONSTRAINT sales_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT sales_session_fk FOREIGN KEY (tenant_id, register_session_id)
    REFERENCES pos_register_sessions(tenant_id, id),
  UNIQUE KEY pos_sales_tenant_id_uq (tenant_id, id),
  UNIQUE KEY pos_sales_client_sale_uq (tenant_id, client_sale_id),
  UNIQUE KEY pos_sales_device_sequence_uq (tenant_id, branch_id, device_id, device_sequence),
  KEY pos_sales_register_idx (tenant_id, register_session_id, created_at),
  KEY pos_sales_tenant_branch_created_idx (tenant_id, branch_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sale_items (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  item_id VARCHAR(191) NOT NULL,
  item_name VARCHAR(255) NOT NULL,
  sku VARCHAR(191) NULL,
  barcode VARCHAR(191) NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  tax_rate_bps INT NOT NULL CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 10000),
  tax_inclusive TINYINT(1) NOT NULL CHECK (tax_inclusive IN (0, 1)),
  line_subtotal_minor BIGINT NOT NULL CHECK (line_subtotal_minor >= 0),
  line_tax_minor BIGINT NOT NULL CHECK (line_tax_minor >= 0),
  line_total_minor BIGINT NOT NULL CHECK (line_total_minor >= 0),
  CONSTRAINT sale_items_tenant_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  UNIQUE KEY pos_sale_items_tenant_id_uq (tenant_id, id),
  KEY pos_sale_items_sale_idx (tenant_id, sale_id),
  KEY pos_sale_items_item_idx (tenant_id, item_id),
  KEY pos_sale_items_barcode_idx (tenant_id, barcode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_payments (
  id VARCHAR(191) NOT NULL,
  tenant_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  method VARCHAR(24) NOT NULL CHECK (method IN ('cash', 'card', 'other', 'store_credit')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  change_minor BIGINT NOT NULL DEFAULT 0 CHECK (change_minor >= 0),
  reference VARCHAR(191) NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT payments_tenant_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  PRIMARY KEY (tenant_id, id),
  KEY pos_payments_method_idx (tenant_id, sale_id, method)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sale_voids (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  sale_item_id VARCHAR(191) NULL,
  actor_id VARCHAR(191) NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli >= 0),
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  reason LONGTEXT NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT sale_voids_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  CONSTRAINT sale_voids_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  KEY pos_sale_voids_sale_idx (tenant_id, sale_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_refunds (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  register_session_id VARCHAR(191) NOT NULL,
  requested_by VARCHAR(191) NOT NULL,
  approved_by VARCHAR(191) NULL,
  reason LONGTEXT NOT NULL,
  payment_method VARCHAR(24) NOT NULL DEFAULT 'cash'
    CHECK (payment_method IN ('cash', 'card', 'other', 'store_credit')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  status VARCHAR(16) NOT NULL CHECK (status IN ('posted', 'review')),
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT refunds_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT refunds_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  CONSTRAINT refunds_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT refunds_session_fk FOREIGN KEY (tenant_id, register_session_id)
    REFERENCES pos_register_sessions(tenant_id, id),
  CONSTRAINT refunds_requester_fk FOREIGN KEY (requested_by) REFERENCES users(id),
  CONSTRAINT refunds_approver_fk FOREIGN KEY (approved_by) REFERENCES users(id),
  UNIQUE KEY pos_refunds_tenant_id_uq (tenant_id, id),
  KEY pos_refunds_tenant_branch_created_idx (tenant_id, branch_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_refund_items (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  refund_id VARCHAR(191) NOT NULL,
  sale_item_id VARCHAR(191) NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  restock TINYINT(1) NOT NULL CHECK (restock IN (0, 1)),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  CONSTRAINT refund_items_refund_fk FOREIGN KEY (tenant_id, refund_id) REFERENCES pos_refunds(tenant_id, id),
  CONSTRAINT refund_items_sale_item_fk FOREIGN KEY (tenant_id, sale_item_id)
    REFERENCES pos_sale_items(tenant_id, id),
  UNIQUE KEY pos_refund_items_tenant_id_uq (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_cash_movements (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  register_session_id VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191) NOT NULL,
  movement_type VARCHAR(16) NOT NULL CHECK (movement_type IN ('pay_in', 'pay_out')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  reason LONGTEXT NOT NULL,
  client_movement_id VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT cash_movements_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT cash_movements_session_fk FOREIGN KEY (tenant_id, register_session_id)
    REFERENCES pos_register_sessions(tenant_id, id),
  CONSTRAINT cash_movements_actor_fk FOREIGN KEY (actor_id) REFERENCES users(id),
  UNIQUE KEY pos_cash_movements_client_uq (tenant_id, client_movement_id),
  KEY pos_cash_movements_tenant_branch_created_idx (tenant_id, branch_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_stock_movements (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  sale_item_id VARCHAR(191) NOT NULL,
  item_id VARCHAR(191) NOT NULL,
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli <> 0),
  movement_type VARCHAR(24) NOT NULL CHECK (movement_type IN ('sale', 'refund_restock', 'refund_damaged')),
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT stock_movements_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT stock_movements_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  CONSTRAINT stock_movements_sale_item_fk FOREIGN KEY (tenant_id, sale_item_id)
    REFERENCES pos_sale_items(tenant_id, id),
  KEY pos_stock_movements_item_idx (tenant_id, item_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_audit_log (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NULL,
  actor_id VARCHAR(191) NOT NULL,
  approver_id VARCHAR(191) NULL,
  action VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(191) NOT NULL,
  reason LONGTEXT NOT NULL,
  before_json LONGTEXT NULL,
  after_json LONGTEXT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT pos_audit_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT pos_audit_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  CONSTRAINT pos_audit_actor_fk FOREIGN KEY (actor_id) REFERENCES users(id),
  CONSTRAINT pos_audit_approver_fk FOREIGN KEY (approver_id) REFERENCES users(id),
  KEY pos_audit_log_tenant_idx (tenant_id, created_at),
  KEY pos_audit_log_entity_idx (tenant_id, entity_type, entity_id, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_reprints (
  id VARCHAR(191) NOT NULL PRIMARY KEY,
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  sale_id VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191) NOT NULL,
  created_at VARCHAR(35) NOT NULL,
  CONSTRAINT reprints_sale_fk FOREIGN KEY (tenant_id, sale_id) REFERENCES pos_sales(tenant_id, id),
  CONSTRAINT reprints_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES pos_branches(tenant_id, id),
  UNIQUE KEY pos_reprints_tenant_id_uq (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sales_day_summary (
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  `day` VARCHAR(10) NOT NULL,
  sale_count BIGINT NOT NULL DEFAULT 0 CHECK (sale_count >= 0),
  revenue_minor BIGINT NOT NULL DEFAULT 0 CHECK (revenue_minor >= 0),
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  void_count BIGINT NOT NULL DEFAULT 0 CHECK (void_count >= 0),
  void_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (void_total_minor >= 0),
  PRIMARY KEY (tenant_id, branch_id, `day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sales_hour_summary (
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  `day` VARCHAR(10) NOT NULL,
  `hour` INT NOT NULL CHECK (`hour` >= 0 AND `hour` <= 23),
  sale_count BIGINT NOT NULL DEFAULT 0 CHECK (sale_count >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  PRIMARY KEY (tenant_id, branch_id, `day`, `hour`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sales_item_summary (
  tenant_id VARCHAR(191) NOT NULL,
  branch_id VARCHAR(191) NOT NULL,
  `day` VARCHAR(10) NOT NULL,
  item_id VARCHAR(191) NOT NULL,
  item_name VARCHAR(255) NOT NULL,
  quantity_milli BIGINT NOT NULL DEFAULT 0 CHECK (quantity_milli >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  PRIMARY KEY (tenant_id, branch_id, `day`, item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pos_sales_cashier_summary (
  tenant_id VARCHAR(64) NOT NULL,
  branch_id VARCHAR(64) NOT NULL,
  `day` VARCHAR(10) NOT NULL,
  cashier_id VARCHAR(64) NOT NULL,
  shift_id VARCHAR(64) NOT NULL,
  cashier_name VARCHAR(255) NOT NULL,
  sale_count BIGINT NOT NULL DEFAULT 0 CHECK (sale_count >= 0),
  total_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  PRIMARY KEY (tenant_id, branch_id, `day`, cashier_id, shift_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Append-only guards and ledger invariants. SIGNAL replaces SQLite RAISE(ABORT).
DELIMITER $$

CREATE TRIGGER pos_sales_no_update BEFORE UPDATE ON pos_sales
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sales_are_append_only';
END$$

CREATE TRIGGER pos_sales_no_delete BEFORE DELETE ON pos_sales
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sales_are_append_only';
END$$

CREATE TRIGGER pos_sales_device_sequence_monotonic BEFORE INSERT ON pos_sales
FOR EACH ROW
BEGIN
  IF NEW.device_sequence <= COALESCE((
    SELECT MAX(device_sequence) FROM pos_sales
    WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND device_id = NEW.device_id
  ), 0) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_device_sequence_replayed';
  END IF;
END$$

CREATE TRIGGER pos_sale_items_no_update BEFORE UPDATE ON pos_sale_items
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sale_items_are_append_only';
END$$

CREATE TRIGGER pos_sale_items_no_delete BEFORE DELETE ON pos_sale_items
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sale_items_are_append_only';
END$$

CREATE TRIGGER pos_payments_no_update BEFORE UPDATE ON pos_payments
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_payments_are_append_only';
END$$

CREATE TRIGGER pos_payments_no_delete BEFORE DELETE ON pos_payments
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_payments_are_append_only';
END$$

CREATE TRIGGER pos_sale_voids_no_update BEFORE UPDATE ON pos_sale_voids
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sale_voids_are_append_only';
END$$

CREATE TRIGGER pos_sale_voids_no_delete BEFORE DELETE ON pos_sale_voids
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_sale_voids_are_append_only';
END$$

CREATE TRIGGER pos_refunds_no_update BEFORE UPDATE ON pos_refunds
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_refunds_are_append_only';
END$$

CREATE TRIGGER pos_refunds_no_delete BEFORE DELETE ON pos_refunds
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_refunds_are_append_only';
END$$

CREATE TRIGGER pos_refund_items_no_update BEFORE UPDATE ON pos_refund_items
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_refund_items_are_append_only';
END$$

CREATE TRIGGER pos_refund_items_no_delete BEFORE DELETE ON pos_refund_items
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_refund_items_are_append_only';
END$$

CREATE TRIGGER pos_refund_quantity_limit BEFORE INSERT ON pos_refund_items
FOR EACH ROW
BEGIN
  IF COALESCE((
    SELECT SUM(ri.quantity_milli) FROM pos_refund_items ri
    JOIN pos_refunds r ON r.id = ri.refund_id AND r.tenant_id = ri.tenant_id
    WHERE ri.tenant_id = NEW.tenant_id AND ri.sale_item_id = NEW.sale_item_id AND r.status = 'posted'
  ), 0) + NEW.quantity_milli > (
    SELECT si.quantity_milli FROM pos_sale_items si
    WHERE si.tenant_id = NEW.tenant_id AND si.id = NEW.sale_item_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_refund_quantity_exceeded';
  END IF;
END$$

CREATE TRIGGER pos_cash_movements_no_update BEFORE UPDATE ON pos_cash_movements
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_cash_movements_are_append_only';
END$$

CREATE TRIGGER pos_cash_movements_no_delete BEFORE DELETE ON pos_cash_movements
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_cash_movements_are_append_only';
END$$

CREATE TRIGGER pos_stock_movements_no_update BEFORE UPDATE ON pos_stock_movements
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_stock_movements_are_append_only';
END$$

CREATE TRIGGER pos_stock_movements_no_delete BEFORE DELETE ON pos_stock_movements
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_stock_movements_are_append_only';
END$$

CREATE TRIGGER pos_audit_log_no_update BEFORE UPDATE ON pos_audit_log
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_audit_log_is_append_only';
END$$

CREATE TRIGGER pos_audit_log_no_delete BEFORE DELETE ON pos_audit_log
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_audit_log_is_append_only';
END$$

CREATE TRIGGER pos_reprints_no_update BEFORE UPDATE ON pos_reprints
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_reprints_are_append_only';
END$$

CREATE TRIGGER pos_reprints_no_delete BEFORE DELETE ON pos_reprints
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pos_reprints_are_append_only';
END$$

DELIMITER ;

INSERT INTO plans (
  id, name, price_minor, currency, billing_period, max_terminals, max_items,
  max_branches, max_employees, description, features_json, entitlements_json,
  term_discounts_json, published, popular, badge, ideal_for, updated_at
) VALUES
  ('plan-starter', 'Espresso Solo / Starter', 2900, 'USD', 'monthly', 2, 150, 1, 3,
   'Inventory essentials for one location.',
   '["Stock tracking","Offline-ready PWA"]',
   '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"timesheets":true,"ai_forecast":false,"waste_audit":false,"auto_order":false,"pdf_export":false,"excel_export":false,"branch_transfer":false,"api_access":false},"limits":{"max_items":150,"max_employees":3,"max_branches":1,"max_terminals":2}}',
   '{}', 1, 0, 'Single Coffee Shop',
   'Small cafes, specialty kiosks, and boutique coffee carts with limited stock items.',
   UTC_TIMESTAMP()),
  ('plan-pro', 'Bistro & Roastery Pro', 6900, 'USD', 'monthly', 6, 750, 2, 10,
   'Advanced inventory workflows for growing teams.',
   '["Forecasting","Waste insights","Branch transfers"]',
   '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"timesheets":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"branch_transfer":false,"api_access":false},"limits":{"max_items":750,"max_employees":10,"max_branches":2,"max_terminals":6}}',
   '{}', 1, 1, 'Most Popular',
   'Busy coffee shops, high-volume brunch bistros, and roasteries with expanding catalogs.',
   UTC_TIMESTAMP()),
  ('plan-enterprise', 'Multi-Branch & Chain Enterprise', 14900, 'USD', 'monthly', 25, 5000, 10, 50,
   'Centralized inventory management for restaurant groups.',
   '["Multi-branch","Central analytics","Priority support"]',
   '{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"timesheets":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"branch_transfer":true,"api_access":true},"limits":{"max_items":5000,"max_employees":50,"max_branches":10,"max_terminals":25}}',
   '{}', 1, 0, 'Multi-Location Chains',
   'Owners managing 3, 4, 5+ coffee shops or restaurant chains from one unified command platform.',
   UTC_TIMESTAMP())
ON DUPLICATE KEY UPDATE
  name = VALUES(name), price_minor = VALUES(price_minor), entitlements_json = VALUES(entitlements_json),
  max_employees = VALUES(max_employees), published = VALUES(published), updated_at = UTC_TIMESTAMP();

INSERT INTO site_content (id, draft_json, published_json, version, updated_by, updated_at)
VALUES ('landing',
  '{"brandName":"NileLink Stock","logoUrl":"","tagline":"Retail and hospitality inventory","heroEyebrow":"Inventory and checkout tools for retail and hospitality teams","headline":"Stock control for every kind of store","description":"Track products, receive deliveries, run checkout, and coordinate your team from one workspace.","features":["Stock tracking","Team time tracking","Waste insights","Offline workflows"],"primaryCta":"Start 14-Day Free Trial","pricingEyebrow":"Transparent, Scalable SaaS Pricing","pricingHeadline":"Choose the Plan Sized for Your Stock","pricingDescription":"Compare flexible plans for one location or growing retail and hospitality operations.","multiBranchEyebrow":"Hospitality Operations","multiBranchHeadline":"Inventory and workforce tools for hospitality teams.","multiBranchDescription":"Manage stock, record team hours, and review day-to-day operations from one workspace.","featuresEyebrow":"Engineered for Real Hospitality","featuresHeadline":"Retail and hospitality operations in one workspace","featuresDescription":"Tools for accurate stock, fast checkout, and clear team operations.","featureCards":[{"title":"ML Predictive Stock Restock","description":"Machine learning analyzes historical usage and suggests reorder quantities before items run out."},{"title":"Smart Shrinkage & Theft Audit","description":"Compare physical counts with stock movement records to identify unexplained variances."},{"title":"Web Push Notification Service","description":"Send background push notifications to administrators when important stock events occur."},{"title":"Branded Tax & Payroll PDFs","description":"Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration."},{"title":"Offline Inventory Queue","description":"Continue recording inventory changes offline and synchronize them when the connection returns."}],"marketingMetrics":[{"value":"Inventory","label":"Track stock and adjustments"},{"value":"Workforce","label":"Record and review staff hours"},{"value":"Offline","label":"Queue supported changes for sync"},{"value":"Plans","label":"Set configurable usage limits"}],"multiBranchBenefits":[{"title":"Role-based access","description":"Business actions are protected by authenticated, tenant-scoped roles."},{"title":"Inventory records","description":"Record stock movements, waste, and inventory changes."},{"title":"Workforce time tracking","description":"Employees can record shifts and managers can review submitted hours."}],"branchPreview":{"organizationName":"Example Organization (illustrative)","activeBranchesLabel":"2 SAMPLE LOCATIONS","flagshipName":"Sample Flagship Location","flagshipDetails":"Example inventory · Example team · Sample data","secondBranchName":"Sample Second Location","secondBranchDetails":"Example inventory · Example team · Sample data","singleBranchNotice":"Example single-location business (illustrative data):","singleBranchName":"Sample Store","singleBranchDetails":"Example plan · 1 location"},"pageLabels":{"navFeatures":"Features","navPricing":"Plans & Pricing","navBranches":"Multi-Branch Chains","navHowItWorks":"How it works","ownerSignIn":"Owner Sign In","heroSecondaryCta":"Explore features","popularPlanBadge":"POPULAR FOR GROWING TEAMS","branchCalculatorHeadline":"How many branches do you operate?","branchCalculatorDescription":"Adjust slider to see your recommended plan and multi-branch configuration.","branchUnitSingular":"Store","branchUnitPlural":"Stores","recommendedPlanLabel":"Recommended Tier","singleBranchRecommendation":"Single location","multiBranchRecommendation":"Multi-branch plan","provisionCta":"Provision"},"footerTagline":"Multi-Tenant Inventory SaaS","trustBadge":"Cloudflare Edge"}',
  '{"brandName":"NileLink Stock","logoUrl":"","tagline":"Retail and hospitality inventory","heroEyebrow":"Inventory and checkout tools for retail and hospitality teams","headline":"Stock control for every kind of store","description":"Track products, receive deliveries, run checkout, and coordinate your team from one workspace.","features":["Stock tracking","Team time tracking","Waste insights","Offline workflows"],"primaryCta":"Start 14-Day Free Trial","pricingEyebrow":"Transparent, Scalable SaaS Pricing","pricingHeadline":"Choose the Plan Sized for Your Stock","pricingDescription":"Compare flexible plans for one location or growing retail and hospitality operations.","multiBranchEyebrow":"Hospitality Operations","multiBranchHeadline":"Inventory and workforce tools for hospitality teams.","multiBranchDescription":"Manage stock, record team hours, and review day-to-day operations from one workspace.","featuresEyebrow":"Engineered for Real Hospitality","featuresHeadline":"Retail and hospitality operations in one workspace","featuresDescription":"Tools for accurate stock, fast checkout, and clear team operations.","featureCards":[{"title":"ML Predictive Stock Restock","description":"Machine learning analyzes historical usage and suggests reorder quantities before items run out."},{"title":"Smart Shrinkage & Theft Audit","description":"Compare physical counts with stock movement records to identify unexplained variances."},{"title":"Web Push Notification Service","description":"Send background push notifications to administrators when important stock events occur."},{"title":"Branded Tax & Payroll PDFs","description":"Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration."},{"title":"Offline Inventory Queue","description":"Continue recording inventory changes offline and synchronize them when the connection returns."}],"marketingMetrics":[{"value":"Inventory","label":"Track stock and adjustments"},{"value":"Workforce","label":"Record and review staff hours"},{"value":"Offline","label":"Queue supported changes for sync"},{"value":"Plans","label":"Set configurable usage limits"}],"multiBranchBenefits":[{"title":"Role-based access","description":"Business actions are protected by authenticated, tenant-scoped roles."},{"title":"Inventory records","description":"Record stock movements, waste, and inventory changes."},{"title":"Workforce time tracking","description":"Employees can record shifts and managers can review submitted hours."}],"branchPreview":{"organizationName":"Example Organization (illustrative)","activeBranchesLabel":"2 SAMPLE LOCATIONS","flagshipName":"Sample Flagship Location","flagshipDetails":"Example inventory · Example team · Sample data","secondBranchName":"Sample Second Location","secondBranchDetails":"Example inventory · Example team · Sample data","singleBranchNotice":"Example single-location business (illustrative data):","singleBranchName":"Sample Store","singleBranchDetails":"Example plan · 1 location"},"pageLabels":{"navFeatures":"Features","navPricing":"Plans & Pricing","navBranches":"Multi-Branch Chains","navHowItWorks":"How it works","ownerSignIn":"Owner Sign In","heroSecondaryCta":"Explore features","popularPlanBadge":"POPULAR FOR GROWING TEAMS","branchCalculatorHeadline":"How many branches do you operate?","branchCalculatorDescription":"Adjust slider to see your recommended plan and multi-branch configuration.","branchUnitSingular":"Store","branchUnitPlural":"Stores","recommendedPlanLabel":"Recommended Tier","singleBranchRecommendation":"Single location","multiBranchRecommendation":"Multi-branch plan","provisionCta":"Provision"},"footerTagline":"Multi-Tenant Inventory SaaS","trustBadge":"Cloudflare Edge"}',
  1, 'system', UTC_TIMESTAMP())
ON DUPLICATE KEY UPDATE
  draft_json = VALUES(draft_json), published_json = VALUES(published_json), updated_at = UTC_TIMESTAMP();

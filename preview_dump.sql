PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE d1_migrations(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(1,'0001_core.sql','2026-10-14 00:09:06');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(2,'0002_public_site_controls.sql','2026-10-14 00:27:29');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(3,'0003_editable_landing_details.sql','2026-10-14 00:45:06');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(4,'0004_editable_public_page_labels.sql','2026-10-14 01:17:57');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(5,'0005_time_entry_compensation_snapshot.sql','2026-10-14 01:26:48');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(6,'0006_email_verification.sql','2026-11-11 00:47:03');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(7,'0007_rebrand_nilelink_stock.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(8,'0008_plan_presentation_fields.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(9,'0009_tenant_welcome.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(10,'0010_shift_overtime.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(11,'0011_entitlements_trial_invites.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(12,'0012_employee_email_verification.sql','2026-11-11 00:47:04');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(13,'0013_shift_geofence.sql','2026-11-11 00:47:05');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(14,'0014_business_profiles_firebase_identity.sql','2026-11-11 00:47:05');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(15,'0015_supermarket_sales.sql','2026-11-11 00:47:05');
CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  admin_email TEXT NOT NULL,
  admin_phone TEXT,
  city TEXT,
  plan_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED')),
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TEXT NOT NULL,
  paid_until TEXT,
  organization_id TEXT NOT NULL,
  is_multi_branch INTEGER NOT NULL DEFAULT 0 CHECK (is_multi_branch IN (0, 1))
, welcome_json TEXT NOT NULL DEFAULT '', trial_start TEXT, trial_end TEXT, grandfathered INTEGER NOT NULL DEFAULT 0 CHECK (grandfathered IN (0, 1)), plan_snapshot_json TEXT, location_lat REAL, location_lng REAL, geofence_radius_meters INTEGER NOT NULL DEFAULT 100, require_location_for_shift INTEGER NOT NULL DEFAULT 0 CHECK (require_location_for_shift IN (0, 1)), business_type TEXT NOT NULL DEFAULT 'cafe_restaurant'
  CHECK (business_type IN ('supermarket', 'cafe_restaurant')));
CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  billing_period TEXT NOT NULL CHECK (billing_period IN ('monthly', 'quarterly', 'annual', 'lifetime')),
  max_terminals INTEGER NOT NULL CHECK (max_terminals > 0),
  max_items INTEGER NOT NULL CHECK (max_items > 0),
  max_branches INTEGER NOT NULL CHECK (max_branches > 0),
  description TEXT NOT NULL DEFAULT '',
  features_json TEXT NOT NULL DEFAULT '[]',
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  updated_at TEXT NOT NULL
, popular INTEGER NOT NULL DEFAULT 0, badge TEXT, ideal_for TEXT, entitlements_json TEXT NOT NULL DEFAULT '{}', max_employees INTEGER NOT NULL DEFAULT 3);
INSERT INTO "plans" ("id","name","price_minor","currency","billing_period","max_terminals","max_items","max_branches","description","features_json","published","updated_at","popular","badge","ideal_for","entitlements_json","max_employees") VALUES('plan-starter','Espresso Solo / Starter',2900,'USD','monthly',2,150,1,'Inventory essentials for one location.','["Stock tracking","Offline-ready PWA"]',1,'2026-10-14 00:09:06',0,NULL,NULL,'{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"timesheets":true,"ai_forecast":false,"waste_audit":false,"auto_order":false,"pdf_export":false,"excel_export":false,"branch_transfer":false,"api_access":false},"limits":{"max_items":150,"max_employees":3,"max_branches":1,"max_terminals":2}}',3);
INSERT INTO "plans" ("id","name","price_minor","currency","billing_period","max_terminals","max_items","max_branches","description","features_json","published","updated_at","popular","badge","ideal_for","entitlements_json","max_employees") VALUES('plan-pro','Bistro & Roastery Pro',6900,'USD','monthly',6,750,2,'Advanced inventory workflows for growing teams.','["Forecasting","Waste insights","Branch transfers"]',1,'2026-10-14 00:09:06',0,NULL,NULL,'{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"timesheets":true,"branch_transfer":false,"api_access":false},"limits":{"max_items":750,"max_employees":10,"max_branches":2,"max_terminals":6}}',10);
INSERT INTO "plans" ("id","name","price_minor","currency","billing_period","max_terminals","max_items","max_branches","description","features_json","published","updated_at","popular","badge","ideal_for","entitlements_json","max_employees") VALUES('plan-enterprise','Multi-Branch & Chain Enterprise',14900,'USD','monthly',25,5000,10,'Centralized inventory management for restaurant groups.','["Multi-branch","Central analytics","Priority support"]',1,'2026-10-14 00:09:06',0,NULL,NULL,'{"features":{"barcode_scanning":true,"reports":true,"web_push":true,"ai_forecast":true,"waste_audit":true,"auto_order":true,"pdf_export":true,"excel_export":true,"timesheets":true,"branch_transfer":true,"api_access":true},"limits":{"max_items":5000,"max_employees":50,"max_branches":10,"max_terminals":25}}',50);
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('platform_admin', 'owner', 'admin', 'manager', 'teamlead', 'staff')),
  tenant_id TEXT REFERENCES tenants(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  employee_id TEXT,
  created_at TEXT NOT NULL, email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)), verification_token_hash TEXT, verification_expires_at TEXT, verification_sent_at TEXT, firebase_uid TEXT,
  CHECK ((role = 'platform_admin' AND tenant_id IS NULL) OR (role != 'platform_admin' AND tenant_id IS NOT NULL))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  branch_id TEXT,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  pin_lookup_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'teamlead', 'staff')),
  pay_type TEXT NOT NULL DEFAULT 'hourly' CHECK (pay_type IN ('hourly', 'salary')),
  pay_rate_minor INTEGER NOT NULL DEFAULT 0 CHECK (pay_rate_minor >= 0),
  pay_period TEXT NOT NULL DEFAULT 'monthly' CHECK (pay_period IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'annual')),
  currency TEXT NOT NULL DEFAULT 'USD',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, permissions_json TEXT NOT NULL DEFAULT '{}', failed_pin_attempts INTEGER NOT NULL DEFAULT 0, pin_locked_until TEXT,
  UNIQUE (tenant_id, id)
);
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL,
  branch_id TEXT,
  clock_in TEXT NOT NULL,
  clock_out TEXT,
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  break_started_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open', 'submitted', 'approved', 'rejected')),
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, pay_type TEXT CHECK (pay_type IN ('hourly', 'salary')), pay_rate_minor INTEGER CHECK (pay_rate_minor IS NULL OR pay_rate_minor >= 0), pay_period TEXT, currency TEXT, overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0), overtime_status TEXT NOT NULL DEFAULT 'none' CHECK (overtime_status IN ('none', 'requested', 'approved', 'rejected')), overtime_requested_at TEXT, overtime_reviewed_by TEXT, overtime_reviewed_at TEXT, clock_in_lat REAL, clock_in_lng REAL, clock_in_distance_meters REAL,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id)
);
CREATE TABLE inventory_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE inventory_items (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  current_stock REAL NOT NULL CHECK (current_stock >= 0),
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name COLLATE NOCASE)
);
CREATE TABLE sync_operations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  operation_id TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, operation_id)
);
CREATE TABLE site_content (
  id TEXT PRIMARY KEY,
  draft_json TEXT NOT NULL,
  published_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO "site_content" ("id","draft_json","published_json","version","updated_by","updated_at") VALUES('landing','{"headline":"Smarter stock management for hospitality teams","description":"Control inventory, reduce waste, and give your team clearer day-to-day operations.","features":["Stock tracking","Team time tracking","Waste insights","Offline workflows"],"brandName":"NileLink Stock","logoUrl":"","tagline":"Cafe & Restaurant Inventory SaaS","heroEyebrow":"Built Exclusively for Coffee Shops, Roasteries & Restaurant Chains","primaryCta":"Start 14-Day Free Trial","pricingEyebrow":"Transparent, Scalable SaaS Pricing","pricingHeadline":"Choose the Plan Sized for Your Stock","pricingDescription":"Compare plans for single-location cafes and growing hospitality teams, with limits that fit your current operation.","multiBranchEyebrow":"Hospitality Operations","multiBranchHeadline":"Inventory and workforce tools for hospitality teams.","multiBranchDescription":"Manage stock, record team hours, and review day-to-day operations from one workspace.","featuresEyebrow":"Engineered for Real Hospitality","featuresHeadline":"The Next-Gen Bar Operating System","featuresDescription":"Every detail is tuned for speed, accountability, and reliability in busy service shifts.","featureCards":[{"title":"ML Predictive Stock Restock","description":"Machine learning analyzes historical usage and suggests reorder quantities before items run out."},{"title":"Smart Shrinkage & Theft Audit","description":"Compare physical counts with stock movement records to identify unexplained variances."},{"title":"Web Push Notification Service","description":"Send background push notifications to administrators when important stock events occur."},{"title":"Branded Tax & Payroll PDFs","description":"Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration."},{"title":"Offline Inventory Queue","description":"Continue recording inventory changes offline and synchronize them when the connection returns."},{"title":"Cloudflare Edge Deployment","description":"Run the application on Cloudflare Pages and Workers with globally distributed delivery."}],"footerTagline":"Multi-Tenant Cafe & Restaurant SaaS","trustBadge":"Cloudflare Edge","marketingMetrics":[{"value":"Inventory","label":"Track stock and adjustments"},{"value":"Workforce","label":"Record and review staff hours"},{"value":"Offline","label":"Queue supported changes for sync"},{"value":"Plans","label":"Set configurable usage limits"}],"multiBranchBenefits":[{"title":"Role-based access","description":"Business actions are protected by authenticated, tenant-scoped roles."},{"title":"Inventory records","description":"Record stock movements, waste, and inventory changes."},{"title":"Workforce time tracking","description":"Employees can record shifts and managers can review submitted hours."}],"branchPreview":{"organizationName":"Example Organization (illustrative)","activeBranchesLabel":"2 SAMPLE LOCATIONS","flagshipName":"Sample Flagship Location","flagshipDetails":"Example inventory · Example team · Sample data","secondBranchName":"Sample Second Location","secondBranchDetails":"Example inventory · Example team · Sample data","singleBranchNotice":"Example single-location business (illustrative data):","singleBranchName":"Sample Cafe","singleBranchDetails":"Example plan · 1 location"},"pageLabels":{"navFeatures":"Features","navPricing":"Plans & Pricing","navBranches":"Multi-Branch Chains","navHowItWorks":"How it works","ownerSignIn":"Owner Sign In","heroSecondaryCta":"Explore features","popularPlanBadge":"MOST POPULAR FOR BUSY CAFES","branchCalculatorHeadline":"How many branches do you operate?","branchCalculatorDescription":"Adjust slider to see your recommended plan and multi-branch configuration.","branchUnitSingular":"Store","branchUnitPlural":"Stores","recommendedPlanLabel":"Recommended Tier","singleBranchRecommendation":"Single location","multiBranchRecommendation":"Multi-branch plan","provisionCta":"Provision"}}','{"headline":"Smarter stock management for hospitality teams","description":"Control inventory, reduce waste, and give your team clearer day-to-day operations.","features":["Stock tracking","Team time tracking","Waste insights","Offline workflows"],"brandName":"NileLink Stock","logoUrl":"","tagline":"Cafe & Restaurant Inventory SaaS","heroEyebrow":"Built Exclusively for Coffee Shops, Roasteries & Restaurant Chains","primaryCta":"Start 14-Day Free Trial","pricingEyebrow":"Transparent, Scalable SaaS Pricing","pricingHeadline":"Choose the Plan Sized for Your Stock","pricingDescription":"Compare plans for single-location cafes and growing hospitality teams, with limits that fit your current operation.","multiBranchEyebrow":"Hospitality Operations","multiBranchHeadline":"Inventory and workforce tools for hospitality teams.","multiBranchDescription":"Manage stock, record team hours, and review day-to-day operations from one workspace.","featuresEyebrow":"Engineered for Real Hospitality","featuresHeadline":"The Next-Gen Bar Operating System","featuresDescription":"Every detail is tuned for speed, accountability, and reliability in busy service shifts.","featureCards":[{"title":"ML Predictive Stock Restock","description":"Machine learning analyzes historical usage and suggests reorder quantities before items run out."},{"title":"Smart Shrinkage & Theft Audit","description":"Compare physical counts with stock movement records to identify unexplained variances."},{"title":"Web Push Notification Service","description":"Send background push notifications to administrators when important stock events occur."},{"title":"Branded Tax & Payroll PDFs","description":"Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration."},{"title":"Offline Inventory Queue","description":"Continue recording inventory changes offline and synchronize them when the connection returns."},{"title":"Cloudflare Edge Deployment","description":"Run the application on Cloudflare Pages and Workers with globally distributed delivery."}],"footerTagline":"Multi-Tenant Cafe & Restaurant SaaS","trustBadge":"Cloudflare Edge","marketingMetrics":[{"value":"Inventory","label":"Track stock and adjustments"},{"value":"Workforce","label":"Record and review staff hours"},{"value":"Offline","label":"Queue supported changes for sync"},{"value":"Plans","label":"Set configurable usage limits"}],"multiBranchBenefits":[{"title":"Role-based access","description":"Business actions are protected by authenticated, tenant-scoped roles."},{"title":"Inventory records","description":"Record stock movements, waste, and inventory changes."},{"title":"Workforce time tracking","description":"Employees can record shifts and managers can review submitted hours."}],"branchPreview":{"organizationName":"Example Organization (illustrative)","activeBranchesLabel":"2 SAMPLE LOCATIONS","flagshipName":"Sample Flagship Location","flagshipDetails":"Example inventory · Example team · Sample data","secondBranchName":"Sample Second Location","secondBranchDetails":"Example inventory · Example team · Sample data","singleBranchNotice":"Example single-location business (illustrative data):","singleBranchName":"Sample Cafe","singleBranchDetails":"Example plan · 1 location"},"pageLabels":{"navFeatures":"Features","navPricing":"Plans & Pricing","navBranches":"Multi-Branch Chains","navHowItWorks":"How it works","ownerSignIn":"Owner Sign In","heroSecondaryCta":"Explore features","popularPlanBadge":"MOST POPULAR FOR BUSY CAFES","branchCalculatorHeadline":"How many branches do you operate?","branchCalculatorDescription":"Adjust slider to see your recommended plan and multi-branch configuration.","branchUnitSingular":"Store","branchUnitPlural":"Stores","recommendedPlanLabel":"Recommended Tier","singleBranchRecommendation":"Single location","multiBranchRecommendation":"Multi-branch plan","provisionCta":"Provision"}}',5,'system','2026-11-11 00:47:04');
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE auth_attempts (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('934a60d439109db6b91a2532e8eb5859317eb168872f4346a79ef9bc05786abb',1791942265,1);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('fd249bc7218e3080337973abf559705acd844edc3ed61bb9bc6760a9e16fa554',1791940963,1);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('e141b3920e4410d2021e2a17bb28a1589c80b2c1b810420a6375265ea8819a8f',1791946536,2);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('f66b4598880158d53a2a301871a5975f0dc6b62ad5bbfd63d6f95f0ced77b9b9',1791946561,2);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('bc6813c82a5e2bb6e5d97683d489ecd2178c267e147dfc3e34492d122ac6123e',1791953874,1);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('1a123fa74701c66dfb24a6d334a2fb1e77945b287f226fd004191d0d1c168c40',1794358632,7);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('523a9ebe68aa234a8eb3b86311406fb6f28de2e034fa61c19097fb0e1bf0b905',1794359139,4);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('21e0b16a8e1cfb08928c23e9b77c9f27684c019cbf6ac5cfe2453603ebdf1df8',1794359140,4);
INSERT INTO "auth_attempts" ("subject_hash","window_started_at","attempts") VALUES('9ca830385034592f22e950cfe9b7f5cb61e60539e34809d1539092e5cba15d77',1794580653,18);
CREATE TABLE employee_time_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES time_entries(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  previous_json TEXT,
  current_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE employee_invites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id TEXT,
  invite_name TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'manager', 'teamlead', 'staff')),
  expires_at TEXT NOT NULL,
  requires_setup INTEGER NOT NULL DEFAULT 1 CHECK (requires_setup IN (0, 1)),
  used_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE admin_audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE employee_email_verifications (
  employee_id TEXT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT,
  expires_at TEXT,
  sent_at TEXT,
  verified_at TEXT,
  last_error TEXT,
  send_count INTEGER NOT NULL DEFAULT 0 CHECK (send_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (email = lower(trim(email))),
  CHECK (send_count >= 0),
  CHECK (verified_at IS NULL OR length(verified_at) > 0)
);
CREATE TABLE email_verification_sends (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);
CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor INTEGER NOT NULL CHECK (tax_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'other')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, id)
);
CREATE TABLE sale_lines (
  tenant_id TEXT NOT NULL,
  sale_id TEXT NOT NULL,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  inventory_item_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  line_total_minor INTEGER NOT NULL CHECK (line_total_minor >= 0),
  PRIMARY KEY (tenant_id, sale_id, line_number),
  FOREIGN KEY (tenant_id, sale_id) REFERENCES sales(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('d1_migrations',15);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);
CREATE INDEX employees_tenant_idx ON employees(tenant_id, active);
CREATE UNIQUE INDEX employees_tenant_pin_lookup_idx ON employees(tenant_id, pin_lookup_hash);
CREATE UNIQUE INDEX time_entries_one_open_shift
  ON time_entries(tenant_id, employee_id) WHERE clock_out IS NULL;
CREATE INDEX time_entries_period_idx ON time_entries(tenant_id, clock_in, employee_id);
CREATE INDEX inventory_items_tenant_name_idx ON inventory_items(tenant_id, name COLLATE NOCASE);
CREATE INDEX audit_events_tenant_idx ON audit_events(tenant_id, created_at);
CREATE INDEX employee_time_audit_entry_idx ON employee_time_audit(entry_id, created_at);
CREATE INDEX users_verification_token_idx ON users(verification_token_hash);
CREATE INDEX employee_invites_tenant_idx ON employee_invites(tenant_id, created_at);
CREATE INDEX admin_audit_log_created_idx ON admin_audit_log(created_at);
CREATE UNIQUE INDEX employee_email_verifications_tenant_email_idx
  ON employee_email_verifications(tenant_id, email);
CREATE INDEX employee_email_verifications_token_idx
  ON employee_email_verifications(token_hash);
CREATE INDEX employee_email_verifications_tenant_idx
  ON employee_email_verifications(tenant_id);
CREATE UNIQUE INDEX users_firebase_uid_idx ON users(firebase_uid) WHERE firebase_uid IS NOT NULL;
CREATE INDEX sales_tenant_created_idx ON sales(tenant_id, created_at DESC);
CREATE INDEX sale_lines_item_idx ON sale_lines(tenant_id, inventory_item_id);

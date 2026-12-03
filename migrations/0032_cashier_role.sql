-- 0032: first-class POS cashier role, without dropping parent tables.
--
-- D1 executes every migration inside one transaction, so `PRAGMA foreign_keys = OFF`
-- is a no-op and dropping users/employees would cascade-delete their children.
-- Instead, the three role tables are renamed to private base tables, a
-- `cashier_role` flag is added, and the original table names become views that
-- expose the effective role. INSTEAD OF triggers translate cashier writes back
-- to the legacy CHECK values (`staff`) while keeping the flag. Child foreign
-- keys continue to point at the renamed base tables, so no rows are lost.
--
-- This migration is forward-only and must be applied exactly once. The marker
-- table makes a second application fail early with "already exists" instead of
-- trying to rename a view.

CREATE TABLE users_cashier_role_marker (id INTEGER PRIMARY KEY CHECK (id = 1));

ALTER TABLE users RENAME TO users_cashier_role_base;
ALTER TABLE users_cashier_role_base
  ADD COLUMN cashier_role INTEGER NOT NULL DEFAULT 0 CHECK (cashier_role IN (0, 1));

CREATE VIEW users AS
SELECT id, email, name, password_hash, password_salt,
       CASE WHEN cashier_role = 1 THEN 'cashier' ELSE role END AS role,
       tenant_id, active, employee_id, created_at, email_verified,
       verification_token_hash, verification_expires_at, verification_sent_at,
       language, numerals, calendar, google_id, cashier_role
  FROM users_cashier_role_base;

CREATE TRIGGER users_cashier_role_insert INSTEAD OF INSERT ON users
BEGIN
  INSERT INTO users_cashier_role_base
    (id, email, name, password_hash, password_salt, role, tenant_id, active,
     employee_id, created_at, email_verified, verification_token_hash,
     verification_expires_at, verification_sent_at, language, numerals, calendar,
     google_id, cashier_role)
  VALUES
    (NEW.id, NEW.email, NEW.name, NEW.password_hash, NEW.password_salt,
     CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
     NEW.tenant_id, COALESCE(NEW.active, 1), NEW.employee_id, NEW.created_at,
     COALESCE(NEW.email_verified, 0), NEW.verification_token_hash,
     NEW.verification_expires_at, NEW.verification_sent_at,
     COALESCE(NEW.language, 'en'), COALESCE(NEW.numerals, 'latn'),
     COALESCE(NEW.calendar, 'gregory'), NEW.google_id,
     CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END);
END;

CREATE TRIGGER users_cashier_role_update INSTEAD OF UPDATE ON users
BEGIN
  UPDATE users_cashier_role_base
     SET id = NEW.id, email = NEW.email, name = NEW.name,
         password_hash = NEW.password_hash, password_salt = NEW.password_salt,
         role = CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
         tenant_id = NEW.tenant_id, active = COALESCE(NEW.active, 1),
         employee_id = NEW.employee_id, created_at = NEW.created_at,
         email_verified = COALESCE(NEW.email_verified, 0),
         verification_token_hash = NEW.verification_token_hash,
         verification_expires_at = NEW.verification_expires_at,
         verification_sent_at = NEW.verification_sent_at,
         language = COALESCE(NEW.language, 'en'),
         numerals = COALESCE(NEW.numerals, 'latn'),
         calendar = COALESCE(NEW.calendar, 'gregory'),
         google_id = NEW.google_id,
         cashier_role = CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END
   WHERE id = OLD.id;
END;

CREATE TRIGGER users_cashier_role_delete INSTEAD OF DELETE ON users
BEGIN
  DELETE FROM users_cashier_role_base WHERE id = OLD.id;
END;

ALTER TABLE employees RENAME TO employees_cashier_role_base;
ALTER TABLE employees_cashier_role_base
  ADD COLUMN cashier_role INTEGER NOT NULL DEFAULT 0 CHECK (cashier_role IN (0, 1));

CREATE VIEW employees AS
SELECT id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt,
       pin_lookup_hash,
       CASE WHEN cashier_role = 1 THEN 'cashier' ELSE role END AS role,
       pay_type, pay_rate_minor, pay_period, currency, active, created_at,
       updated_at, permissions_json, failed_pin_attempts, pin_locked_until,
       cashier_role
  FROM employees_cashier_role_base;

CREATE TRIGGER employees_cashier_role_insert INSTEAD OF INSERT ON employees
BEGIN
  INSERT INTO employees_cashier_role_base
    (id, tenant_id, branch_id, user_id, name, pin_hash, pin_salt, pin_lookup_hash,
     role, pay_type, pay_rate_minor, pay_period, currency, active, created_at,
     updated_at, permissions_json, failed_pin_attempts, pin_locked_until,
     cashier_role)
  VALUES
    (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.user_id, NEW.name, NEW.pin_hash,
     NEW.pin_salt, NEW.pin_lookup_hash,
     CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
     COALESCE(NEW.pay_type, 'hourly'), COALESCE(NEW.pay_rate_minor, 0),
     COALESCE(NEW.pay_period, 'monthly'), COALESCE(NEW.currency, 'USD'),
     COALESCE(NEW.active, 1), NEW.created_at, NEW.updated_at,
     COALESCE(NEW.permissions_json, '{}'), COALESCE(NEW.failed_pin_attempts, 0),
     NEW.pin_locked_until,
     CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END);
END;

CREATE TRIGGER employees_cashier_role_update INSTEAD OF UPDATE ON employees
BEGIN
  UPDATE employees_cashier_role_base
     SET id = NEW.id, tenant_id = NEW.tenant_id, branch_id = NEW.branch_id,
         user_id = NEW.user_id, name = NEW.name, pin_hash = NEW.pin_hash,
         pin_salt = NEW.pin_salt, pin_lookup_hash = NEW.pin_lookup_hash,
         role = CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
         pay_type = COALESCE(NEW.pay_type, 'hourly'),
         pay_rate_minor = COALESCE(NEW.pay_rate_minor, 0),
         pay_period = COALESCE(NEW.pay_period, 'monthly'),
         currency = COALESCE(NEW.currency, 'USD'),
         active = COALESCE(NEW.active, 1), created_at = NEW.created_at,
         updated_at = NEW.updated_at,
         permissions_json = COALESCE(NEW.permissions_json, '{}'),
         failed_pin_attempts = COALESCE(NEW.failed_pin_attempts, 0),
         pin_locked_until = NEW.pin_locked_until,
         cashier_role = CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END
   WHERE id = OLD.id;
END;

CREATE TRIGGER employees_cashier_role_delete INSTEAD OF DELETE ON employees
BEGIN
  DELETE FROM employees_cashier_role_base WHERE id = OLD.id;
END;

ALTER TABLE employee_invites RENAME TO employee_invites_cashier_role_base;
ALTER TABLE employee_invites_cashier_role_base
  ADD COLUMN cashier_role INTEGER NOT NULL DEFAULT 0 CHECK (cashier_role IN (0, 1));

CREATE VIEW employee_invites AS
SELECT id, tenant_id, employee_id, invite_name, token_hash,
       CASE WHEN cashier_role = 1 THEN 'cashier' ELSE role END AS role,
       expires_at, requires_setup, used_at, revoked, created_by, created_at,
       cashier_role
  FROM employee_invites_cashier_role_base;

CREATE TRIGGER employee_invites_cashier_role_insert INSTEAD OF INSERT ON employee_invites
BEGIN
  INSERT INTO employee_invites_cashier_role_base
    (id, tenant_id, employee_id, invite_name, token_hash, role, expires_at,
     requires_setup, used_at, revoked, created_by, created_at, cashier_role)
  VALUES
    (NEW.id, NEW.tenant_id, NEW.employee_id, NEW.invite_name, NEW.token_hash,
     CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
     NEW.expires_at, COALESCE(NEW.requires_setup, 1), NEW.used_at,
     COALESCE(NEW.revoked, 0), NEW.created_by, NEW.created_at,
     CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END);
END;

CREATE TRIGGER employee_invites_cashier_role_update INSTEAD OF UPDATE ON employee_invites
BEGIN
  UPDATE employee_invites_cashier_role_base
     SET id = NEW.id, tenant_id = NEW.tenant_id, employee_id = NEW.employee_id,
         invite_name = NEW.invite_name, token_hash = NEW.token_hash,
         role = CASE WHEN NEW.role = 'cashier' THEN 'staff' ELSE NEW.role END,
         expires_at = NEW.expires_at,
         requires_setup = COALESCE(NEW.requires_setup, 1), used_at = NEW.used_at,
         revoked = COALESCE(NEW.revoked, 0), created_by = NEW.created_by,
         created_at = NEW.created_at,
         cashier_role = CASE WHEN NEW.role = 'cashier' THEN 1 ELSE COALESCE(NEW.cashier_role, 0) END
   WHERE id = OLD.id;
END;

CREATE TRIGGER employee_invites_cashier_role_delete INSTEAD OF DELETE ON employee_invites
BEGIN
  DELETE FROM employee_invites_cashier_role_base WHERE id = OLD.id;
END;

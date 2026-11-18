-- Seed the minimum rows needed to exercise the append-only triggers on D1.
-- Used by the deployment checklist smoke test; safe to re-run after a reset.

INSERT OR REPLACE INTO tenants
  (id, name, admin_email, plan_id, status, currency, timezone, created_at, paid_until, organization_id, is_multi_branch)
VALUES
  ('d1-check', 'D1 Check', 'd1@example.com', 'plan-starter', 'ACTIVE', 'USD', 'UTC',
   '2026-01-01T00:00:00.000Z', '2030-01-01', 'org-d1', 0);

INSERT OR REPLACE INTO pos_branches (id, tenant_id, name, active, created_at)
VALUES ('d1-check', 'd1-check', 'D1 Check', 1, '2026-01-01T00:00:00.000Z');

INSERT OR REPLACE INTO users
  (id, email, name, password_hash, password_salt, role, tenant_id, active, created_at)
VALUES ('d1-user', 'd1@example.com', 'D1 User', 'x', 'x', 'owner', 'd1-check', 1,
        '2026-01-01T00:00:00.000Z');

INSERT OR REPLACE INTO pos_registers (id, tenant_id, branch_id, name, active, created_by, created_at)
VALUES ('d1-register', 'd1-check', 'd1-check', 'D1 Register', 1, 'd1-user', '2026-01-01T00:00:00.000Z');

INSERT OR REPLACE INTO pos_register_sessions
  (id, tenant_id, branch_id, register_id, opened_by, opened_at, opening_float_minor, blind_count)
VALUES ('d1-session', 'd1-check', 'd1-check', 'd1-register', 'd1-user',
        '2026-01-01T00:00:00.000Z', 0, 0);

INSERT OR REPLACE INTO pos_sales
  (id, tenant_id, branch_id, register_session_id, cashier_id, device_id, device_sequence,
   client_sale_id, client_payload_hash, currency, subtotal_minor, tax_minor, discount_minor,
   total_minor, created_at)
VALUES ('d1-sale', 'd1-check', 'd1-check', 'd1-session', 'd1-user', 'd1-device', 1,
        'd1-sale', 'hash', 'USD', 100, 5, 0, 105, '2026-01-01T00:00:00.000Z');

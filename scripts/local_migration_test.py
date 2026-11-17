import sqlite3, sys, pathlib, textwrap, traceback

def run_migration(start_with_plans=True):
    conn = sqlite3.connect(":memory:")
    conn.execute("PRAGMA foreign_keys = ON")
    cur = conn.cursor()
    # Minimal core schema
    if start_with_plans:
        cur.executescript(textwrap.dedent('''
            CREATE TABLE tenants (
                id TEXT PRIMARY KEY,
                business_type TEXT NOT NULL DEFAULT 'cafe_restaurant'
            );
            CREATE TABLE plans (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                price_minor INTEGER NOT NULL,
                currency TEXT NOT NULL DEFAULT 'USD',
                billing_period TEXT NOT NULL,
                max_terminals INTEGER NOT NULL,
                max_items INTEGER NOT NULL,
                max_branches INTEGER NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                features_json TEXT NOT NULL DEFAULT '[]',
                published INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL,
                popular INTEGER NOT NULL DEFAULT 0,
                badge TEXT,
                ideal_for TEXT,
                entitlements_json TEXT NOT NULL DEFAULT '{}',
                max_employees INTEGER NOT NULL DEFAULT 3
            );
        '''))
    else:
        # deliberately omit plans table
        cur.executescript(textwrap.dedent('''
            CREATE TABLE tenants (
                id TEXT PRIMARY KEY,
                business_type TEXT NOT NULL DEFAULT 'cafe_restaurant'
            );
        '''))
    # Load migration SQL
    migration_path = pathlib.Path('migrations/0023_preview_schema_reconciliation.sql')
    migration_sql = migration_path.read_text()
    try:
        cur.executescript(migration_sql)
        print('Migration applied successfully')
    except Exception as e:
        print('Migration failed:', e)
        traceback.print_exc()
        return
    # Verify column
    cur.execute("PRAGMA table_info(plans)")
    cols = [row[1] for row in cur.fetchall()]
    print('Plans columns:', cols)
    # Verify new tables exist
    for tbl in ['license_codes','renewal_requests','tenant_invoices','support_tickets','support_ticket_replies']:
        cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (tbl,))
        exists = cur.fetchone() is not None
        print(f'Table {tbl} exists:', exists)
    # Verify foreign key on support_ticket_replies
    cur.execute("PRAGMA foreign_key_list(support_ticket_replies)")
    fks = cur.fetchall()
    print('FKs on support_ticket_replies:', fks)

if __name__ == '__main__':
    print('--- Running on compatible schema ---')
    run_migration(start_with_plans=True)
    print('\n--- Running on incompatible schema (missing plans) ---')
    run_migration(start_with_plans=False)

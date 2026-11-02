-- 0013: per-user interface preferences
--
-- Every signed-in user can pick the interface language, the digit system and
-- the calendar. The values are stored on the user row so the choice follows
-- the account across devices and browsers.
--
-- Reversible with:
--   ALTER TABLE users DROP COLUMN calendar;
--   ALTER TABLE users DROP COLUMN numerals;
--   ALTER TABLE users DROP COLUMN language;

ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'en'
  CHECK (language IN ('en', 'ar'));

ALTER TABLE users ADD COLUMN numerals TEXT NOT NULL DEFAULT 'latn'
  CHECK (numerals IN ('latn', 'arab'));

ALTER TABLE users ADD COLUMN calendar TEXT NOT NULL DEFAULT 'gregory'
  CHECK (calendar IN ('gregory', 'islamic-umalqura'));

-- The tenant default is used when a team member has never chosen a language.
ALTER TABLE tenants ADD COLUMN default_language TEXT NOT NULL DEFAULT 'en'
  CHECK (default_language IN ('en', 'ar'));

UPDATE users
   SET language = COALESCE(
         (SELECT t.default_language FROM tenants t WHERE t.id = users.tenant_id),
         'en'
       )
 WHERE language = 'en';

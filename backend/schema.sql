-- Run via npm run db:setup. The caller selects the schema and owns the transaction.
CREATE TABLE IF NOT EXISTS users (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email varchar(254) NOT NULL UNIQUE CHECK (email <> '' AND email = lower(btrim(email))),
    password_hash text NOT NULL CHECK (btrim(password_hash) <> ''),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- One outstanding link per user. Reissuing replaces it; consuming it also revokes JWTs.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS reset_token_hash text,
    ADD COLUMN IF NOT EXISTS reset_expires_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS users_reset_token_idx ON users (reset_token_hash)
    WHERE reset_token_hash IS NOT NULL;

-- The existing API and expense rows use the category name as the key.
CREATE TABLE IF NOT EXISTS categories (
    name varchar(50) PRIMARY KEY CHECK (btrim(name) <> '')
);

CREATE TABLE IF NOT EXISTS expenses (
    id serial PRIMARY KEY,
    description varchar(255) NOT NULL,
    amount numeric(10, 2) NOT NULL,
    category varchar(50) NOT NULL,
    date date NOT NULL
);

INSERT INTO categories (name)
VALUES ('Food'), ('Travel'), ('Shopping'), ('Bills'), ('Other')
ON CONFLICT (name) DO NOTHING;

-- Preserve any legacy labels before enforcing the relationship.
INSERT INTO categories (name)
SELECT DISTINCT category FROM expenses
ON CONFLICT (name) DO NOTHING;

-- Leave pre-authentication rows unassigned until an owner is known.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS user_id integer REFERENCES users(id);
CREATE INDEX IF NOT EXISTS expenses_user_date_idx ON expenses (user_id, date DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'expenses'::regclass
                   AND conname = 'expenses_category_fk') THEN
        ALTER TABLE expenses ADD CONSTRAINT expenses_category_fk
            FOREIGN KEY (category) REFERENCES categories(name);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'expenses'::regclass
                   AND conname = 'expenses_amount_positive') THEN
        ALTER TABLE expenses ADD CONSTRAINT expenses_amount_positive
            CHECK (amount > 0 AND amount <> 'NaN'::numeric);
    END IF;
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'expenses'::regclass
                   AND conname = 'expenses_description_not_blank') THEN
        ALTER TABLE expenses ADD CONSTRAINT expenses_description_not_blank
            CHECK (btrim(description) <> '');
    END IF;
END $$;

-- No default budget or backfill. A missing row means "not set".
CREATE TABLE IF NOT EXISTS budgets (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id),
    month date NOT NULL CHECK (isfinite(month) AND extract(day FROM month) = 1),
    amount numeric(10, 2) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, month)
);

-- v1.1 migration. Run this section alone on an existing v1 schema.
-- NULL is deliberate: a pre-existing address is not proof of mailbox ownership.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;

-- No password here. A link is bound either to a new address or to one legacy ID.
CREATE TABLE IF NOT EXISTS email_verifications (
    email varchar(254) PRIMARY KEY CHECK (email <> '' AND email = lower(btrim(email))),
    user_id integer REFERENCES users(id),
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS email_verifications_expiry_idx ON email_verifications (expires_at);

-- Keep the read-only shared name key and its original expense FK intact.
CREATE TABLE IF NOT EXISTS custom_categories (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id),
    name varchar(50) NOT NULL CHECK (name <> '' AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
    CONSTRAINT custom_not_default CHECK (lower(name) NOT IN ('food','travel','shopping','bills','other')),
    UNIQUE (user_id, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS custom_categories_owner_lower_idx ON custom_categories (user_id, lower(name));

-- A custom label refines Other. Cascading its name keeps all months consistent.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS custom_category varchar(50);
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'expenses'::regclass
                   AND conname = 'expenses_custom_category_fk') THEN
        ALTER TABLE expenses ADD CONSTRAINT expenses_custom_owner
            CHECK (custom_category IS NULL OR (user_id IS NOT NULL AND category = 'Other')),
            ADD CONSTRAINT expenses_custom_category_fk FOREIGN KEY (user_id, custom_category)
            REFERENCES custom_categories(user_id, name) ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS expenses_custom_owner_idx ON expenses (user_id, custom_category)
    WHERE custom_category IS NOT NULL;

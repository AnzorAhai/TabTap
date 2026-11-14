-- Guest profiles: a guest's payer details (name, identity document, phone, bank), kept so
-- they don't have to be typed again at the next payment, in any restaurant.
--
-- A profile belongs to the guest and to no restaurant. Its details are stored encrypted
-- by the API (AES-256-GCM, key from GUEST_DATA_KEY), so a copy of the database alone
-- doesn't reveal them. A guest's phone is recognized by a random token, of which only
-- the SHA-256 is stored, like staff sessions.

CREATE TABLE guest_profiles (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Encrypted JSON: firstName, lastName, documentType, documentNumber, phone, bank.
  data       BYTEA NOT NULL,
  -- When the guest agreed to TabTap keeping these details.
  consent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per browser the guest saved the profile in.
CREATE TABLE guest_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id   UUID NOT NULL REFERENCES guest_profiles(id) ON DELETE CASCADE,
  token_hash   BYTEA NOT NULL UNIQUE,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX guest_devices_profile_idx ON guest_devices (profile_id);
CREATE INDEX guest_devices_last_used_idx ON guest_devices (last_used_at);

-- No restaurant may read guest profiles: row-level security with no policy shuts out the
-- restaurant-scoped role and Supabase's public REST API. Only the API's own connection
-- (the table owner) reaches these tables.
ALTER TABLE guest_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE guest_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON guest_profiles, guest_devices FROM tabtap_app;

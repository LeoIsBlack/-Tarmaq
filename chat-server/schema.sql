BEGIN;
CREATE TABLE IF NOT EXISTS companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_hash text NOT NULL UNIQUE,
  name text NOT NULL, city text NOT NULL, phone text NOT NULL, bin_iin text NOT NULL,
  verification_status text NOT NULL DEFAULT 'sms' CHECK (verification_status IN ('sms','review','verified','rejected')),
  code_hash text, code_expires timestamptz, attempts int NOT NULL DEFAULT 0,
  reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS verified_tax ON companies(bin_iin) WHERE verification_status='verified';
CREATE UNIQUE INDEX IF NOT EXISTS verified_phone ON companies(phone) WHERE verification_status='verified';
CREATE INDEX IF NOT EXISTS company_phone ON companies(phone);
CREATE TABLE IF NOT EXISTS partnerships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_a_id uuid NOT NULL REFERENCES companies, company_b_id uuid NOT NULL REFERENCES companies,
  requested_by uuid NOT NULL REFERENCES companies, blocked_by uuid REFERENCES companies,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','blocked')),
  created_at timestamptz NOT NULL DEFAULT now(), accepted_at timestamptz,
  UNIQUE(company_a_id,company_b_id), CHECK(company_a_id < company_b_id),
  CHECK(requested_by IN (company_a_id,company_b_id)),
  CHECK(blocked_by IN (company_a_id,company_b_id)),
  CHECK((status='blocked') = (blocked_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS partner_reverse ON partnerships(company_b_id);
CREATE TABLE IF NOT EXISTS chat_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partnership_id uuid NOT NULL UNIQUE REFERENCES partnerships,
  last_sequence integer NOT NULL DEFAULT 0,
  last_message_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_participants (
  room_id uuid NOT NULL REFERENCES chat_rooms, company_id uuid NOT NULL REFERENCES companies,
  staff_id uuid NOT NULL, last_read_sequence integer NOT NULL DEFAULT 0,
  last_delivered_sequence integer NOT NULL DEFAULT 0, last_read_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(room_id,company_id,staff_id)
);
CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), room_id uuid NOT NULL REFERENCES chat_rooms,
  company_id uuid NOT NULL REFERENCES companies, staff_id uuid NOT NULL,
  storage_key text UNIQUE NOT NULL, width integer NOT NULL, height integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), room_id uuid NOT NULL REFERENCES chat_rooms,
  sender_company_id uuid NOT NULL REFERENCES companies, sender_staff_id uuid NOT NULL, sender_name text NOT NULL,
  type text NOT NULL CHECK(type IN ('text','image','product_card','invoice')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb, text text NOT NULL DEFAULT '',
  attachment_id uuid UNIQUE REFERENCES attachments, sequence integer NOT NULL,
  client_message_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(room_id,sequence), UNIQUE(room_id,sender_company_id,sender_staff_id,client_message_id)
);
CREATE INDEX IF NOT EXISTS unread_by_room ON messages(room_id,sender_company_id,sequence);
CREATE TABLE IF NOT EXISTS chat_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL, actor_id uuid, partnership_id uuid, action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;

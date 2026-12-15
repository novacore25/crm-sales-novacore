-- WA Extension: tokens, synced WhatsApp messages, and lead claim/follow-up tracking
CREATE TABLE IF NOT EXISTS "extension_tokens" (
  "id" serial PRIMARY KEY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "token_prefix" text NOT NULL,
  "label" text,
  "last_used_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "extension_tokens_user_id_idx" ON "extension_tokens" ("user_id");

CREATE TABLE IF NOT EXISTS "wa_messages" (
  "id" serial PRIMARY KEY,
  "phone_normalized" text NOT NULL,
  "lead_id" text REFERENCES "leads"("id") ON DELETE SET NULL,
  "wa_account" text,
  "wa_message_id" text NOT NULL,
  "direction" text NOT NULL,
  "sender_name" text,
  "message_text" text,
  "quoted_message_text" text,
  "message_type" text DEFAULT 'text',
  "sent_at" timestamptz,
  "sent_at_raw" text,
  "synced_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "synced_by_name" text,
  "created_at" timestamptz DEFAULT now(),
  CONSTRAINT "wa_messages_phone_msg_unique" UNIQUE ("phone_normalized", "wa_message_id")
);

CREATE INDEX IF NOT EXISTS "wa_messages_phone_idx" ON "wa_messages" ("phone_normalized");
CREATE INDEX IF NOT EXISTS "wa_messages_lead_id_idx" ON "wa_messages" ("lead_id");

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wa_claimed_by" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wa_claimed_by_name" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wa_claimed_at" timestamptz;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wa_last_followup_at" timestamptz;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wa_last_followup_by" text;

CREATE INDEX IF NOT EXISTS "leads_wa_claimed_by_idx" ON "leads" ("wa_claimed_by");

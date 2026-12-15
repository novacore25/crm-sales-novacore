import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import { extensionTokens, users } from '@/db/schema';
import { getCurrentUser } from '@/lib/auth';
import { toProfile, type UserProfile } from '@/lib/auth-users';

export const WA_EXT_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export function waExtOptionsResponse() {
  return new NextResponse(null, { status: 204, headers: WA_EXT_CORS_HEADERS });
}

export function waExtJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: WA_EXT_CORS_HEADERS });
}

/**
 * Normalize Indonesian / international phone numbers to digits starting with 62 (when 08/8).
 */
export function normalizeWaPhone(raw: string | null | undefined): string {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('620')) digits = '62' + digits.slice(3);
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  if (digits.startsWith('8') && digits.length >= 8 && digits.length <= 13) {
    digits = '62' + digits;
  }
  return digits;
}

export function hashExtensionToken(token: string): string {
  return createHash('sha256').update(token.trim()).digest('hex');
}

let schemaEnsured = false;

export async function ensureWaExtensionSchema() {
  if (schemaEnsured) return;
  try {
    await db.execute(sql`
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

      UPDATE "leads"
      SET "lead_source" = 'WA Extension'
      WHERE "lead_source" = 'WA Extension (Dry Run)'
        AND EXISTS (
          SELECT 1 FROM "lead_notes" n
          WHERE n."lead_id" = "leads"."id"
            AND n."text" NOT LIKE '[DRY RUN]%'
        );
    `);
    schemaEnsured = true;
  } catch (err) {
    console.error('[wa-extension] schema check failed:', err);
  }
}

/**
 * Authenticate a WA Extension request via Bearer token or Auth.js session.
 * Rejects pending users.
 */
export async function requireExtensionUser(request: Request): Promise<UserProfile | null> {
  await ensureWaExtensionSchema();

  const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const rawToken = authHeader.slice(7).trim();
    if (!rawToken) return null;

    const tokenHash = hashExtensionToken(rawToken);
    const rows = await db
      .select({
        tokenId: extensionTokens.id,
        user: users,
      })
      .from(extensionTokens)
      .innerJoin(users, eq(extensionTokens.userId, users.id))
      .where(and(eq(extensionTokens.tokenHash, tokenHash), isNull(extensionTokens.revokedAt)))
      .limit(1);

    const found = rows[0];
    if (!found || found.user.role === 'pending') return null;

    // Best-effort update last_used_at without blocking response
    db.update(extensionTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(extensionTokens.id, found.tokenId))
      .catch(() => {});

    return toProfile(found.user);
  }

  const sessionUser = await getCurrentUser();
  if (!sessionUser || sessionUser.role === 'pending') return null;
  return toProfile(sessionUser);
}

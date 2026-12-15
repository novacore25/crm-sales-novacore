'use server';

import { randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { extensionTokens } from '@/db/schema';
import { requireUser } from '@/lib/auth';
import { ensureWaExtensionSchema, hashExtensionToken } from '@/lib/wa-extension';

export interface ExtensionTokenRow {
  id: number;
  tokenPrefix: string;
  label: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string | null;
}

export async function listMyExtensionTokens(): Promise<ExtensionTokenRow[]> {
  const user = await requireUser();
  await ensureWaExtensionSchema();

  const rows = await db
    .select({
      id: extensionTokens.id,
      tokenPrefix: extensionTokens.tokenPrefix,
      label: extensionTokens.label,
      lastUsedAt: extensionTokens.lastUsedAt,
      revokedAt: extensionTokens.revokedAt,
      createdAt: extensionTokens.createdAt,
    })
    .from(extensionTokens)
    .where(eq(extensionTokens.userId, user.id))
    .orderBy(desc(extensionTokens.createdAt));

  return rows.map((r) => ({
    id: r.id,
    tokenPrefix: r.tokenPrefix,
    label: r.label,
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  }));
}

export async function createMyExtensionToken(label?: string): Promise<{
  success: boolean;
  plainToken?: string;
  error?: string;
}> {
  try {
    const user = await requireUser();
    await ensureWaExtensionSchema();

    const rawSecret = randomBytes(24).toString('hex');
    const plainToken = `tntext_${rawSecret}`;
    const tokenHash = hashExtensionToken(plainToken);
    const tokenPrefix = `${plainToken.slice(0, 14)}...`;
    const cleanLabel = (label ?? '').trim().slice(0, 100) || `Token ${user.name}`;

    await db.insert(extensionTokens).values({
      userId: user.id,
      tokenHash,
      tokenPrefix,
      label: cleanLabel,
    });

    return { success: true, plainToken };
  } catch (err) {
    console.error('[extension-token] create error:', err);
    return { success: false, error: 'Gagal membuat token baru.' };
  }
}

export async function revokeMyExtensionToken(id: number): Promise<{ success: boolean; error?: string }> {
  try {
    const user = await requireUser();
    await ensureWaExtensionSchema();

    await db
      .update(extensionTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(extensionTokens.id, id), eq(extensionTokens.userId, user.id)));

    return { success: true };
  } catch (err) {
    console.error('[extension-token] revoke error:', err);
    return { success: false, error: 'Gagal mencabut token.' };
  }
}

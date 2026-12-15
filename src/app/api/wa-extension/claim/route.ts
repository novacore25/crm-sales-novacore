import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { leads } from '@/db/schema';
import { requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

export function OPTIONS() {
  return waExtOptionsResponse();
}

export async function POST(request: Request) {
  const user = await requireExtensionUser(request);
  if (!user) {
    return waExtJson({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    const body = await request.json().catch(() => ({}));
    const leadIds: string[] = Array.isArray(body?.leadIds)
      ? body.leadIds.map(String).filter(Boolean).slice(0, 100)
      : [];
    const action = body?.action === 'release' ? 'release' : 'claim';

    if (leadIds.length === 0) {
      return waExtJson({ success: false, error: 'leadIds wajib diisi' }, 400);
    }

    if (action === 'release') {
      const isPrivileged = user.role === 'lord' || user.role === 'admin';
      const updated = await db
        .update(leads)
        .set({
          waClaimedBy: null,
          waClaimedByName: null,
          waClaimedAt: null,
        })
        .where(
          isPrivileged
            ? inArray(leads.id, leadIds)
            : and(inArray(leads.id, leadIds), eq(leads.waClaimedBy, user.id)),
        )
        .returning({ id: leads.id });

      return waExtJson({
        success: true,
        action: 'release',
        count: updated.length,
        leadIds: updated.map((r) => r.id),
      });
    }

    // Claim for 4 hours if unclaimed, expired (> 4h), or already claimed by self
    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);
    const now = new Date();

    const updated = await db
      .update(leads)
      .set({
        waClaimedBy: user.id,
        waClaimedByName: user.name,
        waClaimedAt: now,
      })
      .where(
        and(
          inArray(leads.id, leadIds),
          eq(leads.isDeleted, false),
          or(
            isNull(leads.waClaimedBy),
            isNull(leads.waClaimedAt),
            eq(leads.waClaimedBy, user.id),
            lt(leads.waClaimedAt, fourHoursAgo),
            sql`${leads.waClaimedAt} < NOW() - INTERVAL '4 hours'`,
          ),
        ),
      )
      .returning({ id: leads.id });

    return waExtJson({
      success: true,
      action: 'claim',
      count: updated.length,
      claimedBy: user.name,
      leadIds: updated.map((r) => r.id),
    });
  } catch (error) {
    console.error('[wa-extension/claim] error:', error);
    return waExtJson({ success: false, error: 'Gagal memproses claim leads' }, 500);
  }
}

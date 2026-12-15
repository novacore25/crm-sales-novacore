import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { leads } from '@/db/schema';
import { normalizeWaPhone, requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

export function OPTIONS() {
  return waExtOptionsResponse();
}

export async function GET(request: Request) {
  const user = await requireExtensionUser(request);
  if (!user) {
    return waExtJson({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || 'ALL';
    const interestLevel = searchParams.get('interestLevel') || 'ALL';
    const picName = searchParams.get('picName') || 'ALL';
    const claimMode = searchParams.get('claimMode') || 'all'; // all | unclaimed | mine
    const cooldownHours = Math.max(0, Number(searchParams.get('cooldownHours') || 0));
    const replyFilter = searchParams.get('replyFilter') || 'all'; // all | needs_reply
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || 50)));

    const conditions = [
      eq(leads.isDeleted, false),
      sql`length(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g')) >= 8`,
    ];

    if (status && status !== 'ALL') {
      conditions.push(eq(leads.status, status as never));
    }
    if (interestLevel && interestLevel !== 'ALL') {
      conditions.push(eq(leads.interestLevel, interestLevel as never));
    }
    if (picName && picName !== 'ALL') {
      if (picName === '__UNASSIGNED__') {
        conditions.push(or(isNull(leads.picName), eq(leads.picName, ''), eq(leads.picName, '-'))!);
      } else {
        conditions.push(eq(leads.picName, picName));
      }
    }

    const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);
    if (claimMode === 'unclaimed') {
      conditions.push(
        or(
          isNull(leads.waClaimedBy),
          isNull(leads.waClaimedAt),
          lt(leads.waClaimedAt, fourHoursAgo),
        )!,
      );
    } else if (claimMode === 'mine') {
      conditions.push(
        and(
          eq(leads.waClaimedBy, user.id),
          sql`${leads.waClaimedAt} >= NOW() - INTERVAL '4 hours'`,
        )!,
      );
    }

    if (cooldownHours > 0) {
      const cutoff = new Date(Date.now() - cooldownHours * 60 * 60 * 1000);
      conditions.push(
        or(isNull(leads.waLastFollowupAt), lt(leads.waLastFollowupAt, cutoff))!,
      );
    }

    if (replyFilter === 'needs_reply') {
      conditions.push(sql`(
        SELECT wm.direction
        FROM wa_messages wm
        WHERE wm.phone_normalized = regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')
        ORDER BY wm.sent_at DESC NULLS LAST, wm.id DESC
        LIMIT 1
      ) = 'in'`);
    }

    const rows = await db
      .select({
        id: leads.id,
        brandName: leads.brandName,
        contact: leads.contact,
        category: leads.category,
        status: leads.status,
        interestLevel: leads.interestLevel,
        productOffered: leads.productOffered,
        dealValue: leads.dealValue,
        picName: leads.picName,
        waClaimedBy: leads.waClaimedBy,
        waClaimedByName: leads.waClaimedByName,
        waClaimedAt: leads.waClaimedAt,
        waLastFollowupAt: leads.waLastFollowupAt,
        waLastFollowupBy: leads.waLastFollowupBy,
        updatedAt: leads.updatedAt,
        lastMsgDir: sql<string | null>`(
          SELECT wm.direction
          FROM wa_messages wm
          WHERE wm.phone_normalized = regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')
          ORDER BY wm.sent_at DESC NULLS LAST, wm.id DESC
          LIMIT 1
        )`,
        lastMsgAt: sql<string | null>`(
          SELECT wm.sent_at::text
          FROM wa_messages wm
          WHERE wm.phone_normalized = regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')
          ORDER BY wm.sent_at DESC NULLS LAST, wm.id DESC
          LIMIT 1
        )`,
      })
      .from(leads)
      .where(and(...conditions))
      .orderBy(desc(leads.updatedAt))
      .limit(limit);

    return waExtJson({
      success: true,
      items: rows
        .map((r) => ({
          id: r.id,
          brandName: r.brandName,
          contact: r.contact,
          phone: normalizeWaPhone(r.contact),
          category: r.category,
          status: r.status,
          interestLevel: r.interestLevel,
          productOffered: r.productOffered ?? [],
          dealValue: Number(r.dealValue ?? 0),
          picName: r.picName,
          waClaimedBy: r.waClaimedBy,
          waClaimedByName: r.waClaimedByName,
          waClaimedAt: r.waClaimedAt ? r.waClaimedAt.toISOString() : null,
          waLastFollowupAt: r.waLastFollowupAt ? r.waLastFollowupAt.toISOString() : null,
          waLastFollowupBy: r.waLastFollowupBy,
          needsReply: r.lastMsgDir === 'in',
          lastMessageAt: r.lastMsgAt ?? null,
        }))
        .filter((item) => item.phone.length >= 8),
    });
  } catch (error) {
    console.error('[wa-extension/leads-queue] error:', error);
    return waExtJson({ success: false, error: 'Gagal memuat antrean leads' }, 500);
  }
}

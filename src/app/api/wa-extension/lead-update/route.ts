import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { FUNNEL_STAGES, type FunnelStage } from '@/db/enums';
import { funnelHistory, leadNotes, leads } from '@/db/schema';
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
    const leadId = typeof body?.leadId === 'string' ? body.leadId.trim() : '';
    const nextStatus = typeof body?.status === 'string' ? body.status.trim() : '';
    const nextInterest = typeof body?.interestLevel === 'string' ? body.interestLevel.trim() : '';
    const noteText = typeof body?.note === 'string' ? body.note.trim() : '';
    const dealValue = body?.dealValue !== undefined && body?.dealValue !== null && body?.dealValue !== ''
      ? Number(body.dealValue)
      : null;

    if (!leadId) {
      return waExtJson({ success: false, error: 'leadId wajib diisi' }, 400);
    }

    const existingRows = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return waExtJson({ success: false, error: 'Lead tidak ditemukan' }, 404);
    }

    const validStage = FUNNEL_STAGES.includes(nextStatus as FunnelStage)
      ? (nextStatus as FunnelStage)
      : null;

    const validInterest = ['HOT', 'WARM', 'COLD', '-'].includes(nextInterest)
      ? nextInterest
      : null;

    const now = new Date();
    const patch: Record<string, unknown> = {
      waLastFollowupAt: now,
      waLastFollowupBy: user.name,
      updatedAt: now,
    };

    if (validInterest && validInterest !== existing.interestLevel) {
      patch.interestLevel = validInterest;
    }
    if (dealValue !== null && Number.isFinite(dealValue) && dealValue >= 0) {
      patch.dealValue = String(dealValue);
    }

    const statusChanged = Boolean(validStage && validStage !== existing.status);
    if (validStage && statusChanged) {
      patch.status = validStage;
      switch (validStage) {
        case 'Chated':
          patch.dateChated = now;
          break;
        case 'Responsed':
          patch.dateResponsed = now;
          break;
        case 'Set Meeting':
          patch.dateSetMeeting = now;
          break;
        case 'Close Win':
        case 'Close Lost':
          patch.dateClosed = now;
          break;
        case 'Failed':
          patch.dateFailed = now;
          break;
        default:
          break;
      }
    }

    await db.transaction(async (tx) => {
      await tx.update(leads).set(patch).where(eq(leads.id, leadId));

      if (validStage && statusChanged) {
        await tx.insert(funnelHistory).values({
          id: crypto.randomUUID(),
          leadId,
          stage: validStage,
          dateOccurred: now,
          byUserName: user.name,
          byUserId: user.id,
          note: noteText || 'Update via WA Extension',
          dealValue: dealValue !== null && Number.isFinite(dealValue) ? String(dealValue) : null,
        });

        await tx.insert(leadNotes).values({
          id: crypto.randomUUID(),
          leadId,
          text: `Status diubah ke ${validStage}${noteText ? ` - ${noteText}` : ''} (via WA Extension)`,
          authorId: user.id,
          authorName: user.name,
          isLog: true,
          noteType: 'funnel-log',
        });
      } else if (noteText) {
        await tx.insert(leadNotes).values({
          id: crypto.randomUUID(),
          leadId,
          text: noteText,
          authorId: user.id,
          authorName: user.name,
          isLog: false,
          noteType: 'wa-extension',
        });
      }
    });

    const refreshed = await db.select().from(leads).where(eq(leads.id, leadId)).limit(1);
    const updated = refreshed[0];

    return waExtJson({
      success: true,
      lead: updated
        ? {
            id: updated.id,
            brandName: updated.brandName,
            status: updated.status,
            interestLevel: updated.interestLevel,
            dealValue: Number(updated.dealValue ?? 0),
            waLastFollowupAt: updated.waLastFollowupAt ? updated.waLastFollowupAt.toISOString() : null,
            waLastFollowupBy: updated.waLastFollowupBy,
          }
        : null,
    });
  } catch (error) {
    console.error('[wa-extension/lead-update] error:', error);
    return waExtJson({ success: false, error: 'Gagal menyimpan update lead' }, 500);
  }
}

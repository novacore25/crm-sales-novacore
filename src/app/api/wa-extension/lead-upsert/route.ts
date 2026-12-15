import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { FUNNEL_STAGES, type FunnelStage } from '@/db/enums';
import { funnelHistory, leadNotes, leads, scrapedLeads, waMessages } from '@/db/schema';
import { normalizeWaPhone, requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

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
    const phone = normalizeWaPhone(body?.phone);
    if (!phone || phone.length < 8) {
      return waExtJson({ success: false, error: 'Nomor WhatsApp tidak valid' }, 400);
    }

    const inputBrand = typeof body?.brandName === 'string' ? body.brandName.trim() : '';
    const inputCategory = typeof body?.category === 'string' ? body.category.trim() : '';
    const inputNote = typeof body?.note === 'string' ? body.note.trim() : '';
    const inputSource = typeof body?.leadSource === 'string' ? body.leadSource.trim() : '';
    const isDryRun = Boolean(body?.dryRun);
    const rawStatus = typeof body?.status === 'string' ? body.status.trim() : 'Chated';
    const rawInterest = typeof body?.interestLevel === 'string' ? body.interestLevel.trim() : '-';

    const validStage: FunnelStage = FUNNEL_STAGES.includes(rawStatus as FunnelStage)
      ? (rawStatus as FunnelStage)
      : 'Chated';

    const validInterest = (['HOT', 'WARM', 'COLD', '-'].includes(rawInterest) ? rawInterest : '-') as
      | 'HOT'
      | 'WARM'
      | 'COLD'
      | '-';

    const normExpr = sql`regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')`;
    const existingRows = await db
      .select()
      .from(leads)
      .where(and(eq(leads.isDeleted, false), eq(normExpr, phone)))
      .limit(1);

    const now = new Date();
    const existing = existingRows[0];

    // Case 1: Lead already exists in `leads` -> update status / notes (unless dryRun)
    if (existing) {
      if (isDryRun) {
        await db.insert(leadNotes).values({
          id: crypto.randomUUID(),
          leadId: existing.id,
          text: `[DRY RUN] ${inputNote || `Simulasi Blast WA (target status: ${validStage})`}`,
          authorId: user.id,
          authorName: user.name,
          isLog: true,
          noteType: 'dry-run',
        });
        return waExtJson({
          success: true,
          dryRun: true,
          created: false,
          promotedFromScraped: false,
          lead: {
            id: existing.id,
            brandName: existing.brandName,
            status: existing.status,
            interestLevel: existing.interestLevel,
          },
        });
      }

      const statusChanged = validStage !== existing.status;
      const patch: Record<string, unknown> = {
        waLastFollowupAt: now,
        waLastFollowupBy: user.name,
        updatedAt: now,
      };
      if (existing.leadSource === 'WA Extension (Dry Run)') {
        patch.leadSource = inputSource || 'WA Extension';
      }
      if (validInterest !== '-' && validInterest !== existing.interestLevel) {
        patch.interestLevel = validInterest;
      }
      if (statusChanged) {
        patch.status = validStage;
        if (validStage === 'Chated') patch.dateChated = now;
        else if (validStage === 'Responsed') patch.dateResponsed = now;
        else if (validStage === 'Set Meeting') patch.dateSetMeeting = now;
        else if (validStage === 'Close Win' || validStage === 'Close Lost') patch.dateClosed = now;
        else if (validStage === 'Failed') patch.dateFailed = now;
      }

      await db.transaction(async (tx) => {
        await tx.update(leads).set(patch).where(eq(leads.id, existing.id));
        if (statusChanged) {
          await tx.insert(funnelHistory).values({
            id: crypto.randomUUID(),
            leadId: existing.id,
            stage: validStage,
            dateOccurred: now,
            byUserName: user.name,
            byUserId: user.id,
            note: inputNote || 'Update via WA Extension',
          });
          await tx.insert(leadNotes).values({
            id: crypto.randomUUID(),
            leadId: existing.id,
            text: `Status diubah ke ${validStage}${inputNote ? ` - ${inputNote}` : ''} (via WA Extension)`,
            authorId: user.id,
            authorName: user.name,
            isLog: true,
            noteType: 'funnel-log',
          });
        } else if (inputNote) {
          await tx.insert(leadNotes).values({
            id: crypto.randomUUID(),
            leadId: existing.id,
            text: inputNote,
            authorId: user.id,
            authorName: user.name,
            isLog: false,
            noteType: 'wa-extension',
          });
        }
      });

      return waExtJson({
        success: true,
        created: false,
        promotedFromScraped: false,
        lead: {
          id: existing.id,
          brandName: existing.brandName,
          status: validStage,
          interestLevel: (patch.interestLevel as string) || existing.interestLevel,
        },
      });
    }

    // Case 2: Not in `leads` yet -> check `scraped_leads` to promote if available
    const scrapedNormExpr = sql`regexp_replace(regexp_replace(regexp_replace(COALESCE(${scrapedLeads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')`;
    const scrapedRows = await db
      .select()
      .from(scrapedLeads)
      .where(eq(scrapedNormExpr, phone))
      .limit(1);
    const scraped = scrapedRows[0];

    const finalBrand = inputBrand || scraped?.brandName || `Lead +${phone}`;
    const finalCategory = inputCategory || scraped?.category || 'Uncategorized';
    const finalSource = isDryRun
      ? 'WA Extension (Dry Run)'
      : inputSource || scraped?.leadSource || 'WA Extension';
    const effectiveNote = isDryRun
      ? `[DRY RUN] ${inputNote || 'Simulasi Blast WA'}`
      : inputNote;
    const newLeadId = crypto.randomUUID();

    await db.transaction(async (tx) => {
      await tx.insert(leads).values({
        id: newLeadId,
        dateInput: now.toISOString().slice(0, 10),
        category: finalCategory,
        brandName: finalBrand,
        contact: phone,
        email: scraped?.email ?? null,
        leadSource: finalSource,
        status: validStage,
        interestLevel: validInterest,
        picName: user.name,
        dateChated: validStage === 'Chated' ? now : null,
        dateResponsed: validStage === 'Responsed' ? now : null,
        dateSetMeeting: validStage === 'Set Meeting' ? now : null,
        dateClosed: validStage === 'Close Win' || validStage === 'Close Lost' ? now : null,
        dateFailed: validStage === 'Failed' ? now : null,
        waLastFollowupAt: now,
        waLastFollowupBy: user.name,
        isDeleted: false,
      });

      await tx.insert(funnelHistory).values({
        id: crypto.randomUUID(),
        leadId: newLeadId,
        stage: validStage,
        dateOccurred: now,
        byUserName: user.name,
        byUserId: user.id,
        note:
          effectiveNote ||
          (scraped
            ? 'Ditarik otomatis dari Penampungan via WA Extension'
            : 'Ditambahkan dari WhatsApp Web via WA Extension'),
      });

      await tx.insert(leadNotes).values({
        id: crypto.randomUUID(),
        leadId: newLeadId,
        text:
          effectiveNote ||
          (scraped
            ? `Lead ditarik dari Penampungan & diset ke ${validStage} (via WA Extension)`
            : `Lead baru ditambahkan dengan status ${validStage} (via WA Extension)`),
        authorId: user.id,
        authorName: user.name,
        isLog: true,
        noteType: isDryRun ? 'dry-run' : 'wa-extension',
      });

      if (scraped) {
        await tx
          .update(scrapedLeads)
          .set({
            status: 'promoted',
            promotedToLeadId: newLeadId,
            promotedAt: now,
            promotedBy: user.name,
            updatedAt: now,
          })
          .where(eq(scrapedLeads.id, scraped.id));
      }

      // Link any existing wa_messages for this phone to the new leadId
      await tx
        .update(waMessages)
        .set({ leadId: newLeadId })
        .where(eq(waMessages.phoneNormalized, phone));
    });

    return waExtJson({
      success: true,
      created: true,
      promotedFromScraped: Boolean(scraped),
      lead: {
        id: newLeadId,
        brandName: finalBrand,
        category: finalCategory,
        status: validStage,
        interestLevel: validInterest,
      },
    });
  } catch (error) {
    console.error('[wa-extension/lead-upsert] error:', error);
    return waExtJson({ success: false, error: 'Gagal menyimpan lead ke CRM' }, 500);
  }
}

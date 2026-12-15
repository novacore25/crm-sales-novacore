import { and, eq, ilike, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { funnelHistory, leadNotes, leads, scrapedLeads } from '@/db/schema';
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
    const requestedIds: string[] = Array.isArray(body?.leadIds)
      ? body.leadIds.map(String).filter(Boolean)
      : [];

    // Only delete dry-run leads that have NO real (non-[DRY RUN]) notes
    const noRealNotesCond = sql`NOT EXISTS (
      SELECT 1 FROM lead_notes n
      WHERE n.lead_id = ${leads.id}
        AND n.text NOT LIKE '[DRY RUN]%'
    )`;

    const dryLeads = await db
      .select({ id: leads.id })
      .from(leads)
      .where(
        requestedIds.length > 0
          ? and(
              inArray(leads.id, requestedIds),
              eq(leads.leadSource, 'WA Extension (Dry Run)'),
              noRealNotesCond,
            )
          : and(
              eq(leads.leadSource, 'WA Extension (Dry Run)'),
              eq(leads.picName, user.name),
              noRealNotesCond,
            ),
      );

    const dryLeadIds = dryLeads.map((l) => l.id);

    await db.transaction(async (tx) => {
      if (dryLeadIds.length > 0) {
        // Revert any scraped_leads that were promoted during dry run
        await tx
          .update(scrapedLeads)
          .set({
            status: 'pending',
            promotedToLeadId: null,
            promotedAt: null,
            promotedBy: null,
          })
          .where(inArray(scrapedLeads.promotedToLeadId, dryLeadIds));

        // Delete dry-run leads (cascade deletes their notes & funnel_history)
        await tx.delete(leads).where(inArray(leads.id, dryLeadIds));
      }

      // Clean up [DRY RUN] notes & funnel_history on existing leads
      await tx
        .delete(leadNotes)
        .where(and(eq(leadNotes.authorId, user.id), ilike(leadNotes.text, '[DRY RUN]%')));

      await tx
        .delete(funnelHistory)
        .where(and(eq(funnelHistory.byUserId, user.id), ilike(funnelHistory.note, '[DRY RUN]%')));
    });

    return waExtJson({
      success: true,
      deletedLeads: dryLeadIds.length,
      message: `${dryLeadIds.length} lead hasil Dry Run & catatan simulasi berhasil dihapus.`,
    });
  } catch (error) {
    console.error('[wa-extension/dry-run-cleanup] error:', error);
    return waExtJson({ success: false, error: 'Gagal menghapus hasil Dry Run' }, 500);
  }
}

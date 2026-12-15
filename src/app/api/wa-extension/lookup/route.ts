import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { leadNotes, leads, scrapedLeads, waMessages } from '@/db/schema';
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
    const rawPhones: string[] = Array.isArray(body?.phones) ? body.phones.slice(0, 120) : [];

    const phoneMap = new Map<string, string>(); // normalized -> first raw
    for (const raw of rawPhones) {
      const norm = normalizeWaPhone(raw);
      if (norm && !phoneMap.has(norm)) {
        phoneMap.set(norm, String(raw));
      }
    }

    const normalizedList = Array.from(phoneMap.keys());
    if (normalizedList.length === 0) {
      return waExtJson({ success: true, results: {} });
    }

    const normExpr = sql`regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')`;

    const matchedLeads = await db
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
        dateChated: leads.dateChated,
        dateResponsed: leads.dateResponsed,
        dateSetMeeting: leads.dateSetMeeting,
        dateClosed: leads.dateClosed,
        dateFailed: leads.dateFailed,
        normalizedContact: normExpr,
      })
      .from(leads)
      .where(and(eq(leads.isDeleted, false), inArray(normExpr, normalizedList)));

    const leadByPhone = new Map<string, (typeof matchedLeads)[number]>();
    for (const l of matchedLeads) {
      const key = normalizeWaPhone(String(l.normalizedContact || l.contact));
      if (key && !leadByPhone.has(key)) {
        leadByPhone.set(key, l);
      }
    }

    // Fallback to scraped_leads for unmatched numbers
    const unmatchedPhones = normalizedList.filter((p) => !leadByPhone.has(p));
    const scrapedByPhone = new Map<
      string,
      { id: string; brandName: string; category: string | null; status: string }
    >();

    if (unmatchedPhones.length > 0) {
      const scrapedNormExpr = sql`regexp_replace(regexp_replace(regexp_replace(COALESCE(${scrapedLeads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')`;
      const matchedScraped = await db
        .select({
          id: scrapedLeads.id,
          brandName: scrapedLeads.brandName,
          category: scrapedLeads.category,
          status: scrapedLeads.status,
          contact: scrapedLeads.contact,
          normalizedContact: scrapedNormExpr,
        })
        .from(scrapedLeads)
        .where(inArray(scrapedNormExpr, unmatchedPhones));

      for (const s of matchedScraped) {
        const key = normalizeWaPhone(String(s.normalizedContact || s.contact));
        if (key && !scrapedByPhone.has(key)) {
          scrapedByPhone.set(key, {
            id: s.id,
            brandName: s.brandName,
            category: s.category,
            status: s.status,
          });
        }
      }
    }

    // Load recent notes for matched leads
    const matchedLeadIds = matchedLeads.map((l) => l.id);
    const notesByLeadId = new Map<
      string,
      Array<{ id: string; text: string; authorName: string; createdAt: string | null; noteType: string | null }>
    >();

    if (matchedLeadIds.length > 0) {
      const noteRows = await db
        .select({
          id: leadNotes.id,
          leadId: leadNotes.leadId,
          text: leadNotes.text,
          authorName: leadNotes.authorName,
          noteType: leadNotes.noteType,
          createdAt: leadNotes.createdAt,
        })
        .from(leadNotes)
        .where(inArray(leadNotes.leadId, matchedLeadIds))
        .orderBy(desc(leadNotes.createdAt))
        .limit(matchedLeadIds.length * 6);

      for (const n of noteRows) {
        const list = notesByLeadId.get(n.leadId) ?? [];
        if (list.length < 5) {
          list.push({
            id: n.id,
            text: n.text,
            authorName: n.authorName,
            noteType: n.noteType,
            createdAt: n.createdAt ? n.createdAt.toISOString() : null,
          });
          notesByLeadId.set(n.leadId, list);
        }
      }
    }

    // Load recent wa_messages for requested phones
    const msgRows = await db
      .select()
      .from(waMessages)
      .where(inArray(waMessages.phoneNormalized, normalizedList))
      .orderBy(desc(waMessages.sentAt), desc(waMessages.id))
      .limit(normalizedList.length * 25);

    const msgsByPhone = new Map<string, (typeof msgRows)>();
    for (const m of msgRows) {
      const list = msgsByPhone.get(m.phoneNormalized) ?? [];
      if (list.length < 20) {
        list.push(m);
        msgsByPhone.set(m.phoneNormalized, list);
      }
    }

    const results: Record<string, unknown> = {};
    for (const phone of normalizedList) {
      const lead = leadByPhone.get(phone);
      const scraped = scrapedByPhone.get(phone);
      const recentMessages = (msgsByPhone.get(phone) ?? []).map((m) => ({
        id: m.id,
        waMessageId: m.waMessageId,
        direction: m.direction,
        senderName: m.senderName,
        messageText: m.messageText,
        quotedMessageText: m.quotedMessageText,
        messageType: m.messageType,
        sentAt: m.sentAt ? m.sentAt.toISOString() : null,
        sentAtRaw: m.sentAtRaw,
        syncedByName: m.syncedByName,
      }));
      const latestMsg = recentMessages[0] ?? null;

      results[phone] = {
        phone,
        found: Boolean(lead || scraped),
        source: lead ? 'leads' : scraped ? 'scraped_leads' : null,
        lead: lead
          ? {
              id: lead.id,
              brandName: lead.brandName,
              contact: lead.contact,
              category: lead.category,
              status: lead.status,
              interestLevel: lead.interestLevel,
              productOffered: lead.productOffered ?? [],
              dealValue: Number(lead.dealValue ?? 0),
              picName: lead.picName,
              waClaimedBy: lead.waClaimedBy,
              waClaimedByName: lead.waClaimedByName,
              waClaimedAt: lead.waClaimedAt ? lead.waClaimedAt.toISOString() : null,
              waLastFollowupAt: lead.waLastFollowupAt ? lead.waLastFollowupAt.toISOString() : null,
              waLastFollowupBy: lead.waLastFollowupBy,
              dateChated: lead.dateChated ? lead.dateChated.toISOString() : null,
              dateResponsed: lead.dateResponsed ? lead.dateResponsed.toISOString() : null,
              dateSetMeeting: lead.dateSetMeeting ? lead.dateSetMeeting.toISOString() : null,
              dateClosed: lead.dateClosed ? lead.dateClosed.toISOString() : null,
              dateFailed: lead.dateFailed ? lead.dateFailed.toISOString() : null,
            }
          : null,
        scrapedLead: scraped ?? null,
        notes: lead ? notesByLeadId.get(lead.id) ?? [] : [],
        recentMessages,
        needsReply: latestMsg ? latestMsg.direction === 'in' : false,
        lastMessageDirection: latestMsg?.direction ?? null,
        lastMessageAt: latestMsg?.sentAt ?? null,
      };
    }

    return waExtJson({ success: true, results });
  } catch (error) {
    console.error('[wa-extension/lookup] error:', error);
    return waExtJson({ success: false, error: 'Gagal lookup data leads' }, 500);
  }
}

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { leads, waMessages } from '@/db/schema';
import { normalizeWaPhone, requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

export function OPTIONS() {
  return waExtOptionsResponse();
}

interface IncomingMsg {
  waMessageId: string;
  direction: 'in' | 'out';
  senderName?: string | null;
  messageText?: string | null;
  quotedMessageText?: string | null;
  messageType?: string | null;
  sentAt?: string | null;
  sentAtRaw?: string | null;
}

export async function POST(request: Request) {
  const user = await requireExtensionUser(request);
  if (!user) {
    return waExtJson({ success: false, error: 'Unauthorized' }, 401);
  }

  try {
    const body = await request.json().catch(() => ({}));
    const phoneNormalized = normalizeWaPhone(body?.phone);
    if (!phoneNormalized) {
      return waExtJson({ success: false, error: 'Nomor WA tidak valid' }, 400);
    }

    const waAccount = typeof body?.waAccount === 'string' ? body.waAccount.slice(0, 120) : null;
    const rawMsgs: IncomingMsg[] = Array.isArray(body?.messages) ? body.messages.slice(0, 40) : [];

    // Resolve leadId if not provided
    let leadId: string | null = typeof body?.leadId === 'string' && body.leadId.trim() ? body.leadId.trim() : null;
    if (!leadId) {
      const normExpr = sql`regexp_replace(regexp_replace(regexp_replace(COALESCE(${leads.contact}, ''), '[^0-9]', '', 'g'), '^620', '62'), '^0', '62')`;
      const found = await db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.isDeleted, false), eq(normExpr, phoneNormalized)))
        .limit(1);
      leadId = found[0]?.id ?? null;
    }

    if (rawMsgs.length > 0) {
      const validRows = rawMsgs
        .filter((m) => m && typeof m.waMessageId === 'string' && m.waMessageId.trim())
        .map((m) => {
          const parsedDate = m.sentAt ? new Date(m.sentAt) : null;
          const sentAt = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
          return {
            phoneNormalized,
            leadId,
            waAccount,
            waMessageId: m.waMessageId.trim().slice(0, 200),
            direction: m.direction === 'out' ? 'out' : 'in',
            senderName: m.senderName ? String(m.senderName).slice(0, 200) : null,
            messageText: m.messageText ? String(m.messageText).slice(0, 4000) : null,
            quotedMessageText: m.quotedMessageText ? String(m.quotedMessageText).slice(0, 1000) : null,
            messageType: m.messageType ? String(m.messageType).slice(0, 40) : 'text',
            sentAt,
            sentAtRaw: m.sentAtRaw ? String(m.sentAtRaw).slice(0, 120) : null,
            syncedByUserId: user.id,
            syncedByName: user.name,
          };
        });

      if (validRows.length > 0) {
        await db
          .insert(waMessages)
          .values(validRows)
          .onConflictDoNothing({
            target: [waMessages.phoneNormalized, waMessages.waMessageId],
          });

        // Keep at most 10 latest inbound + 10 latest outbound messages per phone
        for (const dir of ['in', 'out'] as const) {
          const toKeep = await db
            .select({ id: waMessages.id })
            .from(waMessages)
            .where(and(eq(waMessages.phoneNormalized, phoneNormalized), eq(waMessages.direction, dir)))
            .orderBy(desc(waMessages.sentAt), desc(waMessages.id))
            .limit(10);

          const keepIds = toKeep.map((r) => r.id);
          if (keepIds.length === 10) {
            const allDir = await db
              .select({ id: waMessages.id })
              .from(waMessages)
              .where(and(eq(waMessages.phoneNormalized, phoneNormalized), eq(waMessages.direction, dir)));
            const deleteIds = allDir.map((r) => r.id).filter((id) => !keepIds.includes(id));
            if (deleteIds.length > 0) {
              await db.delete(waMessages).where(inArray(waMessages.id, deleteIds));
            }
          }
        }
      }
    }

    const latestMessages = await db
      .select()
      .from(waMessages)
      .where(eq(waMessages.phoneNormalized, phoneNormalized))
      .orderBy(desc(waMessages.sentAt), desc(waMessages.id))
      .limit(20);

    return waExtJson({
      success: true,
      phone: phoneNormalized,
      leadId,
      count: latestMessages.length,
      messages: latestMessages.map((m) => ({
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
      })),
    });
  } catch (error) {
    console.error('[wa-extension/messages] error:', error);
    return waExtJson({ success: false, error: 'Gagal menyinkronkan pesan WA' }, 500);
  }
}

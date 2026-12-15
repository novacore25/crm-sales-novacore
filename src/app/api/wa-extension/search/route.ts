import { and, desc, eq, ilike, or } from 'drizzle-orm';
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

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') ?? '').trim();

  if (!q) {
    return waExtJson({ success: true, items: [] });
  }

  const term = `%${q}%`;
  const rows = await db
    .select({
      id: leads.id,
      brandName: leads.brandName,
      contact: leads.contact,
      category: leads.category,
      status: leads.status,
      interestLevel: leads.interestLevel,
      picName: leads.picName,
      dealValue: leads.dealValue,
    })
    .from(leads)
    .where(
      and(
        eq(leads.isDeleted, false),
        or(
          ilike(leads.brandName, term),
          ilike(leads.contact, term),
          ilike(leads.picName, term),
          ilike(leads.category, term),
        ),
      ),
    )
    .orderBy(desc(leads.updatedAt))
    .limit(25);

  return waExtJson({
    success: true,
    items: rows.map((r) => ({
      id: r.id,
      brandName: r.brandName,
      contact: r.contact,
      phone: normalizeWaPhone(r.contact),
      category: r.category,
      status: r.status,
      interestLevel: r.interestLevel,
      picName: r.picName,
      dealValue: Number(r.dealValue ?? 0),
    })),
  });
}

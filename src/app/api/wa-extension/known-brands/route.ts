import { db } from '@/db';
import { scrapedLeads } from '@/db/schema';
import { requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

export function OPTIONS() {
  return waExtOptionsResponse();
}

export async function GET(request: Request) {
  const user = await requireExtensionUser(request);
  if (!user) {
    return waExtJson({ success: false, error: 'Unauthorized' }, 401);
  }

  const rows = await db
    .select({ brand: scrapedLeads.brandName })
    .from(scrapedLeads);

  const set = new Set<string>();
  for (const r of rows) {
    if (r.brand && r.brand.trim()) {
      set.add(r.brand.trim().toLowerCase());
    }
  }

  return waExtJson({
    success: true,
    brands: Array.from(set),
    total: set.size,
  });
}

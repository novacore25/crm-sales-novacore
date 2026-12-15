import { saveScrapedBatch } from '@/app/actions/scraped-lead-actions';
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
    const items = Array.isArray(body?.items) ? body.items : [];
    if (items.length === 0) {
      return waExtJson({ success: false, error: 'Tidak ada data items yang dikirim' }, 400);
    }

    const result = await saveScrapedBatch(items, `Extension (${user.name})`);
    return waExtJson({
      success: true,
      total: result.total,
      inserted: result.inserted,
      skipped: result.skipped,
      message: `${result.inserted} leads baru disimpan ke penampungan (${result.skipped} duplikat dilewati).`,
    });
  } catch (error) {
    console.error('[wa-extension/scrape-save] error:', error);
    return waExtJson({ success: false, error: 'Gagal menyimpan hasil scraping' }, 500);
  }
}

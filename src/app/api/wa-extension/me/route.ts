import { asc, ne } from 'drizzle-orm';
import { db } from '@/db';
import { FUNNEL_STAGES } from '@/db/enums';
import { users } from '@/db/schema';
import { requireExtensionUser, waExtJson, waExtOptionsResponse } from '@/lib/wa-extension';

export function OPTIONS() {
  return waExtOptionsResponse();
}

export async function GET(request: Request) {
  const user = await requireExtensionUser(request);
  if (!user) {
    return waExtJson({ success: false, error: 'Unauthorized: Token tidak valid atau sesi berakhir.' }, 401);
  }

  const activeUsers = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
    })
    .from(users)
    .where(ne(users.role, 'pending'))
    .orderBy(asc(users.name));

  return waExtJson({
    success: true,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
    statuses: [...FUNNEL_STAGES],
    interestLevels: ['HOT', 'WARM', 'COLD', '-'],
    products: ['TNT', 'MCN', 'HYPE'],
    pics: activeUsers,
  });
}

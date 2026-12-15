import ExtensionClient from '@/components/ExtensionClient';
import { listMyExtensionTokens } from '@/app/actions/extension-token-actions';
import { requireUser } from '@/lib/auth';

export const metadata = {
  title: 'WA Extension | CRM Sales TNT',
};

export default async function ExtensionPage() {
  const user = await requireUser();
  const tokens = await listMyExtensionTokens();

  return <ExtensionClient user={user} initialTokens={tokens} />;
}

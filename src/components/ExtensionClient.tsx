'use client';

import { useState } from 'react';
import {
  KeyRound,
  Plus,
  Copy,
  Check,
  Trash2,
  ShieldCheck,
  Terminal,
  MessageSquare,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  createMyExtensionToken,
  listMyExtensionTokens,
  revokeMyExtensionToken,
  type ExtensionTokenRow,
} from '@/app/actions/extension-token-actions';
import type { UserProfile } from '@/types';

export default function ExtensionClient({
  user,
  initialTokens,
}: {
  user: UserProfile;
  initialTokens: ExtensionTokenRow[];
}) {
  const [tokens, setTokens] = useState<ExtensionTokenRow[]>(initialTokens);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [newPlainToken, setNewPlainToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const refresh = async () => {
    const fresh = await listMyExtensionTokens();
    setTokens(fresh);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const res = await createMyExtensionToken(label);
      if (!res.success || !res.plainToken) {
        toast.error(res.error ?? 'Gagal membuat token');
        return;
      }
      setNewPlainToken(res.plainToken);
      setLabel('');
      setCopied(false);
      await refresh();
      toast.success('Token PIC berhasil dibuat! Segera salin tokennya.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: number) => {
    if (!confirm('Cabut (revoke) token ini? Extension yang memakai token ini tidak akan bisa login lagi.')) {
      return;
    }
    const res = await revokeMyExtensionToken(id);
    if (!res.success) {
      toast.error(res.error ?? 'Gagal mencabut token');
      return;
    }
    toast.success('Token berhasil dicabut');
    await refresh();
  };

  const copyToken = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    toast.success('Token disalin ke clipboard');
    setTimeout(() => setCopied(false), 2500);
  };

  const fmtDate = (iso: string | null) => {
    if (!iso) return '-';
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  return (
    <div className="flex-1 flex flex-col overflow-auto bg-slate-50 p-4 md:p-8 custom-scrollbar">
      <div className="max-w-5xl w-full mx-auto space-y-6">
        {/* Header */}
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-600/20 shrink-0">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900 tracking-tight">
                WA Extension — Token PIC
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Hubungkan WhatsApp Web Anda langsung ke CRM untuk follow-up, update funnel, dan blast antrean.
              </p>
            </div>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-2 self-start md:self-auto">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>PIC: {user.name}</span>
          </div>
        </div>

        {/* Newly Created Token Banner */}
        {newPlainToken && (
          <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-5 space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-black text-emerald-900">
                  Token Baru Siap Dipakai — Salin Sekarang!
                </h3>
                <p className="text-xs text-emerald-700 mt-0.5">
                  Demi keamanan, token lengkap hanya ditampilkan <strong>satu kali</strong> ini saja. Tempelkan ke menu Pengaturan di Side Panel WA Extension.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-white border border-emerald-200 rounded-xl px-4 py-2.5 text-xs font-mono font-bold text-slate-800 select-all break-all">
                {newPlainToken}
              </code>
              <button
                onClick={() => copyToken(newPlainToken)}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Tersalin' : 'Salin Token'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Generate Form */}
        <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Buat Token PIC Baru
            </h2>
          </div>
          <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`Label perangkat (mis. Laptop ${user.name.split(' ')[0]})`}
              className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
            />
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 transition"
            >
              <Plus className="w-4 h-4" />
              <span>{creating ? 'Membuat...' : 'Generate Token'}</span>
            </button>
          </form>
        </div>

        {/* Token List */}
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Daftar Token Saya ({tokens.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <th className="px-6 py-3">Label</th>
                  <th className="px-6 py-3">Prefix Token</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Terakhir Dipakai</th>
                  <th className="px-6 py-3">Dibuat</th>
                  <th className="px-6 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tokens.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-10 text-center text-slate-400 italic">
                      Belum ada token. Klik &ldquo;Generate Token&rdquo; di atas untuk mulai menggunakan WA Extension.
                    </td>
                  </tr>
                ) : (
                  tokens.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3.5 font-bold text-slate-800">{t.label || '-'}</td>
                      <td className="px-6 py-3.5 font-mono text-slate-600">{t.tokenPrefix}</td>
                      <td className="px-6 py-3.5">
                        {t.revokedAt ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-50 text-rose-600 border border-rose-200">
                            DICABUT
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                            AKTIF
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-slate-500">{fmtDate(t.lastUsedAt)}</td>
                      <td className="px-6 py-3.5 text-slate-500">{fmtDate(t.createdAt)}</td>
                      <td className="px-6 py-3.5 text-right">
                        {!t.revokedAt && (
                          <button
                            onClick={() => handleRevoke(t.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 hover:bg-rose-50 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Cabut</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Setup Guide */}
        <div className="bg-slate-900 text-slate-100 rounded-3xl p-6 space-y-4 shadow-sm">
          <div className="flex items-center gap-2 text-indigo-300">
            <Terminal className="w-4 h-4" />
            <h2 className="text-sm font-black uppercase tracking-wider">
              Cara Pasang &amp; Update Extension di Chrome
            </h2>
          </div>
          <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed">
            <li>
              Simpan folder <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">wa-extension</code> di komputer Anda. Untuk update versi terbaru kapan pun, cukup <strong>double-click</strong> file <code className="px-1.5 py-0.5 bg-slate-800 rounded text-emerald-300">UPDATE-EXT.bat</code>.
            </li>
            <li>
              Buka <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">chrome://extensions</code> di Google Chrome, aktifkan <strong>Developer Mode</strong> (pojok kanan atas).
            </li>
            <li>
              Klik <strong>Load unpacked</strong> dan pilih folder <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">wa-extension</code> (atau klik ikon <strong>Reload (↻)</strong> setelah menjalankan <code className="px-1.5 py-0.5 bg-slate-800 rounded text-emerald-300">UPDATE-EXT.bat</code>).
            </li>
            <li>
              Buka <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">web.whatsapp.com</code>, klik ikon <strong>CoreDesk WA Extension</strong> di toolbar Chrome untuk membuka Side Panel, lalu masukkan Server URL <code className="px-1.5 py-0.5 bg-slate-800 rounded text-emerald-300">https://sales.tntkreatif.com</code> dan <strong>Token PIC</strong> yang baru Anda buat di atas.
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}

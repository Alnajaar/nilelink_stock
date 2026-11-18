import React, { useCallback, useEffect, useState } from 'react';
import { History, Loader2, RefreshCw } from 'lucide-react';
import { AdminAuditEntry } from '../types/stock';
import { ApiService } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';

export const AuditLogPanel: React.FC = () => {
  const { t } = useI18n();
  const [entries, setEntries] = useState<AdminAuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setEntries(await ApiService.getAuditLog(100));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('admin:audit.error.load'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <h3 className="text-sm font-bold text-slate-900">{t('admin:audit.screen.title')}</h3>
          <span className="text-[11px] text-slate-400">{t('admin:audit.screen.subtitle')}</span>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="h-9 px-3 rounded-xl border border-slate-200 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} {t('admin:audit.button.refresh')}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('admin:audit.loading')}
          </div>
        ) : entries.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">{t('admin:audit.empty')}</div>
        ) : (
          entries.map(entry => (
            <div key={entry.id} className="px-3 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-900 font-mono">{entry.action}</span>
                <span className="text-[11px] text-slate-400 shrink-0">{entry.createdAt.slice(0, 19).replace('T', ' ')}</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {entry.entityType && <span>{entry.entityType}</span>}
                {entry.entityId && <span className="font-mono"> · {entry.entityId}</span>}
              </div>
              {entry.details && Object.keys(entry.details).length > 0 && (
                <pre className="mt-1 text-[10px] text-slate-400 bg-slate-50 rounded p-1.5 overflow-x-auto">
                  {JSON.stringify(entry.details)}
                </pre>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
};

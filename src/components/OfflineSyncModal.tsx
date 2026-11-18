import React, { useState, useEffect } from 'react';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  Database,
  CheckCircle2,
  Clock,
  AlertTriangle,
  HardDrive,
  Check,
  X,
  Radio,
  Layers,
  ArrowUpRight
} from 'lucide-react';
import { StorageService, SyncStatusInfo } from '../services/storageService';
import { IndexedDBService } from '../services/indexedDBService';
import { PendingSyncAction } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';

interface OfflineSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  cafeId: string;
}

export const OfflineSyncModal: React.FC<OfflineSyncModalProps> = ({
  isOpen,
  onClose,
  cafeId
}) => {
  const { t, formatTime } = useI18n();
  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>(StorageService.getSyncStatus());
  const [queue, setQueue] = useState<PendingSyncAction[]>([]);
  const [dbMetrics, setDbMetrics] = useState<{
    itemCount: number;
    logCount: number;
    pendingSyncCount: number;
    dbSupported: boolean;
    quotaEstimatedMB?: number;
    usageEstimatedMB?: number;
  }>({ itemCount: 0, logCount: 0, pendingSyncCount: 0, dbSupported: true });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const loadData = async () => {
    setSyncStatus(StorageService.getSyncStatus());
    const pendingList = StorageService.getPendingQueue();
    setQueue(pendingList);

    const metrics = await IndexedDBService.getStorageMetrics();
    setDbMetrics(metrics);
  };

  useEffect(() => {
    if (!isOpen) return;

    loadData();
    const unsubscribe = StorageService.subscribeToSyncStatus(status => {
      setSyncStatus(status);
      setQueue(StorageService.getPendingQueue());
    });

    const interval = setInterval(loadData, 3000);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [isOpen, cafeId]);

  if (!isOpen) return null;

  const handleManualSync = async () => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await StorageService.syncPendingQueue(cafeId);
      setSyncFeedback(t('sync:success.syncedCount', { count: res.syncedCount }));
      await loadData();
    } catch {
      setSyncFeedback(t('sync:error.transient'));
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearSynced = () => {
    StorageService.clearCompletedSync();
    loadData();
  };

  const pendingCount = queue.filter(q => q.status === 'pending' || q.status === 'syncing').length;
  const syncedCount = queue.filter(q => q.status === 'synced').length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                syncStatus.isOnline
                  ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
              }`}
            >
              {syncStatus.isOnline ? <Wifi className="w-5 h-5" /> : <WifiOff className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">{t('sync:offline.title')}</h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                    syncStatus.isOnline
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {syncStatus.isOnline ? t('sync:status.online') : t('sync:status.offline')}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('sync:offline.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center"
            aria-label={t('sync:a11y.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Feedback Alert */}
        {syncFeedback && (
          <div className="bg-emerald-50 border-b border-emerald-100 px-6 py-2.5 flex items-center justify-between text-xs text-emerald-800">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{syncFeedback}</span>
            </div>
            <button
              onClick={() => setSyncFeedback(null)}
              className="text-emerald-700 hover:underline font-semibold text-[11px]"
            >
              {t('sync:feedback.dismiss')}
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
          {/* Diagnostic Metrics Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-center">
              <div className="text-[11px] text-slate-500 font-medium flex items-center justify-center gap-1">
                <Database className="w-3.5 h-3.5 text-blue-500" />
                <span>{t('sync:metric.indexeddb.label')}</span>
              </div>
              <div className="text-lg font-bold text-slate-900 mt-1">
                {dbMetrics.dbSupported ? t('sync:metric.indexeddb.active') : t('sync:metric.indexeddb.fallback')}
              </div>
              <div className="text-[10px] text-emerald-600 font-medium mt-0.5">{t('sync:metric.indexeddb.persistent')}</div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-center">
              <div className="text-[11px] text-slate-500 font-medium flex items-center justify-center gap-1">
                <Layers className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('sync:metric.cached.label')}</span>
              </div>
              <div className="text-lg font-bold text-slate-900 mt-1 font-mono">
                {dbMetrics.itemCount || '24+'}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">{t('sync:metric.cached.ready')}</div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-center">
              <div className="text-[11px] text-slate-500 font-medium flex items-center justify-center gap-1">
                <Clock className="w-3.5 h-3.5 text-orange-500" />
                <span>{t('sync:metric.queue.label')}</span>
              </div>
              <div
                className={`text-lg font-bold mt-1 font-mono ${
                  pendingCount > 0 ? 'text-amber-600' : 'text-slate-900'
                }`}
              >
                {pendingCount}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">{t('sync:metric.queue.awaiting')}</div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-100 text-center">
              <div className="text-[11px] text-slate-500 font-medium flex items-center justify-center gap-1">
                <HardDrive className="w-3.5 h-3.5 text-purple-500" />
                <span>{t('sync:metric.storage.label')}</span>
              </div>
              <div className="text-lg font-bold text-slate-900 mt-1 font-mono">
                {dbMetrics.usageEstimatedMB ? t('sync:metric.storage.mb', { size: dbMetrics.usageEstimatedMB }) : t('sync:metric.storage.lessThanMb')}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {dbMetrics.quotaEstimatedMB ? t('sync:metric.storage.ofMb', { quota: dbMetrics.quotaEstimatedMB }) : t('sync:metric.storage.quota')}
              </div>
            </div>
          </div>

          {/* Sync Controls & Last Sync */}
          <div className="bg-slate-900 text-white p-4 sm:p-5 rounded-2xl shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Radio className={`w-4 h-4 ${syncStatus.isOnline ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  {t('sync:banner.title')}
                </span>
              </div>
              <div className="text-sm font-medium text-slate-100">
                {syncStatus.isOnline
                  ? t('sync:banner.online')
                  : t('sync:banner.offline')}
              </div>
                <div className="text-[11px] text-slate-400">
                  {t('sync:banner.lastSynced', { time: syncStatus.lastSyncedAt ? formatTime(new Date(syncStatus.lastSyncedAt)) : t('sync:banner.lastSyncedJustNow') })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={handleManualSync}
                disabled={isSyncing || !syncStatus.isOnline}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 shadow-sm active:scale-95"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? t('sync:button.syncing') : t('sync:button.syncNow')}</span>
              </button>
              {syncedCount > 0 && (
                <button
                  onClick={handleClearSynced}
                  className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-xl font-medium"
                  title={t('sync:button.clearSynced')}
                >
                  {t('sync:button.clearSynced')}
                </button>
              )}
            </div>
          </div>

          {/* Offline Actions Log / Queue */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                {t('sync:queue.title', { count: queue.length })}
              </h3>
              <span className="text-[11px] text-slate-500">
                {t('sync:queue.sorted')}
              </span>
            </div>

            {queue.length === 0 ? (
              <div className="text-center py-10 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                <div className="text-xs font-semibold text-slate-800">
                  {t('sync:queue.empty.title')}
                </div>
                <p className="text-[11px] text-slate-400 max-w-xs mx-auto mt-1">
                  {t('sync:queue.empty.desc')}
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pe-1">
                {queue.slice().reverse().map(item => {
                  const isPending = item.status === 'pending' || item.status === 'syncing';
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border flex items-center justify-between text-xs transition-colors ${
                        isPending
                          ? 'bg-amber-50/50 border-amber-200 text-slate-800'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                              item.actionType === 'STOCK_OUT'
                                ? 'bg-orange-100 text-orange-800'
                                : item.actionType === 'STOCK_IN'
                                ? 'bg-blue-100 text-blue-800'
                                : item.actionType === 'STOCK_COUNT'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-slate-200 text-slate-800'
                            }`}
                          >
                            {item.actionType === 'STOCK_OUT' ? t('sync:queue.action.stockOut') : item.actionType === 'STOCK_IN' ? t('sync:queue.action.stockIn') : item.actionType === 'STOCK_COUNT' ? t('sync:queue.action.stockCount') : item.actionType === 'WASTE' ? t('sync:queue.action.waste') : t('sync:queue.action.other')}
                          </span>
                          <span className="font-semibold text-slate-900">{item.summary}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2">
                          <span>{formatTime(new Date(item.timestamp))}</span>
                          <span>•</span>
                          <span>{t('sync:queue.meta.cafe')}: {item.cafeId}</span>
                          {item.retryCount > 0 && <span>• {t('sync:queue.meta.retries', { count: item.retryCount })}</span>}
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {item.status === 'synced' ? (
                          <span className="flex items-center gap-1 text-[11px] text-emerald-600 font-semibold bg-emerald-50 px-2 py-1 rounded-lg">
                            <Check className="w-3.5 h-3.5" />
                            <span>{t('sync:queue.status.synced')}</span>
                          </span>
                        ) : item.status === 'syncing' ? (
                          <span className="flex items-center gap-1 text-[11px] text-blue-600 font-semibold bg-blue-50 px-2 py-1 rounded-lg">
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>{t('sync:queue.status.pushing')}</span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-[11px] text-amber-700 font-semibold bg-amber-100 px-2 py-1 rounded-lg">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{t('sync:queue.status.queued')}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>{t('sync:footer.serviceWorker')}</span>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl"
          >
            {t('sync:footer.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

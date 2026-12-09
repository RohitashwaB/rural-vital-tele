'use client';

import { useState, useEffect } from 'react';
import { Wifi, WifiOff, RefreshCw, Database, AlertTriangle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { getCachedJWKS, getCachedFormulary } from '@/lib/offlineJwksCache';

export function OfflineStatusBanner() {
  const [online, setOnline] = useState(true);
  const [jwksStatus, setJwksStatus] = useState<'FRESH' | 'STALE' | 'EXPIRED' | 'MISSING'>('MISSING');
  const [formularyStatus, setFormularyStatus] = useState<'FRESH' | 'STALE' | 'EXPIRED' | 'MISSING'>('MISSING');
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    setOnline(navigator.onLine);
    void checkCacheStatus();
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const checkCacheStatus = async () => {
    const jwks = await getCachedJWKS();
    const formulary = await getCachedFormulary();

    if (!jwks) {
      setJwksStatus('MISSING');
    } else {
      const age = Date.now() - jwks.fetchedAt;
      if (age < 24 * 60 * 60 * 1000) setJwksStatus('FRESH');
      else if (age < 7 * 24 * 60 * 60 * 1000) setJwksStatus('STALE');
      else setJwksStatus('EXPIRED');
    }

    if (!formulary) {
      setFormularyStatus('MISSING');
    } else {
      // Formulary doesn't have timestamp in current implementation
      setFormularyStatus('FRESH');
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      // Trigger delta sync
      const response = await fetch('/api/sync/pull?since=' + (lastSync?.getTime() || Date.now() - 24 * 60 * 60 * 1000));
      if (response.ok) {
        setLastSync(new Date());
        await checkCacheStatus();
      }
    } catch (e) {
      console.error('Sync failed:', e);
    } finally {
      setSyncing(false);
    }
  };

  const statusConfig = {
    FRESH: { label: 'Fresh', color: 'news2-green' as const, icon: <Database className="h-3 w-3" /> },
    STALE: { label: 'Stale', color: 'news2-yellow' as const, icon: <AlertTriangle className="h-3 w-3" /> },
    EXPIRED: { label: 'Expired', color: 'news2-red' as const, icon: <AlertTriangle className="h-3 w-3" /> },
    MISSING: { label: 'Missing', color: 'news2-red' as const, icon: <Database className="h-3 w-3" /> },
  };

  if (online && jwksStatus === 'FRESH' && formularyStatus === 'FRESH') {
    return null;
  }

  return (
    <div className={cn(
      'fixed bottom-4 right-4 z-50 max-w-sm animate-slide-up print:hidden',
      !online && 'border-2 border-news2-red'
    )}>
      <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-xl p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            {online ? (
              <Wifi className="h-5 w-5 text-news2-green" />
            ) : (
              <WifiOff className="h-5 w-5 text-news2-red" />
            )}
            <div>
              <p className="font-medium text-white">
                {online ? 'Online - Cache Status' : 'Offline Mode Active'}
              </p>
              <p className="text-xs text-slate-400">
                {online ? 'Some cached data may be outdated' : 'Using cached JWKS & formulary'}
              </p>
            </div>
          </div>
          <button
            onClick={() => void handleSync()}
            disabled={syncing || !online}
            className="flex-shrink-0 p-1 text-slate-400 hover:text-white disabled:opacity-50"
            aria-label="Refresh cache status"
          >
            <RefreshCw className={cn('h-4 w-4', syncing && 'animate-spin')} />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            {statusConfig[jwksStatus].icon}
            <span className="text-slate-400">JWKS:</span>
            <Badge variant={statusConfig[jwksStatus].color} className="text-xs">
              {statusConfig[jwksStatus].label}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            {statusConfig[formularyStatus].icon}
            <span className="text-slate-400">Formulary:</span>
            <Badge variant={statusConfig[formularyStatus].color} className="text-xs">
              {statusConfig[formularyStatus].label}
            </Badge>
          </div>
        </div>

        {lastSync && (
          <p className="mt-2 text-xs text-slate-500">
            Last sync: {lastSync.toLocaleTimeString()}
          </p>
        )}

        {!online && (
          <p className="mt-2 text-xs text-news2-yellow">
            ⚠ Walk-in card verification uses cached keys only
          </p>
        )}
      </div>
    </div>
  );
}
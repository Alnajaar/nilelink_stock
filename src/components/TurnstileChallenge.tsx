import React, { useEffect, useRef, useState } from 'react';
import { ApiService } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';

interface TurnstileWidgetApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
    }
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileWidgetApi;
  }
}

interface TurnstileChallengeProps {
  token: string;
  onTokenChange: (token: string) => void;
  onStatus?: (available: boolean) => void;
}

export const TurnstileChallenge: React.FC<TurnstileChallengeProps> = ({ token, onTokenChange, onStatus }) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onTokenChange);
  const statusRef = useRef(onStatus);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    callbackRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    statusRef.current = onStatus;
  }, [onStatus]);

  useEffect(() => {
    let active = true;
    ApiService.getTurnstileSiteKey().then(key => {
      if (!active) return;
      if (!key) {
        statusRef.current?.(false);
        return;
      }
      setSiteKey(key);
      statusRef.current?.(true);
    }).catch(reason => {
      if (!active) return;
      statusRef.current?.(false);
      setError(reason instanceof Error ? reason.message : t('sync:turnstile.error.load'));
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!siteKey || !containerRef.current) return;
    let widgetId: string | null = null;
    let active = true;
    let script = document.querySelector<HTMLScriptElement>('script[data-nilelink-turnstile]');
    const render = () => {
      if (!active || !containerRef.current || !window.turnstile || widgetId) return;
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action: 'register',
        callback: value => {
          callbackRef.current(value);
          setError('');
        },
        'error-callback': () => {
          callbackRef.current('');
          setError(t('sync:turnstile.error.failed'));
        },
        'expired-callback': () => callbackRef.current('')
      });
    };

    if (!script) {
      script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.nilelinkTurnstile = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', render);
    render();

    return () => {
      active = false;
      script?.removeEventListener('load', render);
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey]);

  return (
    <div className="space-y-2">
      <div ref={containerRef} aria-label={t('sync:turnstile.label')} />
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {token && <p className="text-xs text-emerald-300">{t('sync:turnstile.success')}</p>}
    </div>
  );
};

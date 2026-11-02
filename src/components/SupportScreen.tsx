import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, LifeBuoy, MessageSquare, Send } from 'lucide-react';
import { SupportTicket } from '../types/stock';
import { ApiService } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';

const CATEGORIES = ['technical', 'billing', 'account', 'feature', 'other'] as const;

interface SupportScreenProps {
  appVersion?: string;
  branchName?: string;
}

export const SupportScreen: React.FC<SupportScreenProps> = ({ appVersion, branchName }) => {
  const { t, language, formatDateTime } = useI18n();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [supportEmail, setSupportEmail] = useState('help@nilelink.app');
  const [category, setCategory] = useState<string>('technical');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const data = await ApiService.getSupportTickets();
      setTickets(data.tickets);
      setSupportEmail(data.supportEmail);
    } catch {
      setTickets([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await ApiService.submitSupportTicket({
        category,
        subject: subject.trim(),
        message: message.trim(),
        locale: language,
        appVersion,
        branch: branchName
      });
      setNotice({
        tone: 'ok',
        text: result.emailSent
          ? t('app:support.form.success', { number: result.ticketNumber })
          : t('app:support.form.successNoEmail', { number: result.ticketNumber })
      });
      setSubject('');
      setMessage('');
      await load();
    } catch (error) {
      setNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('app:support.form.failed')
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReply = async (ticketId: string) => {
    const body = (replyDraft[ticketId] || '').trim();
    if (body.length < 2) return;
    try {
      await ApiService.replyToSupportTicket(ticketId, body);
      setReplyDraft(current => ({ ...current, [ticketId]: '' }));
      await load();
    } catch (error) {
      setNotice({ tone: 'err', text: error instanceof Error ? error.message : t('app:support.form.failed') });
    }
  };

  return (
    <div className="max-w-3xl mx-auto pb-24 space-y-4">
      <header>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <LifeBuoy className="w-5 h-5 text-amber-600" />
          <span>{t('app:support.title')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">{t('app:support.subtitle')}</p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-700">
              {t('app:support.form.category')}
              <select
                value={category}
                onChange={event => setCategory(event.target.value)}
                className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
              >
                {CATEGORIES.map(item => (
                  <option key={item} value={item}>{t(`app:support.category.${item}`)}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('app:support.form.subject')}
              <input
                value={subject}
                onChange={event => setSubject(event.target.value)}
                maxLength={160}
                required
                minLength={3}
                placeholder={t('app:support.form.subjectPlaceholder')}
                className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
              />
            </label>
          </div>
          <label className="block text-xs font-semibold text-slate-700">
            {t('app:support.form.message')}
            <textarea
              value={message}
              onChange={event => setMessage(event.target.value)}
              rows={5}
              required
              minLength={10}
              maxLength={5000}
              placeholder={t('app:support.form.messagePlaceholder')}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              {t('app:support.emailUs')}{' '}
              <a href={`mailto:${supportEmail}`} className="font-semibold text-slate-700 underline">{supportEmail}</a>
            </p>
            <button
              type="submit"
              disabled={busy || subject.trim().length < 3 || message.trim().length < 10}
              className="h-11 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <Send className="w-4 h-4" />
              {busy ? t('common:loading') : t('app:support.form.submit')}
            </button>
          </div>
        </form>
        {notice && (
          <p className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
            notice.tone === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}>
            {notice.text}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t('app:support.history.title')}</h3>
        {tickets.length === 0 ? (
          <p className="text-xs text-slate-500">{t('app:support.history.empty')}</p>
        ) : (
          <ul className="space-y-2">
            {tickets.map(ticket => {
              const open = expanded === ticket.id;
              return (
                <li key={ticket.id} className="rounded-xl border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : ticket.id)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-start hover:bg-slate-50"
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-slate-900 truncate">{ticket.subject}</span>
                      <span className="block text-[11px] text-slate-500">
                        {ticket.ticketNumber} · {formatDateTime(ticket.createdAt)}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                        ticket.status === 'closed'
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : ticket.status === 'replied'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}>
                        {t(`app:support.status.${ticket.status}`)}
                      </span>
                      <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </span>
                  </button>
                  {open && (
                    <div className="border-t border-slate-100 px-3 py-3 space-y-3 bg-slate-50/60">
                      <p className="text-xs text-slate-700 whitespace-pre-wrap">{ticket.message}</p>
                      {ticket.replies.map(reply => (
                        <div
                          key={reply.id}
                          className={`rounded-xl px-3 py-2 text-xs whitespace-pre-wrap ${
                            reply.authorRole === 'platform'
                              ? 'bg-emerald-50 border border-emerald-100 text-emerald-900'
                              : 'bg-white border border-slate-200 text-slate-700'
                          }`}
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1 flex items-center gap-1">
                            {reply.authorRole === 'platform'
                              ? <><CheckCircle2 className="w-3 h-3" /> {t('app:support.history.team')}</>
                              : <><MessageSquare className="w-3 h-3" /> {t('app:support.history.you')}</>}
                            {' · '}{formatDateTime(reply.createdAt)}
                          </p>
                          {reply.body}
                        </div>
                      ))}
                      {ticket.status !== 'closed' && (
                        <div className="flex gap-2">
                          <input
                            value={replyDraft[ticket.id] || ''}
                            onChange={event => setReplyDraft(current => ({ ...current, [ticket.id]: event.target.value }))}
                            placeholder={t('app:support.history.replyPlaceholder')}
                            maxLength={4000}
                            className="flex-1 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-800"
                          />
                          <button
                            type="button"
                            onClick={() => void handleReply(ticket.id)}
                            disabled={(replyDraft[ticket.id] || '').trim().length < 2}
                            className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
                          >
                            {t('app:support.history.reply')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

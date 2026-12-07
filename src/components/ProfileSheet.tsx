import React from 'react';
import { createPortal } from 'react-dom';
import {
  User,
  LogOut,
  Sun,
  Moon,
  Globe,
  Languages,
  HelpCircle,
  MessageSquare,
  Shield,
  Settings2,
  ChevronUp
} from 'lucide-react';
import { Employee, CafeTenant } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';
import { LanguageSwitcher } from './LanguageSwitcher';
import { ThemeToggle } from './ThemeToggle';
import { lockBackgroundForModal } from '../utils/modalInert';

interface ProfileSheetProps {
  open: boolean;
  onClose: () => void;
  user: Employee;
  cafe: CafeTenant;
  onLogout: () => void;
  onOpenSupport?: () => void;
  onOpenSettings?: () => void;
  onOpenPlan?: () => void;
  canViewPlan?: boolean;
  canSeeSuperAdmin?: boolean;
  onOpenSuperAdmin?: () => void;
}

/**
 * A bottom sheet that slides up from the bottom of the screen on mobile and
 * becomes a centered card on desktop. It replaces the desktop-only header
 * controls so a 360px-wide phone never has to scroll horizontally.
 */
export const ProfileSheet: React.FC<ProfileSheetProps> = ({
  open,
  onClose,
  user,
  cafe,
  onLogout,
  onOpenSupport,
  onOpenSettings,
  onOpenPlan,
  canViewPlan = false,
  canSeeSuperAdmin = false,
  onOpenSuperAdmin
}) => {
  const { t, language, isRtl } = useI18n();
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const unlockBackground = lockBackgroundForModal();
    document.body.style.overflow = 'hidden';

    const frame = window.requestAnimationFrame(() => {
      sheetRef.current?.querySelector<HTMLElement>(
        '[data-profile-sheet-close], button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !sheetRef.current) return;

      const focusable = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter(element => !element.hasAttribute('aria-hidden') && element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        sheetRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      unlockBackground();
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;
  if (typeof document === 'undefined') return null;

  const roleLabel = (role: string): string => {
    switch (role) {
      case 'admin': return t('navigation:header.role.owner');
      case 'manager': return t('navigation:header.role.manager');
      case 'teamlead': return t('navigation:header.role.teamlead');
      case 'staff': return t('navigation:header.role.staff');
      case 'superadmin': return t('navigation:header.role.platform');
      default: return role;
    }
  };

  const initials = (user.name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] || '')
    .join('')
    .toUpperCase();

  return createPortal(
    <div
      className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`}
      aria-hidden={!open}
    >
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-xs transition-opacity duration-200"
        onClick={onClose}
      />

      {/* Bottom sheet on mobile, centered card on desktop */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-sheet-title"
        tabIndex={-1}
        className={`absolute sm:inset-x-auto sm:top-1/2 sm:-translate-y-1/2 sm:w-full sm:max-w-sm bottom-0 start-0 end-0 h-[calc(100dvh-0.5rem)] sm:h-auto sm:max-h-[calc(100dvh-2rem)] bg-slate-900 border-slate-800 shadow-2xl flex flex-col rounded-t-3xl sm:rounded-2xl transition-transform duration-250 ease-out ${open ? 'translate-y-0' : 'translate-y-full'}`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="flex items-center justify-between p-4 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center justify-center text-sm font-bold shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p id="profile-sheet-title" className="text-sm font-bold text-white truncate">{user.name}</p>
              <p className="text-[11px] text-slate-400 truncate">{roleLabel(user.role)}</p>
              <p className="text-[10px] text-slate-500 truncate">{cafe.name}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            data-profile-sheet-close
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center"
            aria-label={t('navigation:close')}
          >
            <ChevronUp className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 p-4 pb-6 space-y-1 overflow-y-auto overscroll-contain touch-pan-y" style={{ WebkitOverflowScrolling: 'touch' }}>
          <Section title={t('shell:profile.environment')}>
            <Row icon={language === 'ar' ? Languages : Globe} label={t('shell:profile.language')} />
            <div className="px-3 py-1.5">
              <LanguageSwitcher variant="full" />
            </div>
            <Row icon={Sun} label={t('shell:profile.theme')} />
            <div className="px-3 py-1.5">
              <ThemeToggle variant="full" />
            </div>
          </Section>

          {canViewPlan && onOpenPlan && (
            <Section title={t('shell:profile.account')}>
              <Row icon={Settings2} label={t('shell:profile.plan')} onClick={onOpenPlan} />
            </Section>
          )}

          {canSeeSuperAdmin && onOpenSuperAdmin && (
            <Section title={t('shell:profile.platform')}>
              <Row icon={Shield} label={t('navigation:header.saasHub')} onClick={onOpenSuperAdmin} />
            </Section>
          )}

          <Section title={t('shell:profile.support')}>
            {onOpenSupport && (
              <Row icon={MessageSquare} label={t('shell:profile.support')} onClick={onOpenSupport} />
            )}
            <Row icon={HelpCircle} label={t('shell:profile.faq')} onClick={onOpenSupport} />
          </Section>
        </div>

        <div className="shrink-0 border-t border-slate-800 p-3 pb-[calc(0.75rem+max(env(safe-area-inset-bottom,0px),1rem))] bg-slate-900 sm:rounded-b-2xl">
          <button
            onClick={() => {
              onClose();
              onLogout();
            }}
            className="w-full h-11 flex items-center justify-center gap-2 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 active:scale-[0.99] text-sm font-bold transition-colors"
          >
            <LogOut className="w-4 h-4" />
            {t('auth:signOut')}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-3 mb-1.5">{title}</p>
      <div className="rounded-xl bg-slate-800/60 border border-slate-800 divide-y divide-slate-800">
        {children}
      </div>
    </div>
  );
}

function Row({
  icon: Icon,
  label,
  onClick,
  danger
}: {
  icon: React.ElementType;
  label: string;
  onClick?: () => void;
  danger?: boolean;
}) {
  const content = (
    <>
      <Icon className={`w-4 h-4 shrink-0 ${danger ? 'text-red-400' : 'text-amber-400'}`} />
      <span className={`text-sm font-medium ${danger ? 'text-red-300' : 'text-slate-200'}`}>{label}</span>
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-slate-700/60 transition-colors text-start">
      {content}
    </button>
  ) : (
    <div className="flex items-center gap-3 px-3 py-2.5">
      {content}
    </div>
  );
}
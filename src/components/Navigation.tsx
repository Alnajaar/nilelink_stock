import React from 'react';
import { createPortal } from 'react-dom';
import {
  Coffee,
  Clock,
  ClipboardCheck,
  PackagePlus,
  Trash2,
  ShoppingCart,
  Truck,
  LayoutDashboard,
  Layers,
  Users,
  ShieldAlert,
  MoreHorizontal,
  FileSpreadsheet,
  Building2,
  Brain,
  ArrowLeftRight,
  Clock3,
  Settings2,
  CreditCard,
  LifeBuoy,
  BadgePercent,
  WalletCards,
  ClipboardList,
  BarChart3
} from 'lucide-react';
import { UserRole, TenantEntitlements } from '../types/stock';
import { canAccessView, can } from '../services/permissions';
import { featureEnabled, featureForView } from '../data/entitlementMeta';
import { useI18n } from '../i18n/I18nProvider';
import { isViewAllowedForBusinessType } from '../businessTypes';
import { lockBackgroundForModal } from '../utils/modalInert';

export type TabId =
  | 'take'
  | 'pos'
  | 'history'
  | 'count'
  | 'stockin'
  | 'waste'
  | 'autoorder'
  | 'prediction'
  | 'transfer'
  | 'suppliers'
  | 'overview'
  | 'manage'
  | 'audit'
  | 'stock'
  | 'excel'
  | 'team'
  | 'workforce'
  | 'plan'
  | 'license'
  | 'support'
  | 'superadmin'
  | 'customers'
  | 'promotions'
  | 'expenses'
  | 'purchasing'
  | 'reports';

interface NavItem {
  id: TabId;
  labelKey: string;
  icon: React.ElementType;
  badge?: number;
}

/**
 * Navigation is driven entirely by the shared permission matrix so a screen can
 * never appear in the menu for a role that the API would reject.
 */
const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'take', labelKey: 'navigation:label.take', icon: Coffee },
  { id: 'pos', labelKey: 'navigation:label.pos', icon: ShoppingCart },
  { id: 'overview', labelKey: 'navigation:label.overview', icon: LayoutDashboard },
  { id: 'manage', labelKey: 'navigation:label.manage', icon: Settings2 },
  { id: 'audit', labelKey: 'navigation:label.audit', icon: ShieldAlert },
  { id: 'stock', labelKey: 'navigation:label.stock', icon: Layers },
  { id: 'prediction', labelKey: 'navigation:label.prediction', icon: Brain },
  { id: 'autoorder', labelKey: 'navigation:label.autoorder', icon: ShoppingCart },
  { id: 'transfer', labelKey: 'navigation:label.transfer', icon: ArrowLeftRight },
  { id: 'excel', labelKey: 'navigation:label.excel', icon: FileSpreadsheet },
  { id: 'stockin', labelKey: 'navigation:label.stockin', icon: PackagePlus },
  { id: 'waste', labelKey: 'navigation:label.waste', icon: Trash2 },
  { id: 'count', labelKey: 'navigation:label.count', icon: ClipboardCheck },
  { id: 'history', labelKey: 'navigation:label.history', icon: Clock },
  { id: 'workforce', labelKey: 'navigation:label.workforce', icon: Clock3 },
  { id: 'suppliers', labelKey: 'navigation:label.suppliers', icon: Truck },
  { id: 'customers', labelKey: 'navigation:label.customers', icon: Users },
  { id: 'promotions', labelKey: 'navigation:label.promotions', icon: BadgePercent },
  { id: 'expenses', labelKey: 'navigation:label.expenses', icon: WalletCards },
  { id: 'purchasing', labelKey: 'navigation:label.purchasing', icon: ClipboardList },
  { id: 'reports', labelKey: 'navigation:label.reports', icon: BarChart3 },
  { id: 'team', labelKey: 'navigation:label.team', icon: Users },
  { id: 'plan', labelKey: 'navigation:label.plan', icon: CreditCard },
  { id: 'license', labelKey: 'navigation:label.license', icon: ShieldAlert },
  { id: 'support', labelKey: 'navigation:label.support', icon: LifeBuoy },
  { id: 'superadmin', labelKey: 'navigation:label.superadmin', icon: Building2 }
];

interface NavigationProps {
  currentTab: TabId;
  onSelectTab: (tab: TabId) => void;
  userRole: UserRole;
  businessType?: string;
  reorderCount?: number;
  entitlements?: TenantEntitlements | null;
}

export const Navigation: React.FC<NavigationProps> = ({
  currentTab,
  onSelectTab,
  userRole,
  businessType,
  reorderCount = 0,
  entitlements = null
}) => {
  const { t } = useI18n();
  const resolveLabel = (item: NavItem): string =>
    item.id === 'workforce' && userRole === 'staff' ? t('navigation:label.myShift') : t(item.labelKey);

  // Visibility comes from the shared permission matrix, never from a local copy
  // of the role rules.
  const accessibleItems = ALL_NAV_ITEMS.filter(item =>
    canAccessView(userRole, item.id, businessType) &&
    // Plan-gated screens disappear when the tenant's entitlement is off. Until
    // entitlements load we keep the menu stable instead of flashing items.
    (!entitlements || !featureForView(item.id) || featureEnabled(entitlements.entitlements, featureForView(item.id)!))
  );

  // Mobile layout ordering optimization:
  let orderedItems = [...accessibleItems];
  if (userRole === 'admin') {
    const adminPrios: TabId[] = ['overview', 'manage', 'audit', 'stock'];
    orderedItems = [
      ...accessibleItems.filter(it => adminPrios.includes(it.id)),
      ...accessibleItems.filter(it => !adminPrios.includes(it.id))
    ];
  } else if (userRole === 'manager') {
    const mgrPrios: TabId[] = ['overview', 'stock', 'autoorder', 'prediction'];
    orderedItems = [
      ...accessibleItems.filter(it => mgrPrios.includes(it.id)),
      ...accessibleItems.filter(it => !mgrPrios.includes(it.id))
    ];
  } else if (userRole === 'teamlead') {
    const tlPrios: TabId[] = ['take', 'stock', 'stockin', 'count'];
    orderedItems = [
      ...accessibleItems.filter(it => tlPrios.includes(it.id)),
      ...accessibleItems.filter(it => !tlPrios.includes(it.id))
    ];
  } else if (userRole === 'staff') {
    orderedItems = accessibleItems; // take, count, history
  }

  const primaryMobileTabs = orderedItems.slice(0, 4);
  const secondaryMobileTabs = orderedItems.slice(4);
  const isCurrentInSecondary = secondaryMobileTabs.some(t => t.id === currentTab);
  const [showMobileMore, setShowMobileMore] = React.useState(false);
  const moreTriggerRef = React.useRef<HTMLButtonElement>(null);
  const moreDrawerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!showMobileMore) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : moreTriggerRef.current;
    const previousOverflow = document.body.style.overflow;
    const unlockBackground = lockBackgroundForModal();
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => {
      moreDrawerRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowMobileMore(false);
        return;
      }
      if (event.key !== 'Tab' || !moreDrawerRef.current) return;
      const focusable = Array.from(moreDrawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )).filter(element => element.offsetParent !== null);
      if (focusable.length === 0) {
        event.preventDefault();
        moreDrawerRef.current.focus();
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
  }, [showMobileMore]);

  return (
    <>
      {/* Desktop & Tablet Top Nav Bar */}
      <nav className="bg-white border-b border-slate-200 sticky top-14 sm:top-16 z-30 shadow-xs hidden sm:block">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center space-x-1 overflow-x-auto py-2 no-scrollbar">
            {accessibleItems.map(item => {
              const Icon = item.icon;
              const isActive = currentTab === item.id;
              const showBadge = item.id === 'autoorder' && reorderCount > 0;

              return (
                <button
                  key={item.id}
                  data-testid={`nav-desktop-${item.id}`}
                  onClick={() => onSelectTab(item.id)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{resolveLabel(item)}</span>
                  {showBadge && (
                    <span className="w-5 h-5 rounded-full bg-red-600 text-white text-[10px] flex items-center justify-center font-bold">
                      {reorderCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Mobile Bottom Thumb Tab Bar (Ergonomic thumb reach <15% viewport height) */}
      <div className="sm:hidden fixed bottom-0 start-0 end-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-lg pb-safe">
        <div className="grid grid-cols-5 items-center h-16 px-1">
          {primaryMobileTabs.map(item => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            const showBadge = item.id === 'autoorder' && reorderCount > 0;

            return (
              <button
                key={item.id}
                data-testid={`nav-mobile-${item.id}`}
                onClick={() => {
                  setShowMobileMore(false);
                  onSelectTab(item.id);
                }}
                className={`flex flex-col items-center justify-center py-1 rounded-lg transition-colors min-h-[44px] ${
                  isActive ? 'text-amber-600' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {showBadge && (
                    <span className="absolute -top-1 -end-2 w-4 h-4 rounded-full bg-red-600 text-white text-[9px] flex items-center justify-center font-bold">
                      {reorderCount}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium tracking-tight mt-1 whitespace-nowrap truncate max-w-[62px]">
                  {resolveLabel(item)}
                </span>
              </button>
            );
          })}

          {secondaryMobileTabs.length > 0 && (
            <button
              ref={moreTriggerRef}
              data-testid="nav-more"
              onClick={() => setShowMobileMore(!showMobileMore)}
              aria-expanded={showMobileMore}
              aria-controls="mobile-more-drawer"
              aria-label={t('navigation:more')}
              className={`flex flex-col items-center justify-center py-1 rounded-lg min-h-[44px] ${
                isCurrentInSecondary || showMobileMore
                  ? 'text-amber-600'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <MoreHorizontal className="w-5 h-5" />
              <span className="text-[10px] font-medium tracking-tight mt-1">{t('navigation:more')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Mobile "More" Drawer / Popover */}
      {showMobileMore && typeof document !== 'undefined' && createPortal(
        <div
          className="sm:hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end"
          onClick={() => setShowMobileMore(false)}
        >
          <div
            ref={moreDrawerRef}
            id="mobile-more-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            tabIndex={-1}
            className="bg-white rounded-t-3xl p-5 shadow-2xl max-h-[70vh] overflow-y-auto animate-in slide-in-from-bottom duration-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto mb-4" />
            <h3 id="mobile-more-title" className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3 px-2">
              {t('navigation:managerTools')}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {secondaryMobileTabs.map(item => {
                const Icon = item.icon;
                const isActive = currentTab === item.id;
                const showBadge = item.id === 'autoorder' && reorderCount > 0;

                return (
                  <button
                    key={item.id}
                    data-testid={`nav-drawer-${item.id}`}
                    onClick={() => {
                      onSelectTab(item.id);
                      setShowMobileMore(false);
                    }}
                    className={`flex items-center gap-2.5 p-3 rounded-xl text-start border transition-all ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0 text-amber-500" />
                    <span className="text-xs font-medium truncate">{resolveLabel(item)}</span>
                    {showBadge && (
                      <span className="ms-auto w-4 h-4 rounded-full bg-red-600 text-white text-[9px] flex items-center justify-center font-bold">
                        {reorderCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => setShowMobileMore(false)}
              className="w-full mt-4 h-11 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-xs rounded-xl transition-colors"
            >
              {t('navigation:close')}
            </button>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};


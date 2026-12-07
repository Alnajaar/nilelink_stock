import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { StorageService } from './services/storageService';
import { LicenseManager } from './services/licenseService';
import {
  Employee,
  CafeTenant,
  StockItem,
  Supplier,
  StockOutLog,
  StockInLog,
  WasteLog,
  StockCountRecord,
  SubscriptionPlan,
  BranchTransfer,
  ShiftSchedule,
  TenantWelcome,
  PurchaseOrderLine,
  TenantEntitlements
} from './types/stock';
import { AlertTriangle, Sparkles, Lock } from 'lucide-react';
import { DEFAULT_SUBSCRIPTION_PLANS } from './data/initialData';
import { featureEnabled, featureForView } from './data/entitlementMeta';
import { PinLogin } from './components/PinLogin';
import { Header } from './components/Header';
import { Navigation, TabId } from './components/Navigation';
import { SupportScreen } from './components/SupportScreen';
import { TakeItemsScreen } from './components/TakeItemsScreen';
import { DashboardScreen } from './components/DashboardScreen';
import { StockLevelsScreen } from './components/StockLevelsScreen';
import { SupermarketInventoryScreen } from './components/SupermarketInventoryScreen';
import { StockInScreen } from './components/StockInScreen';
import { WasteScreen } from './components/WasteScreen';
import { StockCountScreen } from './components/StockCountScreen';
import { AutoOrderScreen } from './components/AutoOrderScreen';
import { SuppliersScreen } from './components/SuppliersScreen';
import { TeamScreen } from './components/TeamScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { LicenseScreen } from './components/LicenseScreen';
import { ExcelTemplateHub } from './components/ExcelTemplateHub';
import { SuperAdminPortal } from './components/SuperAdminPortal';
import { AddItemModal } from './components/AddItemModal';
import { Toast } from './components/Toast';
import { MLStockPredictionScreen } from './components/MLStockPredictionScreen';
import { CustomersScreen, PromotionsScreen, ExpensesScreen, PurchasingScreen, ReportsScreen, BranchTransfersScreen } from './components/SupermarketManagementScreen';
import { PendingSyncModal } from './components/PendingSyncModal';
import { SmartInventoryAuditScreen } from './components/SmartInventoryAuditScreen';
import { LandingPage } from './components/LandingPage';
import { NotificationSettingsModal } from './components/NotificationSettingsModal';
import { NotificationService } from './services/notificationService';
import { SyncStatusInfo } from './services/storageService';
import { ApiService } from './services/apiService';
import type { SessionUser } from './services/apiService';
import { SuperAdminLogin } from './components/SuperAdminLogin';
import { DEFAULT_PUBLIC_SITE_CONTENT, PublicSiteContent } from './types/content';
import { OwnerLogin } from './components/OwnerLogin';
import { ResetPassword } from './components/ResetPassword';
import { WorkforceScreen } from './components/WorkforceScreen';
import { ManageScreen } from './components/ManageScreen';
import { ShiftControl } from './components/ShiftControl';
import { InviteScreen } from './components/InviteScreen';
import { UpgradeModal } from './components/UpgradeModal';
import { PlanScreen } from './components/PlanScreen';
import { ForbiddenScreen } from './components/ForbiddenScreen';
import { PosScreen } from './components/PosScreen';
import { PublicReceiptPage } from './components/PublicReceiptPage';
import {
  can,
  canAccessView,
  defaultViewFor,
  isOwnerRole,
  isPlatformRole,
  isViewId
} from './services/permissions';
import { useI18n } from './i18n/I18nProvider';
import { getBusinessType, isViewAllowedForBusinessType, defaultViewForBusinessType, blockedViewFallbackForBusinessType } from './businessTypes';
import { isTerminalPinRole } from '../shared/pinRoles';

export default function App() {
  // Navigation Mode: 'landing' (public SaaS visitor) | 'store' (active POS/terminal) | 'superadmin' (platform owner)
  const { t } = useI18n();
  const [appMode, setAppMode] = useState<'landing' | 'store' | 'superadmin' | 'ownerLogin'>('landing');

  // Tenants & SaaS Plans
  const [tenants, setTenants] = useState<CafeTenant[]>([]);
  const [activeCafe, setActiveCafe] = useState<CafeTenant | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>(DEFAULT_SUBSCRIPTION_PLANS);
  const [publicContent, setPublicContent] = useState<PublicSiteContent>(DEFAULT_PUBLIC_SITE_CONTENT);
  const loadAdminPublicContentDraft = useCallback(
    () => ApiService.getAdminContentDraft(),
    []
  );
  useEffect(() => {
    document.title = `${publicContent.brandName} - ${publicContent.tagline}`;
    document.querySelector('meta[name="description"]')?.setAttribute('content', publicContent.description);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', document.title);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', publicContent.description);
    document.querySelector('meta[name="twitter:title"]')?.setAttribute('content', document.title);
    document.querySelector('meta[name="twitter:description"]')?.setAttribute('content', publicContent.description);
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', publicContent.brandName);
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute('href', publicContent.logoUrl || '/icon.svg');
  }, [publicContent]);
  const [license, setLicense] = useState(LicenseManager.getLicenseStatus('nile-flagship', 'Store'));

  // Authenticated User
  const [currentUser, setCurrentUser] = useState<Employee | null>(null);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(false);

  // Subscriptions / entitlements
  const [entitlements, setEntitlements] = useState<TenantEntitlements | null>(null);
  const [isUpgradeOpen, setIsUpgradeOpen] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(() => {
    const url = new URL(window.location.href);
    return url.searchParams.get('reset-token') || url.searchParams.get('reset_token') || null;
  });
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [googleSignupData, setGoogleSignupData] = useState<{ email: string; name: string; googleCredential: string } | null>(null);
  const [publicReceiptId] = useState(() => new URL(window.location.href).searchParams.get('receipt'));

  useEffect(() => {
    const url = new URL(window.location.href);
    const privateParams = ['view', 'mode', 'tenant', 'code', 'startshift', 'invite', 'token', 'receipt', 'reset-token', 'reset_token'];
    const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
    const hasPrivateParams = privateParams.some(param => url.searchParams.has(param))
      || hashParams.has('invite')
      || hashParams.has('token')
      || hashParams.has('reset_token');
    const isPublicLanding = appMode === 'landing'
      && !currentUser
      && !inviteToken
      && !resetToken
      && !publicReceiptId
      && url.hostname === 'stock.nilelink.app'
      && url.pathname === '/'
      && !hasPrivateParams;

    document.querySelector('meta[name="robots"]')?.setAttribute(
      'content',
      isPublicLanding ? 'index,follow,max-image-preview:large' : 'noindex,nofollow'
    );
  }, [appMode, currentUser, inviteToken, resetToken, publicReceiptId]);

  // Active Tab & Prefill
  const [currentTab, setCurrentTab] = useState<TabId>('take');
  /**
   * Role of the cashier signed in at the POS with a PIN. While it is set the
   * shell is locked to the POS: the back-office views the owner may be signed
   * into in this browser must not be reachable from the till.
   */
  const [posSessionRole, setPosSessionRole] = useState<string | null>(null);
  const [forbiddenView, setForbiddenView] = useState<string | null>(null);
  const requestedViewRef = useRef<string | null>(null);
  const [prefillAutoOrderItems, setPrefillAutoOrderItems] = useState<string[] | undefined>(undefined);
  const [posRefundSaleId, setPosRefundSaleId] = useState<string | null>(null);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isNotificationModalOpen, setIsNotificationModalOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>(StorageService.getSyncStatus());

  useEffect(() => {
    const unsub = StorageService.subscribeToSyncStatus(status => {
      setSyncStatus(status);
    });
    return () => unsub();
  }, []);

  // Core Data
  const [items, setItems] = useState<StockItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [stockOutLogs, setStockOutLogs] = useState<StockOutLog[]>([]);
  const [stockInLogs, setStockInLogs] = useState<StockInLog[]>([]);
  const [wasteLogs, setWasteLogs] = useState<WasteLog[]>([]);
  const [stockCounts, setStockCounts] = useState<StockCountRecord[]>([]);
  const [branchTransfers, setBranchTransfers] = useState<BranchTransfer[]>([]);
  const [shiftSchedules, setShiftSchedules] = useState<ShiftSchedule[]>([]);
  const inventoryLoadVersion = useRef(0);

  // Modals & Notifications
  const [isAddItemOpen, setIsAddItemOpen] = useState(false);
  const [addItemBarcode, setAddItemBarcode] = useState('');
  const [toast, setToast] = useState<{ message: string; type: 'ok' | 'err' } | null>(null);

  const showToast = useCallback((message: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(prev => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const loadTenantData = useCallback((cafeId: string) => {
    inventoryLoadVersion.current++;
    setItems(StorageService.getItems(cafeId));
    setSuppliers(StorageService.getSuppliers(cafeId));
    setEmployees(StorageService.getEmployees(cafeId));
    setStockOutLogs(StorageService.getStockOutLogs(cafeId));
    setStockInLogs(StorageService.getStockInLogs(cafeId));
    setWasteLogs(StorageService.getWasteLogs(cafeId));
    setStockCounts(StorageService.getStockCounts(cafeId));
    setBranchTransfers(StorageService.getBranchTransfers(cafeId));
    setShiftSchedules(StorageService.getShiftSchedules(cafeId));
  }, []);

  const loadInventoryFromServer = useCallback(async (tenantId: string) => {
    const requestVersion = ++inventoryLoadVersion.current;
    try {
      const serverItems = await ApiService.getInventory(tenantId);
      if (requestVersion !== inventoryLoadVersion.current) return;
      if (serverItems.length === 0) {
        const cachedItems = StorageService.getItems(tenantId);
        if (cachedItems.length > 0) {
          const includedOperationIds = StorageService.getPendingQueue()
            .filter(action => action.cafeId === tenantId &&
              (action.status === 'pending' || action.status === 'failed' || action.status === 'syncing'))
            .map(action => action.id);
          await ApiService.saveInventory(tenantId, cachedItems, [...new Set(includedOperationIds)]);
          if (requestVersion !== inventoryLoadVersion.current) return;
          return;
        }
      }
      StorageService.saveItems(tenantId, serverItems);
      setItems(serverItems);
    } catch (error) {
      console.error('Could not load authoritative inventory:', error);
    }
  }, []);

  const refreshEntitlements = useCallback(async (tenantId: string) => {
    try {
      setEntitlements(await ApiService.getEntitlements(tenantId));
    } catch (error) {
      if (!import.meta.env.DEV) console.error('Could not load subscription details:', error);
    }
  }, []);

  /**
   * Single entry point for navigation. A view is only opened when the shared
   * permission matrix allows it; otherwise the 403 screen is shown. The chosen
   * view is mirrored into the URL so a typed link is validated the same way.
   */
  const selectTab = useCallback((tab: TabId) => {
    // A cashier PIN session locks the shell to the POS until they switch user.
    if (posSessionRole && tab !== 'pos') {
      showToast(t('app:pos.exitBlocked'), 'err');
      return;
    }
    if (!isViewAllowedForBusinessType(activeCafe?.businessType, tab)) {
      const fallbackView = blockedViewFallbackForBusinessType(activeCafe?.businessType);
      if (fallbackView) {
        setForbiddenView(null);
        setCurrentTab(fallbackView);
      } else {
        setForbiddenView(tab);
      }
      return;
    }
    if (!canAccessView(currentUser?.role, tab, activeCafe?.businessType)) {
      setForbiddenView(tab);
      return;
    }
    const requiredFeature = featureForView(tab);
    if (entitlements && requiredFeature && !featureEnabled(entitlements.entitlements, requiredFeature)) {
      if (isOwnerRole(currentUser?.role)) {
        setIsUpgradeOpen(true);
      } else {
        setForbiddenView(tab);
      }
      return;
    }
    setForbiddenView(null);
    setCurrentTab(tab);
    try {
      const url = new URL(window.location.href);
      if (tab === 'pos') {
        url.pathname = '/pos';
        url.searchParams.delete('view');
      } else {
        if (url.pathname === '/pos') url.pathname = '/';
        url.searchParams.set('view', tab);
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      /* URL sync is best effort */
    }
  }, [activeCafe, currentUser, entitlements, posSessionRole, showToast, t]);

  const openHistoryRefund = useCallback((saleId: string) => {
    setPosRefundSaleId(saleId);
    selectTab('pos');
  }, [selectTab]);

  const clearHistoryRefund = useCallback(() => setPosRefundSaleId(null), []);

  // Initialize tenants and load active tenant data (support URL access code)
  useEffect(() => {
    const loadedTenants = StorageService.getTenants();
    setTenants(loadedTenants);

    ApiService.getPlans().then(setPlans).catch(error => {
      if (!import.meta.env.DEV) console.error('Could not load published plans:', error);
    });
    ApiService.getPublicContent().then(setPublicContent).catch(error => {
      if (!import.meta.env.DEV) console.error('Could not load published site content:', error);
    });

    // Production Super Admin sign-in has no public button; open the private ?mode=superadmin URL directly.
    const urlParams = new URLSearchParams(window.location.search);
    const hp=new URLSearchParams((window.location.hash||'').replace(/^#/g,''));
    const codeParam = urlParams.get('code');
    const tenantParam = urlParams.get('tenant');
    const modeParam = urlParams.get('mode');
    const startShift = urlParams.get('startshift') === '1' || urlParams.get('startshift') === 'true';
    const inviteParam = urlParams.get('invite') || urlParams.get('token') || hp.get('invite') || hp.get('token') || (window.location.hash.match(/invite=([^&]+)/)||[])[1] || (window.location.hash.match(/token=([^&]+)/)||[])[1] || window.location.pathname.match(/\/invite\/([A-Za-z0-9_-]{10,})/)?.[1] || null;
    const viewParam = urlParams.get('view') || (window.location.pathname === '/pos' ? 'pos' : null);
    if (viewParam) requestedViewRef.current = viewParam;

    // A team invite link takes over the screen until it is accepted or dismissed.
    if (inviteParam) {
      setInviteToken(inviteParam);
      return;
    }

    let initialTenant = loadedTenants[0] || null;
    const requestedTenant = tenantParam
      ? loadedTenants.find(
          t => t.id === tenantParam || t.accessCode?.toUpperCase() === tenantParam.trim().toUpperCase()
        )
      : undefined;
    if (requestedTenant) {
      initialTenant = requestedTenant;
      StorageService.setActiveTenantId(requestedTenant.id);
      setAppMode('store');
    }
    if (import.meta.env.DEV && codeParam) {
      const matched = loadedTenants.find(
        t => t.accessCode?.toUpperCase() === codeParam.trim().toUpperCase()
      );
      if (matched) {
        initialTenant = matched;
        StorageService.setActiveTenantId(matched.id);
        setAppMode('store');
      }
    } else if (import.meta.env.DEV && modeParam === 'store') {
      const activeId = StorageService.getActiveTenantId();
      const found = loadedTenants.find(t => t.id === activeId);
      if (found) initialTenant = found;
      setAppMode('store');
    } else if (modeParam === 'superadmin') {
      setAppMode('superadmin');
    } else {
      const activeId = StorageService.getActiveTenantId();
      const found = loadedTenants.find(t => t.id === activeId);
      if (found) initialTenant = found;
      // Landing page is the default for first-time visitors!
    }

    if (!import.meta.env.DEV && tenantParam) {
      ApiService.lookupTenant(tenantParam).then(tenant => {
        setActiveCafe(tenant);
        setLicense(LicenseManager.getLicenseStatus(tenant.id, tenant.name));
        loadTenantData(tenant.id);
        setAppMode('store');
      }).catch(error => {
        console.error('Could not open the requested terminal workspace:', error);
      });
    }

    setActiveCafe(initialTenant);
    if (initialTenant) {
      const lic = LicenseManager.getLicenseStatus(initialTenant.id, initialTenant.name);
      setLicense(lic);
      loadTenantData(initialTenant.id);
    }

    // Initialize Web Push Notification service & PWA Auto-Sync
    NotificationService.init();
    StorageService.initAutoSync();

    // Fetch auth config (Google Client ID, Turnstile, etc.)
    ApiService.getAuthConfig().then(cfg => {
      if (cfg.googleClientId) {
        setGoogleClientId(cfg.googleClientId);
        if (!document.getElementById('google-jssdk')) {
          const script = document.createElement('script');
          script.id = 'google-jssdk';
          script.src = 'https://accounts.google.com/gsi/client';
          script.async = true;
          script.defer = true;
          document.body.appendChild(script);
        }
      }
    }).catch(() => {});

    // A shift-start QR forces the PIN screen even if a session cookie exists.
    // When the QR is scanned from a fresh browser there are no local tenants,
    // so we must switch to the store terminal immediately and let the tenant
    // lookup resolve in the background.
    if (startShift && tenantParam) {
      setAppMode('store');
    }
    if (!startShift) {
      ApiService.getSession().then(user => {
        if (user?.role === 'platform_admin') {
          setCurrentUser({
          id: user.id,
          name: user.name,
          pin: '',
          role: 'superadmin',
          active: true
        });
        setAppMode('superadmin');
        ApiService.getTenants().then(setTenants).catch(error => {
          console.error('Could not load managed tenants:', error);
        });
      } else if (user?.tenantId && ['owner', 'admin', 'manager', 'teamlead', 'cashier', 'staff'].includes(user.role)) {
        ApiService.getTenants().then(accountTenants => {
          const tenant = accountTenants.find(entry => entry.id === user.tenantId);
          if (!tenant) throw new Error('The signed-in account has no accessible business.');
          setTenants(accountTenants);
          StorageService.saveTenants(accountTenants);
          setActiveCafe(tenant);
          setLicense(LicenseManager.getLicenseStatus(tenant.id, tenant.name));
          loadTenantData(tenant.id);
          void loadInventoryFromServer(tenant.id);
          setCurrentUser({
            id: user.id,
            name: user.name,
            pin: '',
            role: user.role === 'owner' ? 'admin' : user.role as Employee['role'],
            active: true
          });
          setEmailVerificationRequired(user.emailVerified === false);
setCurrentTab(defaultViewForBusinessType(activeCafe?.businessType, user.role === 'owner' ? 'admin' : user.role) as TabId);
          if (user.role === 'owner' || user.role === 'admin' || user.role === 'manager') {
            ApiService.getEmployees(tenant.id).then(setEmployees).catch(error => {
              console.error('Could not load team members:', error);
            });
          }
          // Plan and billing details are Owner-only; the API rejects everyone else.
          if (user.role === 'owner' || user.role === 'admin') {
            void refreshEntitlements(tenant.id);
          }
          setAppMode('store');
        }).catch(error => {
          console.error('Could not restore owner session:', error);
        });
      }
      }).catch(error => {
        if (!import.meta.env.DEV) console.error('Could not restore authenticated session:', error);
      });
    }
  }, [loadInventoryFromServer, loadTenantData, refreshEntitlements]);

  // Platform admins can switch into a tenant; make sure their plan view has
  // data instead of staying on the loading state.
  useEffect(() => {
    if (currentUser?.role === 'superadmin' && activeCafe?.id) {
      void refreshEntitlements(activeCafe.id);
    }
  }, [currentUser, activeCafe, refreshEntitlements]);

  // Background Web Push check when items update
  useEffect(() => {
    if (activeCafe && items.length > 0) {
      NotificationService.checkStockAndAlert(items, activeCafe.name, false, activeCafe.businessType);
    }
  }, [items, activeCafe]);

  useEffect(() => {
    const handleInventorySync = (event: Event) => {
      const detail = (event as CustomEvent<{ tenantIds?: string[] }>).detail;
      if (activeCafe && detail?.tenantIds?.includes(activeCafe.id)) {
        void loadInventoryFromServer(activeCafe.id);
      }
    };
    window.addEventListener('nilelink:inventory-synced', handleInventorySync);
    return () => window.removeEventListener('nilelink:inventory-synced', handleInventorySync);
  }, [activeCafe, loadInventoryFromServer]);

  const handleSelectCafe = (tenant: CafeTenant) => {
    StorageService.saveTenants(tenants);
    StorageService.setActiveTenantId(tenant.id);
    setActiveCafe(tenant);
    const lic = LicenseManager.getLicenseStatus(tenant.id, tenant.name);
    setLicense(lic);
    setCurrentUser(null);
    loadTenantData(tenant.id);
    void refreshEntitlements(tenant.id);
    showToast(t('app:toast.switchedCafe', { cafe: tenant.name }), 'ok');
  };

  const refreshLicense = useCallback(() => {
    if (!activeCafe) return;
    const lic = LicenseManager.getLicenseStatus(activeCafe.id, activeCafe.name);
    setLicense(lic);
  }, [activeCafe]);

  // Auth
  const isSupermarketTerminal = Boolean(activeCafe && getBusinessType(activeCafe.businessType) === 'supermarket');

  const handleVerifyPin = async (pin: string) => {
    if (!activeCafe) return { success: false, message: t('app:errors.noCafeSelected') };
    // Cafe/restaurant keep the original local DEV PIN pad. Supermarket always
    // resolves the employee PIN on the server so every seeded role works in E2E.
    if (import.meta.env.DEV && !isSupermarketTerminal) return StorageService.verifyPin(activeCafe.id, pin);
    try {
      const user = await ApiService.signInWithPin(activeCafe.id, pin);
      if (!isTerminalPinRole(user.role)) {
        await ApiService.signOut();
        return { success: false, message: t('app:errors.accountCannotAccessTerminal') };
      }
      return {
        success: true,
        user: {
          id: user.id,
          name: user.name,
          pin: '',
          role: user.role === 'owner' ? 'admin' : user.role as Employee['role'],
          active: true
        }
      };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : t('app:errors.signInFailed') };
    }
  };

  const handleLoginSuccess = (user: Employee) => {
    setCurrentUser(user);
    if (!import.meta.env.DEV && activeCafe) void loadInventoryFromServer(activeCafe.id);
    if (activeCafe && isOwnerRole(user.role)) void refreshEntitlements(activeCafe.id);
    if (!import.meta.env.DEV && activeCafe && ['admin', 'manager'].includes(user.role)) {
      ApiService.getEmployees(activeCafe.id).then(setEmployees).catch(error => {
        showToast(error instanceof Error ? error.message : t('app:toast.loadTeamFailed'), 'err');
      });
    }
    const wantsShiftStart = new URLSearchParams(window.location.search).get('startshift') === '1';
    if (wantsShiftStart) {
      const url = new URL(window.location.href);
      url.searchParams.delete('startshift');
      window.history.replaceState({}, '', url.toString());
    }
    setCurrentTab(wantsShiftStart ? 'workforce' : defaultViewForBusinessType(activeCafe?.businessType, user.role) as TabId);
    showToast(t('app:toast.welcomeBack', { name: user.name }), 'ok');
  };

  const handleLogout = () => {
    ApiService.signOut().catch(error => showToast(error.message, 'err'));
    setCurrentUser(null);
    setCurrentTab('take');
    setAppMode('landing');
    showToast(t('app:toast.signedOut'), 'ok');
  };

  const handleSuperAdminLogin = async (email: string, password: string, pin: string, totp: string) => {
    const user = await ApiService.signIn(email, password, pin, totp);
    if (user.role !== 'platform_admin') {
      await ApiService.signOut();
      throw new Error('This account is not authorized for platform administration.');
    }
    const managedTenants = await ApiService.getTenants();
    setTenants(managedTenants);
    setCurrentUser({
      id: user.id,
      name: user.name,
      pin: '',
      role: 'superadmin',
      active: true
    });
    setAppMode('superadmin');
    setCurrentTab('superadmin');
  };

  const handleOwnerLogin = async (email: string, password: string) => {
    const user = await ApiService.signIn(email, password);
    if (!user.tenantId || !['owner', 'admin'].includes(user.role)) {
      await ApiService.signOut();
      throw new Error('This account cannot access a business workspace.');
    }
    const accountTenants = await ApiService.getTenants();
    const tenant = accountTenants.find(entry => entry.id === user.tenantId);
    if (!tenant) {
      await ApiService.signOut();
      throw new Error('No business workspace is available for this account.');
    }
    setTenants(accountTenants);
    StorageService.saveTenants(accountTenants);
    setActiveCafe(tenant);
    setLicense(LicenseManager.getLicenseStatus(tenant.id, tenant.name));
    loadTenantData(tenant.id);
    void loadInventoryFromServer(tenant.id);
    ApiService.getEmployees(tenant.id).then(setEmployees).catch(error => {
      showToast(error instanceof Error ? error.message : t('app:toast.loadTeamFailed'), 'err');
    });
    setCurrentUser({ id: user.id, name: user.name, pin: '', role: 'admin', active: true });
    setEmailVerificationRequired(user.emailVerified === false);
    setCurrentTab('overview');
    void refreshEntitlements(tenant.id);
    setAppMode('store');
  };

  const handleGoogleCredential = async (credential: string) => {
    try {
      const result = await ApiService.signInWithGoogle(credential);
      if ('needsRegistration' in result && result.needsRegistration) {
        setGoogleSignupData({ email: result.email, name: result.name, googleCredential: credential });
        setAppMode('landing');
        showToast(t('auth:completeRegistrationRequired'), 'ok');
        return;
      }
      const user = result as SessionUser;
      if (!user.tenantId || !['owner', 'admin'].includes(user.role)) {
        await ApiService.signOut();
        throw new Error('This account cannot access a business workspace.');
      }
      const accountTenants = await ApiService.getTenants();
      const tenant = accountTenants.find(entry => entry.id === user.tenantId);
      if (!tenant) {
        await ApiService.signOut();
        throw new Error('No business workspace is available for this account.');
      }
      setTenants(accountTenants);
      setActiveCafe(tenant);
      setLicense(LicenseManager.getLicenseStatus(tenant.id, tenant.name));
      loadTenantData(tenant.id);
      void loadInventoryFromServer(tenant.id);
      ApiService.getEmployees(tenant.id).then(setEmployees).catch(error => {
        showToast(error instanceof Error ? error.message : 'Could not load team members.', 'err');
      });
      setCurrentUser({ id: user.id, name: user.name, pin: '', role: 'admin', active: true });
      setEmailVerificationRequired(user.emailVerified === false);
      setCurrentTab('overview');
      void refreshEntitlements(tenant.id);
      setAppMode('store');
      showToast(`Welcome back, ${user.name}!`, 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Google sign-in failed.', 'err');
    }
  };

  const handleInviteAuthenticated = async (user: SessionUser) => {
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
    setInviteToken(null);
    try {
      const accountTenants = await ApiService.getTenants();
      const tenant = accountTenants.find(entry => entry.id === user.tenantId);
      setTenants(accountTenants);
      StorageService.saveTenants(accountTenants);
      if (!tenant) throw new Error('Your invite is not linked to an accessible business.');
      setActiveCafe(tenant);
      setLicense(LicenseManager.getLicenseStatus(tenant.id, tenant.name));
      loadTenantData(tenant.id);
      void loadInventoryFromServer(tenant.id);
      const invitedRole = user.role === 'owner' ? 'admin' : user.role as Employee['role'];
      if (isOwnerRole(invitedRole)) void refreshEntitlements(tenant.id);
      setCurrentUser({
        id: user.id,
        name: user.name,
        pin: '',
        role: invitedRole,
        active: true
      });
      setEmailVerificationRequired(user.emailVerified === false);
      setCurrentTab(defaultViewForBusinessType(tenant.businessType, user.role === 'owner' ? 'admin' : user.role) as TabId);
      setAppMode('store');
      showToast(t('app:toast.welcome', { name: user.name }), 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('app:toast.workspaceFailed'), 'err');
      setAppMode('landing');
    }
  };

  const handleResendVerification = async () => {
    try {
      await ApiService.resendVerification();
      showToast(t('app:toast.verificationSent'), 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('app:toast.verificationFailed'), 'err');
    }
  };

  /**
   * Route guard. The view is validated against the shared permission matrix on
   * every render, so an unauthorised view is never painted — not even for one
   * frame. The API enforces the same rule server-side.
   */
  const canSeeCurrentTab = currentUser
    ? !forbiddenView && canAccessView(currentUser.role, currentTab, activeCafe?.businessType)
    : false;

  // Apply a view that was requested through the URL once the role and plan are known.
  useEffect(() => {
    if (!currentUser) return;
    const requested = requestedViewRef.current;
    if (!requested) return;
    if (!isViewId(requested)) {
      requestedViewRef.current = null;
      const fallbackView = blockedViewFallbackForBusinessType(activeCafe?.businessType);
      if (fallbackView) {
        setForbiddenView(null);
        setCurrentTab(fallbackView);
      }
      return;
    }
    if (!isViewAllowedForBusinessType(activeCafe?.businessType, requested)) {
      requestedViewRef.current = null;
      const fallbackView = blockedViewFallbackForBusinessType(activeCafe?.businessType);
      if (fallbackView) {
        setForbiddenView(null);
        setCurrentTab(fallbackView);
      } else {
        setForbiddenView(requested);
      }
      return;
    }
    const requiredFeature = featureForView(requested);
    if (requiredFeature && !entitlements) return;
    requestedViewRef.current = null;
    if (!canAccessView(currentUser.role, requested, activeCafe?.businessType)) {
      setForbiddenView(requested);
      return;
    }
    if (requiredFeature && !featureEnabled(entitlements?.entitlements, requiredFeature)) {
      if (isOwnerRole(currentUser.role)) {
        setIsUpgradeOpen(true);
        setCurrentTab(defaultViewForBusinessType(activeCafe?.businessType, currentUser.role) as TabId);
      } else {
        setForbiddenView(requested);
      }
      return;
    }
    setForbiddenView(null);
    setCurrentTab(requested);
  }, [activeCafe, currentUser, entitlements]);

  // If the plan changes while a now-locked view is open, fall back to the default.
  useEffect(() => {
    if (!currentUser || !entitlements) return;
    const requiredFeature = featureForView(currentTab);
    if (requiredFeature && !featureEnabled(entitlements.entitlements, requiredFeature)) {
      setCurrentTab(defaultViewForBusinessType(activeCafe?.businessType, currentUser.role) as TabId);
    }
  }, [currentUser, entitlements, currentTab]);

  // Keep the address bar in sync with the open view so links can be shared.
  useEffect(() => {
    if (!currentUser || forbiddenView) return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('view') === currentTab) return;
      url.searchParams.set('view', currentTab);
      window.history.replaceState({}, '', url.toString());
    } catch {
      /* URL sync is best effort */
    }
  }, [currentTab, currentUser, forbiddenView]);

  // Multi-branch calculation: Only multi-branch organizations can switch between their own branches
  const availableBranches = useMemo(() => {
    if (!activeCafe) return [];
    if (currentUser?.role === 'superadmin') return tenants;
    if (activeCafe.organizationId) {
      return tenants.filter(t => t.organizationId === activeCafe.organizationId);
    }
    if (activeCafe.isMultiBranch) {
      return tenants.filter(t => t.id.startsWith('nile-') && activeCafe.id.startsWith('nile-'));
    }
    return [activeCafe];
  }, [activeCafe, tenants, currentUser]);

  // Stock Actions
  const handleConfirmTake = (cart: { name: string; qty: number }[], destination?: string) => {
    if (!activeCafe || !currentUser) return;
    const targetDest = destination || 'Bar / Espresso Station';
    const res = StorageService.recordStockOut(activeCafe.id, cart, currentUser.name, targetDest);
    if (res.success) {
      showToast(t('app:toast.takeRecorded', { count: res.count, destination: targetDest }), 'ok');
      loadTenantData(activeCafe.id);
    }
  };

  const handleRecordStockIn = (itemName: string, qty: number, supplier: string, invoice?: string) => {
    if (!activeCafe || !currentUser) return;
    const res = StorageService.recordStockIn(activeCafe.id, itemName, qty, supplier, currentUser.name, invoice);
    if (res.success) {
      showToast(t('app:toast.stockAdded', { qty, item: itemName, stock: res.newStock }), 'ok');
      loadTenantData(activeCafe.id);
      selectTab('stock');
    }
  };

  const handleReceiveOrder = (lines: PurchaseOrderLine[], supplierName: string, poNumber: string) => {
    if (!activeCafe || !currentUser) return;
    let received = 0;
    lines.forEach(line => {
      if (!line.qty || line.qty <= 0) return;
      const res = StorageService.recordStockIn(
        activeCafe.id,
        line.name,
        line.qty,
        supplierName,
        currentUser.name,
        poNumber
      );
      if (res.success) received += 1;
    });
    showToast(t('app:toast.poReceived', { po: poNumber, lines: received }), received > 0 ? 'ok' : 'err');
    loadTenantData(activeCafe.id);
    selectTab('stock');
  };

  const handleRecordWaste = (
    itemName: string,
    qty: number,
    reason: string,
    shift?: 'Morning' | 'Afternoon' | 'Night'
  ) => {
    if (!activeCafe || !currentUser) return;
    const res = StorageService.recordWaste(activeCafe.id, itemName, qty, reason, currentUser.name, shift);
    if (res.success) {
      showToast(t('app:toast.wasteRecorded', { item: itemName, stock: res.newStock }), 'ok');
      loadTenantData(activeCafe.id);
    }
  };

  const handleRecordCount = (
    type: 'night' | 'week',
    itemName: string,
    physicalQty: number,
    notes?: string,
    dateVal?: string
  ) => {
    if (!activeCafe || !currentUser) return;
    const res = StorageService.recordCount(activeCafe.id, type, itemName, physicalQty, currentUser.name, notes, dateVal);
    if (res.success) {
      const diffSign = res.difference > 0 ? `+${res.difference}` : `${res.difference}`;
      showToast(t('app:toast.countRecorded', { item: itemName, variance: diffSign }), 'ok');
      loadTenantData(activeCafe.id);
    }
  };

  const openAddItemWithBarcode = useCallback((code?: string) => {
    if (!can(currentUser?.role, 'stock.catalog')) {
      showToast(t('app:toast.actionNotAllowed'), 'err');
      return;
    }
    setAddItemBarcode(code || '');
    setIsAddItemOpen(true);
  }, [currentUser, showToast, t]);

  const handleAddItem = (newItem: Partial<StockItem>) => {
    if (!activeCafe) return;
    const item: StockItem = {
      id: 'item-' + Date.now(),
      name: newItem.name || 'New Item',
      category: newItem.category || 'General',
      unit: newItem.unit || 'pcs',
      openingStock: newItem.openingStock || 0,
      currentStock: newItem.currentStock || 0,
      minLevel: newItem.minLevel || 0,
      maxLevel: newItem.maxLevel || 0,
      totalIn: 0,
      totalOut: 0,
      totalWaste: 0,
      unitCost: newItem.unitCost || 0,
      sellPriceMinor: newItem.sellPriceMinor,
      supplierId: newItem.supplierId,
      imageUrl: newItem.imageUrl,
      barcode: newItem.barcode || `NL-${newItem.name?.substring(0, 4).toUpperCase() || 'ITEM'}-${Math.floor(10 + Math.random() * 90)}`,
      sku: newItem.sku || `SKU-${Math.floor(100 + Math.random() * 900)}`,
      lastUpdated: new Date().toISOString()
    };
    StorageService.updateItem(activeCafe.id, item);
    if (StorageService.isOnline()) void StorageService.syncPendingQueue(activeCafe.id);
    showToast(t('app:toast.catalogAdded', { item: item.name }), 'ok');
    loadTenantData(activeCafe.id);
  };

  // Supplier Directory Actions
  const handleSaveSupplier = (supplier: Supplier) => {
    if (!activeCafe) return;
    const exists = suppliers.some(entry => entry.id === supplier.id);
    const updated = exists
      ? suppliers.map(entry => (entry.id === supplier.id ? supplier : entry))
      : [...suppliers, supplier];
    StorageService.saveSuppliers(activeCafe.id, updated);
    setSuppliers(updated);
    showToast(exists ? t('app:toast.supplierUpdated', { supplier: supplier.name }) : t('app:toast.supplierAdded', { supplier: supplier.name }), 'ok');
  };

  const handleDeleteSupplier = (supplierId: string) => {
    if (!activeCafe) return;
    const target = suppliers.find(entry => entry.id === supplierId);
    const updated = suppliers.filter(entry => entry.id !== supplierId);
    StorageService.saveSuppliers(activeCafe.id, updated);
    setSuppliers(updated);
    showToast(target ? t('app:toast.supplierRemoved', { supplier: target.name }) : t('app:toast.supplierRemovedGeneric'), 'ok');
  };

  // Stock Catalog Actions
  const handleDeleteItem = (itemId: string) => {
    if (!activeCafe) return;
    const target = items.find(entry => entry.id === itemId);
    StorageService.saveItems(activeCafe.id, items.filter(entry => entry.id !== itemId));
    loadTenantData(activeCafe.id);
    showToast(target ? t('app:toast.catalogItemRemoved', { item: target.name }) : t('app:toast.catalogItemRemovedGeneric'), 'ok');
  };

  const handleSaveItemImage = (itemId: string, imageUrl: string | undefined) => {
    if (!activeCafe || !can(currentUser?.role, 'stock.catalog')) return;
    const target = items.find(entry => entry.id === itemId);
    if (!target) return;
    StorageService.updateItem(activeCafe.id, { ...target, imageUrl, lastUpdated: new Date().toISOString() });
    loadTenantData(activeCafe.id);
    showToast(t('admin:settings.toast.itemImageSaved', { item: target.name }), 'ok');
  };

  // Shift Schedule Actions
  const handleSaveShiftSchedules = (schedules: ShiftSchedule[]) => {
    if (!activeCafe) return;
    StorageService.saveShiftSchedules(activeCafe.id, schedules);
    setShiftSchedules(schedules);
  };

  /**
   * Reloads the roster so the verification badge reflects the latest server
   * state. Verification data is only returned for Owner and Manager sessions.
   */
  const refreshEmployeeVerification = useCallback(async () => {
    if (!activeCafe) return;
    try {
      const roster = await ApiService.getEmployees(activeCafe.id);
      setEmployees(roster);
    } catch (error) {
      if (!import.meta.env.DEV) console.error('Could not refresh the team roster:', error);
    }
  }, [activeCafe]);

  const handleSendVerification = async (employeeId: string, email?: string) => {
    if (!activeCafe) return;
    try {
      await ApiService.sendEmployeeVerification(activeCafe.id, employeeId, email);
      await refreshEmployeeVerification();
      showToast(t('app:toast.teamVerificationSent'), 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('app:toast.verificationFailed'), 'err');
      throw error;
    }
  };

  // Team Actions
  const handleAddEmployee = async (
    name: string,
    pin: string,
    role: Exclude<Employee['role'], 'admin' | 'superadmin'>,
    compensation: {
      payType: 'hourly' | 'salary';
      payRateMinor: number;
      payPeriod: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
      currency: string;
    },
    email?: string
  ) => {
    if (!activeCafe) return;
    if (!import.meta.env.DEV) {
      try {
        const created = await ApiService.createEmployee({
          tenantId: activeCafe.id,
          name,
          pin,
          role,
          ...compensation,
          ...(email ? { email } : {})
        });
        setEmployees(current => [...current, created]);
        showToast(t('app:toast.teamAdded', { name, role }), 'ok');
        if (email) void refreshEmployeeVerification();
      } catch (error) {
        showToast(error instanceof Error ? error.message : t('app:toast.teamAddFailed'), 'err');
        throw error;
      }
      return;
    }
    const newEmp: Employee = {
      id: 'emp-' + Date.now(),
      name,
      pin,
      role,
      active: true,
      ...compensation
    };
    const updated = [...employees, newEmp];
    StorageService.saveEmployees(activeCafe.id, updated);
    setEmployees(updated);
    showToast(t('app:toast.teamUpdated', { name, role }), 'ok');
  };

  const handleToggleActive = async (id: string, active: boolean) => {
    if (!activeCafe) return;
    if (!import.meta.env.DEV) {
      try {
        await ApiService.updateEmployee(activeCafe.id, id, { active });
      } catch (error) {
        showToast(error instanceof Error ? error.message : t('app:toast.teamUpdateFailed'), 'err');
        return;
      }
    }
    const updated = employees.map(e => (e.id === id ? { ...e, active } : e));
    StorageService.saveEmployees(activeCafe.id, updated);
    setEmployees(updated);
    showToast(t('app:toast.employeeStatusUpdated'), 'ok');
  };

  const handleUpdateCompensation = async (
    id: string,
    compensation: {
      payType: 'hourly' | 'salary';
      payRateMinor: number;
      payPeriod: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
      currency: string;
    }
  ) => {
    if (!activeCafe) return;
    if (!import.meta.env.DEV) {
      await ApiService.updateEmployee(activeCafe.id, id, compensation);
    }
    const updated = employees.map(employee => employee.id === id
      ? { ...employee, ...compensation }
      : employee);
    StorageService.saveEmployees(activeCafe.id, updated);
    setEmployees(updated);
    showToast(t('app:toast.compensationUpdated'), 'ok');
  };

  const handleDeleteEmployee = async (id: string) => {
    if (!activeCafe) return;
    if (!import.meta.env.DEV) {
      try {
        await ApiService.updateEmployee(activeCafe.id, id, { active: false });
      } catch (error) {
        showToast(error instanceof Error ? error.message : t('app:toast.deactivateFailed'), 'err');
        return;
      }
    }
    const updated = employees.filter(e => e.id !== id);
    StorageService.saveEmployees(activeCafe.id, updated);
    setEmployees(updated);
    showToast(t('app:toast.employeeRemoved'), 'ok');
  };

  // Bulk Catalog Import
  const handleImportItems = async (importedItems: StockItem[]) => {
    if (!activeCafe) return;
    if (!import.meta.env.DEV) {
      try {
        await ApiService.saveInventory(activeCafe.id, importedItems);
      } catch (error) {
        showToast(error instanceof Error ? error.message : t('app:toast.inventorySaveFailed'), 'err');
        return;
      }
    }
    StorageService.saveItems(activeCafe.id, importedItems);
    setItems(importedItems);
    showToast(t('app:toast.catalogImported', { count: importedItems.length }), 'ok');
  };

  // Super Admin SaaS Actions
  const handleSaveTenants = async (updatedTenants: CafeTenant[]) => {
    const previousById = new Map(tenants.map(tenant => [tenant.id, tenant]));
    const updatedById = new Map(updatedTenants.map(tenant => [tenant.id, tenant]));
    for (const tenant of updatedTenants) {
      const previous = previousById.get(tenant.id);
      if (!previous) {
        throw new Error('Creating client accounts requires the secure owner-invitation flow, which is not configured yet.');
      }
      const changes: Partial<CafeTenant> = {};
      for (const field of ['name', 'adminEmail', 'adminPhone', 'city', 'planId', 'paidUntil', 'status', 'currency'] as const) {
        if (previous[field] !== tenant[field]) Object.assign(changes, { [field]: tenant[field] });
      }
      if (JSON.stringify(previous.welcome || {}) !== JSON.stringify(tenant.welcome || {})) {
        changes.welcome = tenant.welcome || {};
      }
      if (Object.keys(changes).length) {
        await ApiService.updateTenant(tenant.id, changes);
      }
    }
    for (const previous of tenants) {
      if (!updatedById.has(previous.id)) {
        await ApiService.updateTenant(previous.id, { status: 'SUSPENDED' });
      }
    }
    const savedTenants = await ApiService.getTenants();
    setTenants(savedTenants);
    if (activeCafe) {
      const found = savedTenants.find(tenant => tenant.id === activeCafe.id);
      if (found) setActiveCafe(found);
    }
  };

  const applyTenantUpdate = async (updates: Partial<CafeTenant>) => {
    if (!activeCafe) return;
    const updated = await ApiService.updateTenant(activeCafe.id, updates);
    const savedTenants = await ApiService.getTenants();
    setTenants(savedTenants);
    const found = savedTenants.find(tenant => tenant.id === activeCafe.id)
      || (updated ? { ...activeCafe, ...updates } : undefined);
    if (found) setActiveCafe(found);
  };

  const handleSaveStoreProfile = async (updates: Partial<CafeTenant>) => {
    if (!activeCafe) return;
    try {
      await applyTenantUpdate(updates);
      showToast(t('app:toast.storeProfileUpdated'), 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('app:toast.storeProfileFailed'), 'err');
      throw error;
    }
  };

  const handleSaveWelcome = async (welcome: TenantWelcome) => {
    if (!activeCafe) return;
    try {
      await applyTenantUpdate({ welcome });
      showToast(t('app:toast.welcomeSaved'), 'ok');
    } catch (error) {
      showToast(error instanceof Error ? error.message : t('app:toast.welcomeSaveFailed'), 'err');
      throw error;
    }
  };

  const handleSavePlans = async (updatedPlans: SubscriptionPlan[]) => {
    const previousById = new Map(plans.map(plan => [plan.id, plan]));
    const updatedById = new Map(updatedPlans.map(plan => [plan.id, plan]));
    const snapshot = plans;
    setPlans(updatedPlans);
    try {
      for (const plan of updatedPlans) {
        const previous = previousById.get(plan.id);
        if (!previous) {
          await ApiService.createPlan(plan);
        } else if (JSON.stringify(previous) !== JSON.stringify(plan)) {
          await ApiService.updatePlan(plan);
        }
      }
      for (const previous of plans) {
        if (!updatedById.has(previous.id)) {
          await ApiService.updatePlan(previous, false);
        }
      }
      setPlans(await ApiService.getPlans());
    } catch (error) {
      setPlans(snapshot);
      throw error;
    }
  };

  // Live Calculated Metrics
  const metrics = useMemo(() => {
    if (!activeCafe && appMode === 'store') {
      return {
        totalUnits: 0,
        totalItems: 0,
        needToOrder: 0,
        healthyCount: 0,
        totalReceived: 0,
        totalTaken: 0,
        totalWaste: 0,
        totalValue: 0
      };
    }
    return activeCafe ? StorageService.getMetrics(activeCafe.id) : {
      totalUnits: 0,
      totalItems: 0,
      needToOrder: 0,
      healthyCount: 0,
      totalReceived: 0,
      totalTaken: 0,
      totalWaste: 0,
      totalValue: 0
    };
  }, [activeCafe, items]);

  const reorderCount = metrics.needToOrder;

  // Password Reset view (from email link)
  if (publicReceiptId) {
    return <PublicReceiptPage saleId={publicReceiptId} />;
  }

  if (resetToken) {
    return (
      <ResetPassword
        token={resetToken}
        onBackToLogin={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('reset-token');
          url.searchParams.delete('reset_token');
          window.history.replaceState({}, '', url.toString());
          setResetToken(null);
          setAppMode('ownerLogin');
        }}
      />
    );
  }

  // 1. PUBLIC VISITOR SAAS LANDING PAGE (First visit / home)
  // An invite link always takes precedence so the invited employee lands on
  // the PIN setup screen instead of the marketing page.
  if (appMode === 'landing' && !inviteToken) {
    return (
      <>
        <LandingPage
          tenants={tenants}
          plans={plans}
          publicContent={publicContent}
          initialGoogleData={googleSignupData}
          onLaunchStore={(tenant, user) => {
            setActiveCafe(tenant);
            loadTenantData(tenant.id);
            if (user) {
              setCurrentUser(user);
              if (!import.meta.env.DEV) void loadInventoryFromServer(tenant.id);
              setCurrentTab(defaultViewForBusinessType(tenant.businessType, user.role === 'admin' ? 'admin' : user.role) as TabId);
            } else {
              setCurrentUser(null);
            }
            setAppMode('store');
          }}
          onOwnerLogin={() => setAppMode('ownerLogin')}
          onNewTenantRegistered={newTenant => {
            const updated = [newTenant, ...tenants];
            setTenants(updated);
            StorageService.saveTenants(updated);
            setActiveCafe(newTenant);
            loadTenantData(newTenant.id);
            showToast(t('app:toast.registered', { cafe: newTenant.name }), 'ok');
          }}
        />
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      </>
    );
  }

  if (appMode === 'ownerLogin') {
    return (
      <OwnerLogin
        onSubmit={handleOwnerLogin}
        onBack={() => setAppMode('landing')}
        googleClientId={googleClientId}
        onGoogleCredential={handleGoogleCredential}
      />
    );
  }

  // 2. Super Admin authentication precedes the private console.
  if (appMode === 'superadmin') {
    if (currentUser?.role !== 'superadmin') {
      return <SuperAdminLogin onSubmit={handleSuperAdminLogin} onBack={() => setAppMode('landing')} />;
    }
    return (
      <div className="min-h-screen bg-slate-950 p-4 sm:p-6 text-slate-100 flex flex-col">
        <SuperAdminPortal
          tenants={tenants}
          plans={plans}
          publicContent={publicContent}
          onLoadPublicContentDraft={loadAdminPublicContentDraft}
          onSavePublicContent={async (content, publish) => {
            const previous = publicContent;
            if (publish) setPublicContent(content);
            try {
              await ApiService.savePublicContent(content, publish);
            } catch (error) {
              if (publish) setPublicContent(previous);
              throw error;
            }
          }}
          onChangePassword={(currentPassword, newPassword, pin, totp) =>
            ApiService.changePassword(currentPassword, newPassword, pin, totp)}
          onSaveTenants={handleSaveTenants}
          onSavePlans={handleSavePlans}
          onSelectCafe={tenant => {
            handleSelectCafe(tenant);
            setAppMode('store');
          }}
          onShowToast={showToast}
          onGoToLanding={() => setAppMode('landing')}
        />
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      </div>
    );
  }

  if (inviteToken) {
    return (
      <InviteScreen
        token={inviteToken}
        onAuthenticated={handleInviteAuthenticated}
        onExit={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('invite');
          window.history.replaceState({}, '', url.toString());
          setInviteToken(null);
        }}
      />
    );
  }

  if (!activeCafe) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white text-sm font-semibold">
        {t('app:loading.platform')}
      </div>
    );
  }

  // 3. STORE TERMINAL: PIN LOGIN (when user is not yet authenticated with PIN)
  if (!currentUser) {
    return (
      <>
        <PinLogin
          cafe={activeCafe}
          tenants={tenants}
          onSelectCafe={handleSelectCafe}
          license={license}
          onVerifyPin={handleVerifyPin}
          onLoginSuccess={handleLoginSuccess}
          onLicenseRenewed={refreshLicense}
          onGoToLanding={() => setAppMode('landing')}
          logoUrl={publicContent.logoUrl}
          brandName={publicContent.brandName}
          supermarketPin={isSupermarketTerminal}
        />
        {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
      </>
    );
  }

  // 4. AUTHENTICATED STORE WORKSPACE
  const isPosMode = currentTab === 'pos';
  const useInventoryScale = getBusinessType(activeCafe.businessType) === 'supermarket';
  return (
    <div
      data-testid="store-workspace"
      data-user-role={currentUser.role}
      data-business-type={useInventoryScale ? 'supermarket' : undefined}
      className={`min-h-screen font-sans flex flex-col transition-colors duration-300 ${
      !syncStatus.isOnline
        ? 'bg-amber-50/40 text-slate-900'
        : 'bg-slate-50 text-slate-900'
    }`}>
      {!isPosMode && <>
      {/* Top Bar Contract Header */}
      <Header
        user={currentUser}
        cafe={activeCafe}
        license={license}
        availableBranches={availableBranches}
        onSelectBranch={handleSelectCafe}
        onLogout={handleLogout}
        onOpenLicenseModal={isOwnerRole(currentUser.role) ? () => selectTab('license') : undefined}
        onOpenSuperAdmin={currentUser.role === 'superadmin' ? () => setAppMode('superadmin') : undefined}
        onOpenSyncModal={() => setIsSyncModalOpen(true)}
        onReturnToSuperAdmin={currentUser.role === 'superadmin' ? () => setAppMode('superadmin') : undefined}
        onOpenNotificationsModal={() => setIsNotificationModalOpen(true)}
        onGoToLanding={() => setAppMode('landing')}
        logoUrl={publicContent.logoUrl}
        brandName={publicContent.brandName}
        canViewPlan={isOwnerRole(currentUser.role)}
      />

      {/*
        Account email verification belongs to the business owner account only.
        Employee verification state lives in the employee management area and
        is never shown in the employee workspace.
      */}
      {emailVerificationRequired && isOwnerRole(currentUser.role) && (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-900 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium">
            {t('app:banner.verifyTrial')}
          </span>
          <button
            type="button"
            onClick={handleResendVerification}
            className="shrink-0 rounded-lg bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold px-3 py-1.5 transition-colors"
          >
            {t('app:banner.resend')}
          </button>
        </div>
      )}

      {isOwnerRole(currentUser.role) && entitlements && entitlements.mode === 'readonly' && (
        <div className="bg-red-600 text-white border-b border-red-700 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            {t('app:banner.readOnly')}
          </span>
          <button
            type="button"
            onClick={() => setIsUpgradeOpen(true)}
            className="shrink-0 rounded-lg bg-white text-red-700 hover:bg-red-50 font-bold px-3 py-1.5 transition-colors"
          >
            {t('app:banner.upgrade')}
          </button>
        </div>
      )}

      {isOwnerRole(currentUser.role) && entitlements && entitlements.mode !== 'readonly' && entitlements.billingStatus === 'trialing' && (
        <div className={`border-b px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
          entitlements.daysLeft <= 5
            ? 'bg-amber-500 border-amber-600 text-amber-950'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}>
          <span className="font-medium flex items-center gap-2">
            {entitlements.daysLeft <= 5
              ? <AlertTriangle className="w-4 h-4 shrink-0" />
              : <Sparkles className="w-4 h-4 shrink-0 text-amber-400" />}
            {entitlements.daysLeft <= 0
              ? t('app:banner.trialEnded')
              : t('app:banner.trialEnding', { days: entitlements.daysLeft })}
            <span className="hidden sm:inline opacity-80">{t('app:banner.upgradeAnyTime')}</span>
          </span>
          <button
            type="button"
            onClick={() => setIsUpgradeOpen(true)}
            className="shrink-0 rounded-lg bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold px-3 py-1.5 transition-colors"
          >
            {t('app:banner.viewPlans')}
          </button>
        </div>
      )}

      {/* Employee Shift Control (prominent Start Shift on every screen incl. home) */}
      <ShiftControl
        tenantId={activeCafe.id}
        user={currentUser}
        cafeName={activeCafe.name}
        schedules={shiftSchedules.filter(schedule => !schedule.employeeId || schedule.employeeId === currentUser.id)}
        businessType={activeCafe.businessType}
        collectLocationEstimate={Boolean(
          activeCafe.requireLocationForShift
          && activeCafe.locationLat != null
          && activeCafe.locationLng != null
        )}
        onOpenShift={() => selectTab('workforce')}
        onShowToast={showToast}
      />

      {/* Navigation Bars */}
      <Navigation
        currentTab={currentTab}
        onSelectTab={selectTab}
        userRole={currentUser.role}
        businessType={activeCafe.businessType}
        reorderCount={reorderCount}
        entitlements={entitlements}
      />
      </>}

      {/* Main View Container */}
      <main className={isPosMode
        ? 'flex-1 min-w-0 w-full px-0 py-0'
        : 'flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 sm:pb-16'}>
        {canSeeCurrentTab ? (<>
        {currentTab === 'take' && (
              <TakeItemsScreen
                items={items}
                onConfirmTake={handleConfirmTake}
                staffName={currentUser.name}
                cafeName={activeCafe.name}
                businessType={activeCafe.businessType}
                onUnknownBarcode={openAddItemWithBarcode}
                canScan={!entitlements || featureEnabled(entitlements.entitlements, 'barcode_scanning')}
              />
        )}

        {currentTab === 'pos' && (
          <PosScreen
            cafeName={activeCafe.name}
            tenantId={activeCafe.id}
            branchId={activeCafe.id}
            currency={activeCafe.currency || 'USD'}
            onExit={() => selectTab(defaultViewForBusinessType(
              activeCafe.businessType,
              currentUser.role
            ) as TabId)}
            canCreateProduct={can(currentUser.role, 'stock.catalog')}
            onCreateProduct={openAddItemWithBarcode}
            onShowToast={showToast}
            userRole={currentUser.role}
            businessType={activeCafe.businessType}
            initialRefundSaleId={posRefundSaleId}
            onInitialRefundConsumed={clearHistoryRefund}
            onSessionRoleChange={setPosSessionRole}
          />
        )}

        {currentTab === 'overview' && (
          <DashboardScreen
            cafe={activeCafe}
            items={items}
            metrics={metrics}
            onNavigateTab={selectTab}
            onOpenAddItem={() => openAddItemWithBarcode()}
            canManage={['admin', 'manager', 'superadmin'].includes(currentUser.role)}
            canAudit={can(currentUser.role, 'stock.audit')}
            isAdmin={['admin', 'superadmin'].includes(currentUser.role)}
            schedules={shiftSchedules}
            employees={employees}
            onSaveSchedules={handleSaveShiftSchedules}
            onShowToast={showToast}
            userRole={currentUser.role}
          />
        )}

        {currentTab === 'audit' && useInventoryScale && (
          <SupermarketInventoryScreen
            tenantId={activeCafe.id}
            tenantName={activeCafe.name}
            role={currentUser.role}
            currency={activeCafe.currency || '$'}
            initialView="variance"
            onRecordStockIn={handleRecordStockIn}
            onRecordCount={handleRecordCount}
            onRecordWaste={handleRecordWaste}
            onUnknownBarcode={code => openAddItemWithBarcode(code)}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'audit' && !useInventoryScale && (
          <SmartInventoryAuditScreen
            items={items}
            stockOutLogs={stockOutLogs}
            stockInLogs={stockInLogs}
            wasteLogs={wasteLogs}
            stockCounts={stockCounts}
            cafeName={activeCafe.name}
            adminName={currentUser.name}
            onReconcileItem={(itemName, newQty, notes) => {
              handleRecordCount('night', itemName, newQty, notes);
            }}
            onLogShrinkageAsWaste={(itemName, missingQty, reason) => {
              handleRecordWaste(itemName, missingQty, reason);
            }}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'stock' && !useInventoryScale && (
          <StockLevelsScreen
            items={items}
            cafeName={activeCafe.name}
            businessType={activeCafe.businessType}
            stockOutLogs={stockOutLogs}
            onOpenAddItem={() => openAddItemWithBarcode()}
            onOpenMLPredictions={() => selectTab('prediction')}
            canAddItem={can(currentUser.role, 'stock.catalog')}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'stock' && useInventoryScale && (
          <SupermarketInventoryScreen
            tenantId={activeCafe.id}
            tenantName={activeCafe.name}
            role={currentUser.role}
            currency={activeCafe.currency || '$'}
            initialView="catalog"
            onRecordStockIn={handleRecordStockIn}
            onRecordCount={handleRecordCount}
            onRecordWaste={handleRecordWaste}
            onUnknownBarcode={code => openAddItemWithBarcode(code)}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'prediction' && (
          <MLStockPredictionScreen
            items={items}
            suppliers={suppliers}
            stockOutLogs={stockOutLogs}
            wasteLogs={wasteLogs}
            cafeName={activeCafe.name}
            currency={activeCafe.currency || '$'}
            onNavigateToAutoOrder={prefill => {
              setPrefillAutoOrderItems(prefill);
              selectTab('autoorder');
            }}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'transfer' && (
          <BranchTransfersScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'excel' && (
          <ExcelTemplateHub
            cafe={activeCafe}
            items={items}
            suppliers={suppliers}
            onImportItems={handleImportItems}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'stockin' && !useInventoryScale && (
              <StockInScreen
                items={items}
                suppliers={suppliers}
                onRecordStockIn={handleRecordStockIn}
                staffName={currentUser.name}
                onUnknownBarcode={openAddItemWithBarcode}
              />
        )}

        {currentTab === 'stockin' && useInventoryScale && (
          <SupermarketInventoryScreen
            tenantId={activeCafe.id}
            tenantName={activeCafe.name}
            role={currentUser.role}
            currency={activeCafe.currency || '$'}
            initialView="receiving"
            onRecordStockIn={handleRecordStockIn}
            onRecordCount={handleRecordCount}
            onRecordWaste={handleRecordWaste}
            onUnknownBarcode={code => openAddItemWithBarcode(code)}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'waste' && !useInventoryScale && (
              <WasteScreen
                businessType={activeCafe.businessType}
                items={items}
                wasteLogs={wasteLogs}
                onRecordWaste={handleRecordWaste}
                staffName={currentUser.name}
                currency={activeCafe.currency || '$'}
                onUnknownBarcode={openAddItemWithBarcode}
              />
        )}

        {currentTab === 'waste' && useInventoryScale && (
          <SupermarketInventoryScreen
            tenantId={activeCafe.id}
            tenantName={activeCafe.name}
            role={currentUser.role}
            currency={activeCafe.currency || '$'}
            initialView="waste"
            onRecordStockIn={handleRecordStockIn}
            onRecordCount={handleRecordCount}
            onRecordWaste={handleRecordWaste}
            onUnknownBarcode={code => openAddItemWithBarcode(code)}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'autoorder' && (
              <AutoOrderScreen
                items={items}
                suppliers={suppliers}
                cafeName={activeCafe.name}
                cafeId={activeCafe.id}
                currency={activeCafe.currency || '$'}
                logoUrl={publicContent.logoUrl}
                staffName={currentUser.name}
                stockOutLogs={stockOutLogs}
                wasteLogs={wasteLogs}
                prefillItemNames={prefillAutoOrderItems}
                onShowToast={showToast}
                onReceiveOrder={handleReceiveOrder}
              />
        )}

        {currentTab === 'count' && !useInventoryScale && (
              <StockCountScreen
                items={items}
                counts={stockCounts}
                onRecordCount={handleRecordCount}
                staffName={currentUser.name}
                onUnknownBarcode={openAddItemWithBarcode}
              />
        )}

        {currentTab === 'count' && useInventoryScale && (
          <SupermarketInventoryScreen
            tenantId={activeCafe.id}
            tenantName={activeCafe.name}
            role={currentUser.role}
            currency={activeCafe.currency || '$'}
            initialView="count"
            onRecordStockIn={handleRecordStockIn}
            onRecordCount={handleRecordCount}
            onRecordWaste={handleRecordWaste}
            onUnknownBarcode={code => openAddItemWithBarcode(code)}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'history' && (
          <HistoryScreen
            logs={stockOutLogs}
            staffName={currentUser.name}
            items={items}
            cafeName={activeCafe.name}
            businessType={activeCafe.businessType}
            userRole={currentUser.role}
            tenantId={activeCafe.id}
            branchId={activeCafe.id}
            userId={currentUser.id}
            onRefund={openHistoryRefund}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'customers' && (
          <CustomersScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','manager','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'promotions' && (
          <PromotionsScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','manager','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'expenses' && (
          <ExpensesScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','manager','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'purchasing' && (
          <PurchasingScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','manager','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'reports' && (
          <ReportsScreen tenantId={activeCafe.id} role={currentUser.role} canManage={['admin','manager','superadmin'].includes(currentUser.role)} onShowToast={showToast} />
        )}

        {currentTab === 'suppliers' && (
          <SuppliersScreen
            suppliers={suppliers}
            items={items}
            businessType={activeCafe.businessType}
            canManage={['admin', 'manager', 'superadmin'].includes(currentUser.role)}
            onSaveSupplier={handleSaveSupplier}
            onDeleteSupplier={handleDeleteSupplier}
          />
        )}

        {currentTab === 'team' && (
          <TeamScreen
            employees={employees}
            currency={activeCafe.currency || 'USD'}
            businessType={activeCafe.businessType}
            canManage={can(currentUser.role, 'team.manage')}
            canVerify={can(currentUser.role, 'team.verify')}
            onAddEmployee={handleAddEmployee}
            onUpdateCompensation={handleUpdateCompensation}
            onToggleActive={handleToggleActive}
            onDeleteEmployee={handleDeleteEmployee}
            onSendVerification={handleSendVerification}
          />
        )}

        {currentTab === 'workforce' && (
              <WorkforceScreen tenantId={activeCafe.id} user={currentUser} cafeName={activeCafe.name} schedules={shiftSchedules} businessType={activeCafe.businessType} onShowToast={showToast} />
        )}

        {currentTab === 'manage' && (
          <ManageScreen
            items={items}
            employees={employees}
            suppliers={suppliers}
            schedules={shiftSchedules}
            currency={activeCafe.currency || 'USD'}
            tenant={activeCafe}
            user={currentUser}
            canManagePeople={['admin', 'superadmin'].includes(currentUser.role)}
            canManageStore={['admin', 'superadmin'].includes(currentUser.role)}
            onOpenAddItem={() => openAddItemWithBarcode()}
            onDeleteItem={handleDeleteItem}
            onSaveItemImage={handleSaveItemImage}
            onSaveSchedules={handleSaveShiftSchedules}
            onSaveStoreProfile={handleSaveStoreProfile}
            onSaveWelcome={handleSaveWelcome}
            onChangePassword={async (currentPassword, nextPassword) => {
              await ApiService.changePassword(currentPassword, nextPassword, '');
              showToast(t('app:toast.passwordUpdated'), 'ok');
            }}
            onNavigateTab={selectTab}
            onShowToast={showToast}
          />
        )}

        {currentTab === 'superadmin' && (
          <SuperAdminPortal
            tenants={tenants}
            plans={plans}
            publicContent={publicContent}
            onLoadPublicContentDraft={loadAdminPublicContentDraft}
            onSavePublicContent={async (content, publish) => {
              const previous = publicContent;
              if (publish) setPublicContent(content);
              try {
                await ApiService.savePublicContent(content, publish);
              } catch (error) {
                if (publish) setPublicContent(previous);
                throw error;
              }
            }}
            onChangePassword={(currentPassword, newPassword, pin) =>
              ApiService.changePassword(currentPassword, newPassword, pin)}
            onSaveTenants={handleSaveTenants}
            onSavePlans={handleSavePlans}
            onSelectCafe={handleSelectCafe}
            onShowToast={showToast}
            onGoToLanding={() => setAppMode('landing')}
          />
        )}

        {currentTab === 'plan' && isOwnerRole(currentUser.role) && (
          <PlanScreen
            entitlements={entitlements}
            plans={plans}
            businessType={activeCafe.businessType}
            onOpenUpgrade={() => setIsUpgradeOpen(true)}
            onRefreshEntitlements={() => activeCafe ? refreshEntitlements(activeCafe.id) : Promise.resolve()}
          />
        )}

        {currentTab === 'support' && (
          <SupportScreen branchName={activeCafe?.name} />
        )}

        {currentTab === 'license' && isOwnerRole(currentUser.role) && (
          <LicenseScreen
            license={license}
            activeCafe={activeCafe}
            tenants={tenants}
            onRenewLicense={refreshLicense}
            onShowToast={showToast}
            isPlatformAdmin={isPlatformRole(currentUser.role)}
          />
        )}
        </>) : (
          <ForbiddenScreen
            view={forbiddenView || currentTab}
            onBack={() => selectTab(defaultViewFor(currentUser.role))}
          />
        )}
      </main>

      {/* Add Item Modal */}
      <AddItemModal
        isOpen={isAddItemOpen}
        onClose={() => setIsAddItemOpen(false)}
        onAddItem={handleAddItem}
        suppliers={suppliers}
        businessType={activeCafe.businessType}
        initialBarcode={addItemBarcode}
        tenantId={activeCafe.id}
      />

      {/* Subscription Upgrade Modal — Owner only. */}
      {isUpgradeOpen && entitlements && isOwnerRole(currentUser.role) && (
        <UpgradeModal
          entitlements={entitlements}
          plans={plans}
          businessType={activeCafe.businessType}
          onClose={() => setIsUpgradeOpen(false)}
          onShowToast={showToast}
        />
      )}

      {/* Web Push Notification Settings Modal */}
      <NotificationSettingsModal
        isOpen={isNotificationModalOpen}
        onClose={() => setIsNotificationModalOpen(false)}
        cafeName={activeCafe.name}
        onShowToast={showToast}
      />

      {/* Offline Pending Sync Modal */}
      <PendingSyncModal
        cafeId={activeCafe.id}
        isOpen={isSyncModalOpen}
        onClose={() => setIsSyncModalOpen(false)}
        onSyncComplete={() => loadTenantData(activeCafe.id)}
        onShowToast={showToast}
      />

      {/* Floating Notifications */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}


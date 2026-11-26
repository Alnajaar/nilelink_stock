import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  Building2,
  CreditCard,
  Plus,
  Copy,
  Check,
  ExternalLink,
  Lock,
  Unlock,
  Calendar,
  DollarSign,
  TrendingUp,
  Users,
  Search,
  KeyRound,
  Sparkles,
  Link2,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Globe,
  Pencil,
  Upload,
  ReceiptText,
  LifeBuoy,
  Send
} from 'lucide-react';
import { CafeTenant, LicenseCodeRecord, RenewalRequestRecord, SubscriptionPlan, SupportTicket } from '../types/stock';
import { ApiService } from '../services/apiService';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../data/initialData';
import { PublicSiteContent } from '../types/content';
import { EntitlementsEditor, normalizeEntitlements } from './EntitlementsEditor';
import { AuditLogPanel } from './AuditLogPanel';
import { useI18n } from '../i18n/I18nProvider';
import { translateEnum } from '../i18n/lookup';

interface SuperAdminPortalProps {
  tenants: CafeTenant[];
  plans: SubscriptionPlan[];
  onSaveTenants: (tenants: CafeTenant[]) => Promise<void>;
  onSavePlans: (plans: SubscriptionPlan[]) => Promise<void>;
  publicContent: PublicSiteContent;
  onLoadPublicContentDraft: () => Promise<PublicSiteContent>;
  onSavePublicContent: (content: PublicSiteContent, publish: boolean) => Promise<void>;
  onChangePassword: (currentPassword: string, newPassword: string, pin: string, totp: string) => Promise<void>;
  onSelectCafe: (tenant: CafeTenant) => void;
  onShowToast: (msg: string, type?: 'ok' | 'err') => void;
  onGoToLanding?: () => void;
}

const editablePageLabelKeys = [
  'navFeatures',
  'navPricing',
  'navBranches',
  'navHowItWorks',
  'ownerSignIn',
  'heroSecondaryCta',
  'popularPlanBadge',
  'branchCalculatorHeadline',
  'branchCalculatorDescription',
  'branchUnitSingular',
  'branchUnitPlural',
  'recommendedPlanLabel',
  'singleBranchRecommendation',
  'multiBranchRecommendation',
  'provisionCta'
] as const;

type EditablePageLabelKey = (typeof editablePageLabelKeys)[number];

/** Dictionary keys for the editable landing page labels. */
const editablePageLabelI18n: Record<EditablePageLabelKey, string> = {
  navFeatures: 'superAdmin.pageLabel.navFeatures',
  navPricing: 'superAdmin.pageLabel.navPricing',
  navBranches: 'superAdmin.pageLabel.navBranches',
  navHowItWorks: 'superAdmin.pageLabel.navHowItWorks',
  ownerSignIn: 'superAdmin.pageLabel.ownerSignIn',
  heroSecondaryCta: 'superAdmin.pageLabel.heroSecondaryCta',
  popularPlanBadge: 'superAdmin.pageLabel.popularPlanBadge',
  branchCalculatorHeadline: 'superAdmin.pageLabel.branchCalculatorHeadline',
  branchCalculatorDescription: 'superAdmin.pageLabel.branchCalculatorDescription',
  branchUnitSingular: 'superAdmin.pageLabel.branchUnitSingular',
  branchUnitPlural: 'superAdmin.pageLabel.branchUnitPlural',
  recommendedPlanLabel: 'superAdmin.pageLabel.recommendedPlanLabel',
  singleBranchRecommendation: 'superAdmin.pageLabel.singleBranchRecommendation',
  multiBranchRecommendation: 'superAdmin.pageLabel.multiBranchRecommendation',
  provisionCta: 'superAdmin.pageLabel.provisionCta'
};

const branchPreviewLabelKeys = [
  'organizationName',
  'activeBranchesLabel',
  'flagshipName',
  'flagshipDetails',
  'secondBranchName',
  'secondBranchDetails',
  'singleBranchNotice',
  'singleBranchName',
  'singleBranchDetails'
] as const;

type BranchPreviewLabelKey = (typeof branchPreviewLabelKeys)[number];

/** Dictionary keys for the multi-branch preview card labels. */
const branchPreviewLabelI18n: Record<BranchPreviewLabelKey, string> = {
  organizationName: 'superAdmin.preview.organizationName',
  activeBranchesLabel: 'superAdmin.preview.activeBranchesLabel',
  flagshipName: 'superAdmin.preview.flagshipName',
  flagshipDetails: 'superAdmin.preview.flagshipDetails',
  secondBranchName: 'superAdmin.preview.secondBranchName',
  secondBranchDetails: 'superAdmin.preview.secondBranchDetails',
  singleBranchNotice: 'superAdmin.preview.singleBranchNotice',
  singleBranchName: 'superAdmin.preview.singleBranchName',
  singleBranchDetails: 'superAdmin.preview.singleBranchDetails'
};

/** Billing periods are stable API values; only their display names are translated. */
const billingPeriodI18n: Record<SubscriptionPlan['billingPeriod'], string> = {
  monthly: 'superAdmin.plans.billingPeriod.monthly',
  quarterly: 'superAdmin.plans.billingPeriod.quarterly',
  annual: 'superAdmin.plans.billingPeriod.annual',
  lifetime: 'superAdmin.plans.billingPeriod.lifetime'
};

export const SuperAdminPortal: React.FC<SuperAdminPortalProps> = ({
  tenants,
  plans,
  onSaveTenants,
  onSavePlans,
  publicContent,
  onLoadPublicContentDraft,
  onSavePublicContent,
  onChangePassword,
  onSelectCafe,
  onShowToast,
  onGoToLanding
}) => {
  const { t, formatDateTime } = useI18n();
  const [activeTab, setActiveTab] = useState<'clients' | 'plans' | 'billing' | 'support' | 'content' | 'security' | 'deploy' | 'audit'>('clients');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  const [licenseCodes, setLicenseCodes] = useState<LicenseCodeRecord[]>([]);
  const [renewalRequests, setRenewalRequests] = useState<RenewalRequestRecord[]>([]);
  const [supportInbox, setSupportInbox] = useState<SupportTicket[]>([]);
  const [codeTenantId, setCodeTenantId] = useState('');
  const [codePlanId, setCodePlanId] = useState(plans[1]?.id || plans[0]?.id || '');
  const [codeTerm, setCodeTerm] = useState(12);
  const [codeExpiryDays, setCodeExpiryDays] = useState(30);
  const [codeSendEmail, setCodeSendEmail] = useState(true);
  const [codeBusy, setCodeBusy] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [platformNotice, setPlatformNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [supportDrafts, setSupportDrafts] = useState<Record<string, string>>({});

  // Edit Client Modal
  const [editingTenant, setEditingTenant] = useState<CafeTenant | null>(null);

  // New Client Modal
  const [isAddingClient, setIsAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientEmail, setNewClientEmail] = useState('');
  const [newClientPhone, setNewClientPhone] = useState('');
  const [newClientCity, setNewClientCity] = useState('');
  const [newClientPlanId, setNewClientPlanId] = useState(plans[1]?.id || 'plan-pro');
  const [newClientDays, setNewClientDays] = useState('30');
  const [newClientCurrency, setNewClientCurrency] = useState('$');

  // New Plan Modal
  const [isAddingPlan, setIsAddingPlan] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planPrice, setPlanPrice] = useState('49');
  const [planPeriod, setPlanPeriod] = useState<'monthly' | 'quarterly' | 'annual' | 'lifetime'>('monthly');
  const [planTerminals, setPlanTerminals] = useState('2');
  const [planMaxItems, setPlanMaxItems] = useState('150');
  const [planDesc, setPlanDesc] = useState('');
  const [newPlanEntitlements, setNewPlanEntitlements] = useState<import('../types/stock').Entitlements | undefined>(undefined);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlan | null>(null);
  const [contentDraft, setContentDraft] = useState(publicContent);
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [isLoadingContentDraft, setIsLoadingContentDraft] = useState(true);
  const [contentDraftError, setContentDraftError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordPin, setPasswordPin] = useState('');
  const [passwordMfa, setPasswordMfa] = useState('');
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const loadContentDraft = useCallback(async () => {
    setIsLoadingContentDraft(true);
    setContentDraftError('');
    try {
      setContentDraft(await onLoadPublicContentDraft());
    } catch (error) {
      setContentDraftError(error instanceof Error ? error.message : t('superAdmin:error.loadDraft'));
    } finally {
      setIsLoadingContentDraft(false);
    }
  }, [onLoadPublicContentDraft, t]);

  useEffect(() => {
    void loadContentDraft();
  }, [loadContentDraft]);

  const updateContentField = <K extends keyof PublicSiteContent>(key: K, value: PublicSiteContent[K]) => {
    setContentDraft(current => ({ ...current, [key]: value }));
  };

  const handleLogoFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setContentDraftError(t('superAdmin:error.logoInvalidType'));
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setContentDraftError(t('superAdmin:error.logoTooLarge'));
      return;
    }
    setContentDraftError('');
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const max = 256;
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          setContentDraftError(t('superAdmin:error.logoProcessFailed'));
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png');
        setContentDraft(current => ({ ...current, logoUrl: dataUrl }));
      };
      image.onerror = () => setContentDraftError(t('superAdmin:error.imageUnreadable'));
      image.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.onerror = () => setContentDraftError(t('superAdmin:error.imageUnreadable'));
    reader.readAsDataURL(file);
  };

  const handleWelcomeImage = (file: File | undefined) => {
    if (!file || !editingTenant) return;
    if (!file.type.startsWith('image/')) {
      onShowToast(t('superAdmin:error.welcomeInvalidType'), 'err');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      onShowToast(t('superAdmin:error.welcomeTooLarge'), 'err');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const max = 640;
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          onShowToast(t('superAdmin:error.welcomeProcessFailed'), 'err');
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        setEditingTenant(current => current ? { ...current, welcome: { ...(current.welcome || {}), imageUrl: dataUrl } } : current);
      };
      image.onerror = () => onShowToast(t('superAdmin:error.imageUnreadable'), 'err');
      image.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.readAsDataURL(file);
  };

  // Calculate platform financial stats
  const activeTenants = tenants.filter(tenant => tenant.status === 'ACTIVE');
  const totalMrr = activeTenants.reduce((sum, tenant) => {
    const plan = plans.find(p => p.id === tenant.planId || p.name === tenant.plan);
    return sum + (plan ? plan.price : 49);
  }, 0);

  const expiringSoon = tenants.filter(tenant => {
    const ms = new Date(tenant.paidUntil).getTime() - Date.now();
    const days = Math.ceil(ms / (1000 * 60 * 60 * 24));
    return days <= 7 && days >= 0;
  });

  // Filter clients
  const filteredTenants = tenants.filter(
    tenant =>
      tenant.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tenant.adminEmail.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tenant.id.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleCreateClient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim() || !newClientEmail.trim()) return;

    const slug = newClientName.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const code = `NL-${Math.floor(1000 + Math.random() * 9000)}-${slug}`;
    const selectedPlan = plans.find(p => p.id === newClientPlanId) || plans[0];

    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + parseInt(newClientDays, 10));

    const specialLink = `${window.location.origin}?code=${code}`;

    const newTenant: CafeTenant = {
      id: 'tenant-' + Date.now(),
      name: newClientName.trim(),
      adminEmail: newClientEmail.trim(),
      adminPhone: newClientPhone.trim() || undefined,
      city: newClientCity.trim() || undefined,
      plan: selectedPlan.name,
      planId: selectedPlan.id,
      accessCode: code,
      specialLink,
      paidUntil: expiryDate.toISOString().slice(0, 10),
      status: 'ACTIVE',
      currency: newClientCurrency,
      created: new Date().toISOString().slice(0, 10)
    };

    const updated = [newTenant, ...tenants];
    void onSaveTenants(updated).then(() => {
      onShowToast(t('superAdmin:toast.clientCreated', { name: newTenant.name, code }), 'ok');
      setIsAddingClient(false);
      setNewClientName('');
      setNewClientEmail('');
      setNewClientPhone('');
      setNewClientCity('');
    }).catch(error => {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.clientCreateFailed'), 'err');
    });
  };

  const handleDeleteTenant = (tenantId: string, tenantName: string) => {
    if (window.confirm(t('superAdmin:confirm.deleteClient', { name: tenantName }))) {
      const updated = tenants.filter(tenant => tenant.id !== tenantId);
      void onSaveTenants(updated).then(() => {
        onShowToast(t('superAdmin:toast.clientDeleted', { name: tenantName }), 'ok');
      }).catch(error => {
        onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.clientUpdateFailed'), 'err');
      });
    }
  };

  const handleSaveEditTenant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;

    const selectedPlan = plans.find(p => p.id === editingTenant.planId);
    const updatedTenant: CafeTenant = {
      ...editingTenant,
      plan: selectedPlan ? selectedPlan.name : editingTenant.plan,
      planId: selectedPlan ? selectedPlan.id : editingTenant.planId
    };

    const updated = tenants.map(tenant => (tenant.id === updatedTenant.id ? updatedTenant : tenant));
    void onSaveTenants(updated).then(() => {
      onShowToast(t('superAdmin:toast.clientUpdated', { name: updatedTenant.name }), 'ok');
      setEditingTenant(null);
    }).catch(error => {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.clientUpdateFailed'), 'err');
    });
  };

  const handleToggleStatus = (tenantId: string) => {
    const updated = tenants.map(tenant => {
      if (tenant.id === tenantId) {
        const nextStatus = tenant.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
        return { ...tenant, status: nextStatus as any };
      }
      return tenant;
    });
    void onSaveTenants(updated).then(() => onShowToast(t('superAdmin:toast.statusUpdated'), 'ok'))
      .catch(error => onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.clientUpdateFailed'), 'err'));
  };

  const handleExtendExpiry = (tenantId: string, extraDays: number) => {
    const updated = tenants.map(tenant => {
      if (tenant.id === tenantId) {
        const base = new Date(tenant.paidUntil > new Date().toISOString() ? tenant.paidUntil : new Date());
        base.setDate(base.getDate() + extraDays);
        return { ...tenant, paidUntil: base.toISOString().slice(0, 10), status: 'ACTIVE' as const };
      }
      return tenant;
    });
    void onSaveTenants(updated).then(() => onShowToast(t('superAdmin:toast.extended', { days: extraDays }), 'ok'))
      .catch(error => onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.subscriptionUpdateFailed'), 'err'));
  };

  const handleSetLifetime = (tenantId: string) => {
    const updated = tenants.map(tenant => {
      if (tenant.id === tenantId) {
        return { ...tenant, paidUntil: '2036-12-31', status: 'ACTIVE' as const };
      }
      return tenant;
    });
    void onSaveTenants(updated).then(() => onShowToast(t('superAdmin:toast.lifetimeGranted'), 'ok'))
      .catch(error => onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.subscriptionUpdateFailed'), 'err'));
  };

  const handleCopySpecialLink = (tenantId: string) => {
    const link = `${window.location.origin}?tenant=${encodeURIComponent(tenantId)}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopiedLink(tenantId);
      onShowToast(t('superAdmin:toast.linkCopied'), 'ok');
      setTimeout(() => setCopiedLink(null), 2500);
    }).catch(() => onShowToast(t('superAdmin:toast.linkCopyFailed'), 'err'));
  };

  const handleSaveContent = async (publish: boolean) => {
    setIsSavingContent(true);
    try {
      await onSavePublicContent(contentDraft, publish);
      onShowToast(publish ? t('superAdmin:toast.contentPublished') : t('superAdmin:toast.draftSaved'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.contentSaveFailed'), 'err');
    } finally {
      setIsSavingContent(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planName.trim()) return;

    const newPlan: SubscriptionPlan = {
      id: 'plan-' + Date.now(),
      name: planName.trim(),
      price: parseFloat(planPrice) || 0,
      billingPeriod: planPeriod,
      maxTerminals: parseInt(planTerminals, 10) || 1,
      maxItems: parseInt(planMaxItems, 10) || 100,
      maxBranches: 1,
      entitlements: normalizeEntitlements(newPlanEntitlements),
      features: [
        t('superAdmin:defaultFeature.takeScreen'),
        t('superAdmin:defaultFeature.qrScanner'),
        t('superAdmin:defaultFeature.autoOrder'),
        t('superAdmin:defaultFeature.whatsappDispatch')
      ],
      description: planDesc.trim() || t('superAdmin:defaultPlanDescription')
    };

    try {
      await onSavePlans([...plans, newPlan]);
      onShowToast(t('superAdmin:toast.planCreated', { name: newPlan.name }), 'ok');
      setIsAddingPlan(false);
      setPlanName('');
      setPlanDesc('');
      setNewPlanEntitlements(undefined);
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.planSaveFailed'), 'err');
    }
  };

  const handleUpdatePlan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPlan) return;
    try {
      await onSavePlans(plans.map(plan => plan.id === editingPlan.id ? editingPlan : plan));
      onShowToast(t('superAdmin:toast.planUpdated', { name: editingPlan.name }), 'ok');
      setEditingPlan(null);
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.planUpdateFailed'), 'err');
    }
  };

  useEffect(() => {
    if (activeTab !== 'billing' && activeTab !== 'support') return;
    let cancelled = false;
    void (async () => {
      try {
        if (activeTab === 'billing') {
          const [codes, requests] = await Promise.all([
            ApiService.getLicenseCodes(),
            ApiService.getRenewalRequests()
          ]);
          if (!cancelled) {
            setLicenseCodes(codes);
            setRenewalRequests(requests);
          }
        } else {
          const inbox = await ApiService.getSupportInbox();
          if (!cancelled) setSupportInbox(inbox);
        }
      } catch (error) {
        if (!cancelled) {
          setPlatformNotice({
            tone: 'err',
            text: error instanceof Error ? error.message : t('superAdmin:billing.loadFailed')
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, t]);

  useEffect(() => {
    if (!codeTenantId && tenants[0]) setCodeTenantId(tenants[0].id);
  }, [tenants, codeTenantId]);

  const handleGenerateCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (codeBusy || !codeTenantId || !codePlanId) return;
    setCodeBusy(true);
    setPlatformNotice(null);
    try {
      const result = await ApiService.createLicenseCode({
        tenantId: codeTenantId,
        planId: codePlanId,
        termMonths: codeTerm,
        expiresInDays: codeExpiryDays,
        sendEmail: codeSendEmail
      });
      setGeneratedCode(result.code);
      setPlatformNotice({
        tone: 'ok',
        text: result.emailSent
          ? t('superAdmin:billing.codeGeneratedEmailed')
          : t('superAdmin:billing.codeGenerated')
      });
      setLicenseCodes(await ApiService.getLicenseCodes());
    } catch (error) {
      setPlatformNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('superAdmin:billing.codeFailed')
      });
    } finally {
      setCodeBusy(false);
    }
  };

  const handleRevokeCode = async (codeId: string) => {
    if (!window.confirm(t('superAdmin:billing.revokeConfirm'))) return;
    try {
      await ApiService.revokeLicenseCode(codeId);
      setLicenseCodes(await ApiService.getLicenseCodes());
      setPlatformNotice({ tone: 'ok', text: t('superAdmin:billing.codeRevoked') });
    } catch (error) {
      setPlatformNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('superAdmin:billing.codeFailed')
      });
    }
  };

  const handleResolveRenewal = async (requestId: string, status: 'approved' | 'rejected') => {
    try {
      const result = await ApiService.resolveRenewalRequest(requestId, status);
      if (result.code) setGeneratedCode(result.code);
      setPlatformNotice({
        tone: 'ok',
        text: status === 'approved'
          ? t('superAdmin:billing.renewalApproved')
          : t('superAdmin:billing.renewalRejected')
      });
      const [codes, requests] = await Promise.all([
        ApiService.getLicenseCodes(),
        ApiService.getRenewalRequests()
      ]);
      setLicenseCodes(codes);
      setRenewalRequests(requests);
    } catch (error) {
      setPlatformNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('superAdmin:billing.renewalFailed')
      });
    }
  };

  const handleSupportReply = async (ticketId: string) => {
    const body = (supportDrafts[ticketId] || '').trim();
    if (body.length < 2) return;
    try {
      await ApiService.replySupportTicket(ticketId, body);
      setSupportDrafts(current => ({ ...current, [ticketId]: '' }));
      setSupportInbox(await ApiService.getSupportInbox());
      setPlatformNotice({ tone: 'ok', text: t('superAdmin:support.replied') });
    } catch (error) {
      setPlatformNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('superAdmin:support.replyFailed')
      });
    }
  };

  const handleSupportStatus = async (ticketId: string, status: 'open' | 'replied' | 'closed') => {
    try {
      await ApiService.setSupportTicketStatus(ticketId, status);
      setSupportInbox(await ApiService.getSupportInbox());
    } catch (error) {
      setPlatformNotice({
        tone: 'err',
        text: error instanceof Error ? error.message : t('superAdmin:support.replyFailed')
      });
    }
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmNewPassword) {
      onShowToast(t('superAdmin:toast.passwordMismatch'), 'err');
      return;
    }
    setIsSavingPassword(true);
    try {
      await onChangePassword(currentPassword, newPassword, passwordPin, passwordMfa);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordPin('');
      setPasswordMfa('');
      onShowToast(t('superAdmin:toast.passwordUpdated'), 'ok');
    } catch (error) {
      onShowToast(error instanceof Error ? error.message : t('superAdmin:toast.passwordChangeFailed'), 'err');
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div className="w-full min-w-0 max-w-6xl mx-auto pb-24 space-y-6">
      {/* Header Banner */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-xl border border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-amber-400 text-xs font-bold uppercase tracking-wider mb-1">
              <Sparkles className="w-4 h-4" />
              <span>{t('superAdmin:portal.engine')}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              {t('superAdmin:portal.subtitle')}
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-xl">
              {t('superAdmin:portal.description')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            {onGoToLanding && (
              <button
                onClick={onGoToLanding}
                className="h-10 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                title={t('superAdmin:button.homeTitle')}
              >
                <span>{t('superAdmin:button.home')}</span>
              </button>
            )}

            <button
              disabled
              title={t('superAdmin:button.invitationsTitle')}
              className="h-10 px-4 rounded-xl bg-slate-700 text-slate-300 font-semibold text-xs flex items-center gap-1.5 cursor-not-allowed"
            >
              <Plus className="w-4 h-4" />
              <span>{t('superAdmin:button.invitationsNotConfigured')}</span>
            </button>
          </div>
        </div>

        {/* Financial KPI Strips */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mt-6 pt-6 border-t border-slate-800 text-slate-300">
          <div>
            <div className="text-[11px] text-slate-400 font-medium">{t('superAdmin:kpi.activeClients')}</div>
            <div className="text-2xl font-bold text-white font-mono mt-0.5">
              {activeTenants.length} <span className="text-xs text-slate-500 font-sans">/ {tenants.length}</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 font-medium">{t('superAdmin:kpi.mrr')}</div>
            <div className="text-2xl font-bold text-emerald-400 font-mono mt-0.5">
              ${totalMrr.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 font-medium">{t('superAdmin:kpi.expiringThisWeek')}</div>
            <div className={`text-2xl font-bold font-mono mt-0.5 ${expiringSoon.length > 0 ? 'text-amber-400' : 'text-slate-400'}`}>
              {expiringSoon.length}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400 font-medium">{t('superAdmin:kpi.cloudPlatform')}</div>
            <div className="text-2xl font-bold text-blue-400 font-mono mt-0.5 flex items-center gap-1.5 text-base sm:text-xl">
              <Globe className="w-4 h-4" />
              <span>{t('superAdmin:kpi.cloudflareEdge')}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Segmented Navigation */}
      <div className="flex w-full min-w-0 items-center justify-between border-b border-slate-200 pb-2 overflow-x-auto no-scrollbar">
        <div className="flex w-max items-center gap-2">
          <button
            onClick={() => setActiveTab('clients')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'clients'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.clients', { count: tenants.length })}
          </button>
          <button
            onClick={() => setActiveTab('plans')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'plans'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.plans', { count: plans.length })}
          </button>
          <button
            onClick={() => setActiveTab('billing')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'billing'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.billing')}
          </button>
          <button
            onClick={() => setActiveTab('support')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'support'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.support', { count: supportInbox.filter(ticket => ticket.status !== 'closed').length })}
          </button>
          <button
            onClick={() => setActiveTab('deploy')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'deploy'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.deploy')}
          </button>
          <button
            onClick={() => setActiveTab('content')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'content'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.content')}
          </button>
          <button
            onClick={() => setActiveTab('security')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'security'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.security')}
          </button>
          <button
            onClick={() => setActiveTab('audit')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              activeTab === 'audit'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            {t('superAdmin:tab.audit')}
          </button>
        </div>
      </div>

      {/* TAB 1: CLIENT TENANTS */}
      {activeTab === 'clients' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t('superAdmin:search.placeholder')}
                className="w-full bg-white border border-slate-200 rounded-xl ps-9 pe-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-800 shadow-xs"
              />
            </div>
            <div className="text-xs text-slate-500">
              {t('superAdmin:search.showing', { count: filteredTenants.length })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3.5">
            {filteredTenants.map(tenant => {
              const msLeft = new Date(tenant.paidUntil).getTime() - Date.now();
              const daysLeft = Math.ceil(msLeft / (1000 * 60 * 60 * 24));
              const isExpired = daysLeft <= 0;
              const isCopied = copiedLink === tenant.id;

              return (
                <div
                  key={tenant.id}
                  className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-xs transition-all ${
                    tenant.status === 'SUSPENDED'
                      ? 'border-red-200 bg-red-50/20'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    {/* Left: Cafe Info */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <h3 className="text-base font-bold text-slate-900 truncate">
                          {tenant.name}
                        </h3>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                            tenant.status === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {translateEnum(t, 'tenantStatus', tenant.status)}
                        </span>
                        <span className="text-xs font-semibold text-amber-600 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-md">
                          {tenant.plan}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1.5 font-sans">
                        <span>{t('superAdmin:client.email')} <strong className="text-slate-700">{tenant.adminEmail}</strong></span>
                        {tenant.adminPhone && <span>Â· {t('superAdmin:client.phone')} <strong className="text-slate-700">{tenant.adminPhone}</strong></span>}
                        {tenant.city && <span>Â· {t('superAdmin:client.location')} <strong className="text-slate-700">{tenant.city}</strong></span>}
                      </div>

                      {/* Access Credentials Strip */}
                      <div className="flex flex-wrap items-center gap-2 mt-3 pt-2 border-t border-slate-100 text-xs">
                        <span className="text-slate-400 font-medium">{t('superAdmin:client.workspaceId')}</span>
                        <span className="font-mono font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200">
                          {tenant.id}
                        </span>

                        <button
                          onClick={() => handleCopySpecialLink(tenant.id)}
                          className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 transition-colors ms-1"
                        >
                          {isCopied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-500" />}
                          <span>{isCopied ? t('superAdmin:client.linkCopied') : t('superAdmin:client.copyLink')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Right: Expiry & Management Actions */}
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                      <div className="text-start sm:text-end">
                        <div className="text-[11px] text-slate-400">{t('superAdmin:client.subscriptionExpiry')}</div>
                        <div className="text-sm font-bold font-mono text-slate-900 tabular-nums">
                          {tenant.paidUntil}
                        </div>
                        <div className={`text-[11px] font-semibold ${isExpired ? 'text-red-600' : daysLeft <= 7 ? 'text-amber-600' : 'text-emerald-600'}`}>
                          {isExpired ? t('superAdmin:client.expired') : t('superAdmin:client.daysRemaining', { days: daysLeft })}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={() => handleExtendExpiry(tenant.id, 30)}
                          className="h-9 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors"
                          title={t('superAdmin:client.add30Title')}
                        >
                          {t('superAdmin:client.add30Label')}
                        </button>

                        <button
                          onClick={() => handleExtendExpiry(tenant.id, 365)}
                          className="h-9 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors"
                          title={t('superAdmin:client.addYearTitle')}
                        >
                          {t('superAdmin:client.addYearLabel')}
                        </button>

                        <button
                          onClick={() => handleSetLifetime(tenant.id)}
                          className="h-9 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors border border-amber-200/60"
                          title={t('superAdmin:client.lifetimeTitle')}
                        >
                          {t('superAdmin:client.lifetimeLabel')}
                        </button>

                        <button
                          onClick={() => setEditingTenant(tenant)}
                          className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors"
                          title={t('superAdmin:client.editTitle')}
                        >
                          {t('common:edit')}
                        </button>

                        <button
                          onClick={() => handleToggleStatus(tenant.id)}
                          className={`h-9 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1 ${
                            tenant.status === 'ACTIVE'
                              ? 'bg-red-50 hover:bg-red-100 text-red-700'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                          }`}
                          title={tenant.status === 'ACTIVE' ? t('superAdmin:client.suspendTitle') : t('superAdmin:client.unsuspendTitle')}
                        >
                          {tenant.status === 'ACTIVE' ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          <span>{tenant.status === 'ACTIVE' ? t('superAdmin:client.suspend') : t('superAdmin:client.activate')}</span>
                        </button>

                        <button
                          onClick={() => handleDeleteTenant(tenant.id, tenant.name)}
                          className="h-9 w-9 rounded-xl bg-slate-100 hover:bg-red-50 text-slate-400 hover:text-red-600 flex items-center justify-center transition-colors"
                          title={t('superAdmin:client.deleteTitle')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => onSelectCafe(tenant)}
                          className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
                          title={t('superAdmin:client.openTerminalTitle')}
                        >
                          <span>{t('superAdmin:client.openTerminal')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'content' && (
        <section className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-5">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t('superAdmin:content.title')}</h3>
            <p className="text-xs text-slate-500 mt-1">{t('superAdmin:content.description')}</p>
          </div>
          {isLoadingContentDraft && (
            <p role="status" className="text-xs text-slate-500">{t('superAdmin:content.loadingDraft')}</p>
          )}
          {contentDraftError && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {contentDraftError}{' '}
              <button type="button" onClick={() => void loadContentDraft()} className="font-bold underline">
                {t('common:retry')}
              </button>
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.brandName')}
              <input value={contentDraft.brandName} maxLength={80} onChange={event => updateContentField('brandName', event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <div className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.brandLogo')}
              <div className="mt-1.5 flex items-center gap-3">
                <span className="w-12 h-12 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {contentDraft.logoUrl ? (
                    <img src={contentDraft.logoUrl} alt={t('superAdmin:content.logoAlt')} className="w-full h-full object-contain"
                      onError={event => { (event.target as HTMLImageElement).style.visibility = 'hidden'; }} />
                  ) : (
                    <span className="text-[10px] text-slate-400">{t('superAdmin:content.noLogo')}</span>
                  )}
                </span>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <input value={contentDraft.logoUrl} maxLength={300000} placeholder={t('superAdmin:content.logoPlaceholder')}
                    onChange={event => updateContentField('logoUrl', event.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
        <div className="flex flex-wrap items-center gap-2">
                    <label className="cursor-pointer h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" /> {t('superAdmin:content.uploadImage')}
                      <input type="file" accept="image/*" className="hidden"
                        onChange={event => handleLogoFile(event.target.files?.[0])} />
                    </label>
                    {contentDraft.logoUrl && (
                      <button type="button" onClick={() => updateContentField('logoUrl', '')}
                        className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-semibold">
                        {t('common:remove')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.brandTagline')}
              <input value={contentDraft.tagline} maxLength={160} onChange={event => updateContentField('tagline', event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.footerTagline')}
              <input value={contentDraft.footerTagline} maxLength={160} onChange={event => updateContentField('footerTagline', event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.heroSection')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.introLabel')}
                <input value={contentDraft.heroEyebrow} maxLength={180} onChange={event => updateContentField('heroEyebrow', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.mainHeadline')}
                <input value={contentDraft.headline} maxLength={180} onChange={event => updateContentField('headline', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
                {t('superAdmin:content.mainDescription')}
                <textarea value={contentDraft.description} maxLength={1000} rows={3} onChange={event => updateContentField('description', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.primaryCtaLabel')}
                <input value={contentDraft.primaryCta} maxLength={80} onChange={event => updateContentField('primaryCta', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.featureChips')}
                <textarea value={contentDraft.features.join('\n')} maxLength={2400} rows={3}
                  onChange={event => updateContentField('features', event.target.value.split('\n').slice(0, 20))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.navSection')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {editablePageLabelKeys.map(key => (
                <label key={key} className="block text-xs font-semibold text-slate-700">
                  {t(editablePageLabelI18n[key])}
                  {key === 'branchCalculatorDescription' ? (
                    <textarea value={contentDraft.pageLabels[key]} maxLength={240} rows={2}
                      onChange={event => updateContentField('pageLabels', {
                        ...contentDraft.pageLabels,
                        [key]: event.target.value
                      })}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
                  ) : (
                    <input value={contentDraft.pageLabels[key]} maxLength={key === 'popularPlanBadge' ? 120 : 180}
                      onChange={event => updateContentField('pageLabels', {
                        ...contentDraft.pageLabels,
                        [key]: event.target.value
                      })}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
                  )}
                </label>
              ))}
            </div>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.pricingSection')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionLabel')}
                <input value={contentDraft.pricingEyebrow} maxLength={120} onChange={event => updateContentField('pricingEyebrow', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionHeadline')}
                <input value={contentDraft.pricingHeadline} maxLength={180} onChange={event => updateContentField('pricingHeadline', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
                {t('superAdmin:content.sectionDescription')}
                <textarea value={contentDraft.pricingDescription} maxLength={1000} rows={3}
                  onChange={event => updateContentField('pricingDescription', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.multiBranchSection')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionLabel')}
                <input value={contentDraft.multiBranchEyebrow} maxLength={120}
                  onChange={event => updateContentField('multiBranchEyebrow', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionHeadline')}
                <input value={contentDraft.multiBranchHeadline} maxLength={180}
                  onChange={event => updateContentField('multiBranchHeadline', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
                {t('superAdmin:content.sectionDescription')}
                <textarea value={contentDraft.multiBranchDescription} maxLength={1000} rows={3}
                  onChange={event => updateContentField('multiBranchDescription', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
            </div>
          </div>
          <div className="border-t border-slate-100 pt-4 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.featuresSection')}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionLabel')}
                <input value={contentDraft.featuresEyebrow} maxLength={120}
                  onChange={event => updateContentField('featuresEyebrow', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700">
                {t('superAdmin:content.sectionHeadline')}
                <input value={contentDraft.featuresHeadline} maxLength={180}
                  onChange={event => updateContentField('featuresHeadline', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-slate-700 md:col-span-2">
                {t('superAdmin:content.sectionDescription')}
                <textarea value={contentDraft.featuresDescription} maxLength={1000} rows={3}
                  onChange={event => updateContentField('featuresDescription', event.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
              </label>
            </div>
            <div className="space-y-3">
              {contentDraft.featureCards.map((card, index) => (
                <div key={index} className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-slate-200 p-3">
                  <div className="md:col-span-2 flex justify-end">
                    <button type="button"
                      onClick={() => updateContentField('featureCards', contentDraft.featureCards.filter((_, itemIndex) => itemIndex !== index))}
                      className="text-xs text-red-600 hover:text-red-800 font-semibold flex items-center gap-1">
                      <Trash2 className="w-3 h-3" /> {t('superAdmin:content.removeFeature')}
                    </button>
                  </div>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.featureTitle')}
                    <input value={card.title} maxLength={120}
                      onChange={event => updateContentField('featureCards', contentDraft.featureCards.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, title: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.featureDescription')}
                    <textarea value={card.description} maxLength={500} rows={2}
                      onChange={event => updateContentField('featureCards', contentDraft.featureCards.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, description: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                </div>
              ))}
              <button type="button" disabled={contentDraft.featureCards.length >= 12}
                onClick={() => updateContentField('featureCards', [...contentDraft.featureCards, { title: '', description: '' }])}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40 flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> {t('superAdmin:content.addFeatureCard')}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
            <div className="md:col-span-2 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.metricsSection')}</h4>
              {contentDraft.marketingMetrics.map((metric, index) => (
                <div key={index} className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-slate-200 p-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.metricValue')}
                    <input value={metric.value} maxLength={40}
                      onChange={event => updateContentField('marketingMetrics', contentDraft.marketingMetrics.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, value: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.metricLabel')}
                    <input value={metric.label} maxLength={120}
                      onChange={event => updateContentField('marketingMetrics', contentDraft.marketingMetrics.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, label: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                  <div className="md:col-span-2 flex justify-end">
                    <button type="button"
                      onClick={() => updateContentField('marketingMetrics', contentDraft.marketingMetrics.filter((_, itemIndex) => itemIndex !== index))}
                      className="text-xs text-red-600 hover:text-red-800 font-semibold flex items-center gap-1">
                      <Trash2 className="w-3 h-3" /> {t('superAdmin:content.removeMetric')}
                    </button>
                  </div>
                </div>
              ))}
              <button type="button" disabled={contentDraft.marketingMetrics.length >= 6}
                onClick={() => updateContentField('marketingMetrics', [...contentDraft.marketingMetrics, { value: '', label: '' }])}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40 flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> {t('superAdmin:content.addMetric')}
              </button>
            </div>
            <div className="md:col-span-2 space-y-3 border-t border-slate-100 pt-4">
              <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.benefitsSection')}</h4>
              {contentDraft.multiBranchBenefits.map((benefit, index) => (
                <div key={index} className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-slate-200 p-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.benefitTitle')}
                    <input value={benefit.title} maxLength={120}
                      onChange={event => updateContentField('multiBranchBenefits', contentDraft.multiBranchBenefits.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, title: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('superAdmin:content.benefitDescription')}
                    <textarea value={benefit.description} maxLength={500} rows={2}
                      onChange={event => updateContentField('multiBranchBenefits', contentDraft.multiBranchBenefits.map((item, itemIndex) =>
                        itemIndex === index ? { ...item, description: event.target.value } : item))}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
                  </label>
                  <div className="md:col-span-2 flex justify-end">
                    <button type="button"
                      onClick={() => updateContentField('multiBranchBenefits', contentDraft.multiBranchBenefits.filter((_, itemIndex) => itemIndex !== index))}
                      className="text-xs text-red-600 hover:text-red-800 font-semibold flex items-center gap-1">
                      <Trash2 className="w-3 h-3" /> {t('superAdmin:content.removeBenefit')}
                    </button>
                  </div>
                </div>
              ))}
              <button type="button" disabled={contentDraft.multiBranchBenefits.length >= 8}
                onClick={() => updateContentField('multiBranchBenefits', [...contentDraft.multiBranchBenefits, { title: '', description: '' }])}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40 flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> {t('superAdmin:content.addBenefit')}
              </button>
            </div>
            <div className="md:col-span-2 space-y-3 border-t border-slate-100 pt-4">
              <h4 className="text-sm font-bold text-slate-900">{t('superAdmin:content.previewSection')}</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {branchPreviewLabelKeys.map(key => (
                  <label key={key} className="block text-xs font-semibold text-slate-700">
                    {t(branchPreviewLabelI18n[key])}
                    <input value={contentDraft.branchPreview[key]} maxLength={180}
                      onChange={event => updateContentField('branchPreview', {
                        ...contentDraft.branchPreview,
                        [key]: event.target.value
                      })}
                      className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.footerBrandTagline')}
              <input value={contentDraft.footerTagline} maxLength={160} onChange={event => updateContentField('footerTagline', event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:content.footerTrustLabel')}
              <input value={contentDraft.trustBadge} maxLength={80} onChange={event => updateContentField('trustBadge', event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button disabled={isSavingContent || isLoadingContentDraft || Boolean(contentDraftError)} onClick={() => handleSaveContent(false)}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700 disabled:opacity-50">
              {t('superAdmin:content.saveDraft')}
            </button>
            <button disabled={isSavingContent || isLoadingContentDraft || Boolean(contentDraftError)} onClick={() => handleSaveContent(true)}
              className="rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">
              {t('superAdmin:content.publishChanges')}
            </button>
          </div>
        </section>
      )}

      {activeTab === 'security' && (
        <section className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-5 max-w-2xl">
          <div>
            <h3 className="text-base font-bold text-slate-900">{t('superAdmin:security.title')}</h3>
            <p className="text-xs text-slate-500 mt-1">{t('superAdmin:security.description')}</p>
          </div>
          <form onSubmit={handleChangePassword} className="space-y-4">
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:security.currentPassword')}
              <input required minLength={14} maxLength={256} type="password" autoComplete="current-password"
                value={currentPassword} onChange={event => setCurrentPassword(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:security.newPassword')}
              <input required minLength={14} maxLength={256} type="password" autoComplete="new-password"
                value={newPassword} onChange={event => setNewPassword(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:security.confirmPassword')}
              <input required minLength={14} maxLength={256} type="password" autoComplete="new-password"
                value={confirmNewPassword} onChange={event => setConfirmNewPassword(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:security.pin')}
              <input required inputMode="numeric" pattern="[0-9]{6,8}" minLength={6} maxLength={8}
                value={passwordPin} onChange={event => setPasswordPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-mono tracking-[0.3em]" />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              {t('superAdmin:security.totp')}
              <input required inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} autoComplete="one-time-code"
                value={passwordMfa} onChange={event => setPasswordMfa(event.target.value.replace(/\D/g, '').slice(0, 6))}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-mono tracking-[0.3em]" />
            </label>
            <button disabled={isSavingPassword}
              className="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">
              {isSavingPassword ? t('superAdmin:security.updating') : t('superAdmin:security.update')}
            </button>
          </form>
        </section>
      )}

      {/* TAB 2: SUBSCRIPTION PLANS */}
      {activeTab === 'plans' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {t('superAdmin:plans.title')}
            </h3>
            <button
              onClick={() => setIsAddingPlan(true)}
              className="h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('superAdmin:plans.create')}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.map(p => (
              <div
                key={p.id}
                className={`bg-white rounded-2xl border p-5 shadow-xs flex flex-col justify-between ${
                  p.popular ? 'border-amber-400 ring-1 ring-amber-400/50' : 'border-slate-200'
                }`}
              >
                <div>
                  {p.popular && (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md inline-block mb-2">
                      {t('superAdmin:plans.mostPopular')}
                    </span>
                  )}
                  <h4 className="text-base font-bold text-slate-900">{p.name}</h4>
                  <p className="text-xs text-slate-500 mt-1">{p.description}</p>

                  <div className="mt-4 mb-4">
                    <span className="text-3xl font-bold font-mono text-slate-900">${p.price}</span>
                    <span className="text-xs text-slate-400 font-sans"> / {t(billingPeriodI18n[p.billingPeriod])}</span>
                  </div>

                  <div className="space-y-2 text-xs border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between text-slate-600">
                      <span>{t('superAdmin:plans.maxTerminals')}</span>
                      <strong className="text-slate-800 font-mono">{p.maxTerminals}</strong>
                    </div>
                    <div className="flex items-center justify-between text-slate-600">
                      <span>{t('superAdmin:plans.catalogItems')}</span>
                      <strong className="text-slate-800 font-mono">{p.maxItems}</strong>
                    </div>

                    <div className="pt-2 text-slate-600">
                      <span className="text-[11px] font-semibold text-slate-400 block mb-1">{t('superAdmin:plans.includedModules')}</span>
                      <ul className="space-y-1 text-[11px] text-slate-700">
                        {p.features.map(f => (
                          <li key={f} className="flex items-center gap-1.5">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] text-slate-400 font-medium">{t('superAdmin:plans.readyToSell')}</span>
                    <button onClick={() => setEditingPlan({ ...p })}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1">
                      <Pencil className="w-3 h-3" /> {t('common:edit')}
                    </button>
                  </div>
                  {p.id.startsWith('plan-') && !['plan-starter', 'plan-pro', 'plan-enterprise'].includes(p.id) && (
                    <button
                      onClick={() => {
                        if (window.confirm(t('superAdmin:plans.deleteConfirm', { name: p.name }))) {
                          const updated = plans.filter(pl => pl.id !== p.id);
                          void onSavePlans(updated).then(() => {
                            onShowToast(t('superAdmin:plans.deleted', { name: p.name }), 'ok');
                          }).catch(error => {
                            onShowToast(error instanceof Error ? error.message : t('superAdmin:plans.deleteFailed'), 'err');
                          });
                        }
                      }}
                      className="text-[11px] text-red-500 hover:text-red-700 font-semibold"
                    >
                      {t('common:delete')}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: BILLING & ACTIVATION CODES */}
      {activeTab === 'billing' && (
        <div className="space-y-4">
          {platformNotice && (
            <p className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
              platformNotice.tone === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}>
              {platformNotice.text}
            </p>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" /> {t('superAdmin:billing.issueTitle')}
              </h3>
              <form onSubmit={handleGenerateCode} className="space-y-3 text-xs">
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:billing.tenant')}
                  <select
                    required
                    value={codeTenantId}
                    onChange={event => setCodeTenantId(event.target.value)}
                    className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
                  >
                    {tenants.map(tenant => (
                      <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block font-semibold text-slate-700">
                    {t('superAdmin:billing.plan')}
                    <select
                      required
                      value={codePlanId}
                      onChange={event => setCodePlanId(event.target.value)}
                      className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
                    >
                      {plans.map(plan => (
                        <option key={plan.id} value={plan.id}>{plan.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block font-semibold text-slate-700">
                    {t('superAdmin:billing.term')}
                    <select
                      value={codeTerm}
                      onChange={event => setCodeTerm(Number(event.target.value))}
                      className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
                    >
                      <option value={3}>{t('superAdmin:billing.months', { count: 3 })}</option>
                      <option value={6}>{t('superAdmin:billing.months', { count: 6 })}</option>
                      <option value={12}>{t('superAdmin:billing.months', { count: 12 })}</option>
                      <option value={24}>{t('superAdmin:billing.months', { count: 24 })}</option>
                      <option value={1200}>{t('superAdmin:billing.lifetime')}</option>
                    </select>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-3 items-end">
                  <label className="block font-semibold text-slate-700">
                    {t('superAdmin:billing.expiryDays')}
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={codeExpiryDays}
                      onChange={event => setCodeExpiryDays(Number(event.target.value))}
                      className="mt-1 w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-800"
                    />
                  </label>
                  <label className="flex items-center gap-2 h-10 font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={codeSendEmail}
                      onChange={event => setCodeSendEmail(event.target.checked)}
                      className="w-4 h-4 rounded border-slate-300"
                    />
                    {t('superAdmin:billing.emailOwner')}
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={codeBusy || !codeTenantId || !codePlanId}
                  className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4 text-amber-400" />
                  {codeBusy ? t('common:loading') : t('superAdmin:billing.generate')}
                </button>
              </form>
              {generatedCode && (
                <div className="rounded-xl bg-slate-900 p-3 space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                    {t('superAdmin:billing.generatedOnce')}
                  </p>
                  <code className="block text-[11px] text-slate-100 break-all font-mono leading-relaxed">{generatedCode}</code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedCode);
                      onShowToast(t('superAdmin:billing.copied'), 'ok');
                    }}
                    className="h-8 px-3 rounded-lg bg-amber-500 text-slate-900 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> {t('common:copy')}
                  </button>
                </div>
              )}
            </section>

            <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-slate-500" /> {t('superAdmin:billing.renewalsTitle')}
              </h3>
              {renewalRequests.length === 0 ? (
                <p className="text-xs text-slate-500">{t('superAdmin:billing.noRenewals')}</p>
              ) : (
                <ul className="space-y-2 max-h-96 overflow-y-auto">
                  {renewalRequests.map(request => (
                    <li key={request.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{request.tenantName}</p>
                          <p className="text-slate-500">
                            {request.planName} · {t('superAdmin:billing.months', { count: request.termMonths })}
                          </p>
                        </div>
                        <span className={`shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                          request.status === 'pending'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : request.status === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                          {t(`superAdmin:billing.renewalStatus.${request.status}`)}
                        </span>
                      </div>
                      {request.note && <p className="text-slate-600 whitespace-pre-wrap">{request.note}</p>}
                      <p className="text-[10px] text-slate-400">{formatDateTime(request.createdAt)}</p>
                      {request.status === 'pending' && (
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleResolveRenewal(request.id, 'approved')}
                            className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                          >
                            {t('superAdmin:billing.approve')}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleResolveRenewal(request.id, 'rejected')}
                            className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                          >
                            {t('superAdmin:billing.reject')}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ReceiptText className="w-4 h-4 text-slate-500" /> {t('superAdmin:billing.codesTitle')}
            </h3>
            {licenseCodes.length === 0 ? (
              <p className="text-xs text-slate-500">{t('superAdmin:billing.noCodes')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-start text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
                      <th className="py-2 pe-2 text-start">{t('superAdmin:billing.tenant')}</th>
                      <th className="py-2 pe-2 text-start">{t('superAdmin:billing.plan')}</th>
                      <th className="py-2 pe-2 text-start">{t('superAdmin:billing.codeHint')}</th>
                      <th className="py-2 pe-2 text-start">{t('superAdmin:billing.issued')}</th>
                      <th className="py-2 pe-2 text-start">{t('superAdmin:billing.state')}</th>
                      <th className="py-2 text-end">{t('superAdmin:billing.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {licenseCodes.map(code => {
                      const state = code.usedAt
                        ? t('superAdmin:billing.stateUsed')
                        : code.revokedAt
                          ? t('superAdmin:billing.stateRevoked')
                          : new Date(code.expiresAt).getTime() < Date.now()
                            ? t('superAdmin:billing.stateExpired')
                            : t('superAdmin:billing.stateActive');
                      return (
                        <tr key={code.id} className="border-b border-slate-50">
                          <td className="py-2 pe-2 font-semibold text-slate-800">{code.tenantName}</td>
                          <td className="py-2 pe-2 text-slate-600">
                            {code.planName} · {code.termMonths >= 1200 ? t('superAdmin:billing.lifetime') : t('superAdmin:billing.months', { count: code.termMonths })}
                          </td>
                          <td className="py-2 pe-2 font-mono text-slate-500">{code.codeHint}…</td>
                          <td className="py-2 pe-2 text-slate-500">{formatDateTime(code.issuedAt)}</td>
                          <td className="py-2 pe-2 text-slate-600">{state}</td>
                          <td className="py-2 text-end">
                            {!code.usedAt && !code.revokedAt && (
                              <button
                                type="button"
                                onClick={() => void handleRevokeCode(code.id)}
                                className="text-[11px] font-semibold text-red-600 hover:text-red-800"
                              >
                                {t('superAdmin:billing.revoke')}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: SUPPORT INBOX */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          {platformNotice && (
            <p className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
              platformNotice.tone === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}>
              {platformNotice.text}
            </p>
          )}
          {supportInbox.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              {t('superAdmin:support.empty')}
            </div>
          ) : (
            <ul className="space-y-3">
              {supportInbox.map(ticket => (
                <li key={ticket.id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-bold text-slate-900">{ticket.subject}</h4>
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                          ticket.status === 'closed'
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : ticket.status === 'replied'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}>
                          {t(`app:support.status.${ticket.status}`)}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{ticket.ticketNumber}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {ticket.name} · {ticket.email} · {ticket.tenantName || t('superAdmin:support.noTenant')}
                        {' · '}{t(`app:support.category.${ticket.category}`)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {ticket.status !== 'closed' ? (
                        <button
                          type="button"
                          onClick={() => void handleSupportStatus(ticket.id, 'closed')}
                          className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                        >
                          {t('superAdmin:support.close')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSupportStatus(ticket.id, 'open')}
                          className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold"
                        >
                          {t('superAdmin:support.reopen')}
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap rounded-xl bg-slate-50 p-3">{ticket.message}</p>
                  {ticket.replies.length > 0 && (
                    <div className="space-y-2">
                      {ticket.replies.map(reply => (
                        <div
                          key={reply.id}
                          className={`rounded-xl p-3 text-xs whitespace-pre-wrap border ${
                            reply.authorRole === 'platform'
                              ? 'bg-emerald-50 border-emerald-100 text-emerald-900'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                            {reply.authorRole === 'platform' ? t('superAdmin:support.team') : t('superAdmin:support.customer')}
                            {' · '}{formatDateTime(reply.createdAt)}
                          </p>
                          {reply.body}
                        </div>
                      ))}
                    </div>
                  )}
                  {ticket.status !== 'closed' && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <textarea
                        value={supportDrafts[ticket.id] || ''}
                        onChange={event => setSupportDrafts(current => ({ ...current, [ticket.id]: event.target.value }))}
                        rows={2}
                        maxLength={4000}
                        placeholder={t('superAdmin:support.replyPlaceholder')}
                        className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSupportReply(ticket.id)}
                        disabled={(supportDrafts[ticket.id] || '').trim().length < 2}
                        className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" /> {t('superAdmin:support.reply')}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* TAB: ADMIN AUDIT LOG */}
      {activeTab === 'audit' && <AuditLogPanel />}

      {/* TAB 3: CLOUDFLARE DEPLOYMENT GUIDE */}
      {activeTab === 'deploy' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
            <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Globe className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {t('superAdmin:deploy.title')}
              </h3>
              <p className="text-xs text-slate-500">
                {t('superAdmin:deploy.subtitle')}
              </p>
            </div>
          </div>

          <div className="space-y-4 text-xs text-slate-700 leading-relaxed">
            <div className="p-4 bg-red-50 rounded-2xl border border-red-200 space-y-2 text-red-900">
              <h4 className="font-bold text-red-950 text-sm">{t('superAdmin:deploy.blockersTitle')}</h4>
              <ul className="list-disc ps-5 space-y-1">
                <li>{t('superAdmin:deploy.blocker1')}</li>
                <li>{t('superAdmin:deploy.blocker2')}</li>
                <li>{t('superAdmin:deploy.blocker3')}</li>
              </ul>
            </div>
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
              <h4 className="font-bold text-slate-900 text-sm">{t('superAdmin:deploy.requiredTitle')}</h4>
              <ol className="list-decimal ps-5 space-y-1 text-slate-600">
                <li>{t('superAdmin:deploy.step1')}</li>
                <li>{t('superAdmin:deploy.step2')}</li>
                <li>{t('superAdmin:deploy.step3')}</li>
                <li>{t('superAdmin:deploy.step4Before')} <code>/api/health</code> {t('superAdmin:deploy.step4After')}</li>
              </ol>
              <p className="pt-2">
                {t('superAdmin:deploy.buildIntro')}<code>{t('superAdmin:deploy.buildCommand')}</code>{t('superAdmin:deploy.buildMiddle')}<code>{t('superAdmin:deploy.buildOutputDir')}</code>{t('superAdmin:deploy.buildOutro')}
              </p>
              <p>
                {t('superAdmin:deploy.pagesIntro')}<a href="https://dash.cloudflare.com" target="_blank" rel="noreferrer" className="text-amber-700 font-semibold underline">{t('superAdmin:deploy.dashboardLink')}</a>{t('superAdmin:deploy.pagesOutro')}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD CLIENT */}
      {isAddingClient && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <h3 className="text-base font-bold text-slate-900 mb-1">{t('superAdmin:clientModal.title')}</h3>
            <p className="text-xs text-slate-500 mb-4">
              {t('superAdmin:clientModal.description')}
            </p>

            <form onSubmit={handleCreateClient} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.businessName')}</label>
                <input
                  type="text"
                  value={newClientName}
                  onChange={e => setNewClientName(e.target.value)}
                  placeholder={t('superAdmin:clientModal.businessNamePlaceholder')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.email')}</label>
                  <input
                    type="email"
                    value={newClientEmail}
                    onChange={e => setNewClientEmail(e.target.value)}
                    placeholder={t('superAdmin:clientModal.emailPlaceholder')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.phone')}</label>
                  <input
                    type="text"
                    value={newClientPhone}
                    onChange={e => setNewClientPhone(e.target.value)}
                    placeholder={t('superAdmin:clientModal.phonePlaceholder')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.city')}</label>
                  <input
                    type="text"
                    value={newClientCity}
                    onChange={e => setNewClientCity(e.target.value)}
                    placeholder={t('superAdmin:clientModal.cityPlaceholder')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.assignedPlan')}</label>
                  <select
                    value={newClientPlanId}
                    onChange={e => setNewClientPlanId(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  >
                    {plans.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} (${p.price}/{t(billingPeriodI18n[p.billingPeriod])})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.duration')}</label>
                  <select
                    value={newClientDays}
                    onChange={e => setNewClientDays(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  >
                    <option value="14">{t('superAdmin:clientModal.durationTrial')}</option>
                    <option value="30">{t('superAdmin:clientModal.durationMonthly')}</option>
                    <option value="90">{t('superAdmin:clientModal.durationQuarterly')}</option>
                    <option value="365">{t('superAdmin:clientModal.durationAnnual')}</option>
                    <option value="3650">{t('superAdmin:clientModal.durationLifetime')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:clientModal.currency')}</label>
                  <select
                    value={newClientCurrency}
                    onChange={e => setNewClientCurrency(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800 font-mono"
                  >
                    <option value="$">{t('superAdmin:currency.usd')}</option>
                    <option value="â‚¬">{t('superAdmin:currency.eur')}</option>
                    <option value="Â£">{t('superAdmin:currency.gbp')}</option>
                    <option value="AED">{t('superAdmin:currency.aed')}</option>
                    <option value="SAR">{t('superAdmin:currency.sar')}</option>
                    <option value="EGP">{t('superAdmin:currency.egp')}</option>
                    <option value="LBP">{t('superAdmin:currency.lbp')}</option>
                  </select>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddingClient(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  {t('common:cancel')}
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 shadow-xs"
                >
                  <CheckCircle2 className="w-4 h-4 text-amber-400" />
                  <span>{t('superAdmin:clientModal.generate')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingPlan && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200">
            <h3 className="text-base font-bold text-slate-900 mb-1">{t('superAdmin:planModal.editTitle')}</h3>
            <p className="text-xs text-slate-500 mb-4">{t('superAdmin:planModal.editDescription')}</p>
            <form onSubmit={handleUpdatePlan} className="space-y-3 text-xs">
              <label className="block font-semibold text-slate-700">
                {t('superAdmin:planModal.name')}
                <input required maxLength={100} value={editingPlan.name}
                  onChange={event => setEditingPlan({ ...editingPlan, name: event.target.value })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.price')}
                  <input required type="number" min="0" step="0.01" value={editingPlan.price}
                    onChange={event => setEditingPlan({ ...editingPlan, price: Number(event.target.value) })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
                </label>
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.billingPeriod')}
                  <select value={editingPlan.billingPeriod}
                    onChange={event => setEditingPlan({ ...editingPlan, billingPeriod: event.target.value as SubscriptionPlan['billingPeriod'] })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800">
                    <option value="monthly">{t('superAdmin:plans.billingPeriod.monthly')}</option>
                    <option value="quarterly">{t('superAdmin:plans.billingPeriod.quarterly')}</option>
                    <option value="annual">{t('superAdmin:plans.billingPeriod.annual')}</option>
                    <option value="lifetime">{t('superAdmin:plans.billingPeriod.lifetime')}</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.terminals')}
                  <input required type="number" min="1" value={editingPlan.maxTerminals}
                    onChange={event => setEditingPlan({ ...editingPlan, maxTerminals: Number(event.target.value) })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
                </label>
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.inventoryItems')}
                  <input required type="number" min="1" value={editingPlan.maxItems}
                    onChange={event => setEditingPlan({ ...editingPlan, maxItems: Number(event.target.value) })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
                </label>
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.branches')}
                  <input required type="number" min="1" value={editingPlan.maxBranches}
                    onChange={event => setEditingPlan({ ...editingPlan, maxBranches: Number(event.target.value) })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
                </label>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                <p className="font-semibold text-slate-700">{t('superAdmin:planModal.termDiscounts')}</p>
                <p className="text-[11px] text-slate-500">{t('superAdmin:planModal.termDiscountsHint')}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[3, 6, 12, 24].map(months => (
                    <label key={months} className="block text-[11px] font-semibold text-slate-600">
                      {t('superAdmin:billing.months', { count: months })}
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={editingPlan.termDiscounts?.[String(months)] ?? ''}
                        placeholder="0"
                        onChange={event => {
                          const next = { ...(editingPlan.termDiscounts || {}) };
                          const value = Number(event.target.value);
                          if (!event.target.value || !Number.isFinite(value) || value <= 0) {
                            delete next[String(months)];
                          } else {
                            next[String(months)] = Math.min(100, value);
                          }
                          setEditingPlan({ ...editingPlan, termDiscounts: next });
                        }}
                        className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800"
                      />
                    </label>
                  ))}
                </div>
              </div>
              <label className="block font-semibold text-slate-700">
                {t('superAdmin:planModal.description')}
                <textarea rows={2} maxLength={1000} value={editingPlan.description}
                  onChange={event => setEditingPlan({ ...editingPlan, description: event.target.value })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
              </label>
              <div className="rounded-xl border border-slate-200 p-3">
                <EntitlementsEditor
                  value={editingPlan.entitlements}
                  onChange={next => setEditingPlan({ ...editingPlan, entitlements: next })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-semibold text-slate-700">
                  {t('superAdmin:planModal.badge')}
                  <input maxLength={120} value={editingPlan.badge ?? ''}
                    placeholder={t('superAdmin:planModal.badgePlaceholder')}
                    onChange={event => setEditingPlan({ ...editingPlan, badge: event.target.value })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
                </label>
                <label className="flex items-center gap-2 self-end h-9 font-semibold text-slate-700">
                  <input type="checkbox" checked={Boolean(editingPlan.popular)}
                    onChange={event => setEditingPlan({ ...editingPlan, popular: event.target.checked })}
                    className="w-4 h-4 rounded border-slate-300" />
                  {t('superAdmin:planModal.markPopular')}
                </label>
              </div>
              <label className="block font-semibold text-slate-700">
                {t('superAdmin:planModal.idealFor')}
                <input maxLength={120} value={editingPlan.idealFor ?? ''}
                  placeholder={t('superAdmin:planModal.idealForPlaceholder')}
                  onChange={event => setEditingPlan({ ...editingPlan, idealFor: event.target.value })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
              </label>
              <label className="block font-semibold text-slate-700">
                {t('superAdmin:planModal.includedFeatures')}
                <textarea rows={4} maxLength={3600} value={editingPlan.features.join('\n')}
                  onChange={event => setEditingPlan({ ...editingPlan, features: event.target.value.split('\n').slice(0, 30) })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800" />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingPlan(null)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium">{t('common:cancel')}</button>
                <button type="submit"
                  className="h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold">{t('superAdmin:planModal.save')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD PLAN */}
      {isAddingPlan && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <h3 className="text-base font-bold text-slate-900 mb-1">{t('superAdmin:planModal.createTitle')}</h3>
            <p className="text-xs text-slate-500 mb-4">
              {t('superAdmin:planModal.createDescription')}
            </p>

            <form onSubmit={handleCreatePlan} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.nameRequired')}</label>
                <input
                  type="text"
                  value={planName}
                  onChange={e => setPlanName(e.target.value)}
                  placeholder={t('superAdmin:planModal.namePlaceholder')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.priceRequired')}</label>
                  <input
                    type="number"
                    value={planPrice}
                    onChange={e => setPlanPrice(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-mono focus:outline-none focus:border-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.billingPeriodLabel')}</label>
                  <select
                    value={planPeriod}
                    onChange={e => setPlanPeriod(e.target.value as any)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  >
                    <option value="monthly">{t('superAdmin:plans.billingPeriod.monthly')}</option>
                    <option value="quarterly">{t('superAdmin:plans.billingPeriod.quarterly')}</option>
                    <option value="annual">{t('superAdmin:plans.billingPeriod.annual')}</option>
                    <option value="lifetime">{t('superAdmin:plans.billingPeriod.lifetime')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.maxDevices')}</label>
                  <input
                    type="number"
                    value={planTerminals}
                    onChange={e => setPlanTerminals(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-mono focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.maxCatalogItems')}</label>
                  <input
                    type="number"
                    value={planMaxItems}
                    onChange={e => setPlanMaxItems(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-mono focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:planModal.planDescription')}</label>
                <input
                  type="text"
                  value={planDesc}
                  onChange={e => setPlanDesc(e.target.value)}
                  placeholder={t('superAdmin:planModal.planDescriptionPlaceholder')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
              </div>

              <div className="rounded-xl border border-slate-200 p-3">
                <EntitlementsEditor value={newPlanEntitlements} onChange={setNewPlanEntitlements} />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddingPlan(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  {t('common:cancel')}
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold shadow-xs"
                >
                  {t('superAdmin:planModal.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT CLIENT */}
      {editingTenant && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150">
            <h3 className="text-base font-bold text-slate-900 mb-1">{t('superAdmin:editClient.title')}</h3>
            <p className="text-xs text-slate-500 mb-4">
              {t('superAdmin:editClient.description', { name: editingTenant.name })}
            </p>

            <form onSubmit={handleSaveEditTenant} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.businessName')}</label>
                <input
                  type="text"
                  value={editingTenant.name}
                  onChange={e => setEditingTenant({ ...editingTenant, name: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.email')}</label>
                  <input
                    type="email"
                    value={editingTenant.adminEmail}
                    onChange={e => setEditingTenant({ ...editingTenant, adminEmail: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.phone')}</label>
                  <input
                    type="text"
                    value={editingTenant.adminPhone || ''}
                    onChange={e => setEditingTenant({ ...editingTenant, adminPhone: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.city')}</label>
                  <input
                    type="text"
                    value={editingTenant.city || ''}
                    onChange={e => setEditingTenant({ ...editingTenant, city: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.assignedPlan')}</label>
                  <select
                    value={editingTenant.planId}
                    onChange={e => setEditingTenant({ ...editingTenant, planId: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                  >
                    {plans.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} (${p.price}/{t(billingPeriodI18n[p.billingPeriod])})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.paidUntil')}</label>
                  <input
                    type="date"
                    value={editingTenant.paidUntil}
                    onChange={e => setEditingTenant({ ...editingTenant, paidUntil: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800 font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{t('superAdmin:editClient.currencyCode')}</label>
                  <input
                    type="text"
                    value={editingTenant.currency}
                    onChange={e => setEditingTenant({ ...editingTenant, currency: e.target.value.toUpperCase().slice(0, 3) })}
                    maxLength={3}
                    pattern="[A-Z]{3}"
                    placeholder={t('superAdmin:editClient.currencyPlaceholder')}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800 font-mono"
                    required
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" /> {t('superAdmin:editClient.welcomeScreen')}
                </div>
                <input
                  type="text"
                  value={editingTenant.welcome?.title || ''}
                  onChange={e => setEditingTenant({ ...editingTenant, welcome: { ...(editingTenant.welcome || {}), title: e.target.value } })}
                  placeholder={t('superAdmin:editClient.welcomeTitlePlaceholder')}
                  maxLength={160}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
                <textarea
                  rows={2}
                  value={editingTenant.welcome?.body || ''}
                  onChange={e => setEditingTenant({ ...editingTenant, welcome: { ...(editingTenant.welcome || {}), body: e.target.value } })}
                  placeholder={t('superAdmin:editClient.welcomeBodyPlaceholder')}
                  maxLength={2000}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
                <textarea
                  rows={2}
                  value={(editingTenant.welcome?.highlights || []).join('\n')}
                  onChange={e => setEditingTenant({ ...editingTenant, welcome: { ...(editingTenant.welcome || {}), highlights: e.target.value.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 8) } })}
                  placeholder={t('superAdmin:editClient.highlightsPlaceholder')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 focus:outline-none focus:border-slate-800"
                />
                <div className="flex items-center gap-3">
                  {editingTenant.welcome?.imageUrl && (
                    <img src={editingTenant.welcome.imageUrl} alt={t('superAdmin:editClient.welcomeAlt')} className="h-12 w-20 object-cover rounded-lg border border-slate-200" />
                  )}
                  <label className="cursor-pointer h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" /> {t('superAdmin:editClient.uploadWelcome')}
                    <input type="file" accept="image/*" className="hidden"
                      onChange={e => handleWelcomeImage(e.target.files?.[0])} />
                  </label>
                  {editingTenant.welcome?.imageUrl && (
                    <button type="button"
                      onClick={() => setEditingTenant({ ...editingTenant, welcome: { ...(editingTenant.welcome || {}), imageUrl: '' } })}
                      className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-semibold">
                      {t('common:remove')}
                    </button>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTenant(null)}
                  className="h-10 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                >
                  {t('common:cancel')}
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                >
                  {t('common:saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};




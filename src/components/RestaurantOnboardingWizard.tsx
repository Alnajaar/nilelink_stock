import React, { useState } from 'react';
import {
  Store,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Coffee,
  Building2,
  Check,
  ShieldCheck,
  Users,
  Layers,
  Key,
  Utensils,
  MapPin,
  Flame,
  Snowflake,
  Package,
  Calendar,
  X,
  Smartphone,
  ScanLine,
  Mail
} from 'lucide-react';
import { CafeTenant, SubscriptionPlan, Employee, StockItem } from '../types/stock';
import { ApiService } from '../services/apiService';
import { StorageService } from '../services/storageService';
import { TurnstileChallenge } from './TurnstileChallenge';
import { useI18n } from '../i18n/I18nProvider';
import {
  BUSINESS_TYPE_REGISTRY,
  DEFAULT_BUSINESS_TYPE,
  getBusinessTypeCopyKey,
  type BusinessType
} from '../businessTypes';
import { createSupermarketDemoProducts } from '../data/supermarketSeed';

interface RestaurantOnboardingWizardProps {
  isOpen: boolean;
  onClose: () => void;
  plans: SubscriptionPlan[];
  onComplete: (tenant: CafeTenant, ownerUser: Employee) => void;
  defaultPlanId?: string;
  initialGoogleData?: { email: string; name: string; googleCredential: string } | null;
}

const BUSINESS_PLAN_NAME_KEYS: Record<string, string> = {
  'plan-starter': 'starter',
  'plan-pro': 'growth',
  'plan-enterprise': 'enterprise',
  'plan-lifetime': 'lifetime'
};

const BUSINESS_PLAN_FEATURE_KEYS: Record<string, string> = {
  'Ultra-Fast Barista PIN Quick-Take (<2 sec)': 'wizard.planFeatures.staffPin'
};

export const RestaurantOnboardingWizard: React.FC<RestaurantOnboardingWizardProps> = ({
  isOpen,
  onClose,
  plans,
  onComplete,
  defaultPlanId = 'plan-pro',
  initialGoogleData
}) => {
  const { t } = useI18n();
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1: Profile & Identity
  const [businessName, setBusinessName] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>(DEFAULT_BUSINESS_TYPE);
  const [ownerName, setOwnerName] = useState(initialGoogleData?.name || '');
  const [adminEmail, setAdminEmail] = useState(initialGoogleData?.email || '');
  const [password, setPassword] = useState('');
  const [adminPhone, setAdminPhone] = useState('');

  React.useEffect(() => {
    if (initialGoogleData) {
      if (initialGoogleData.name) setOwnerName(initialGoogleData.name);
      if (initialGoogleData.email) setAdminEmail(initialGoogleData.email);
    }
  }, [initialGoogleData]);
  const [city, setCity] = useState('');
  const [currency, setCurrency] = useState('$');

  // Step 2: Subscription Plan
  const [billingPeriod, setBillingPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [selectedPlanId, setSelectedPlanId] = useState<string>(defaultPlanId);

  // Step 3: First Branch & Zones
  const [branchName, setBranchName] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [zones, setZones] = useState<string[]>([...BUSINESS_TYPE_REGISTRY.coffee_shop.onboardingZones]);
  const [ownerPin, setOwnerPin] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [seedStarterStock, setSeedStarterStock] = useState(true);

  const businessTypeIcons: Record<BusinessType, typeof Coffee> = {
    coffee_shop: Coffee,
    restaurant: Utensils,
    supermarket: Store
  };
  const zoneIcons: Record<string, typeof Coffee> = {
    bar: Coffee,
    kitchen: Utensils,
    cold: Snowflake,
    dry: Package,
    dairy: Snowflake,
    bakery: Package,
    beverages: Store,
    produce: Package,
    meat: Package,
    frozen: Snowflake,
    snacks: Package,
    cleaning: Sparkles,
    personalCare: Users,
    household: Package
  };

  const selectBusinessType = (nextType: BusinessType) => {
    setBusinessType(nextType);
    setZones([...BUSINESS_TYPE_REGISTRY[nextType].onboardingZones]);
    setSeedStarterStock(nextType !== 'supermarket');
  };

  const planName = (plan: SubscriptionPlan): string => {
    const nameKey = BUSINESS_PLAN_NAME_KEYS[plan.id];
    return nameKey ? t(getBusinessTypeCopyKey(businessType, `wizard.plans.name.${nameKey}`)) : plan.name;
  };

  const planFeature = (feature: string): string => {
    const featureKey = BUSINESS_PLAN_FEATURE_KEYS[feature];
    return featureKey ? t(getBusinessTypeCopyKey(businessType, featureKey)) : feature;
  };

  // Step 4: Submission
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verificationSent, setVerificationSent] = useState(false);
  const [captchaRequired, setCaptchaRequired] = useState<boolean | null>(null);

  if (!isOpen) return null;

  if (verificationSent) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-7 shadow-2xl text-center space-y-5">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/40 flex items-center justify-center">
            <Mail className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-white">{t('shell:wizard.verify.title')}</h2>
            <p className="text-sm text-slate-400">
              {t('shell:wizard.verify.before')} <span className="font-semibold text-slate-200">{adminEmail.trim()}</span>
              {t('shell:wizard.verify.after')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 font-black text-xs shadow-xl shadow-amber-950/50 transition-all active:scale-95"
          >
            {t('shell:wizard.verify.continue')}
          </button>
        </div>
      </div>
    );
  }

  const selectedPlan = plans.find(p => p.id === selectedPlanId) || plans[1] || plans[0];

  const handleNextStep1 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim()) {
      setErrorMsg(t('shell:wizard.error.businessName'));
      return;
    }
    if (!adminEmail.trim()) {
      setErrorMsg(t('shell:wizard.error.ownerEmail'));
      return;
    }
    setErrorMsg('');
    if (!branchName) {
      setBranchName(t('shell:wizard.defaultBranchName', { name: businessName.trim() }));
    }
    setCurrentStep(2);
  };

  const handleNextStep2 = () => {
    setCurrentStep(3);
  };

  const handleToggleZone = (zone: string) => {
    if (zones.includes(zone)) {
      if (zones.length > 1) {
        setZones(zones.filter(z => z !== zone));
      }
    } else {
      setZones([...zones, zone]);
    }
  };

  const handleFinishOnboarding = async () => {
    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const res = await ApiService.registerTenant({
        name: businessName.trim(),
        ownerName: ownerName.trim() || t('shell:wizard.defaultOwnerName'),
        adminEmail: adminEmail.trim(),
        password,
        pin: ownerPin,
        turnstileToken,
        adminPhone: adminPhone.trim(),
        city: city.trim() || undefined,
        businessType,
        planId: selectedPlanId,
        googleCredential: initialGoogleData?.googleCredential,
        currency: currency === '$' ? 'USD' : currency === '€' ? 'EUR' : currency === '£' ? 'GBP' :
          currency === 'AED' ? 'AED' : currency === 'SAR' ? 'SAR' :
          currency === 'CAD $' ? 'CAD' : currency === 'AUD $' ? 'AUD' : 'USD'
      });

      const tenant = res.tenant;

      if (res.requiresVerification) {
        setVerificationSent(true);
        setIsSubmitting(false);
        return;
      }

      const ownerUser: Employee = {
        id: res.user!.id,
        name: res.user!.name,
        pin: '',
        role: 'admin',
        active: true
      };
      StorageService.saveEmployees(tenant.id, [ownerUser]);

      // Seed starter catalog if requested
      if (seedStarterStock) {
        const starterItems: StockItem[] = businessType === 'supermarket'
          ? createSupermarketDemoProducts()
          : [
          {
            id: `item-${Date.now()}-1`,
            name: 'Ethiopia Yirgacheffe Beans (Single Origin)',
            category: 'Coffee Beans',
            unit: 'kg',
            openingStock: 25,
            currentStock: 25,
            minLevel: 8,
            maxLevel: 40,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 24.5,
            barcode: 'NL-ETH-8821',
            sku: 'SKU-ETH-01',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-2`,
            name: 'House Espresso Blend (Dark Roast)',
            category: 'Coffee Beans',
            unit: 'kg',
            openingStock: 40,
            currentStock: 40,
            minLevel: 12,
            maxLevel: 60,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 18.0,
            barcode: 'NL-ESP-1102',
            sku: 'SKU-ESP-02',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-3`,
            name: 'Oat Milk Barista Edition (1L)',
            category: 'Dairy & Plant Milk',
            unit: 'cartons',
            openingStock: 48,
            currentStock: 48,
            minLevel: 16,
            maxLevel: 72,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 2.8,
            barcode: 'NL-OAT-9934',
            sku: 'SKU-OAT-03',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-4`,
            name: 'Organic Whole Milk 3.8% (1 Gallon)',
            category: 'Dairy & Plant Milk',
            unit: 'bottles',
            openingStock: 30,
            currentStock: 30,
            minLevel: 10,
            maxLevel: 50,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 3.5,
            barcode: 'NL-MILK-4421',
            sku: 'SKU-MILK-04',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-5`,
            name: 'Artisan Madagascar Vanilla Syrup (750ml)',
            category: 'Syrups & Flavors',
            unit: 'bottles',
            openingStock: 12,
            currentStock: 12,
            minLevel: 4,
            maxLevel: 24,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 8.5,
            barcode: 'NL-VAN-7731',
            sku: 'SKU-VAN-05',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-6`,
            name: 'Salted Caramel Specialty Sauce (1.89L)',
            category: 'Syrups & Flavors',
            unit: 'jugs',
            openingStock: 8,
            currentStock: 8,
            minLevel: 3,
            maxLevel: 16,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 14.0,
            barcode: 'NL-CAR-3329',
            sku: 'SKU-CAR-06',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-7`,
            name: 'Ceremonial Grade Matcha Powder (500g)',
            category: 'Tea & Matcha',
            unit: 'tins',
            openingStock: 10,
            currentStock: 10,
            minLevel: 3,
            maxLevel: 15,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 32.0,
            barcode: 'NL-MAT-5541',
            sku: 'SKU-MAT-07',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-8`,
            name: '12oz Compostable Hot Cups with Lids',
            category: 'Packaging',
            unit: 'sleeves',
            openingStock: 35,
            currentStock: 35,
            minLevel: 10,
            maxLevel: 50,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 6.2,
            barcode: 'NL-CUP-12OZ',
            sku: 'SKU-CUP-08',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-9`,
            name: 'Extra Virgin Olive Oil (5L Tin)',
            category: 'Kitchen Supplies',
            unit: 'tins',
            openingStock: 6,
            currentStock: 6,
            minLevel: 2,
            maxLevel: 10,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 38.0,
            barcode: 'NL-EVOO-5L',
            sku: 'SKU-KIT-09',
            lastUpdated: new Date().toISOString()
          },
          {
            id: `item-${Date.now()}-10`,
            name: 'French Butter Unsalted (1kg Block)',
            category: 'Kitchen Supplies',
            unit: 'blocks',
            openingStock: 15,
            currentStock: 15,
            minLevel: 5,
            maxLevel: 25,
            totalIn: 0,
            totalOut: 0,
            totalWaste: 0,
            unitCost: 9.5,
            barcode: 'NL-BTR-1KG',
            sku: 'SKU-KIT-10',
            lastUpdated: new Date().toISOString()
          }
        ];
        StorageService.saveItems(tenant.id, starterItems);
      }

      onComplete(tenant, ownerUser);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || t('shell:wizard.error.onboarding'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-2xl w-full my-auto overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Top Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                  {t(getBusinessTypeCopyKey(businessType, 'wizard.title'))}
                </h2>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  {t('shell:wizard.stepIndicator', { current: currentStep })}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {t(getBusinessTypeCopyKey(businessType, 'wizard.subtitle'))}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="grid grid-cols-4 border-b border-slate-800 bg-slate-950/20 text-[11px] font-semibold text-center">
          <div
            className={`py-2.5 px-1 border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              currentStep >= 1
                ? 'border-amber-500 text-amber-400 bg-amber-500/5'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="w-4 h-4 rounded-full text-[10px] flex items-center justify-center bg-slate-800">1</span>
            <span className="hidden sm:inline">{t('shell:wizard.step.concept')}</span>
          </div>
          <div
            className={`py-2.5 px-1 border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              currentStep >= 2
                ? 'border-amber-500 text-amber-400 bg-amber-500/5'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="w-4 h-4 rounded-full text-[10px] flex items-center justify-center bg-slate-800">2</span>
            <span className="hidden sm:inline">{t('shell:wizard.step.plan')}</span>
          </div>
          <div
            className={`py-2.5 px-1 border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              currentStep >= 3
                ? 'border-amber-500 text-amber-400 bg-amber-500/5'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="w-4 h-4 rounded-full text-[10px] flex items-center justify-center bg-slate-800">3</span>
            <span className="hidden sm:inline">{t('shell:wizard.step.branch')}</span>
          </div>
          <div
            className={`py-2.5 px-1 border-b-2 transition-colors flex items-center justify-center gap-1.5 ${
              currentStep === 4
                ? 'border-amber-500 text-amber-400 bg-amber-500/5'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="w-4 h-4 rounded-full text-[10px] flex items-center justify-center bg-slate-800">4</span>
            <span className="hidden sm:inline">{t('shell:wizard.step.activate')}</span>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
              {errorMsg}
            </div>
          )}

          {/* STEP 1: RESTAURANT PROFILE & IDENTITY */}
          {currentStep === 1 && (
            <form onSubmit={handleNextStep1} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {t(getBusinessTypeCopyKey(businessType, 'wizard.businessNameLabel'))}
                </label>
                <input
                  type="text"
                  value={businessName}
                  onChange={e => setBusinessName(e.target.value)}
                  placeholder={t(getBusinessTypeCopyKey(businessType, 'wizard.businessNamePlaceholder'))}
                  required
                  autoFocus
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {t('shell:wizard.label.businessType')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {Object.values(BUSINESS_TYPE_REGISTRY).map(option => {
                    const Icon = businessTypeIcons[option.id];
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => selectBusinessType(option.id)}
                        className={`rounded-2xl border p-3 text-left transition-all ${
                          businessType === option.id
                            ? 'border-amber-400 bg-amber-500/10 shadow-lg shadow-amber-900/20'
                            : 'border-slate-700 bg-slate-950 hover:border-slate-500'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <div className="w-9 h-9 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center">
                              <Icon className="w-4 h-4 text-amber-400" />
                            </div>
                            <div>
                              <div className="text-sm font-bold text-white">{t(getBusinessTypeCopyKey(option.id, 'label'))}</div>
                              <div className="text-[11px] text-slate-400 mt-1">{t(getBusinessTypeCopyKey(option.id, 'description'))}</div>
                            </div>
                          </div>
                          {businessType === option.id && <CheckCircle2 className="w-5 h-5 text-amber-400 shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.currency')}
                  </label>
                  <select
                    value={currency}
                    onChange={e => setCurrency(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-mono"
                  >
                    <option value="$">{t('shell:wizard.currency.usd')}</option>
                    <option value="€">{t('shell:wizard.currency.eur')}</option>
                    <option value="£">{t('shell:wizard.currency.gbp')}</option>
                    <option value="AED">{t('shell:wizard.currency.aed')}</option>
                    <option value="SAR">{t('shell:wizard.currency.sar')}</option>
                    <option value="CAD $">{t('shell:wizard.currency.cad')}</option>
                    <option value="AUD $">{t('shell:wizard.currency.aud')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.ownerName')}
                  </label>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={e => setOwnerName(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.ownerName')}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.adminEmail')}
                  </label>
                  <input
                    type="email"
                    value={adminEmail}
                    onChange={e => setAdminEmail(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.adminEmail')}
                    required
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.password')}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    minLength={14}
                    maxLength={256}
                    autoComplete="new-password"
                    placeholder={t('shell:wizard.placeholder.password')}
                    required
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.phone')}
                  </label>
                  <input
                    type="tel"
                    value={adminPhone}
                    onChange={e => setAdminPhone(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.adminPhone')}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.city')}
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={e => setCity(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.city')}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end">
                <button
                  type="submit"
                  className="px-6 h-11 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-lg shadow-amber-900/30 flex items-center gap-2 transition-all"
                >
                  <span>{t('shell:wizard.button.continueToPlan')}</span>
                  <ArrowRight className="w-4 h-4 rtl-flip" />
                </button>
              </div>
            </form>
          )}

          {/* STEP 2: SUBSCRIPTION PLAN & SCALE */}
          {currentStep === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">{t('shell:wizard.step2.title')}</h3>
                  <p className="text-xs text-slate-400">
                    {t('shell:wizard.step2.description')}
                  </p>
                </div>

                {/* Billing toggle */}
                <div className="bg-slate-950 p-1 rounded-xl border border-slate-800 flex items-center text-xs">
                  <button
                    onClick={() => setBillingPeriod('monthly')}
                    className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                      billingPeriod === 'monthly'
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('shell:wizard.billing.monthly')}
                  </button>
                  <button
                    onClick={() => setBillingPeriod('annual')}
                    className={`px-3 py-1 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                      billingPeriod === 'annual'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>{t('shell:wizard.billing.annual')}</span>
                    <span className="text-[10px] px-1 py-0.2 rounded bg-amber-400 text-slate-950 font-black">
                      {t('shell:wizard.billing.save')}
                    </span>
                  </button>
                </div>
              </div>

              {/* Plan Options Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {plans.map(p => {
                  const isSelected = selectedPlanId === p.id;
                  const price =
                    billingPeriod === 'annual'
                      ? Math.round(p.price * 12 * 0.8 / 12)
                      : p.price;

                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPlanId(p.id)}
                      className={`p-4 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between relative ${
                        isSelected
                          ? 'border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/40 shadow-lg shadow-amber-950/40'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      {p.popular && (
                        <div className="absolute -top-2.5 end-3 bg-amber-500 text-slate-950 font-black text-[9px] px-2 py-0.5 rounded-full uppercase tracking-wider shadow-xs">
                          {t('shell:wizard.plans.mostPopular')}
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-xs font-bold text-white">{planName(p)}</h4>
                          <div
                            className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                              isSelected
                                ? 'border-amber-500 bg-amber-500 text-slate-950'
                                : 'border-slate-700'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                        </div>

                        <div className="mb-3">
                          <div className="flex items-baseline gap-1">
                            <span className="text-xl font-black text-white font-mono">${price}</span>
                            <span className="text-xs text-slate-400">{t('shell:wizard.price.perMonth')}</span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1">
                            {p.maxBranches} {p.maxBranches === 1 ? t('shell:wizard.plans.branch.one') : t('shell:wizard.plans.branch.many')} · {t('shell:wizard.plans.upToItems', { items: p.maxItems })}
                          </div>
                        </div>

                        <ul className="space-y-1.5 text-[11px] text-slate-300">
                          {p.features.slice(0, 3).map((f, i) => (
                            <li key={i} className="flex items-center gap-1.5">
                              <CheckCircle2 className="w-3 h-3 text-amber-400 shrink-0" />
                              <span className="truncate">{planFeature(f)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-slate-800 text-[10px] text-slate-400">
                        {t(getBusinessTypeCopyKey(
                          businessType,
                          `wizard.plans.tier.${p.maxBranches === 1 ? 'single' : p.maxBranches <= 3 ? 'mid' : 'multi'}`
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2 text-slate-300">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>
                    {t('shell:wizard.plans.selectedBefore')} <strong>{planName(selectedPlan)}</strong> {t('shell:wizard.plans.selectedAfter', { branches: selectedPlan.maxBranches, items: selectedPlan.maxItems })}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="px-4 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4 rtl-flip" />
                  <span>{t('shell:wizard.button.back')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextStep2}
                  className="px-6 h-11 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-lg shadow-amber-900/30 flex items-center gap-2 transition-all"
                >
                  <span>{t('shell:wizard.button.continueToBranch')}</span>
                  <ArrowRight className="w-4 h-4 rtl-flip" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: FIRST BRANCH & OPERATIONS SETUP */}
          {currentStep === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white">{t(getBusinessTypeCopyKey(businessType, 'wizard.step3.title'))}</h3>
                <p className="text-xs text-slate-400">
                  {t(getBusinessTypeCopyKey(businessType, 'wizard.step3.description'))}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.branchName')}
                  </label>
                  <input
                    type="text"
                    value={branchName}
                    onChange={e => setBranchName(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.branchName')}
                    required
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                    {t('shell:wizard.label.branchAddress')}
                  </label>
                  <input
                    type="text"
                    value={branchAddress}
                    onChange={e => setBranchAddress(e.target.value)}
                    placeholder={t('shell:wizard.placeholder.branchAddress')}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Destination & Storage Zones */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">
                  {t('shell:wizard.label.zones')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {BUSINESS_TYPE_REGISTRY[businessType].onboardingZones.map(zone => {
                    const isSelected = zones.includes(zone);
                    const Icon = zoneIcons[zone] ?? Package;
                    return (
                      <div
                        key={zone}
                        onClick={() => handleToggleZone(zone)}
                        role="checkbox"
                        aria-checked={isSelected}
                        tabIndex={0}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            handleToggleZone(zone);
                          }
                        }}
                        className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                          isSelected
                            ? 'border-amber-500/60 bg-amber-500/10 text-white'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                            isSelected ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-800 text-slate-400'
                          }`}>
                            <Icon className="w-3.5 h-3.5" />
                          </div>
                          <div>
                            <div className="font-semibold text-xs text-white">{t(getBusinessTypeCopyKey(businessType, `wizard.zone.${zone}.name`))}</div>
                            <div className="text-[10px] text-slate-400">{t(getBusinessTypeCopyKey(businessType, `wizard.zone.${zone}.description`))}</div>
                          </div>
                        </div>

                        <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                          isSelected ? 'border-amber-500 bg-amber-500 text-slate-950' : 'border-slate-700'
                        }`}>
                          {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Staff PIN Setup */}
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="text-xs font-bold text-white flex items-center gap-2">
                  <Key className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('shell:wizard.pin.title')}</span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label htmlFor="wizard-owner-pin" className="block text-[11px] text-slate-400 mb-1">
                      {t('shell:wizard.pin.label')}
                    </label>
                    <input
                      id="wizard-owner-pin"
                      type="text"
                      inputMode="numeric"
                      minLength={6}
                      maxLength={8}
                      value={ownerPin}
                      onChange={e => setOwnerPin(e.target.value.replace(/\D/g, ''))}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-center text-sm font-mono font-bold text-amber-400 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              </div>

              {/* Starter Catalog Seed */}
              <button
                type="button"
                onClick={() => setSeedStarterStock(!seedStarterStock)}
                aria-pressed={seedStarterStock}
                className={`w-full p-3 rounded-xl border flex items-start gap-3 text-start text-xs transition-colors ${seedStarterStock ? 'bg-amber-500/10 border-amber-500/40' : 'bg-slate-950 border-slate-800 hover:border-slate-600'}`}
              >
                <span className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center ${seedStarterStock ? 'bg-amber-500 border-amber-500 text-slate-950' : 'border-slate-600'}`}>
                  {seedStarterStock && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span>
                  <span className="block font-semibold text-amber-300">
                    {t(getBusinessTypeCopyKey(businessType, seedStarterStock ? 'wizard.seed.selected' : 'wizard.seed.load'))}
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-0.5">
                    {t(getBusinessTypeCopyKey(businessType, 'wizard.seed.description'))}
                  </span>
                </span>
              </button>

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="px-4 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4 rtl-flip" />
                  <span>{t('shell:wizard.button.back')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentStep(4)}
                  className="px-6 h-11 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-lg shadow-amber-900/30 flex items-center gap-2 transition-all"
                >
                  <span>{t('shell:wizard.button.review')}</span>
                  <ArrowRight className="w-4 h-4 rtl-flip" />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: REVIEW & INSTANT ACTIVATION */}
          {currentStep === 4 && (
            <div className="space-y-4">
              <div className="text-center py-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center mx-auto mb-2">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-white">{t('shell:wizard.step4.title')}</h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
                  {t('shell:wizard.step4.description')}
                </p>
              </div>

              {/* Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    {t('shell:wizard.summary.profile')}
                  </div>
                  <div className="font-bold text-white text-sm">{businessName}</div>
                  <div className="text-slate-400 text-xs">{BUSINESS_TYPE_REGISTRY[businessType].label} · {city || t('shell:wizard.summary.cityMissing')}</div>
                  <div className="text-slate-400 text-xs">{t('shell:wizard.summary.owner', { name: ownerName, email: adminEmail })}</div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    {t('shell:wizard.summary.plan')}
                  </div>
                  <div className="font-bold text-amber-400 text-sm flex items-center gap-2">
                    <span>{planName(selectedPlan)}</span>
                    <span className="text-[10px] px-2 py-0.2 rounded-full bg-amber-500/20 border border-amber-500/30 text-amber-300">
                      {t('shell:wizard.summary.trial')}
                    </span>
                  </div>
                  <div className="text-slate-400 text-xs">{t('shell:wizard.summary.firstBranch', { branch: branchName })}</div>
                  <div className="text-slate-400 text-xs">{t(getBusinessTypeCopyKey(businessType, 'wizard.summary.zones'), { count: zones.length })}</div>
                </div>
              </div>

              {/* Login Credentials Notice */}
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-2">
                <div className="font-bold text-amber-300 flex items-center gap-1.5">
                  <Key className="w-4 h-4" />
                  <span>{t('shell:wizard.credentials.title')}</span>
                </div>
                <div className="text-slate-300">
                  {t('shell:wizard.credentials.body')}
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-200/80">
                {t('shell:wizard.storageNotice')}
              </p>
              <TurnstileChallenge token={turnstileToken} onTokenChange={setTurnstileToken} onStatus={setCaptchaRequired} />

              <div className="pt-2 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(3)}
                  disabled={isSubmitting}
                  className="px-4 h-11 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-4 h-4 rtl-flip" />
                  <span>{t('shell:wizard.button.back')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleFinishOnboarding}
                  disabled={isSubmitting || password.length < 14 || !/^\d{6,8}$/.test(ownerPin) || (captchaRequired === true && !turnstileToken)}
                  className="px-7 h-11 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-slate-950 font-black text-xs shadow-xl shadow-amber-950/50 flex items-center gap-2 transition-all active:scale-95"
                >
                  <span>{isSubmitting ? t('shell:wizard.button.creating') : t('shell:wizard.button.create')}</span>
                  <ArrowRight className="w-4 h-4 rtl-flip" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

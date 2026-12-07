import React, { useEffect, useMemo, useState } from 'react';
import {
  Coffee,
  Building2,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  TrendingUp,
  Brain,
  ShieldAlert,
  BellRing,
  FileSpreadsheet,
  Layers,
  Store,
  Users,
  ChevronRight,
  Zap,
  Lock,
  Globe,
  Sliders,
  DollarSign,
  Smartphone,
  WifiOff,
  Check,
  X
} from 'lucide-react';
import { CafeTenant, SubscriptionPlan, Employee, UserRole } from '../types/stock';
import { ApiService } from '../services/apiService';
import { RestaurantOnboardingWizard } from './RestaurantOnboardingWizard';
import { PublicSiteContent, DEFAULT_PUBLIC_SITE_CONTENT } from '../types/content';
import { useI18n } from '../i18n/I18nProvider';
import { LanguageSwitcher } from './LanguageSwitcher';

interface LandingPageProps {
  tenants: CafeTenant[];
  plans: SubscriptionPlan[];
  publicContent: PublicSiteContent;
  onLaunchStore: (tenant: CafeTenant, user?: Employee) => void;
  onOwnerLogin: () => void;
  onNewTenantRegistered: (tenant: CafeTenant) => void;
  initialGoogleData?: { email: string; name: string; googleCredential: string } | null;
  initialRegisterOpen?: boolean;
}

const PLAN_META: Record<string, {
  defaultName: string;
  nameKey: string;
  defaultDescription: string;
  descriptionKey: string;
}> = {
  'plan-starter': {
    defaultName: 'Espresso Solo / Starter',
    nameKey: 'starter',
    defaultDescription: 'Designed for single-location coffee shops needing a clean, lightning-fast stock app without bloat.',
    descriptionKey: 'starter'
  },
  'plan-pro': {
    defaultName: 'Bistro & Roastery Pro',
    nameKey: 'pro',
    defaultDescription: 'The sweet spot for established cafes needing automated intelligence, theft prevention, and supplier automation.',
    descriptionKey: 'pro'
  },
  'plan-enterprise': {
    defaultName: 'Multi-Branch & Chain Enterprise',
    nameKey: 'enterprise',
    defaultDescription: 'The ultimate enterprise platform for growing chains and hospitality groups wanting central stock control.',
    descriptionKey: 'enterprise'
  }
};

const PLAN_FEATURE_KEYS: Record<string, string> = {
  'Ultra-Fast Barista PIN Quick-Take (<2 sec)': 'starterPin',
  'Stock tracking': 'stockTracking',
  'Offline-ready PWA': 'offlinePwa',
  'Forecasting': 'forecasting',
  'Waste insights': 'wasteInsights',
  'Branch transfers': 'branchTransfers',
  'Multi-branch': 'multiBranch',
  'Central analytics': 'centralAnalytics',
  'Priority support': 'prioritySupport'
};

const sameAsDefault = (value: unknown, fallback: unknown) =>
  JSON.stringify(value) === JSON.stringify(fallback);

export const LandingPage: React.FC<LandingPageProps> = ({
  tenants,
  plans,
  publicContent,
  onLaunchStore,
  onOwnerLogin,
  onNewTenantRegistered,
  initialGoogleData,
  initialRegisterOpen = false
}) => {
  const { t, language } = useI18n();
  const [calcBranches, setCalcBranches] = useState<number>(1);
  const [isRegisterOpen, setIsRegisterOpen] = useState(initialRegisterOpen || Boolean(initialGoogleData));
  const [selectedPlanId, setSelectedPlanId] = useState<string>('plan-pro');
  const [logoFailed, setLogoFailed] = useState(false);
  const featureIcons = [Brain, ShieldAlert, BellRing, FileSpreadsheet, WifiOff, Globe];

  /**
   * The marketing copy comes from the CMS in English by default. When the
   * stored value is still the shipped default we render the translated copy,
   * so switching the interface language translates the whole page. Custom
   * content edited by an administrator is always preserved.
   */
  const content = useMemo<PublicSiteContent>(() => {
    const fallback = DEFAULT_PUBLIC_SITE_CONTENT;
    const text = (key: string, value: string, defaultValue: string) =>
      sameAsDefault(value, defaultValue) ? t(`shell:landing.content.${key}`) : value;

    const features = sameAsDefault(publicContent.features, fallback.features)
      ? fallback.features.map((_, index) => t(`shell:landing.content.feature.${index}`))
      : publicContent.features;

    const featureCards = sameAsDefault(publicContent.featureCards, fallback.featureCards)
      ? fallback.featureCards.map((_, index) => ({
          title: t(`shell:landing.content.featureCard.${index}.title`),
          description: t(`shell:landing.content.featureCard.${index}.description`)
        }))
      : publicContent.featureCards;

    const marketingMetrics = sameAsDefault(publicContent.marketingMetrics, fallback.marketingMetrics)
      ? fallback.marketingMetrics.map((_, index) => ({
          value: t(`shell:landing.content.metric.${index}.value`),
          label: t(`shell:landing.content.metric.${index}.label`)
        }))
      : publicContent.marketingMetrics;

    const multiBranchBenefits = sameAsDefault(publicContent.multiBranchBenefits, fallback.multiBranchBenefits)
      ? fallback.multiBranchBenefits.map((_, index) => ({
          title: t(`shell:landing.content.benefit.${index}.title`),
          description: t(`shell:landing.content.benefit.${index}.description`)
        }))
      : publicContent.multiBranchBenefits;

    const branchPreview = {
      organizationName: text('branchPreview.organizationName', publicContent.branchPreview.organizationName, fallback.branchPreview.organizationName),
      activeBranchesLabel: text('branchPreview.activeBranchesLabel', publicContent.branchPreview.activeBranchesLabel, fallback.branchPreview.activeBranchesLabel),
      flagshipName: text('branchPreview.flagshipName', publicContent.branchPreview.flagshipName, fallback.branchPreview.flagshipName),
      flagshipDetails: text('branchPreview.flagshipDetails', publicContent.branchPreview.flagshipDetails, fallback.branchPreview.flagshipDetails),
      secondBranchName: text('branchPreview.secondBranchName', publicContent.branchPreview.secondBranchName, fallback.branchPreview.secondBranchName),
      secondBranchDetails: text('branchPreview.secondBranchDetails', publicContent.branchPreview.secondBranchDetails, fallback.branchPreview.secondBranchDetails),
      singleBranchNotice: text('branchPreview.singleBranchNotice', publicContent.branchPreview.singleBranchNotice, fallback.branchPreview.singleBranchNotice),
      singleBranchName: text('branchPreview.singleBranchName', publicContent.branchPreview.singleBranchName, fallback.branchPreview.singleBranchName),
      singleBranchDetails: text('branchPreview.singleBranchDetails', publicContent.branchPreview.singleBranchDetails, fallback.branchPreview.singleBranchDetails)
    };

    const pageLabels = {
      navFeatures: text('pageLabels.navFeatures', publicContent.pageLabels.navFeatures, fallback.pageLabels.navFeatures),
      navPricing: text('pageLabels.navPricing', publicContent.pageLabels.navPricing, fallback.pageLabels.navPricing),
      navBranches: text('pageLabels.navBranches', publicContent.pageLabels.navBranches, fallback.pageLabels.navBranches),
      navHowItWorks: text('pageLabels.navHowItWorks', publicContent.pageLabels.navHowItWorks, fallback.pageLabels.navHowItWorks),
      ownerSignIn: text('pageLabels.ownerSignIn', publicContent.pageLabels.ownerSignIn, fallback.pageLabels.ownerSignIn),
      heroSecondaryCta: text('pageLabels.heroSecondaryCta', publicContent.pageLabels.heroSecondaryCta, fallback.pageLabels.heroSecondaryCta),
      popularPlanBadge: text('pageLabels.popularPlanBadge', publicContent.pageLabels.popularPlanBadge, fallback.pageLabels.popularPlanBadge),
      branchCalculatorHeadline: text('pageLabels.branchCalculatorHeadline', publicContent.pageLabels.branchCalculatorHeadline, fallback.pageLabels.branchCalculatorHeadline),
      branchCalculatorDescription: text('pageLabels.branchCalculatorDescription', publicContent.pageLabels.branchCalculatorDescription, fallback.pageLabels.branchCalculatorDescription),
      branchUnitSingular: text('pageLabels.branchUnitSingular', publicContent.pageLabels.branchUnitSingular, fallback.pageLabels.branchUnitSingular),
      branchUnitPlural: text('pageLabels.branchUnitPlural', publicContent.pageLabels.branchUnitPlural, fallback.pageLabels.branchUnitPlural),
      recommendedPlanLabel: text('pageLabels.recommendedPlanLabel', publicContent.pageLabels.recommendedPlanLabel, fallback.pageLabels.recommendedPlanLabel),
      singleBranchRecommendation: text('pageLabels.singleBranchRecommendation', publicContent.pageLabels.singleBranchRecommendation, fallback.pageLabels.singleBranchRecommendation),
      multiBranchRecommendation: text('pageLabels.multiBranchRecommendation', publicContent.pageLabels.multiBranchRecommendation, fallback.pageLabels.multiBranchRecommendation),
      provisionCta: text('pageLabels.provisionCta', publicContent.pageLabels.provisionCta, fallback.pageLabels.provisionCta)
    };

    return {
      ...publicContent,
      tagline: text('tagline', publicContent.tagline, fallback.tagline),
      heroEyebrow: text('heroEyebrow', publicContent.heroEyebrow, fallback.heroEyebrow),
      headline: text('headline', publicContent.headline, fallback.headline),
      description: text('description', publicContent.description, fallback.description),
      features,
      primaryCta: text('primaryCta', publicContent.primaryCta, fallback.primaryCta),
      pricingEyebrow: text('pricingEyebrow', publicContent.pricingEyebrow, fallback.pricingEyebrow),
      pricingHeadline: text('pricingHeadline', publicContent.pricingHeadline, fallback.pricingHeadline),
      pricingDescription: text('pricingDescription', publicContent.pricingDescription, fallback.pricingDescription),
      multiBranchEyebrow: text('multiBranchEyebrow', publicContent.multiBranchEyebrow, fallback.multiBranchEyebrow),
      multiBranchHeadline: text('multiBranchHeadline', publicContent.multiBranchHeadline, fallback.multiBranchHeadline),
      multiBranchDescription: text('multiBranchDescription', publicContent.multiBranchDescription, fallback.multiBranchDescription),
      featuresEyebrow: text('featuresEyebrow', publicContent.featuresEyebrow, fallback.featuresEyebrow),
      featuresHeadline: text('featuresHeadline', publicContent.featuresHeadline, fallback.featuresHeadline),
      featuresDescription: text('featuresDescription', publicContent.featuresDescription, fallback.featuresDescription),
      featureCards,
      marketingMetrics,
      multiBranchBenefits,
      branchPreview,
      pageLabels,
      footerTagline: text('footerTagline', publicContent.footerTagline, fallback.footerTagline),
      trustBadge: text('trustBadge', publicContent.trustBadge, fallback.trustBadge)
    };
  }, [publicContent, t, language]);

  const planName = (plan: SubscriptionPlan) => {
    const meta = PLAN_META[plan.id];
    return meta && sameAsDefault(plan.name, meta.defaultName)
      ? t(`shell:landing.plan.${meta.nameKey}.name`)
      : plan.name;
  };

  const planDescription = (plan: SubscriptionPlan) => {
    const meta = PLAN_META[plan.id];
    if (meta && sameAsDefault(plan.description, meta.defaultDescription)) {
      return t(`shell:landing.plan.${meta.descriptionKey}.description`);
    }
    return plan.idealFor || plan.description;
  };

  const planFeature = (feature: string) => {
    const key = PLAN_FEATURE_KEYS[feature];
    return key ? t(`shell:landing.plan.feature.${key}`) : feature;
  };

  useEffect(() => {
    setLogoFailed(false);
  }, [publicContent.logoUrl]);

  useEffect(() => {
    if (initialGoogleData) {
      setIsRegisterOpen(true);
    }
  }, [initialGoogleData]);

  // Find recommended plan for calculator
  const recommendedPlan = calcBranches === 1 ? plans[0] : calcBranches <= 2 ? plans[1] : plans[2];

  // Quick Demo Launcher with exact roles
  const handleLaunchDemoRole = (role: UserRole, targetTenantId?: string) => {
    if (!import.meta.env.DEV) return;

    const targetTenant =
      (targetTenantId && tenants.find(t => t.id === targetTenantId)) || tenants[0];
    if (!targetTenant) return;

    let user: Employee = {
      id: 'demo-user-' + role,
      name:
        role === 'admin'
          ? t('shell:landing.role.owner')
          : role === 'manager'
          ? t('shell:landing.role.manager')
          : role === 'teamlead'
          ? t('shell:landing.role.teamlead')
          : t('shell:landing.role.staffName'),
      pin: role === 'admin' ? '2468' : role === 'manager' ? '1357' : role === 'teamlead' ? '8642' : '0000',
      role,
      active: true
    };

    onLaunchStore(targetTenant, user);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col selection:bg-amber-500 selection:text-slate-950">
      {/* 1. TOP NAVBAR */}
      <header className="sticky top-0 z-40 bg-slate-950/80 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 flex items-center justify-center text-white shadow-lg shadow-amber-900/40 overflow-hidden">
              {logoFailed
                ? <Coffee className="w-5 h-5" />
                : content.logoUrl
                  ? <img src={content.logoUrl} alt="" className="w-full h-full object-contain"
                      onError={() => setLogoFailed(true)} />
                  : <Coffee className="w-5 h-5" />}
            </div>
            <div>
              <span className="text-base font-extrabold tracking-tight text-white block leading-none">
                {content.brandName}
              </span>
              <span className="text-[10px] text-slate-400 font-medium">
                {content.tagline}
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-semibold text-slate-300">
            <a href="#features" className="hover:text-amber-400 transition-colors">
              {content.pageLabels.navFeatures}
            </a>
            <a href="#plans" className="hover:text-amber-400 transition-colors">
              {content.pageLabels.navPricing}
            </a>
            <a href="#multibranch" className="hover:text-amber-400 transition-colors">
              {content.pageLabels.navBranches}
            </a>
            <a href="#features" className="hover:text-amber-400 transition-colors">{content.pageLabels.navHowItWorks}</a>
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <LanguageSwitcher variant="compact" />
            <button
              onClick={onOwnerLogin}
              className="px-2.5 sm:px-3.5 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">{content.pageLabels.ownerSignIn}</span>
            </button>
            {import.meta.env.DEV && <button
              onClick={() => onLaunchStore(tenants[0])}
              className="px-2.5 sm:px-3.5 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="hidden sm:inline">{t('shell:landing.nav.storeTerminal')}</span>
            </button>}

          </div>
        </div>
      </header>

      {/* 2. HERO SECTION */}
      <section className="relative overflow-hidden pt-12 pb-16 sm:pt-20 sm:pb-24 border-b border-slate-800/60">
        {/* Glow ambient background */}
        <div className="absolute top-1/4 inset-x-0 mx-auto w-[600px] h-[350px] bg-amber-600/15 blur-[120px] rounded-full pointer-events-none" />

        <div className="max-w-5xl mx-auto px-4 sm:px-6 text-center relative z-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs font-medium mb-6 animate-pulse">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{content.heroEyebrow}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight leading-[1.1]">
            <span className="bg-gradient-to-r from-amber-400 via-amber-200 to-amber-500 bg-clip-text text-transparent">
              {content.headline}
            </span>
          </h1>

          <p className="mt-5 text-sm sm:text-lg text-slate-300 max-w-2xl mx-auto leading-relaxed">
            {content.description}
          </p>
          {content.features.length > 0 && (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {content.features.map((feature, index) => (
                <span key={`${feature}-${index}`} className="rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1 text-xs text-slate-300">
                  {feature}
                </span>
              ))}
            </div>
          )}

          {/* Action CTAs */}
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3.5">
            <button
              onClick={() => {
                setSelectedPlanId('plan-pro');
                setIsRegisterOpen(true);
              }}
              className="w-full sm:w-auto px-7 h-12 rounded-2xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shadow-xl shadow-amber-900/40 hover:shadow-amber-800/60 transition-all flex items-center justify-center gap-2 active:scale-95"
            >
              <span>{content.primaryCta}</span>
              <ArrowRight className="w-4 h-4 rtl-flip" />
            </button>

            <a
              href="#features"
              className="w-full sm:w-auto px-6 h-12 rounded-2xl bg-slate-800/90 hover:bg-slate-700/90 text-slate-200 font-semibold text-sm border border-slate-700 transition-colors flex items-center justify-center gap-2"
            >
              <Zap className="w-4 h-4 text-amber-400" />
              <span>{content.pageLabels.heroSecondaryCta}</span>
            </a>
          </div>

          {content.marketingMetrics.length > 0 && (
            <div className="mt-12 grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 max-w-4xl mx-auto">
              {content.marketingMetrics.map((metric, index) => (
                <div key={`${metric.label}-${index}`} className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800/80 text-start">
                  <span className={`text-2xl font-black block tracking-tight ${index === 1 ? 'text-emerald-400' : index === 3 ? 'text-white' : 'text-amber-400'}`}>
                    {metric.value}
                  </span>
                  <span className="text-[11px] font-medium text-slate-400">{metric.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. INTERACTIVE ROLE SANDBOX (TEST DRIVE NOW) */}
      {import.meta.env.DEV && <section id="demo" className="py-16 sm:py-20 border-b border-slate-800/60 bg-slate-900/30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-800 text-amber-400 text-xs font-semibold mb-3">
              <Users className="w-3.5 h-3.5" />
              <span>{t('shell:landing.sandbox.badge')}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              {t('shell:landing.sandbox.title')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-2">
              {t('shell:landing.sandbox.description')}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Store Owner / Admin */}
            <div className="p-5 rounded-2xl bg-slate-900 border border-amber-500/30 hover:border-amber-500/60 transition-all flex flex-col justify-between shadow-lg">
              <div>
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-3">
                  <Store className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm text-white">{t('shell:landing.role.owner')}</h3>
                <p className="text-[10px] text-amber-400 font-mono mt-0.5">{t('shell:landing.sandbox.pinLabel', { pin: '2468' })}</p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  {t('shell:landing.role.ownerDescription')}
                </p>
              </div>
              <button
                onClick={() => handleLaunchDemoRole('admin')}
                className="mt-4 w-full h-9 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{t('shell:landing.role.launchOwner')}</span>
                <ChevronRight className="w-3.5 h-3.5 rtl-flip" />
              </button>
            </div>

            {/* Operations Manager */}
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition-all flex flex-col justify-between">
              <div>
                <div className="w-8 h-8 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center mb-3">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm text-white">{t('shell:landing.role.manager')}</h3>
                <p className="text-[10px] text-blue-400 font-mono mt-0.5">{t('shell:landing.sandbox.pinLabel', { pin: '1357' })}</p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  {t('shell:landing.role.managerDescription')}
                </p>
              </div>
              <button
                onClick={() => handleLaunchDemoRole('manager')}
                className="mt-4 w-full h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{t('shell:landing.role.launchManager')}</span>
                <ChevronRight className="w-3.5 h-3.5 rtl-flip" />
              </button>
            </div>

            {/* Shift Team Lead */}
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition-all flex flex-col justify-between">
              <div>
                <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-3">
                  <Users className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm text-white">{t('shell:landing.role.teamlead')}</h3>
                <p className="text-[10px] text-emerald-400 font-mono mt-0.5">{t('shell:landing.sandbox.pinLabel', { pin: '8642' })}</p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  {t('shell:landing.role.teamleadDescription')}
                </p>
              </div>
              <button
                onClick={() => handleLaunchDemoRole('teamlead')}
                className="mt-4 w-full h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{t('shell:landing.role.launchTeamlead')}</span>
                <ChevronRight className="w-3.5 h-3.5 rtl-flip" />
              </button>
            </div>

            {/* Barista Staff */}
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition-all flex flex-col justify-between">
              <div>
                <div className="w-8 h-8 rounded-xl bg-purple-500/20 text-purple-400 flex items-center justify-center mb-3">
                  <Coffee className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm text-white">{t('shell:landing.role.staff')}</h3>
                <p className="text-[10px] text-purple-400 font-mono mt-0.5">{t('shell:landing.sandbox.pinLabel', { pin: '0000' })}</p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  {t('shell:landing.role.staffDescription')}
                </p>
              </div>
              <button
                onClick={() => handleLaunchDemoRole('staff')}
                className="mt-4 w-full h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{t('shell:landing.role.launchStaff')}</span>
                <ChevronRight className="w-3.5 h-3.5 rtl-flip" />
              </button>
            </div>

          </div>
        </div>
      </section>}

      {/* 4. PLANS & TIERS SECTION (MATCHING USER EXACT SPECIFICATION) */}
      <section id="plans" className="py-20 sm:py-24 border-b border-slate-800/60 relative">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <span className="text-amber-500 text-xs font-bold tracking-wider uppercase">
              {content.pricingEyebrow}
            </span>
            <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mt-1">
              {content.pricingHeadline}
            </h2>
            <p className="text-sm text-slate-400 mt-2">
              {content.pricingDescription}
            </p>

          </div>

          {/* Pricing Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-6xl mx-auto items-stretch">
            {plans.slice(0, 3).map((plan, idx) => {
              const isPopular = plan.popular || idx === 1;
              const displayPrice = new Intl.NumberFormat(undefined, {
                style: 'currency',
                currency: plan.currency || 'USD',
                maximumFractionDigits: 2
              }).format(plan.price);
              const periodLabel = {
                monthly: t('shell:landing.plans.period.monthly'),
                quarterly: t('shell:landing.plans.period.quarterly'),
                annual: t('shell:landing.plans.period.annual'),
                lifetime: t('shell:landing.plans.period.lifetime')
              }[plan.billingPeriod];

              return (
                <div
                  key={plan.id}
                  className={`relative rounded-3xl p-6 sm:p-8 flex flex-col justify-between transition-all ${
                    isPopular
                      ? 'bg-slate-900/90 border-2 border-amber-500 shadow-2xl shadow-amber-900/20'
                      : 'bg-slate-900/60 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {isPopular && (
                    <div className="absolute -top-3.5 inset-x-0 mx-auto w-fit px-3 py-1 rounded-full bg-amber-600 text-white text-[11px] font-bold tracking-wide shadow-md">
                      {content.pageLabels.popularPlanBadge}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                        {plan.id === 'plan-starter' && plan.badge === 'Single Coffee Shop'
                          ? t('shell:landing.plan.starter.badge')
                          : plan.badge || (idx === 0 ? t('shell:landing.plan.starter.badge') : idx === 1 ? t('shell:landing.plans.badge.medium') : t('shell:landing.plans.badge.multi'))}
                      </span>
                    </div>

                    <h3 className="text-xl font-bold text-white mt-1">{planName(plan)}</h3>
                    <p className="text-xs text-slate-400 mt-2 min-h-10 leading-relaxed">
                      {planDescription(plan)}
                    </p>

                    {/* Price Tag */}
                    <div className="my-6 pb-6 border-b border-slate-800">
                      <div className="flex items-baseline gap-1">
                        <span className="text-4xl sm:text-5xl font-black text-white">
                          {displayPrice}
                        </span>
                        <span className="text-xs text-slate-400 font-medium">{periodLabel}</span>
                      </div>
                    </div>

                    {/* Limits Specs */}
                    <div className="space-y-2.5 mb-6 text-xs text-slate-300">
                      <div className="flex items-center gap-2">
                        <Store className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="font-semibold text-white">
                          {plan.maxBranches === 1
                            ? t('shell:landing.plans.branches.one')
                            : plan.maxBranches === 2
                            ? t('shell:landing.plans.branches.two')
                            : t('shell:landing.plans.branches.many')}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <Layers className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          <strong className="text-white">
                            {plan.maxItems >= 5000 ? t('shell:landing.plans.items.unlimited') : plan.maxItems}
                          </strong>{' '}
                          {t('shell:landing.plans.items.label')}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          {t('shell:landing.plans.terminals.upTo')} <strong className="text-white">{plan.maxTerminals}</strong> {t('shell:landing.plans.terminals.label')}
                        </span>
                      </div>
                    </div>

                    {/* Features list */}
                    <div className="space-y-2 text-xs text-slate-400">
                      {plan.features.map((feat, fIdx) => (
                        <div key={fIdx} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-amber-400 mt-0.5 shrink-0" />
                          <span>{planFeature(feat)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                      setIsRegisterOpen(true);
                    }}
                    className={`mt-8 w-full h-11 rounded-2xl font-bold text-xs transition-all flex items-center justify-center gap-2 ${
                      isPopular
                        ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-lg shadow-amber-900/30'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                    }`}
                  >
                    <span>{t('shell:landing.plans.choose', { name: planName(plan).split('/')[0] })}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl-flip" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Interactive Branch Calculator Widget */}
          <div className="mt-14 max-w-3xl mx-auto p-6 sm:p-8 rounded-3xl bg-slate-900/80 border border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h4 className="text-base font-bold text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-amber-500" />
                  <span>{content.pageLabels.branchCalculatorHeadline}</span>
                </h4>
                <p className="text-xs text-slate-400 mt-1">
                  {content.pageLabels.branchCalculatorDescription}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min="1"
                  max="10"
                  value={calcBranches}
                  onChange={e => setCalcBranches(Number(e.target.value))}
                  className="w-36 sm:w-48 accent-amber-500"
                />
                <span className="text-lg font-black text-amber-400 font-mono w-14 text-end">
                  {calcBranches} {calcBranches === 1
                    ? content.pageLabels.branchUnitSingular
                    : content.pageLabels.branchUnitPlural}
                </span>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <span className="text-slate-300">
                {content.pageLabels.recommendedPlanLabel}:{' '}
                <strong className="text-amber-400 font-bold">{planName(recommendedPlan)}</strong> ·{' '}
                {calcBranches === 1
                  ? content.pageLabels.singleBranchRecommendation
                  : content.pageLabels.multiBranchRecommendation}
              </span>

              <button
                onClick={() => {
                  setSelectedPlanId(recommendedPlan.id);
                  setIsRegisterOpen(true);
                }}
                className="h-8 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs whitespace-nowrap self-start sm:self-auto transition-colors"
              >
                {content.pageLabels.provisionCta} {calcBranches} {calcBranches === 1
                  ? content.pageLabels.branchUnitSingular
                  : content.pageLabels.branchUnitPlural}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. MULTI-BRANCH FEATURE SPOTLIGHT */}
      <section id="multibranch" className="py-20 sm:py-24 border-b border-slate-800/60 bg-slate-900/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 text-amber-400 text-xs font-semibold mb-4">
                <Building2 className="w-3.5 h-3.5" />
                <span>{content.multiBranchEyebrow}</span>
              </div>
              <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight leading-tight">
                {content.multiBranchHeadline}
              </h2>
              <p className="mt-4 text-sm text-slate-300 leading-relaxed">
                {content.multiBranchDescription}
              </p>

              <div className="mt-6 space-y-3.5 text-xs text-slate-300">
                {content.multiBranchBenefits.map((benefit, index) => (
                  <div key={`${benefit.title}-${index}`} className="flex items-start gap-3">
                    <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <strong className="text-white block font-semibold">{benefit.title}:</strong>
                      {benefit.description}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Visual multi-branch preview card */}
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl relative">
              <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-500/80" />
                  <div className="w-3 h-3 rounded-full bg-amber-500/80" />
                  <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
                  <span className="text-[11px] font-mono text-slate-400 ms-2">
                    {content.branchPreview.organizationName}
                  </span>
                </div>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold">
                  {content.branchPreview.activeBranchesLabel}
                </span>
              </div>

              <div className="mt-5 space-y-3">
                <div className="p-3.5 rounded-2xl bg-slate-800/80 border border-amber-500/40 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Store className="w-5 h-5 text-amber-400" />
                    <div>
                      <p className="font-bold text-white text-xs">{content.branchPreview.flagshipName}</p>
                      <p className="text-[10px] text-slate-400">{content.branchPreview.flagshipDetails}</p>
                    </div>
                  </div>
                  {import.meta.env.DEV && <button
                    onClick={() => handleLaunchDemoRole('admin', 'nile-flagship')}
                    className="px-3 h-7 bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px] rounded-lg transition-colors"
                  >
                    {t('shell:landing.branchPreview.switchIn')}
                  </button>}
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Store className="w-5 h-5 text-slate-400" />
                    <div>
                      <p className="font-bold text-white text-xs">{content.branchPreview.secondBranchName}</p>
                      <p className="text-[10px] text-slate-400">{content.branchPreview.secondBranchDetails}</p>
                    </div>
                  </div>
                  {import.meta.env.DEV && <button
                    onClick={() => handleLaunchDemoRole('admin', 'nile-branch-01')}
                    className="px-3 h-7 bg-slate-700 hover:bg-slate-600 text-slate-200 font-semibold text-[11px] rounded-lg transition-colors"
                  >
                    {t('shell:landing.branchPreview.switchIn')}
                  </button>}
                </div>

                {/* Single Store Client Separator */}
                <div className="pt-2 text-[11px] text-slate-500">
                  <span>{content.branchPreview.singleBranchNotice}</span>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between opacity-80">
                  <div className="flex items-center gap-3">
                    <Store className="w-5 h-5 text-slate-500" />
                    <div>
                      <p className="font-bold text-slate-300 text-xs">{content.branchPreview.singleBranchName}</p>
                      <p className="text-[10px] text-slate-500">{content.branchPreview.singleBranchDetails}</p>
                    </div>
                  </div>
                  {import.meta.env.DEV && <button
                    onClick={() => handleLaunchDemoRole('admin', 'artisan-single-01')}
                    className="px-3 h-7 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-[11px] rounded-lg transition-colors"
                  >
                    {t('shell:landing.branchPreview.switchIn')}
                  </button>}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. ADVANCED FEATURES GRID */}
      <section id="features" className="py-20 sm:py-24 border-b border-slate-800/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="text-amber-500 text-xs font-bold tracking-wider uppercase">
              {content.featuresEyebrow}
            </span>
            <h2 className="text-3xl font-black text-white tracking-tight mt-1">
              {content.featuresHeadline}
            </h2>
            <p className="text-sm text-slate-400 mt-2">
              {content.featuresDescription}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {content.featureCards
              .filter(card => !/cloudflare|edge deployment|globally distributed/i.test(`${card.title} ${card.description}`))
              .map((card, index) => {
              const FeatureIcon = featureIcons[index % featureIcons.length];
              return (
                <div key={`${card.title}-${index}`} className="p-6 rounded-3xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition-colors">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-4">
                    <FeatureIcon className="w-5 h-5" />
                  </div>
                  <h3 className="font-bold text-base text-white">{card.title}</h3>
                  <p className="text-xs text-slate-400 mt-2 leading-relaxed">{card.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 7. FOOTER */}
      <footer className="py-12 bg-slate-950 border-t border-slate-900 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-lg bg-amber-600 flex items-center justify-center text-white font-bold text-xs">
              B
            </div>
            <span className="text-slate-300 font-bold">{content.brandName}</span>
            <span>· {content.footerTagline}</span>
          </div>

          <div className="flex items-center gap-6">
            <span>{content.trustBadge}</span>
          </div>
        </div>
      </footer>

      {/* 8. MULTI-STEP RESTAURANT ONBOARDING WIZARD */}
      <RestaurantOnboardingWizard
        isOpen={isRegisterOpen}
        onClose={() => setIsRegisterOpen(false)}
        plans={plans}
        defaultPlanId={selectedPlanId}
        initialGoogleData={initialGoogleData}
        onComplete={(newTenant, ownerUser) => {
          onNewTenantRegistered(newTenant);
          onLaunchStore(newTenant, ownerUser);
        }}
      />
    </div>
  );
};

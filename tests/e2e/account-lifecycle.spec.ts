import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

const SCREENSHOT_DIR = join(process.cwd(), 'test-results', 'account-lifecycle');

interface CapturedEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

const LANGUAGES = [
  {
    id: 'en',
    direction: 'ltr',
    cta: /Start 14-Day Free Trial/,
    type: /Supermarket/,
    step1Heading: /Supermarket Setup/,
    namePlaceholder: 'e.g. Market Square',
    ownerPlaceholder: 'Alex Rivers',
    passwordPlaceholder: 'At least 14 characters',
    continuePlan: /Continue to Plan Selection/,
    step2Heading: /Choose Your Scale & Subscription Plan/,
    growthPlan: 'Growth',
    continueBranch: /Continue to Branch & Operations/,
    step3Heading: /Set up your store departments/,
    branchPlaceholder: 'Downtown Flagship',
    pinLabel: /Store Owner PIN \(Admin\)/,
    back: 'Back',
    review: /Review & Complete Setup/,
    step4Heading: /Your Restaurant Workspace Is Ready/,
    create: /Create Owner Account & Workspace/,
    verifyTitle: /Verify your email/,
    continueSignIn: /Continue to sign in/,
    ownerLoginTitle: /Owner sign in/,
    ownerEmailLabel: 'Owner email',
    ownerPasswordLabel: 'Password',
    signInButton: 'Sign in',
    verifyBanner: /Please verify your email address/,
    resend: /Resend email/,
    resendToast: /Verification email sent/,
    signOutTitle: 'Sign out of this terminal'
  },
  {
    id: 'ar',
    direction: 'rtl',
    cta: /ابدأ تجربة مجانية/,
    type: /سوبرماركت/,
    step1Heading: /إعداد السوبرماركت/,
    namePlaceholder: 'مثال: سوق المدينة',
    ownerPlaceholder: 'أليكس ريفرز',
    passwordPlaceholder: 'لا تقل عن 14 حرفًا',
    continuePlan: /المتابعة إلى اختيار الباقة/,
    step2Heading: /اختر حجم نشاطك وباقة الاشتراك/,
    growthPlan: 'النمو',
    continueBranch: /المتابعة إلى الفرع والعمليات/,
    step3Heading: /إعداد أقسام المتجر/,
    branchPlaceholder: 'الفرع الرئيسي في وسط المدينة',
    pinLabel: /رمز دخول مالك المتجر/,
    back: 'رجوع',
    review: /المراجعة وإكمال الإعداد/,
    step4Heading: /مساحة عملك للمطعم جاهزة/,
    create: /إنشاء حساب المالك ومساحة العمل/,
    verifyTitle: /تأكيد بريدك الإلكتروني/,
    continueSignIn: /المتابعة إلى تسجيل الدخول/,
    ownerLoginTitle: /دخول المالك/,
    ownerEmailLabel: 'بريد المالك',
    ownerPasswordLabel: 'كلمة المرور',
    signInButton: 'تسجيل الدخول',
    verifyBanner: /يرجى تأكيد بريدك الإلكتروني/,
    resend: /إعادة إرسال البريد/,
    resendToast: /تم إرسال بريد التأكيد/,
    signOutTitle: 'تسجيل الخروج من هذا الجهاز'
  }
] as const;

const VIEWPORTS = [
  { id: 'phone', width: 360, height: 740 },
  { id: 'desktop', width: 1280, height: 900 }
] as const;

type Language = typeof LANGUAGES[number];
type Viewport = typeof VIEWPORTS[number];

async function readCapturedEmails(request: APIRequestContext, to: string): Promise<CapturedEmail[]> {
  const response = await request.get('/api/e2e/mail', { params: { to } });
  expect(response.ok(), 'captured mail endpoint').toBeTruthy();
  const data = await response.json() as { emails: CapturedEmail[] };
  return data.emails;
}

function verificationLinkFrom(text: string): string | undefined {
  return text.match(/https?:\/\/[^\s<>"']+/)?.[0];
}

async function clickOwnerSignIn(page: Page): Promise<void> {
  // The label is hidden on phones, so the store icon is the stable target.
  await page.locator('header button').filter({ has: page.locator('svg.lucide-store') }).first().click();
}

async function signIn(page: Page, language: Language, email: string, password: string): Promise<void> {
  await clickOwnerSignIn(page);
  await expect(page.getByRole('heading', { name: language.ownerLoginTitle })).toBeVisible();
  await page.getByLabel(language.ownerEmailLabel).fill(email);
  await page.getByLabel(language.ownerPasswordLabel).fill(password);
  await page.getByRole('button', { name: language.signInButton, exact: true }).click();
}

for (const language of LANGUAGES) {
  for (const viewport of VIEWPORTS) {
    test(`Account lifecycle · ${language.id} · ${viewport.id}`, async ({ page, browser, request, baseURL }) => {
      test.slow();
      mkdirSync(SCREENSHOT_DIR, { recursive: true });

      const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const email = `owner-${runId}@marketsquare.test`;
      const password = 'TestPassword!123';
      const ownerPin = '482916';

      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript(languageId => {
        window.localStorage.setItem(
          'nilelink.preferences',
          JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
        );
      }, language.id);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('dir', language.direction);

      // Registration starts on the public landing page and runs through all
      // four wizard steps, including final submission.
      await page.getByRole('button', { name: language.cta }).click();
      await page.getByRole('button', { name: language.type }).click();
      await expect(page.getByRole('heading', { name: language.step1Heading })).toBeVisible();

      await page.getByPlaceholder(language.namePlaceholder).fill(`Market Square ${runId}`);
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="password"]').fill('short');
      await page.getByRole('button', { name: language.continuePlan }).click();
      await expect(page.getByRole('heading', { name: language.step1Heading })).toBeVisible();

      await page.locator('input[type="password"]').fill(password);
      await page.getByPlaceholder(language.ownerPlaceholder).fill('Market Owner');
      await expect(page.getByPlaceholder(language.passwordPlaceholder)).toHaveValue(password);
      await page.getByRole('button', { name: language.continuePlan }).click();
      await expect(page.getByRole('heading', { name: language.step2Heading })).toBeVisible();
      await expect(page.locator('h4', { hasText: language.growthPlan }).first()).toBeVisible();
      await page.getByRole('button', { name: language.continueBranch }).click();

      await expect(page.getByRole('heading', { name: language.step3Heading })).toBeVisible();
      await expect(page.getByRole('checkbox')).toHaveCount(10);
      await page.getByPlaceholder(language.branchPlaceholder).fill('Main Branch');
      await page.getByLabel(language.pinLabel).fill('123');
      await page.getByRole('button', { name: language.review }).click();

      await expect(page.getByRole('heading', { name: language.step4Heading })).toBeVisible();
      await expect(page.getByRole('button', { name: language.create })).toBeDisabled();
      await page.getByRole('button', { name: language.back }).click();
      await page.getByLabel(language.pinLabel).fill(ownerPin);
      await expect(page.getByLabel(language.pinLabel)).toHaveValue(ownerPin);
      await page.getByRole('button', { name: language.review }).click();
      await expect(page.getByRole('button', { name: language.create })).toBeEnabled();
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `account-lifecycle-${language.id}-${viewport.id}-review.png`),
        fullPage: false
      });

      const registerResponsePromise = page.waitForResponse(response =>
        response.url().includes('/api/auth/register') && response.request().method() === 'POST');
      await page.getByRole('button', { name: language.create }).click();
      const registerResponse = await registerResponsePromise;
      expect(registerResponse.status()).toBe(200);
      const registerBody = await registerResponse.json() as { requiresVerification?: boolean };
      expect(registerBody.requiresVerification).toBe(true);
      await expect(page.getByRole('heading', { name: language.verifyTitle })).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `account-lifecycle-${language.id}-${viewport.id}-verify-sent.png`),
        fullPage: false
      });

      await expect.poll(async () => (await readCapturedEmails(request, email)).length, { timeout: 20_000 }).toBeGreaterThan(0);
      await page.getByRole('button', { name: language.continueSignIn }).click();

      // Login before verification must enter the workspace but keep the
      // trial-activation banner visible, and resend must deliver a new link.
      await signIn(page, language, email, password);
      await expect(page.getByText(language.verifyBanner)).toBeVisible();
      await page.getByRole('button', { name: language.resend }).click();
      await expect(page.getByText(language.resendToast)).toBeVisible();
      await expect.poll(async () => (await readCapturedEmails(request, email)).length, { timeout: 20_000 }).toBeGreaterThan(1);

      const emails = await readCapturedEmails(request, email);
      const link = verificationLinkFrom(emails[emails.length - 1].text);
      expect(link, 'verification email link').toBeTruthy();

      await page.goto(link!, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: /Confirm your email/ })).toBeVisible();
      await page.getByRole('button', { name: 'Confirm my email' }).click();
      await expect(page.getByRole('heading', { name: /Email verified/ })).toBeVisible();

      // A consumed link must never verify the account a second time.
      const reusePage = await page.context().newPage();
      await reusePage.goto(link!, { waitUntil: 'domcontentloaded' });
      await expect(reusePage.getByRole('heading', { name: /Invalid link/ })).toBeVisible();
      await reusePage.close();

      // A clean browser session signs in with the verified credentials and
      // no longer sees the verification banner.
      const freshContext = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        baseURL
      });
      await freshContext.addInitScript(languageId => {
        window.localStorage.setItem(
          'nilelink.preferences',
          JSON.stringify({ language: languageId, numerals: 'latn', calendar: 'gregory' })
        );
      }, language.id);
      const freshPage = await freshContext.newPage();
      await freshPage.goto('/', { waitUntil: 'domcontentloaded' });
      await signIn(freshPage, language, email, password);
      // The workspace is visible on both breakpoints; the sign-out button is
      // intentionally collapsed into the profile sheet on phones.
      await expect(
        freshPage.locator('header').getByText(`Market Square ${runId}`).filter({ visible: true }).first()
      ).toBeVisible();
      await expect(freshPage.getByText(language.verifyBanner)).toHaveCount(0);
      await freshPage.screenshot({
        path: join(SCREENSHOT_DIR, `account-lifecycle-${language.id}-${viewport.id}-signed-in.png`),
        fullPage: false
      });
      await freshContext.close();
    });
  }
}

import {
  AdminAuditEntry,
  CafeTenant,
  Employee,
  EmployeeInvite,
  StockItem,
  SubscriptionPlan,
  TenantEntitlements,
  UserRole
} from '../types/stock';
import { StorageService } from './storageService';
import { PublicSiteContent } from '../types/content';

export interface CreatedInvite {
  id: string;
  token: string;
  url: string;
  employeeId: string | null;
  name: string;
  role: UserRole;
  expiresAt: string;
  requiresSetup: boolean;
}

export interface PublicInviteInfo {
  tenantName: string;
  employeeName: string;
  role: UserRole;
  requiresPinSetup: boolean;
  expiresAt: string;
}

export interface WorkforceTimeEntry {
  id: string;
  employeeId?: string;
  employeeName?: string;
  clockIn: string;
  clockOut?: string | null;
  breakMinutes: number;
  breakStartedAt?: string | null;
  status: 'open' | 'submitted' | 'approved' | 'rejected';
  hours?: number | null;
  regularHours?: number | null;
  overtimeHours?: number | null;
  overtimeMinutes?: number;
  overtimeStatus?: 'none' | 'requested' | 'approved' | 'rejected';
  overtimeRequestedAt?: string | null;
  overtimeReviewedBy?: string | null;
  overtimeReviewedAt?: string | null;
  grossPayMinor?: number | null;
  currency?: string;
  clockInLat?: number | null;
  clockInLng?: number | null;
  clockInDistanceMeters?: number | null;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  tenantId: string | null;
  emailVerified?: boolean;
}

export interface EmployeeVerification {
  employeeId: string;
  email: string;
  emailVerified: boolean;
  verifiedAt: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  sendCount: number;
  lastError: string | null;
}

export class ApiService {
  private static baseUrl = '/api';

  public static async getEmployees(tenantId: string): Promise<Employee[]> {
    const response = await fetch(`${this.baseUrl}/workforce/employees?tenantId=${encodeURIComponent(tenantId)}`, {
      credentials: 'same-origin'
    });
    const data = await this.readResponse<{ employees: Array<Employee & {
      payType?: 'hourly' | 'salary';
      payRateMinor?: number;
      payPeriod?: string;
      currency?: string;
    }> }>(response);
    return data.employees.map(employee => ({ ...employee, pin: '' }));
  }

  public static async createEmployee(input: {
    tenantId: string;
    name: string;
    role: Exclude<UserRole, 'admin' | 'superadmin'>;
    pin: string;
    payType: 'hourly' | 'salary';
    payRateMinor: number;
    payPeriod: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
    currency: string;
    email?: string;
  }): Promise<Employee> {
    const response = await fetch(`${this.baseUrl}/workforce/employees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ employee: Employee }>(response);
    return { ...data.employee, pin: '' };
  }

  /**
   * Requests (or re-requests) the work-email verification link for a team
   * member. Owner and Manager only — the API answers 403 for employees.
   */
  public static async sendEmployeeVerification(
    tenantId: string,
    employeeId: string,
    email?: string
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, ...(email ? { email } : {}) })
    });
    await this.readResponse(response);
  }

  public static async getEmployeeVerification(
    tenantId: string,
    employeeId: string
  ): Promise<EmployeeVerification | null> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(
      `${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/verification?${query}`,
      { credentials: 'same-origin' }
    );
    const data = await this.readResponse<{ verification: EmployeeVerification | null }>(response);
    return data.verification;
  }

  public static async updateEmployee(
    tenantId: string,
    employeeId: string,
    updates: {
      name?: string;
      active?: boolean;
      payType?: 'hourly' | 'salary';
      payRateMinor?: number;
      payPeriod?: 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'annual';
      currency?: string;
    }
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...updates, tenantId })
    });
    await this.readResponse(response);
  }

  public static async getMyTime(): Promise<WorkforceTimeEntry | null> {
    const response = await fetch(`${this.baseUrl}/workforce/my-time`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entry: WorkforceTimeEntry | null }>(response);
    return data.entry;
  }

  public static async recordClockAction(input: {
    tenantId: string;
    action: 'clock_in' | 'clock_out' | 'start_break' | 'end_break';
    lat?: number;
    lng?: number;
  }): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/clock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    await this.readResponse(response);
  }

  public static async getTimeEntries(tenantId: string, from: string, to: string): Promise<WorkforceTimeEntry[]> {
    const query = new URLSearchParams({ tenantId, from, to });
    const response = await fetch(`${this.baseUrl}/workforce/time-entries?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entries: WorkforceTimeEntry[] }>(response);
    return data.entries;
  }

  public static async approveTimeEntry(
    tenantId: string,
    entryId: string,
    decision: 'approved' | 'rejected'
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/timesheets/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, entryId, decision })
    });
    await this.readResponse(response);
  }

  public static async requestOvertime(tenantId: string, minutes: number): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/overtime/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, minutes })
    });
    await this.readResponse(response);
  }

  public static async reviewOvertime(
    tenantId: string,
    entryId: string,
    decision: 'approved' | 'rejected'
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/overtime/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, entryId, decision })
    });
    await this.readResponse(response);
  }

  public static async correctTimeEntry(input: {
    tenantId: string;
    entryId: string;
    clockIn: string;
    clockOut: string;
    breakMinutes: number;
    reason: string;
  }): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/time-entries/${encodeURIComponent(input.entryId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    await this.readResponse(response);
  }

  public static async exportPayroll(tenantId: string, from: string, to: string): Promise<string> {
    const query = new URLSearchParams({ tenantId, from, to });
    const response = await fetch(`${this.baseUrl}/workforce/payroll/export?${query}`, {
      credentials: 'same-origin'
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(data.error || `Request failed (${response.status}).`);
    }
    return response.text();
  }

  public static async getEntitlements(tenantId: string): Promise<TenantEntitlements> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/tenant/entitlements?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entitlements: TenantEntitlements }>(response);
    return data.entitlements;
  }

  public static async getInvites(tenantId: string): Promise<EmployeeInvite[]> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/workforce/invites?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ invites: EmployeeInvite[] }>(response);
    return data.invites;
  }

  public static async createInvite(input: {
    tenantId: string;
    employeeId?: string;
    name?: string;
    role?: Exclude<UserRole, 'superadmin'>;
    pin?: string;
  }): Promise<CreatedInvite> {
    const response = await fetch(`${this.baseUrl}/workforce/invites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(input)
    });
    const data = await this.readResponse<{ invite: CreatedInvite }>(response);
    return data.invite;
  }

  public static async revokeInvite(tenantId: string, inviteId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    await this.readResponse(response);
  }

  public static async regenerateInvite(tenantId: string, inviteId: string): Promise<CreatedInvite> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    const data = await this.readResponse<{ invite: CreatedInvite }>(response);
    return data.invite;
  }

  public static async deleteInvite(tenantId: string, inviteId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/invites/${encodeURIComponent(inviteId)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId })
    });
    await this.readResponse(response);
  }

  public static async resetEmployeePin(tenantId: string, employeeId: string, pin: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, pin })
    });
    await this.readResponse(response);
  }

  public static async disableEmployeePin(tenantId: string, employeeId: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/workforce/employees/${encodeURIComponent(employeeId)}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, disable: true })
    });
    await this.readResponse(response);
  }

  public static async getInviteInfo(token: string): Promise<PublicInviteInfo> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}`);
    const data = await this.readResponse<{ invite: PublicInviteInfo }>(response);
    return data.invite;
  }

  public static async acceptInvite(token: string, pin: string): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async signInWithInvite(token: string, pin: string): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/invite/${encodeURIComponent(token)}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async getAuditLog(limit = 100): Promise<AdminAuditEntry[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    const response = await fetch(`${this.baseUrl}/superadmin/audit?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ entries: AdminAuditEntry[] }>(response);
    return data.entries;
  }

  public static async signIn(
    email: string,
    password: string,
    pin?: string
  ): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password, pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async signInWithPin(
    tenantId: string,
    pin: string
  ): Promise<SessionUser> {
    const response = await fetch(`${this.baseUrl}/auth/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, pin })
    });
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async getSession(): Promise<SessionUser | null> {
    const response = await fetch(`${this.baseUrl}/auth/me`, { credentials: 'same-origin' });
    if (response.status === 401) return null;
    const data = await this.readResponse<{ user: SessionUser }>(response);
    return data.user;
  }

  public static async verifyEmail(token: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ token })
    });
    await this.readResponse(response);
  }

  public static async resendVerification(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/resend-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}'
    });
    await this.readResponse(response);
  }

  public static async signOut(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: '{}'
    });
    await this.readResponse(response);
  }

  public static async changePassword(currentPassword: string, newPassword: string, pin: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password: currentPassword, newPassword, pin })
    });
    await this.readResponse(response);
  }

  public static async getTurnstileSiteKey(): Promise<string | null> {
    const response = await fetch(`${this.baseUrl}/auth/config`);
    const data = await this.readResponse<{ turnstileSiteKey: string | null }>(response);
    return data.turnstileSiteKey;
  }

  public static async getAuthConfig(): Promise<{ turnstileSiteKey: string | null; googleClientId: string | null }> {
    const response = await fetch(`${this.baseUrl}/auth/config`);
    return this.readResponse<{ turnstileSiteKey: string | null; googleClientId: string | null }>(response);
  }

  public static async forgotPassword(email: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email })
    });
    await this.readResponse(response);
  }

  public static async resetPassword(token: string, newPassword: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ token, newPassword })
    });
    await this.readResponse(response);
  }

  public static async signInWithGoogle(credential: string): Promise<
    SessionUser | { needsRegistration: true; email: string; name: string; googleId: string }
  > {
    const response = await fetch(`${this.baseUrl}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ credential })
    });
    const data = await this.readResponse<
      { user: SessionUser; needsRegistration?: false } |
      { needsRegistration: true; email: string; name: string; googleId: string }
    >(response);
    if ('needsRegistration' in data && data.needsRegistration) {
      return { needsRegistration: true, email: data.email, name: data.name, googleId: data.googleId };
    }
    return (data as { user: SessionUser }).user;
  }

  public static async getPlans(): Promise<SubscriptionPlan[]> {
    const response = await fetch(`${this.baseUrl}/plans`);
    const data = await this.readResponse<{ plans: SubscriptionPlan[] }>(response);
    if (!Array.isArray(data.plans)) throw new Error('The server returned an invalid subscription plan list.');
    return data.plans;
  }

  public static async getPublicContent(): Promise<PublicSiteContent> {
    const response = await fetch(`${this.baseUrl}/content`);
    const data = await this.readResponse<{ content: PublicSiteContent }>(response);
    return this.validatePublicSiteContent(data.content);
  }

  public static async getAdminContentDraft(): Promise<PublicSiteContent> {
    const response = await fetch(`${this.baseUrl}/content/draft`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ content: PublicSiteContent }>(response);
    return this.validatePublicSiteContent(data.content);
  }

  private static validatePublicSiteContent(content: PublicSiteContent): PublicSiteContent {
    if (!content || typeof content.brandName !== 'string' || typeof content.logoUrl !== 'string' ||
        typeof content.tagline !== 'string' || typeof content.heroEyebrow !== 'string' ||
        typeof content.headline !== 'string' || typeof content.description !== 'string' ||
        !Array.isArray(content.features) || !content.features.every(feature => typeof feature === 'string') ||
        typeof content.primaryCta !== 'string' || typeof content.pricingEyebrow !== 'string' ||
        typeof content.pricingHeadline !== 'string' || typeof content.pricingDescription !== 'string' ||
        typeof content.multiBranchEyebrow !== 'string' || typeof content.multiBranchHeadline !== 'string' ||
        typeof content.multiBranchDescription !== 'string' || typeof content.featuresEyebrow !== 'string' ||
        typeof content.featuresHeadline !== 'string' || typeof content.featuresDescription !== 'string' ||
        !Array.isArray(content.featureCards) ||
        !content.featureCards.every(card => card && typeof card.title === 'string' && typeof card.description === 'string') ||
        !Array.isArray(content.marketingMetrics) ||
        !content.marketingMetrics.every(metric => metric && typeof metric.value === 'string' && typeof metric.label === 'string') ||
        !Array.isArray(content.multiBranchBenefits) ||
        !content.multiBranchBenefits.every(benefit => benefit && typeof benefit.title === 'string' && typeof benefit.description === 'string') ||
        !content.branchPreview || typeof content.branchPreview !== 'object' ||
        !Object.values(content.branchPreview).every(value => typeof value === 'string') ||
        !content.pageLabels || typeof content.pageLabels !== 'object' ||
        !Object.values(content.pageLabels).every(value => typeof value === 'string') ||
        typeof content.footerTagline !== 'string' || typeof content.trustBadge !== 'string') {
      throw new Error('The server returned invalid public website content.');
    }
    return content;
  }

  public static async getInventory(tenantId: string): Promise<StockItem[]> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/inventory?${query}`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ items: StockItem[] }>(response);
    if (!Array.isArray(data.items)) throw new Error('The server returned an invalid inventory list.');
    return data.items;
  }

  public static async saveInventory(
    tenantId: string,
    items: StockItem[],
    includedOperationIds: string[] = []
  ): Promise<void> {
    const response = await fetch(`${this.baseUrl}/inventory`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ tenantId, items, operationIds: includedOperationIds })
    });
    await this.readResponse(response);
  }

  public static async updatePlan(plan: SubscriptionPlan, published = true): Promise<SubscriptionPlan> {
    const response = await fetch(`${this.baseUrl}/plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...plan, published })
    });
    const data = await this.readResponse<{ plan: SubscriptionPlan }>(response);
    return data.plan;
  }

  public static async createPlan(plan: SubscriptionPlan): Promise<SubscriptionPlan> {
    const response = await fetch(`${this.baseUrl}/plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(plan)
    });
    const data = await this.readResponse<{ plan: SubscriptionPlan }>(response);
    return data.plan;
  }

  public static async savePublicContent(content: PublicSiteContent, publish: boolean): Promise<void> {
    const response = await fetch(`${this.baseUrl}/content`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ content, publish })
    });
    await this.readResponse(response);
  }

  private static async readResponse<T = unknown>(response: Response): Promise<T> {
    let data: { error?: string } & T;
    try {
      data = await response.json() as { error?: string } & T;
    } catch {
      throw new Error(`The server returned an invalid response (${response.status}).`);
    }
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }

  public static async getTenants(): Promise<CafeTenant[]> {
    const response = await fetch(`${this.baseUrl}/tenants`, { credentials: 'same-origin' });
    const data = await this.readResponse<{ tenants: CafeTenant[] }>(response);
    if (!Array.isArray(data.tenants)) throw new Error('The server returned an invalid tenant list.');
    StorageService.saveTenants(data.tenants);
    return data.tenants;
  }

  public static async lookupTenant(tenantId: string): Promise<CafeTenant> {
    const query = new URLSearchParams({ tenantId });
    const response = await fetch(`${this.baseUrl}/tenant/lookup?${query}`);
    const data = await this.readResponse<{ tenant: Omit<CafeTenant, 'adminEmail' | 'accessCode'> }>(response);
    return { ...data.tenant, adminEmail: '', accessCode: '' };
  }

  public static async registerTenant(payload: {
    name: string;
    ownerName: string;
    adminEmail: string;
    password: string;
    pin: string;
    turnstileToken: string;
    adminPhone?: string;
    city?: string;
    planId: string;
    currency?: string;
    googleId?: string;
  }): Promise<{
    success: true;
    requiresVerification: boolean;
    tenant: CafeTenant;
    user?: { id: string; email: string; name: string; role: string; tenantId: string };
  }> {
    const response = await fetch(`${this.baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ ...payload, email: payload.adminEmail })
    });
    const data = await this.readResponse<{
      tenant: CafeTenant;
      user?: { id: string; email: string; name: string; role: string; tenantId: string };
      requiresVerification?: boolean;
    }>(response);
    if (!data.tenant) throw new Error('The server returned an incomplete registration response.');
    StorageService.saveTenants([data.tenant]);
    const requiresVerification = Boolean(data.requiresVerification);
    if (!requiresVerification && !data.user) {
      throw new Error('The server returned an incomplete registration response.');
    }
    return { success: true, requiresVerification, tenant: data.tenant, user: data.user };
  }

  public static async updateTenant(
    id: string,
    updates: Partial<CafeTenant>
  ): Promise<CafeTenant | null> {
    try {
      const res = await fetch(`${this.baseUrl}/tenants/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(updates)
      });
      if (res.ok) {
        const data = await res.json();
        if (data.tenant) {
          const tenants = StorageService.getTenants().map(t => (t.id === id ? data.tenant : t));
          StorageService.saveTenants(tenants);
          return data.tenant;
        }
        await this.readResponse(res);
      }
    } catch (error) {
      if (!import.meta.env.DEV) throw error;
    }

    if (!import.meta.env.DEV) throw new Error('Local tenant updates are disabled outside development.');

    // Development-only preview update.
    const tenants = StorageService.getTenants().map(t => {
      if (t.id === id) {
        return { ...t, ...updates };
      }
      return t;
    });
    StorageService.saveTenants(tenants);
    return tenants.find(t => t.id === id) || null;
  }
}

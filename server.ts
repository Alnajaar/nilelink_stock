import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_SUBSCRIPTION_PLANS, INITIAL_EMPLOYEES, INITIAL_STOCK_ITEMS, INITIAL_SUPPLIERS } from './src/data/initialData';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

app.use(express.json());

// The end-to-end harness keeps the session in a cookie.
if (process.env.E2E_MODE === '1') {
  app.use(cookieParser());
}

if (isProd) {
  app.use('/api', (_req, res) => {
    res.status(503).json({ error: 'The Express API is development-only. Use the Cloudflare Pages Functions backend.' });
  });
}

// In-Memory Database for backend persistence (mirrors / stores tenants and plans)
let tenantsDb = [
  {
    id: 'nile-flagship',
    name: 'Demo Specialty Roastery',
    adminEmail: 'management@example.com',
    adminPhone: '+1 202-555-0101',
    city: 'Flagship Roastery',
    plan: 'Multi-Branch & Chain Enterprise',
    planId: 'plan-enterprise',
    accessCode: 'DEMO-ENTERPRISE-01',
    paidUntil: '2026-12-31',
    status: 'ACTIVE',
    currency: '$',
    created: '2026-01-15',
    organizationId: 'org-nile',
    isMultiBranch: true
  },
  {
    id: 'nile-branch-01',
    name: 'Demo Bistro & Coffee - Branch 2',
    adminEmail: 'branch2@example.com',
    adminPhone: '+1 202-555-0102',
    city: 'Downtown Plaza',
    plan: 'Multi-Branch & Chain Enterprise',
    planId: 'plan-enterprise',
    accessCode: 'DEMO-ENTERPRISE-02',
    paidUntil: '2026-12-31',
    status: 'ACTIVE',
    currency: '$',
    created: '2026-03-01',
    organizationId: 'org-nile',
    isMultiBranch: true
  },
  {
    id: 'artisan-single-01',
    name: 'Example Artisan Espresso',
    adminEmail: 'owner@example.com',
    adminPhone: '+1 202-555-0103',
    city: 'Harbor Marina',
    plan: 'Espresso Solo / Starter',
    planId: 'plan-starter',
    accessCode: 'DEMO-STARTER-01',
    paidUntil: '2026-11-30',
    status: 'ACTIVE',
    currency: '$',
    created: '2026-02-10',
    organizationId: 'org-apex',
    isMultiBranch: false
  }
];

let plansDb = DEFAULT_SUBSCRIPTION_PLANS.map(plan => ({ ...plan, features: [...plan.features] }));
let contentDb = {
  headline: 'Smarter stock management for hospitality teams',
  description: 'Control inventory, reduce waste, and coordinate every location from one place.',
  features: ['Stock tracking', 'Branch transfers', 'Waste insights', 'Offline workflows']
};

// --- REST API ENDPOINTS ---

// 1. Health check & Cloudflare edge metadata
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    platform: 'BarStock SaaS OS',
    edgeCompatible: true,
    cloudflarePagesReady: false,
    timestamp: new Date().toISOString(),
    tenantsCount: tenantsDb.length
  });
});

// 2. Tenants API (List and Register)
app.get('/api/tenants', (req, res) => {
  res.json({ success: true, tenants: tenantsDb });
});

app.post('/api/tenants/register', (req, res) => {
  const { name, adminEmail, adminPhone, city, planId, branchesCount = 1, currency = '$' } = req.body;

  if (!name || !adminEmail) {
    return res.status(400).json({ success: false, message: 'Name and email are required' });
  }

  const plan = plansDb.find(p => p.id === planId) || plansDb[0];
  const slug = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const code = `NL-${Math.floor(1000 + Math.random() * 9000)}-${slug}`;

  const expiry = new Date();
  expiry.setDate(expiry.getDate() + 14); // 14-day trial

  const newTenant = {
    id: `tenant-${Date.now()}`,
    name,
    adminEmail,
    adminPhone,
    city,
    plan: plan.name,
    planId: plan.id,
    accessCode: code,
    paidUntil: expiry.toISOString().slice(0, 10),
    status: 'TRIAL',
    currency,
    created: new Date().toISOString().slice(0, 10),
    organizationId: `org-${Date.now()}`,
    isMultiBranch: Number(branchesCount) > 1
  };

  tenantsDb.unshift(newTenant);
  res.status(201).json({ success: true, tenant: newTenant });
});

// 3. Update Tenant License & Status
app.put('/api/tenants/:id', (req, res) => {
  const { id } = req.params;
  const index = tenantsDb.findIndex(t => t.id === id);

  if (index === -1) {
    return res.status(404).json({ success: false, message: 'Tenant not found' });
  }

  tenantsDb[index] = { ...tenantsDb[index], ...req.body };
  res.json({ success: true, tenant: tenantsDb[index] });
});

// 4. Plans API
app.get('/api/plans', (req, res) => {
  res.json({ success: true, plans: plansDb });
});

app.put('/api/plans/:id', (req, res) => {
  const { id } = req.params;
  const index = plansDb.findIndex(p => p.id === id);

  if (index === -1) {
    return res.status(404).json({ success: false, message: 'Plan not found' });
  }

  plansDb[index] = { ...plansDb[index], ...req.body };
  res.json({ success: true, plan: plansDb[index] });
});

app.get('/api/content', (_req, res) => {
  res.json({ success: true, content: contentDb });
});

app.put('/api/content', (req, res) => {
  const { content } = req.body || {};
  if (!content || typeof content.headline !== 'string' || typeof content.description !== 'string' ||
      !Array.isArray(content.features) || !content.features.every((feature: unknown) => typeof feature === 'string')) {
    return res.status(400).json({ error: 'Invalid public website content.' });
  }
  contentDb = {
    headline: content.headline,
    description: content.description,
    features: content.features
  };
  res.json({ success: true, content: contentDb, published: true });
});

// 5. Super Admin SaaS Analytics
app.get('/api/superadmin/analytics', (req, res) => {
  const activeCount = tenantsDb.filter(t => t.status === 'ACTIVE' || t.status === 'TRIAL').length;
  const mrr = tenantsDb.reduce((sum, t) => {
    const plan = plansDb.find(p => p.id === t.planId);
    return sum + (plan ? plan.price : 49);
  }, 0);

  const expiringCount = tenantsDb.filter(t => {
    const diff = new Date(t.paidUntil).getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days <= 7 && days >= 0;
  }).length;

  res.json({
    success: true,
    analytics: {
      totalTenants: tenantsDb.length,
      activeTenants: activeCount,
      mrr,
      arr: mrr * 12,
      expiringWithin7Days: expiringCount,
      multiBranchChains: tenantsDb.filter(t => t.isMultiBranch).length
    }
  });
});

// 6. Central Database Pending Sync Batch
app.post('/api/sync', (req, res) => {
  const { cafeId, actions = [] } = req.body;
  res.json({
    success: true,
    syncedCount: actions.length,
    processedAt: new Date().toISOString()
  });
});

// --- END-TO-END TEST HARNESS -------------------------------------------------
// The production backend is a Cloudflare Pages Function, so the local Express
// server cannot authenticate a real session. When E2E_MODE=1 the server
// exposes a tiny, deterministic stand-in that lets the Playwright suite sign
// in as each role and walk every screen in both languages.
if (process.env.E2E_MODE === '1') {
  const E2E_COOKIE = 'nilelink_e2e_session';
  const e2ePreferences = new Map<string, { language: string; numerals: string; calendar: string }>();

  const E2E_USERS: Record<string, { id: string; email: string; name: string; role: string }> = {
    owner: { id: 'e2e-owner', email: 'owner@nilelink.test', name: 'Yousef Al Amri', role: 'owner' },
    manager: { id: 'e2e-manager', email: 'manager@nilelink.test', name: 'Layla Haddad', role: 'manager' },
    employee: { id: 'e2e-employee', email: 'staff@nilelink.test', name: 'Omar Nasser', role: 'staff' },
    platform_admin: {
      id: 'e2e-platform',
      email: 'platform@nilelink.test',
      name: 'Platform Administrator',
      role: 'platform_admin'
    }
  };

  const readSessionRole = (req: express.Request): string | null => {
    const raw = req.cookies?.[E2E_COOKIE];
    return raw && E2E_USERS[raw] ? raw : null;
  };

  app.post('/api/e2e/session', (req, res) => {
    const role = String(req.body?.role ?? '');
    if (!E2E_USERS[role]) {
      res.status(400).json({ error: 'unknown_role' });
      return;
    }
    res.cookie(E2E_COOKIE, role, { httpOnly: true, sameSite: 'lax', path: '/' });
    const user = E2E_USERS[role];
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: user.role === 'platform_admin' ? null : 'nile-flagship',
        emailVerified: true
      }
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const role = readSessionRole(req);
    if (!role) {
      res.status(401).json({ error: 'authentication_required' });
      return;
    }
    const user = E2E_USERS[role];
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        tenantId: user.role === 'platform_admin' ? null : 'nile-flagship',
        emailVerified: true
      }
    });
  });

  app.post('/api/auth/signout', (req, res) => {
    res.clearCookie(E2E_COOKIE, { path: '/' });
    res.json({ success: true });
  });

  app.get('/api/me/preferences', (req, res) => {
    const role = readSessionRole(req);
    if (!role) {
      res.status(401).json({ error: 'authentication_required' });
      return;
    }
    res.json({
      preferences: e2ePreferences.get(role) ?? { language: 'en', numerals: 'latn', calendar: 'gregory' }
    });
  });

  app.put('/api/me/preferences', (req, res) => {
    const role = readSessionRole(req);
    if (!role) {
      res.status(401).json({ error: 'authentication_required' });
      return;
    }
    const body = req.body ?? {};
    const preferences = {
      language: body.language === 'ar' ? 'ar' : 'en',
      numerals: body.numerals === 'arab' ? 'arab' : 'latn',
      calendar: body.calendar === 'islamic-umalqura' ? 'islamic-umalqura' : 'gregory'
    };
    e2ePreferences.set(role, preferences);
    res.json({ preferences });
  });

  app.get('/api/inventory', (_req, res) => {
    res.json({
      items: INITIAL_STOCK_ITEMS.map(item => ({
        ...item,
        barcode: item.barcode ?? `NL-SKU-${item.id.replace('item-', '')}`,
        sku: item.sku ?? `NL-SKU-${item.id.replace('item-', '')}`
      }))
    });
  });

  app.get('/api/suppliers', (_req, res) => {
    res.json({ suppliers: INITIAL_SUPPLIERS });
  });

  app.get('/api/workforce/employees', (_req, res) => {
    res.json({
      employees: INITIAL_EMPLOYEES.map(employee => ({
        ...employee,
        payType: 'hourly',
        payRateMinor: 1500,
        currency: 'USD'
      }))
    });
  });

  app.get('/api/tenant/entitlements', (_req, res) => {
    res.json({
      entitlements: {
        tenantId: 'nile-flagship',
        planId: 'plan-enterprise',
        planName: 'Multi-Branch & Chain Enterprise',
        status: 'ACTIVE',
        billingStatus: 'active',
        mode: 'full',
        trialStart: null,
        trialEnd: null,
        paidUntil: '2026-12-31',
        daysLeft: 240,
        grandfathered: false,
        entitlements: {
          features: {
            barcode_scanning: true,
            reports: true,
            web_push: true,
            ai_forecast: true,
            waste_audit: true,
            auto_order: true,
            pdf_export: true,
            excel_export: true,
            timesheets: true,
            branch_transfer: true,
            api_access: true
          },
          limits: { max_items: 5000, max_employees: 25, max_branches: 10, max_terminals: 25 }
        },
        usage: { items: 42, employees: 6 }
      }
    });
  });

  app.get('/api/invite/:token', (req, res) => {
    const token = req.params.token;
    if (!token || token.length < 5) {
      res.status(404).json({ error: 'invite_link_invalid' });
      return;
    }
    res.json({
      success: true,
      invite: {
        tenantName: 'Demo Specialty Roastery',
        employeeName: 'New Team Member',
        role: 'staff',
        requiresPinSetup: true,
        expiresAt: new Date(Date.now() + 86400000).toISOString()
      }
    });
  });

  app.post('/api/invite/:token', (_req, res) => {
    res.json({
      success: true,
      user: {
        id: 'emp-invited',
        name: 'New Team Member',
        role: 'staff',
        email: 'staff@example.com'
      },
      tenant: tenantsDb[0]
    });
  });

  app.post('/api/invite/:token/login', (_req, res) => {
    res.json({
      success: true,
      user: {
        id: 'emp-invited',
        name: 'New Team Member',
        role: 'staff',
        email: 'staff@example.com'
      },
      tenant: tenantsDb[0]
    });
  });

  // A minimal worker so the browser never asks the dev server for a file
  // that is not there and complains about its MIME type.
  app.get('/sw.js', (_req, res) => {
    res.type('application/javascript');
    res.send('self.addEventListener("install", () => self.skipWaiting());\nself.addEventListener("activate", () => self.clients.claim());\n');
  });
}

// --- SERVER SETUP & VITE MIDDLEWARE ---
async function startServer() {
  // The browser tests drive the real Cloudflare POS handler over HTTP against a
  // migrated SQLite database. Only E2E_MODE mounts it; production is unaffected.
  if (process.env.E2E_MODE === '1') {
    const { createPosBackend } = await import('./scripts/e2e-pos-backend');
    let backend = await createPosBackend();
    // Every browser test starts from the same seed, so a test that closes the
    // register cannot leave the next one on a closed till.
    app.post('/api/e2e/pos/reset', async (req, res) => {
      await backend.close();
      backend = await createPosBackend({ registerOpen: req.body?.registerOpen !== false });
      res.json({ success: true, registerOpen: req.body?.registerOpen !== false });
    });
    app.all('/api/pos/*', async (req, res) => {
      const origin = req.get('origin') || `http://127.0.0.1:${PORT}`;
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) headers.set(name, value.join(', '));
        else if (value !== undefined) headers.set(name, value);
      }
      const request = new Request(`${origin}${req.originalUrl}`, {
        method: req.method,
        headers,
        body: req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : JSON.stringify(req.body ?? {})
      });
      try {
        const response = await backend.handle(request);
        res.status(response.status);
        response.headers.forEach((value, name) => {
          if (name.toLowerCase() === 'set-cookie') return;
          res.setHeader(name, value);
        });
        res.send(Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'pos_backend_error' });
      }
    });
  }

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(Number(PORT), '127.0.0.1', () => {
    console.log(`BarStock local preview server running at http://127.0.0.1:${PORT}`);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

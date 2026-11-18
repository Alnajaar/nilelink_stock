# Phase 2 — Mobile first, bilingual (EN/AR) and PWA

Status: **in progress** — the i18n, RTL, theme, PWA and mobile ergonomics work is in this branch.
A full visual restyle of every screen is *not* part of this phase; see "What is left" below.

## 1. Internationalisation (English + Arabic)

### How it works

| Piece | File | Purpose |
| --- | --- | --- |
| Engine | `src/i18n/I18nProvider.tsx` | `useI18n()` returns `t`, `language`, `dir`, `isRtl`, `locale`, `setLanguage`, `formatNumber`, `formatCurrency`, `formatDate`. |
| Key types | `src/i18n/types.ts` | Languages, direction, CLDR plural categories, `{placeholder}` interpolation. |
| Dictionaries | `src/i18n/dictionaries/{en,ar}/*.ts` | One module per domain. |
| Language switcher | `src/components/LanguageSwitcher.tsx` | `EN | ع` toggle in the header. |

* No new dependency. The in-house engine was chosen over `react-i18next` because that package's peer range (`typescript@^5 || ^6`) conflicts with the TypeScript 7 in this repository.
* The chosen language is stored in `localStorage` under `nilelink.lang`, detected from the browser on first visit, and applied to `<html lang dir>`.
* Arabic plural forms follow the CLDR rules (`zero`, `one`, `two`, `few`, `many`, `other`); a key such as `workforce.shifts_many` is used automatically when `t('workforce.shifts', { count })` is called.

### Compile-time guarantee

The Arabic dictionary is typed against the English one:

```ts
export const arStock: Record<keyof typeof enStock, string> = { … };
```

A missing or extra Arabic key is a **compile error**, not a runtime surprise.

### Quality gate

`npm run check:i18n` (`scripts/check-i18n.ts`) reports:

* keys used in the code that do not exist in the dictionary,
* keys present in one language but not the other,
* screens that still contain raw English user-facing strings.

### Dictionary domains

| Domain | Module | Screens |
| --- | --- | --- |
| `common`, `auth`, `misc` | `en/common.ts`, `en/auth.ts`, `en/misc.ts` | shared vocabulary, sign-in, verification, invites, PIN |
| `navigation` | `en/navigation.ts` | header, menu, banners, 403 screen |
| `app` | `en/app.ts` | toasts and banners raised by the shell |
| `sales` | `en/sales.ts` | Take, History, Add item, Scanner, Labels, Count |
| `stock` | `en/stock.ts` | Stock in, Waste, Waste insights, Stock levels, Smart audit, Branch transfer |
| `people` | `en/people.ts` | Team, Workforce, Shift control, Invites |
| `admin` | `en/admin.ts` | Settings, Suppliers, Auto-order, ML predictions, Templates, Audit log, Plan, License |
| `shell` | `en/shell.ts` | Landing page, owner/PIN/super-admin sign-in, install prompt, onboarding wizard |
| `superAdmin` | `en/superAdmin.ts` | SaaS super admin portal, entitlements editor |
| `sync` | `en/sync.ts` | Offline sync, pending changes, notifications, Turnstile |

## 2. Right-to-left support

Arabic mirrors the whole interface:

* **Logical CSS properties.** `scripts/rtl-logical-classes.mjs` converts physical utilities to their logical equivalents (`ml-2 → ms-2`, `left-0 → start-0`, `pr-3 → pe-3`, `text-left → text-start`, `rounded-tl → rounded-ss`, …). It is token based, so `rounded-lg` is never confused with `rounded-l`, and it refuses to rewrite `border-red-200` as `border-r`. Re-run it with `node scripts/rtl-logical-classes.mjs` after adding new screens.
* **Direction aware icons.** `scripts/rtl-flip-icons.mjs` tags `ArrowRight`, `ArrowLeft`, `ChevronRight` and `ChevronLeft` with the `rtl-flip` class, which mirrors them under `[dir='rtl']`. `ArrowLeftRight` is deliberately left alone.
* **Arabic typeface.** `Noto Kufi Arabic` is loaded next to `Plus Jakarta Sans`, with a slightly larger line height for Arabic body text.
* **Numbers and dates.** `formatNumber`, `formatCurrency` and `formatDate` use `Intl` with the active locale.

## 3. Theme (light / dark / system)

* `src/hooks/useTheme.ts` stores the preference in `localStorage` under `nilelink.theme` and follows the operating system when set to *System*.
* `src/components/ThemeToggle.tsx` exposes the three options.
* The dark palette is driven by the Tailwind theme variables in `src/index.css`, so every opacity variant (`bg-white/95`, `bg-slate-50/60`, …) follows automatically. A handful of unlayered rules re-map the primary text and button tones.

## 4. PWA and mobile ergonomics

| Change | Detail |
| --- | --- |
| Service worker | `public/sw.js` was being overwritten by the workbox default, which **dropped web push, background sync and the offline navigation fallback**. The worker now lives in `src/sw.ts` and the build uses `strategies: 'injectManifest'`, so the generated precache manifest is injected into the custom worker. |
| Manifest | Rebranded to *NileLink Stock*, `lang`/`dir` added, and the shortcuts now point at `?view=take`, `?view=stockin` and `?view=count` — the parameter the app actually reads. |
| Viewport | `user-scalable=no` and `maximum-scale=1` removed (pinch zoom is an accessibility requirement) and `viewport-fit=cover` added. |
| Theme colour | Separate light and dark `theme-color` meta tags. |
| Headers | `public/_headers` now ships a Content Security Policy, `Permissions-Policy` (camera for the scanner, geolocation and microphone off), `frame-ancestors 'none'` and `upgrade-insecure-requests`. `sw.js` is sent with `no-store` so updates are picked up. |
| Safe areas | The bottom navigation and the page bottom padding respect `env(safe-area-inset-bottom)` on notched phones. |
| Tap targets | The mobile tab bar, the 403 screen and the team actions use a 44 px minimum height. |

## 5. Test checklist

Phone viewport 360 × 740, and a desktop viewport 1280 × 800. Run every line in English and in Arabic.

### Language and direction
- [ ] The header shows an `EN | ع` switch. Switching to Arabic flips the whole interface to RTL: the menu, the tables, the forms and the modals all mirror.
- [ ] The language survives a page reload and re-opening the app.
- [ ] `?view=take` still opens the Take screen after switching language.
- [ ] Arabic plural text reads naturally: "1 وردية" and "3 ورديات" are both correct.
- [ ] Numbers, currency and dates follow the active locale.

### Theme
- [ ] The theme toggle switches between light, dark and system.
- [ ] In dark mode the cards, tables, inputs and the bottom navigation are readable; the top bar stays dark and the primary text is light.
- [ ] The choice is remembered after a reload.

### Mobile
- [ ] The bottom navigation is reachable with one thumb and clears the home indicator on a notched phone.
- [ ] Pinch zoom works on every screen.
- [ ] The table screens scroll horizontally instead of squeezing the columns.
- [ ] The scanner opens and the camera preview is correctly oriented.

### Offline and PWA
- [ ] "Add to home screen" installs the app under the *NileLink Stock* name.
- [ ] The app shortcuts open Take, Stock in and Count.
- [ ] With the network off, the app shell still opens and the offline banner explains that changes are queued.
- [ ] A push notification arrives with its title and body, and tapping it opens the app.

## 6. Assumptions and open questions

1. **Arabic is a translation of the English copy, not a rewrite.** Product copy that was written in English by the owner through the CMS (landing page headline, tagline) stays as the owner typed it.
2. **Generated documents stay in English.** The purchase-order PDF, the Excel import template and the CSV exports keep English column headers, because the importer matches columns by name and the jsPDF standard fonts have no Arabic glyphs.
3. **Identifiers are never translated.** Role names, order statuses, entitlement keys, notification types and shift codes are data, not interface text.
4. **The dark palette reuses the existing design tokens.** A dedicated brand palette for dark mode (a second accent ramp, a chart palette) is still open.
5. **The admin console is translated as well** (`superAdmin.`), which was not explicitly requested but keeps the codebase consistent.

## 7. What is left

* A full visual restyle per screen (new spacing scale, chart colours, a denser tablet layout) is still open — this phase delivers the *infrastructure* (tokens, direction, theme, safe areas) rather than a new look for all 40 screens.
* Arabic copy has not been reviewed by a native speaker. The wording is professional MSA, but a review pass is recommended before launch.
* The `scripts/rtl-*.mjs` codemods must be re-run when new screens are added, or new screens must use logical utilities from the start.

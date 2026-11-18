# Supermarket Copy Audit

Scope: `src/` and `locales/`, case-insensitive whole-word matches for `bar`, `barista`, `kitchen`, `roastery`, `syrup`, `cups`, `beans`, `espresso`, `latte`, and the phrase `take to`. The initial scan was taken before Task 2 edits; the final scan was taken after them. Line numbers are grouped by file and represent every matching source line.

Visibility tags refer to the selected supermarket tenant experience:
- `Visible`: text can be rendered on an allowed supermarket surface.
- `Type-keyed`: shared surface selects the supermarket translation; cafe variants remain for other tenant types.
- `Gated`: cafe seed or route is not returned/rendered for supermarkets.
- `Code only`: identifiers, comments, algorithm rules, translation maps, or generated staging data; not rendered as supermarket copy.
- `Generic`: the match is ordinary retail/technical wording, not cafe wording.

## Before Task 2

| File | Hit lines | Supermarket visibility before the fix |
|---|---|---|
| `src/App.tsx` | 96, 630, 659, 1191 | Demo-name fallback and Take fallback were cafe-specific; Take was route-gated. Other matches are address/Top Bar comments. |
| `src/businessTypes.ts` | 46, 47, 54, 55, 138, 139 | Coffee/restaurant option copy was visible in onboarding; cafe route identifiers were configuration only. |
| `src/components/AddItemModal.tsx` | 128 | Visible: the product form exposed Coffee Beans for every tenant. |
| `src/components/CameraScannerModal.tsx` | 410 | Code only: laser-bar comment. |
| `src/components/ExcelTemplateHub.tsx` | 55, 56, 65, 75 | Gated: supermarket allow-list excludes Excel/catalog hub. |
| `src/components/ForbiddenScreen.tsx` | 12 | Generic: address-bar documentation in a code comment. |
| `src/components/Header.tsx` | 111, 143 | Generic: status/top-bar code comments. |
| `src/components/HistoryScreen.tsx` | 21 | Demo-name fallback; normal App call supplied the tenant name. Shared history copy was cafe-oriented. |
| `src/components/LandingPage.tsx` | 51, 57, 450 | Visible: cafe/roastery plan names and Barista demo role appeared on the public landing page. |
| `src/components/MLStockPredictionScreen.tsx` | 49, 206 | Tenant-name fallback was overridden by App; filter-bar comment is generic. |
| `src/components/Navigation.tsx` | 153, 186 | Generic: desktop/mobile navigation-bar comments. |
| `src/components/PendingSyncModal.tsx` | 134 | Generic: status-bar comment. |
| `src/components/RestaurantOnboardingWizard.tsx` | 73, 74, 76, 198, 199, 215, 216, 232, 266, 317, 335, 352, 411, 725, 809, 810, 812 | Visible: supermarket selection still showed cafe zones and defaulted to cafe seed products. |
| `src/components/StockLevelsScreen.tsx` | 78 | Generic: action-bar comment. |
| `src/components/TakeItemsScreen.tsx` | 23, 24, 52, 184, 326 | Gated: Take to Bar/Kitchen is not an allowed supermarket route. |
| `src/components/WasteInsights.tsx` | 21 | Code only: cafe category color mapping. |
| `src/components/WasteScreen.tsx` | 13, 168 | Visible: shared waste form offered a Bar / Counter reason. |
| `src/data/initialData.ts` | 38, 51, 60, 134, 137, 170, 175, 192, 221, 224, 243, 276, 292, 293, 308, 324, 374, 391, 407, 422, 438, 534, 550, 566, 582, 598, 694, 726, 817, 818, 821, 824, 837, 838, 839, 840, 841, 842, 843, 863, 864 | Visible in development: the same cafe inventory and activity defaults could be used for any tenant. |
| `src/i18n/keyMap.json` | 1625, 1629, 1834, 1883, 1914, 1915, 1920, 1921 | Code only: key map entries, not rendered directly. |
| `src/i18n/lookup.ts` | 31 | Code only: cafe category lookup. |
| `src/services/indexedDBService.ts` | 64 | Code only: Take-to-Bar/Kitchen comment. |
| `src/services/mlStockPredictionService.ts` | 147, 151 | Code only: category-specific algorithm branches. |
| `src/services/pdfReportService.ts` | 383 | Visible in shared History PDF export: Barista column label. |
| `src/services/printReportService.ts` | 354 | Visible in Arabic History PDF export: Barista column label. |
| `src/services/smartAuditService.ts` | 78, 83 | Gated: cafe-specific heuristics belong to the hidden Audit view. |
| `src/services/storageService.ts` | 417, 422, 469, 798, 816, 819, 820, 827, 828, 838, 849, 860 | Visible in development: cafe stock-out and waste fallbacks were returned for any empty tenant. |
| `src/types/content.ts` | 89 | Visible on the public landing page: “Bar Operating System.” |
| `src/types/stock.ts` | 65, 397 | Code only: comments/examples. |
| `locales/glossary.json` | 29, 30 | Glossary data, not directly rendered in the supermarket workflow. |
| `locales/.staging/agent-server/ar/enums.json` | 20 | Code only: generated staging bundle, not loaded by the app. |
| `locales/.staging/agent-server/en/enums.json` | 3, 6, 7, 8, 20 | Code only: generated staging bundle, not loaded by the app. |
| `locales/ar/documents.json` | 146 | Visible in Arabic History PDF export. |
| `locales/ar/enums.json` | 135, 181 | Visible: stock-out/waste labels included Bar / Counter. |
| `locales/ar/sales.json` | 126, 130 | Gated: Take screen destinations. |
| `locales/ar/shell.json` | 115, 157, 167, 198, 199, 204, 205 | Visible: cafe onboarding names, seed description, and zones. |
| `locales/en/admin.json` | 192, 241, 242, 413, 480 | Mixed: cafe plan/settings copy; Excel template is gated. |
| `locales/en/dashboard.json` | 4, 11, 23, 24 | Visible: audit, fast-moving category, and taken-to-bar labels. |
| `locales/en/documents.json` | 146, 158, 163, 181 | Visible: History PDF labels and depleted-stock notification. |
| `locales/en/enums.json` | 6, 8, 9, 10, 24, 135, 181 | Mixed: cafe Audit/Take labels gated; shared waste reason/category were visible. |
| `locales/en/navigation.json` | 59 | Gated: Take to Bar/Kitchen navigation label. |
| `locales/en/people.json` | 123 | Visible: Staff form placeholder said Barista. |
| `locales/en/sales.json` | 60, 61, 75, 126, 127, 130, 133, 136 | Mixed: History and print-label text shared; Take-specific labels gated. |
| `locales/en/shell.json` | 47, 53, 54, 55, 57, 116, 120, 158, 168, 172, 180, 193, 199, 200, 203, 204, 205, 206, 223, 288 | Visible: public landing/demo and onboarding included cafe wording. |
| `locales/en/stock.json` | 20, 32, 161, 238 | Mixed: Audit/Transfer copy gated; shared waste option visible. |
| `locales/en/superAdmin.json` | 266 | Generic: browser address-bar instruction. |
| `locales/en/sync.json` | 55 | Generic: browser address-bar instruction. |

## After Task 2

Final exact-term scan: 228 matching lines. Cafe-only content remains in source for cafe tenants; the table marks whether it can render for a supermarket tenant.

| File | Hit lines | Supermarket visibility after the fix |
|---|---|---|
| `src/App.tsx` | 634, 663, 1195 | Gated/comment: Take fallback is blocked; other matches are address/Top Bar code comments. |
| `src/businessTypes.ts` | 47, 48, 50, 56, 57, 59, 146, 147 | Type-keyed: cafe descriptions/allow-list identifiers remain for cafe options only; supermarket copy uses its own keys and allow-list. |
| `src/components/CameraScannerModal.tsx` | 410 | Generic code comment. |
| `src/components/ExcelTemplateHub.tsx` | 55, 56, 65, 75 | Gated: Excel/catalog hub is not allowed for supermarkets. |
| `src/components/ForbiddenScreen.tsx` | 12 | Generic code comment. |
| `src/components/Header.tsx` | 111, 143 | Generic status/top-bar code comments. |
| `src/components/LandingPage.tsx` | 51, 57, 71, 451 | Cafe names remain in default-plan comparison metadata; the public landing substitutes generic type-neutral plan names and badges for shipped default plans. The visible staff card is neutral. |
| `src/components/MLStockPredictionScreen.tsx` | 206 | Generic filter-bar comment. |
| `src/components/Navigation.tsx` | 153, 186 | Generic navigation-bar comments. |
| `src/components/PendingSyncModal.tsx` | 134 | Generic status-bar comment. |
| `src/components/RestaurantOnboardingWizard.tsx` | 55, 96, 97, 240, 241, 257, 258, 274, 308, 359, 377, 394, 453 | Type-keyed/gated: cafe plan names and seed literals are selected only for cafe types; supermarket uses retail plan names, departments, and opt-in demo products. |
| `src/components/StockLevelsScreen.tsx` | 85 | Generic action-bar comment. |
| `src/components/TakeItemsScreen.tsx` | 23, 24, 52, 184, 326 | Gated: cafe-only Take route. |
| `src/components/WasteInsights.tsx` | 21 | Code only: cafe category color mapping; supermarket has no cafe seed categories. |
| `src/components/WasteScreen.tsx` | 14, 30 | Gated/type-keyed: cafe reason options remain for cafe types; supermarket options exclude them and map legacy reasons to a neutral label. |
| `src/data/initialData.ts` | 39, 52, 61, 135, 138, 171, 176, 193, 222, 225, 244, 277, 293, 294, 309, 325, 375, 392, 408, 423, 439, 535, 551, 567, 583, 599, 695, 727, 818, 819, 822, 825, 842, 843, 844, 845, 846, 847, 848, 868, 869 | Gated: cafe sample tenant/catalog/activity remains available only to cafe defaults; supermarket fallback returns empty data. The original cafe plan records are preserved. |
| `src/data/supermarketSeed.ts` | 18, 73, 82 | Line 18 is the cafe-only category list; “Chocolate Bar” and “Kitchen Trash Bags” are generic supermarket product names. |
| `src/i18n/keyMap.json` | 1625, 1629, 1834, 1883, 1914, 1915, 1920, 1921 | Code only: retained key-map entries. |
| `src/i18n/lookup.ts` | 32 | Code only: cafe category lookup. |
| `src/services/indexedDBService.ts` | 64 | Code comment only. |
| `src/services/mlStockPredictionService.ts` | 147, 151 | Code only: category-specific prediction rules; supermarket product categories do not match these branches. |
| `src/services/smartAuditService.ts` | 78, 83 | Gated: hidden Audit route/cafe heuristics. |
| `src/services/storageService.ts` | 426, 431, 478, 810, 828, 831, 832, 839, 840, 850, 861, 872 | Gated: cafe activity seed code remains, but supermarket empty stores return no cafe stock-out/waste fallback. |
| `src/types/stock.ts` | 65, 397 | Code comments/examples only. |
| `locales/glossary.json` | 29, 30 | Glossary entries, not rendered by the supermarket workflow. |
| `locales/.staging/agent-server/ar/enums.json` | 20 | Generated staging data, not loaded by the app. |
| `locales/.staging/agent-server/en/enums.json` | 3, 6, 7, 8, 20 | Generated staging data, not loaded by the app. |
| `locales/ar/documents.json` | 146 | Old Barista PDF key is no longer called; shared History PDF uses type-specific shell keys. |
| `locales/ar/enums.json` | 141, 187 | Cafe-only destination/waste keys; supermarket waste reasons use type-specific keys. |
| `locales/ar/sales.json` | 126, 130 | Gated Take destination labels. |
| `locales/ar/shell.json` | 115, 130, 131, 132, 133, 148, 149, 150, 151, 340, 350, 381, 382, 387, 388 | Type-keyed cafe copy remains for cafe tenants; supermarket onboarding/shared screens select supermarket translations. |
| `locales/en/admin.json` | 192, 241, 242, 413, 480 | Cafe plan names are retained for cafe billing; the Excel template route is hidden from supermarkets. |
| `locales/en/dashboard.json` | 4, 11, 23, 24 | Old cafe Dashboard keys are no longer called; shared Dashboard selects type-specific copy. |
| `locales/en/documents.json` | 146, 158, 163, 181 | Old cafe History PDF/depleted-stock keys are not used for supermarket; History PDF and notifications select type-specific copy. |
| `locales/en/enums.json` | 6, 8, 9, 10, 24, 141, 187 | Cafe Audit/Take/waste/category keys; supermarket UI uses its own category list and reason labels. |
| `locales/en/navigation.json` | 59 | Gated Take navigation label. |
| `locales/en/people.json` | 123 | Old cafe placeholder is no longer called; Team screen uses a business-type key. |
| `locales/en/sales.json` | 60, 61, 75, 126, 127, 130, 133, 136 | Old History keys are no longer called; label-print/Take strings are on the gated Take route. |
| `locales/en/shell.json` | 116, 120, 131, 132, 133, 134, 140, 149, 150, 151, 152, 187, 188, 189, 190, 191, 192, 194, 203, 204, 205, 233, 234, 241, 242, 243, 250, 251, 254, 292, 293, 299, 341, 351, 355, 363, 376, 382, 383, 386, 387, 388, 389 | Type-keyed copy: cafe terms are selected only for cafe tenants; supermarket landing/onboarding/dashboard/history/settings/notification/PDF and billing use retail-neutral keys. |
| `locales/en/stock.json` | 20, 32, 155, 161 | Audit/Transfer copy is gated; supermarket waste reasons use the per-type list. |
| `locales/en/superAdmin.json` | 266 | Generic browser address-bar instruction. |
| `locales/en/sync.json` | 55 | Generic browser address-bar instruction. |

The after list contains no supermarket-selected cafe copy. Remaining cafe terms are type-gated, not loaded seed data, stale/unreferenced translations, code/comments, or generic retail terms such as “Chocolate Bar.” A supplementary broad `cafe|coffee|roast` scan found 203 lines, chiefly identifiers, cafe-only sample data, cafe presentation variants, and generic/default code paths.
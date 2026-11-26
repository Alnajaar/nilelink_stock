-- The shipped landing defaults moved on, but the seeded site_content row kept
-- the older marketing copy. LandingPage only translates values that still
-- match DEFAULT_PUBLIC_SITE_CONTENT, so the stale seed left the hero in English
-- while the rest of the Arabic page was translated. Sync the known legacy
-- values only: administrator-edited copy never matches these guards and is
-- preserved. Applied to both the draft and the published payload.
UPDATE site_content
SET draft_json = json_set(
  draft_json,
  '$.tagline', CASE
    WHEN json_extract(draft_json, '$.tagline') = 'Cafe & Restaurant Inventory SaaS'
    THEN 'Retail and hospitality inventory'
    ELSE json_extract(draft_json, '$.tagline')
  END,
  '$.heroEyebrow', CASE
    WHEN json_extract(draft_json, '$.heroEyebrow') = 'Built Exclusively for Coffee Shops, Roasteries & Restaurant Chains'
    THEN 'Inventory and checkout tools for retail and hospitality teams'
    ELSE json_extract(draft_json, '$.heroEyebrow')
  END,
  '$.headline', CASE
    WHEN json_extract(draft_json, '$.headline') = 'Smarter stock management for hospitality teams'
    THEN 'Stock control for every kind of store'
    ELSE json_extract(draft_json, '$.headline')
  END,
  '$.description', CASE
    WHEN json_extract(draft_json, '$.description') = 'Control inventory, reduce waste, and give your team clearer day-to-day operations.'
    THEN 'Track products, receive deliveries, run checkout, and coordinate your team from one workspace.'
    ELSE json_extract(draft_json, '$.description')
  END,
  '$.pricingDescription', CASE
    WHEN json_extract(draft_json, '$.pricingDescription') = 'Compare plans for single-location cafes and growing hospitality teams, with limits that fit your current operation.'
    THEN 'Compare flexible plans for one location or growing retail and hospitality operations.'
    ELSE json_extract(draft_json, '$.pricingDescription')
  END,
  '$.featuresHeadline', CASE
    WHEN json_extract(draft_json, '$.featuresHeadline') = 'The Next-Gen Bar Operating System'
    THEN 'Retail and hospitality operations in one workspace'
    ELSE json_extract(draft_json, '$.featuresHeadline')
  END,
  '$.featuresDescription', CASE
    WHEN json_extract(draft_json, '$.featuresDescription') = 'Every detail is tuned for speed, accountability, and reliability in busy service shifts.'
    THEN 'Tools for accurate stock, fast checkout, and clear team operations.'
    ELSE json_extract(draft_json, '$.featuresDescription')
  END,
  '$.featureCards', json(CASE
    WHEN json_extract(draft_json, '$.featureCards') = json_array(
      json_object('title', 'ML Predictive Stock Restock', 'description', 'Machine learning analyzes historical usage and suggests reorder quantities before items run out.'),
      json_object('title', 'Smart Shrinkage & Theft Audit', 'description', 'Compare physical counts with stock movement records to identify unexplained variances.'),
      json_object('title', 'Web Push Notification Service', 'description', 'Send background push notifications to administrators when important stock events occur.'),
      json_object('title', 'Branded Tax & Payroll PDFs', 'description', 'Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration.'),
      json_object('title', 'Offline Inventory Queue', 'description', 'Continue recording inventory changes offline and synchronize them when the connection returns.'),
      json_object('title', 'Cloudflare Edge Deployment', 'description', 'Run the application on Cloudflare Pages and Workers with globally distributed delivery.')
    )
    THEN json_array(
      json_object('title', 'ML Predictive Stock Restock', 'description', 'Machine learning analyzes historical usage and suggests reorder quantities before items run out.'),
      json_object('title', 'Smart Shrinkage & Theft Audit', 'description', 'Compare physical counts with stock movement records to identify unexplained variances.'),
      json_object('title', 'Web Push Notification Service', 'description', 'Send background push notifications to administrators when important stock events occur.'),
      json_object('title', 'Branded Tax & Payroll PDFs', 'description', 'Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration.'),
      json_object('title', 'Offline Inventory Queue', 'description', 'Continue recording inventory changes offline and synchronize them when the connection returns.')
    )
    ELSE json_extract(draft_json, '$.featureCards')
  END),
  '$.footerTagline', CASE
    WHEN json_extract(draft_json, '$.footerTagline') = 'Multi-Tenant Cafe & Restaurant SaaS'
    THEN 'Multi-Tenant Inventory SaaS'
    ELSE json_extract(draft_json, '$.footerTagline')
  END,
  '$.pageLabels', json_set(
    json_extract(draft_json, '$.pageLabels'),
    '$.popularPlanBadge', CASE
      WHEN json_extract(draft_json, '$.pageLabels.popularPlanBadge') = 'MOST POPULAR FOR BUSY CAFES'
      THEN 'POPULAR FOR GROWING TEAMS'
      ELSE json_extract(draft_json, '$.pageLabels.popularPlanBadge')
    END
  ),
  '$.branchPreview', json_set(
    json_extract(draft_json, '$.branchPreview'),
    '$.singleBranchName', CASE
      WHEN json_extract(draft_json, '$.branchPreview.singleBranchName') = 'Sample Cafe'
      THEN 'Sample Store'
      ELSE json_extract(draft_json, '$.branchPreview.singleBranchName')
    END
  )
),
published_json = json_set(
  published_json,
  '$.tagline', CASE
    WHEN json_extract(published_json, '$.tagline') = 'Cafe & Restaurant Inventory SaaS'
    THEN 'Retail and hospitality inventory'
    ELSE json_extract(published_json, '$.tagline')
  END,
  '$.heroEyebrow', CASE
    WHEN json_extract(published_json, '$.heroEyebrow') = 'Built Exclusively for Coffee Shops, Roasteries & Restaurant Chains'
    THEN 'Inventory and checkout tools for retail and hospitality teams'
    ELSE json_extract(published_json, '$.heroEyebrow')
  END,
  '$.headline', CASE
    WHEN json_extract(published_json, '$.headline') = 'Smarter stock management for hospitality teams'
    THEN 'Stock control for every kind of store'
    ELSE json_extract(published_json, '$.headline')
  END,
  '$.description', CASE
    WHEN json_extract(published_json, '$.description') = 'Control inventory, reduce waste, and give your team clearer day-to-day operations.'
    THEN 'Track products, receive deliveries, run checkout, and coordinate your team from one workspace.'
    ELSE json_extract(published_json, '$.description')
  END,
  '$.pricingDescription', CASE
    WHEN json_extract(published_json, '$.pricingDescription') = 'Compare plans for single-location cafes and growing hospitality teams, with limits that fit your current operation.'
    THEN 'Compare flexible plans for one location or growing retail and hospitality operations.'
    ELSE json_extract(published_json, '$.pricingDescription')
  END,
  '$.featuresHeadline', CASE
    WHEN json_extract(published_json, '$.featuresHeadline') = 'The Next-Gen Bar Operating System'
    THEN 'Retail and hospitality operations in one workspace'
    ELSE json_extract(published_json, '$.featuresHeadline')
  END,
  '$.featuresDescription', CASE
    WHEN json_extract(published_json, '$.featuresDescription') = 'Every detail is tuned for speed, accountability, and reliability in busy service shifts.'
    THEN 'Tools for accurate stock, fast checkout, and clear team operations.'
    ELSE json_extract(published_json, '$.featuresDescription')
  END,
  '$.featureCards', json(CASE
    WHEN json_extract(published_json, '$.featureCards') = json_array(
      json_object('title', 'ML Predictive Stock Restock', 'description', 'Machine learning analyzes historical usage and suggests reorder quantities before items run out.'),
      json_object('title', 'Smart Shrinkage & Theft Audit', 'description', 'Compare physical counts with stock movement records to identify unexplained variances.'),
      json_object('title', 'Web Push Notification Service', 'description', 'Send background push notifications to administrators when important stock events occur.'),
      json_object('title', 'Branded Tax & Payroll PDFs', 'description', 'Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration.'),
      json_object('title', 'Offline Inventory Queue', 'description', 'Continue recording inventory changes offline and synchronize them when the connection returns.'),
      json_object('title', 'Cloudflare Edge Deployment', 'description', 'Run the application on Cloudflare Pages and Workers with globally distributed delivery.')
    )
    THEN json_array(
      json_object('title', 'ML Predictive Stock Restock', 'description', 'Machine learning analyzes historical usage and suggests reorder quantities before items run out.'),
      json_object('title', 'Smart Shrinkage & Theft Audit', 'description', 'Compare physical counts with stock movement records to identify unexplained variances.'),
      json_object('title', 'Web Push Notification Service', 'description', 'Send background push notifications to administrators when important stock events occur.'),
      json_object('title', 'Branded Tax & Payroll PDFs', 'description', 'Export formatted reports for business records. Statutory tax and payroll compliance depend on local configuration.'),
      json_object('title', 'Offline Inventory Queue', 'description', 'Continue recording inventory changes offline and synchronize them when the connection returns.')
    )
    ELSE json_extract(published_json, '$.featureCards')
  END),
  '$.footerTagline', CASE
    WHEN json_extract(published_json, '$.footerTagline') = 'Multi-Tenant Cafe & Restaurant SaaS'
    THEN 'Multi-Tenant Inventory SaaS'
    ELSE json_extract(published_json, '$.footerTagline')
  END,
  '$.pageLabels', json_set(
    json_extract(published_json, '$.pageLabels'),
    '$.popularPlanBadge', CASE
      WHEN json_extract(published_json, '$.pageLabels.popularPlanBadge') = 'MOST POPULAR FOR BUSY CAFES'
      THEN 'POPULAR FOR GROWING TEAMS'
      ELSE json_extract(published_json, '$.pageLabels.popularPlanBadge')
    END
  ),
  '$.branchPreview', json_set(
    json_extract(published_json, '$.branchPreview'),
    '$.singleBranchName', CASE
      WHEN json_extract(published_json, '$.branchPreview.singleBranchName') = 'Sample Cafe'
      THEN 'Sample Store'
      ELSE json_extract(published_json, '$.branchPreview.singleBranchName')
    END
  )
),
version = version + 1,
updated_at = datetime('now')
WHERE id = 'landing';

UPDATE site_content
SET draft_json = json_set(draft_json, '$.brandName', 'NileLink Stock'),
    published_json = json_set(published_json, '$.brandName', 'NileLink Stock'),
    version = version + 1,
    updated_at = datetime('now')
WHERE id = 'landing';

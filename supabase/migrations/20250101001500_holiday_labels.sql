-- Holiday labels: split holidays by destination. A listing can carry any number of labels,
-- so a UK break is "holidays" + "uk-holidays", a trip abroad "holidays" + "foreign-holidays".
-- The same rows are in seed.sql (same ids, ON CONFLICT DO NOTHING); this migration adds them
-- to databases that were seeded before.
INSERT INTO labels (id, slug, name, icon, display_order) VALUES
  ('00000000-0000-4000-a000-000000000012', 'uk-holidays', 'UK Holidays', 'plane', 12),
  ('00000000-0000-4000-a000-000000000013', 'foreign-holidays', 'Foreign Holidays', 'plane', 13)
ON CONFLICT (slug) DO NOTHING;

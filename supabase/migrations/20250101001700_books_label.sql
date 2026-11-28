-- Books label: books, e-readers' content and magazines get their own label instead of Other.
-- The same row is in seed.sql (same id, ON CONFLICT DO NOTHING); this migration adds it
-- to databases that were seeded before.
INSERT INTO labels (id, slug, name, icon, display_order) VALUES
  ('00000000-0000-4000-a000-000000000014', 'books', 'Books', 'book-open', 14)
ON CONFLICT (slug) DO NOTHING;

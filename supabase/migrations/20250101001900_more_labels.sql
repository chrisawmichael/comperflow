-- More prize labels, chosen by comparing two UK comping directories: health & beauty, fashion &
-- jewellery, pets, sports & outdoors, hobbies & crafts. Two labels are widened by name only (slugs
-- unchanged): cars covers bikes and other transport, books covers films, music and magazines.
-- The same rows are in seed.sql (same ids); this migration brings databases seeded before up to date.
INSERT INTO labels (id, slug, name, icon, display_order) VALUES
  ('00000000-0000-4000-a000-000000000015', 'health-beauty', 'Health & Beauty', 'heart', 15),
  ('00000000-0000-4000-a000-000000000016', 'fashion', 'Fashion & Jewellery', 'shopping-bag', 16),
  ('00000000-0000-4000-a000-000000000017', 'pets', 'Pets', 'paw', 17),
  ('00000000-0000-4000-a000-000000000018', 'sports-outdoors', 'Sports & Outdoors', 'trophy', 18),
  ('00000000-0000-4000-a000-000000000019', 'hobbies-crafts', 'Hobbies & Crafts', 'scissors', 19)
ON CONFLICT (slug) DO NOTHING;

UPDATE labels SET name = 'Cars & Transport' WHERE slug = 'cars';
UPDATE labels SET name = 'Books & Entertainment' WHERE slug = 'books';

-- Reference data the app needs to work. No sample competitions: capture pages
-- with the extension, or load database/tests/sample-data.sql by hand if wanted.
-- Run automatically by `supabase db reset` (see [db.seed] in supabase/config.toml)
-- and by `npm run db:apply` for the test database, after the migrations.
-- Contents: the label / competition-type / forum catalogues. Users come from
-- Supabase Auth (a trigger creates their profile), so none are seeded here.


-- 2. Labels
INSERT INTO labels (id, slug, name, icon, display_order) VALUES
  ('00000000-0000-4000-a000-000000000001', 'cash', 'Cash & Currency', 'banknotes', 1),
  ('00000000-0000-4000-a000-000000000002', 'cars', 'Cars & Transport', 'car', 2),
  ('00000000-0000-4000-a000-000000000003', 'holidays', 'Holidays & Travel', 'plane', 3),
  ('00000000-0000-4000-a000-000000000004', 'tech', 'Tech & Gadgets', 'device-phone', 4),
  ('00000000-0000-4000-a000-000000000005', 'gaming', 'Gaming & Consoles', 'puzzle-piece', 5),
  ('00000000-0000-4000-a000-000000000006', 'food-drink', 'Food & Drink', 'cup', 6),
  ('00000000-0000-4000-a000-000000000007', 'vouchers', 'Vouchers & Gift Cards', 'ticket', 7),
  ('00000000-0000-4000-a000-000000000008', 'tickets', 'Tickets & Days Out', 'calendar', 8),
  ('00000000-0000-4000-a000-000000000009', 'home-garden', 'Home & Garden', 'home', 9),
  ('00000000-0000-4000-a000-000000000010', 'family', 'Family & Kids', 'users', 10),
  ('00000000-0000-4000-a000-000000000011', 'other', 'Other', 'sparkles', 11),
  ('00000000-0000-4000-a000-000000000012', 'uk-holidays', 'UK Holidays', 'plane', 12),
  ('00000000-0000-4000-a000-000000000013', 'foreign-holidays', 'Foreign Holidays', 'plane', 13),
  ('00000000-0000-4000-a000-000000000014', 'books', 'Books & Entertainment', 'book-open', 14),
  ('00000000-0000-4000-a000-000000000015', 'health-beauty', 'Health & Beauty', 'heart', 15),
  ('00000000-0000-4000-a000-000000000016', 'fashion', 'Fashion & Jewellery', 'shopping-bag', 16),
  ('00000000-0000-4000-a000-000000000017', 'pets', 'Pets', 'paw', 17),
  ('00000000-0000-4000-a000-000000000018', 'sports-outdoors', 'Sports & Outdoors', 'trophy', 18),
  ('00000000-0000-4000-a000-000000000019', 'hobbies-crafts', 'Hobbies & Crafts', 'scissors', 19)
ON CONFLICT (slug) DO NOTHING;

-- 3. Competition Types
INSERT INTO competition_types (id, slug, name, description) VALUES
  ('00000000-0000-4000-b000-000000000001', 'simple-form', 'Simple Web Form', 'Direct online entry form on promoter website'),
  ('00000000-0000-4000-b000-000000000002', 'gleam', 'Gleam', 'Gleam.io sweepstakes widget'),
  ('00000000-0000-4000-b000-000000000003', 'rafflecopter', 'Rafflecopter', 'Rafflecopter widget entry'),
  ('00000000-0000-4000-b000-000000000004', 'facebook', 'Facebook', 'Like, comment or share on Facebook'),
  ('00000000-0000-4000-b000-000000000005', 'instagram', 'Instagram', 'Follow, tag or story repost on Instagram'),
  ('00000000-0000-4000-b000-000000000006', 'twitter', 'Twitter / X', 'Follow & repost on X'),
  ('00000000-0000-4000-b000-000000000007', 'postal', 'Postal Entry', 'Postcard or postal mail entry'),
  ('00000000-0000-4000-b000-000000000008', 'app', 'App Only', 'Entry restricted to promoter mobile application')
ON CONFLICT (slug) DO NOTHING;

-- 4. Forums (Sources where competitions are posted/discovered)
INSERT INTO forums (id, slug, name, base_url) VALUES
  ('00000000-0000-4000-c000-000000000001', 'mse', 'MoneySavingExpert', 'https://forums.moneysavingexpert.com'),
  ('00000000-0000-4000-c000-000000000002', 'loquax', 'Loquax', 'https://www.loquax.co.uk'),
  ('00000000-0000-4000-c000-000000000003', 'hukd', 'HotUKDeals', 'https://www.hotukdeals.com')
ON CONFLICT (slug) DO NOTHING;

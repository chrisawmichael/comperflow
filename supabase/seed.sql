-- Demo data for local development and end-to-end tests.
-- Run automatically by `supabase db reset` (see [db.seed] in supabase/config.toml)
-- and by `npm run db:apply` for the test database. It runs after both
-- migrations, so the schema and api_* functions already exist.
-- Contents: one demo user, the label / competition-type / forum catalogues,
-- sample listings in several statuses, forum sources, channels, comments and
-- tracking rows. The demo user's id is the DEMO_USER_ID the public app uses
-- until real sign-in replaces it.
-- Deterministic IDs let journeys and specs reference rows without querying first.
-- End dates are relative to the day the seed runs.

-- 1. Demo User
INSERT INTO users (id, email, display_name)
VALUES ('00000000-0000-4000-8000-000000000001', 'demo@comp-pulse.local', 'Demo Comper')
ON CONFLICT (email) DO NOTHING;

-- 2. Labels
INSERT INTO labels (id, slug, name, icon, display_order) VALUES
  ('00000000-0000-4000-a000-000000000001', 'cash', 'Cash & Currency', 'banknotes', 1),
  ('00000000-0000-4000-a000-000000000002', 'cars', 'Cars & Automotive', 'car', 2),
  ('00000000-0000-4000-a000-000000000003', 'holidays', 'Holidays & Travel', 'plane', 3),
  ('00000000-0000-4000-a000-000000000004', 'tech', 'Tech & Gadgets', 'device-phone', 4),
  ('00000000-0000-4000-a000-000000000005', 'gaming', 'Gaming & Consoles', 'puzzle-piece', 5),
  ('00000000-0000-4000-a000-000000000006', 'food-drink', 'Food & Drink', 'cup', 6),
  ('00000000-0000-4000-a000-000000000007', 'vouchers', 'Vouchers & Gift Cards', 'ticket', 7),
  ('00000000-0000-4000-a000-000000000008', 'tickets', 'Tickets & Days Out', 'calendar', 8),
  ('00000000-0000-4000-a000-000000000009', 'home-garden', 'Home & Garden', 'home', 9),
  ('00000000-0000-4000-a000-000000000010', 'family', 'Family & Kids', 'users', 10),
  ('00000000-0000-4000-a000-000000000011', 'other', 'Other', 'sparkles', 11)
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

-- 5. Competitions
WITH source (id, title, description, url, offset_days, category, comp_type, frequency,
             prize_value, prize_description, question, answer, status) AS (
VALUES
  ('20000000-0000-4000-8000-000000000001', '£5,000 Cash Giveaway (Acme)',
   'Answer one question to be in with a chance of winning five thousand pounds in cash.',
   'https://seed.comp-pulse.test/win-5000-cash?utm_source=newsletter', 7, 'cash', 'simple-form', 'one-off', 5000,
   '£5,000 cash transferred by bank transfer.', 'What is the capital of the UK?', 'London', 'live'),

  ('20000000-0000-4000-8000-000000000002', 'Win a Brand New Electric Car',
   'A fully electric hatchback, insured for a year, delivered to your door.',
   'https://seed.comp-pulse.test/win-electric-car', 21, 'cars', 'simple-form', 'one-off', 32000,
   'One electric hatchback plus one year of insurance.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000003', 'Ultimate Family Holiday to Spain',
   'Seven nights all-inclusive for a family of four on the Costa del Sol.',
   'https://seed.comp-pulse.test/spain-family-holiday', 14, 'holidays', 'simple-form', 'one-off', 4500,
   'Seven nights all-inclusive for four people.', 'How many nights is the holiday?', '7', 'live'),

  ('20000000-0000-4000-8000-000000000004', 'Nintendo Switch 2 Bundle',
   'A console, two controllers and three games. Enter daily for extra chances.',
   'https://seed.comp-pulse.test/switch-2-bundle', 3, 'gaming', 'gleam', 'daily', 429.99,
   'Nintendo Switch 2 with controllers and three games.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000005', '£250 Amazon Voucher',
   'A quarter of a thousand pounds to spend on whatever you like.',
   'https://seed.comp-pulse.test/amazon-250', 5, 'vouchers', 'simple-form', 'one-off', 250,
   '£250 Amazon gift card.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000006', '65" OLED TV',
   'The centrepiece of your living room, just in time for the new season.',
   'https://seed.comp-pulse.test/oled-tv', 10, 'tech', 'simple-form', 'one-off', 1899,
   'One 65-inch OLED television.', 'What size is the TV?', '65 inch', 'live'),

  ('20000000-0000-4000-8000-000000000007', 'Weekend for Two in Paris',
   'Eurostar tickets, two nights in a boutique hotel and dinner for two.',
   'https://seed.comp-pulse.test/paris-weekend', 30, 'holidays', 'instagram', 'one-off', 1200,
   'Two nights in Paris for two people.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000008', 'Coffee for a Year',
   'A monthly coffee subscription delivered straight to your kitchen.',
   'https://seed.comp-pulse.test/coffee-year', 2, 'food-drink', 'simple-form', 'one-off', 480,
   'Twelve months of coffee beans.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000009', 'Garden Makeover Bundle',
   'Everything you need to transform an unloved patch of grass into a garden.',
   'https://seed.comp-pulse.test/garden-makeover', 45, 'home-garden', 'simple-form', 'one-off', 2500,
   'Furniture, plants and tools worth £2,500.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000010', 'Family Ticket to Alton Towers',
   'A day out for four at the UK''s biggest theme park.',
   'https://seed.comp-pulse.test/alton-towers', 9, 'tickets', 'facebook', 'one-off', 180,
   'Four day tickets to Alton Towers.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000011', 'Win a £1,000 John Lewis Gift Card',
   'A four-figure gift card for the home department.',
   'https://seed.comp-pulse.test/john-lewis-1000', 18, 'vouchers', 'simple-form', 'one-off', 1000,
   '£1,000 John Lewis gift card.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000012', 'Dyson Airwrap Styling Set',
   'The complete Airwrap set with all attachments.',
   'https://seed.comp-pulse.test/dyson-airwrap', 12, 'tech', 'instagram', 'one-off', 479,
   'Dyson Airwrap complete set.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000013', 'Two Tickets to Glastonbury 2027',
   'Two general admission tickets for the festival.',
   'https://seed.comp-pulse.test/glastonbury-2027', 60, 'tickets', 'twitter', 'one-off', 700,
   'Two Glastonbury tickets.', 'Which festival is this for?', 'Glastonbury', 'pending'),

  ('20000000-0000-4000-8000-000000000014', '£10,000 Dream Kitchen',
   'A complete kitchen refit worth ten thousand pounds.',
   'https://seed.comp-pulse.test/dream-kitchen', 40, 'home-garden', 'simple-form', 'one-off', 10000,
   'Kitchen refit to the value of £10,000.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000015', 'Free iPhone 17 Giveaway',
   'A prize that never existed, from a promoter that never answered.',
   'https://seed.comp-pulse.test/suspicious-iphone', 25, 'tech', 'simple-form', 'one-off', 999,
   'iPhone 17 Pro.', NULL, NULL, 'rejected'),

  ('20000000-0000-4000-8000-000000000016', 'Christmas Hamper',
   'A festive hamper from last season.',
   'https://seed.comp-pulse.test/christmas-hamper', -30, 'food-drink', 'simple-form', 'one-off', 150,
   'Festive hamper.', NULL, NULL, 'archived')
),
upserted AS (
  INSERT INTO competitions (
    id, title, title_norm, description, url, canonical_url, url_hash,
    end_date, competition_type_id, entry_frequency,
    prize_value, prize_description, entry_question, entry_answer, status, source, published_at
  )
  SELECT
    s.id::uuid,
    s.title,
    competition_title_key(s.title),
    s.description,
    s.url,
    canonicalize_url(s.url),
    url_sha256(s.url),
    current_date + s.offset_days,
    (SELECT id FROM competition_types WHERE slug = s.comp_type),
    s.frequency,
    s.prize_value,
    s.prize_description,
    s.question,
    s.answer,
    s.status::competition_status,
    'seed',
    CASE WHEN s.status = 'live' THEN now() - interval '2 days' ELSE NULL END
  FROM source s
  ON CONFLICT (id) DO NOTHING
  RETURNING id
)
-- The seeded category becomes the primary label. Labels are attached from the
-- source rows rather than the insert's RETURNING set so re-running the seed on
-- an existing volume still repairs any missing label links.
INSERT INTO competition_labels (competition_id, label_id)
SELECT s.id::uuid, lbl.id
FROM source s
JOIN labels lbl ON lbl.slug = s.category
ON CONFLICT DO NOTHING;

-- A few listings genuinely belong in more than one place.
INSERT INTO competition_labels (competition_id, label_id)
SELECT m.competition_id::uuid, lbl.id
FROM (VALUES
  ('20000000-0000-4000-8000-000000000001', 'family'),
  ('20000000-0000-4000-8000-000000000004', 'tech'),
  ('20000000-0000-4000-8000-000000000005', 'cash'),
  ('20000000-0000-4000-8000-000000000010', 'family'),
  ('20000000-0000-4000-8000-000000000013', 'holidays')
) AS m(competition_id, slug)
JOIN labels lbl ON lbl.slug = m.slug
ON CONFLICT DO NOTHING;

-- 6. Forum Sources (demonstrating competitions discovered across MSE, Loquax, and HUKD)
INSERT INTO competition_forums (competition_id, forum_id, thread_url, thread_title, discovered_at) VALUES
  ('20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-c000-000000000001',
   'https://forums.moneysavingexpert.com/discussion/6500001/e-07-11-win-5000-cash',
   'E: 07/11 Win £5,000 Cash [Acme]',
   now() - interval '2 days'),
  ('20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-c000-000000000002',
   'https://www.loquax.co.uk/competitions/win-5000-cash-acme.html',
   'Acme Competitions: Win £5,000 Cash',
   now() - interval '1 day'),
  ('20000000-0000-4000-8000-000000000004',
   '00000000-0000-4000-c000-000000000001',
   'https://forums.moneysavingexpert.com/discussion/6500004/e-03-11-daily-win-switch-2',
   'E: 03/11 (Daily) Win a Nintendo Switch 2 Bundle',
   now() - interval '3 days'),
  ('20000000-0000-4000-8000-000000000004',
   '00000000-0000-4000-c000-000000000003',
   'https://www.hotukdeals.com/deals/free-competition-win-nintendo-switch-2',
   'Win a Nintendo Switch 2 Bundle (Daily Entry)',
   now() - interval '2 days')
ON CONFLICT (competition_id, forum_id, thread_url) DO NOTHING;

-- 7. Competition Channels (mirrors & alternate entry links)
INSERT INTO competition_channels (competition_id, url, canonical_url, url_hash, source)
SELECT c.id, c.url, c.canonical_url, c.url_hash, c.source
FROM competitions c
WHERE c.id::text LIKE '20000000-0000-4000-8000-%'
ON CONFLICT (url_hash) DO NOTHING;

-- A mirror the Tier 1 funnel folded onto the Nintendo listing. Two channels on
-- one competition is what `mergedChannels` and the detail API report on.
INSERT INTO competition_channels (id, competition_id, url, canonical_url, url_hash, source)
VALUES (
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000004',
  'https://mirror.example.net/switch-bundle?utm_source=mirror',
  canonicalize_url('https://mirror.example.net/switch-bundle?utm_source=mirror'),
  url_sha256('https://mirror.example.net/switch-bundle?utm_source=mirror'),
  'mirror'
)
ON CONFLICT (url_hash) DO NOTHING;

-- 8. User Comments and Discussion Threads
INSERT INTO competition_comments (id, competition_id, user_id, parent_id, content, is_pinned, created_at) VALUES
  ('40000000-0000-4000-8000-000000000001',
   '20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000001',
   NULL,
   'Answer is London. Closes at 23:59 on the closing date.',
   true,
   now() - interval '1 day'),
  ('40000000-0000-4000-8000-000000000002',
   '20000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000001',
   'Confirmed, just received the confirmation email after submitting.',
   false,
   now() - interval '18 hours')
ON CONFLICT (id) DO NOTHING;

-- 9. Tri-state Tracking (entered, ignored, neutral)
INSERT INTO competition_tracking (user_id, competition_id, state) VALUES
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 'entered'),
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000005', 'ignored'),
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000007', 'entered')
ON CONFLICT (user_id, competition_id) DO NOTHING;

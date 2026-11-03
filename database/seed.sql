-- Demo data for local development and end-to-end tests.
-- Deterministic IDs let journeys and specs reference rows without querying first.
-- End dates are relative to the day the seed runs.

INSERT INTO users (id, email, display_name)
VALUES ('00000000-0000-4000-8000-000000000001', 'demo@comp-pulse.local', 'Demo Comper')
ON CONFLICT (email) DO NOTHING;

INSERT INTO promoters (id, name, name_norm) VALUES
  ('10000000-0000-4000-8000-000000000001', 'Acme Competitions', normalize_promoter('Acme Competitions')),
  ('10000000-0000-4000-8000-000000000002', 'Highstreet Rewards', normalize_promoter('Highstreet Rewards')),
  ('10000000-0000-4000-8000-000000000003', 'Trailblazer Media', normalize_promoter('Trailblazer Media')),
  ('10000000-0000-4000-8000-000000000004', 'Prize Partners Ltd', normalize_promoter('Prize Partners Ltd')),
  ('10000000-0000-4000-8000-000000000005', 'Green Leaf Publishing', normalize_promoter('Green Leaf Publishing'))
ON CONFLICT (name_norm) DO NOTHING;

INSERT INTO competitions (
  id, title, title_norm, promoter_id, description, url, canonical_url, url_hash,
  end_date, category, entry_frequency, prize_value, prize_description,
  entry_question, entry_answer, status, source, published_at
)
SELECT
  v.id::uuid,
  v.title,
  competition_title_key(v.title),
  v.promoter_id::uuid,
  v.description,
  v.url,
  canonicalize_url(v.url),
  url_sha256(v.url),
  current_date + v.offset_days,
  v.category,
  v.frequency,
  v.prize_value,
  v.prize_description,
  v.question,
  v.answer,
  v.status::competition_status,
  'seed',
  CASE WHEN v.status = 'live' THEN now() - interval '2 days' ELSE NULL END
FROM (VALUES
  ('20000000-0000-4000-8000-000000000001', '£5,000 Cash Giveaway', '10000000-0000-4000-8000-000000000001',
   'Answer one question to be in with a chance of winning five thousand pounds in cash.',
   'https://seed.comp-pulse.test/win-5000-cash?utm_source=newsletter', 7, 'cash', 'one-off', 5000,
   '£5,000 cash transferred by bank transfer.', 'What is the capital of the UK?', 'London', 'live'),

  ('20000000-0000-4000-8000-000000000002', 'Win a Brand New Electric Car', '10000000-0000-4000-8000-000000000003',
   'A fully electric hatchback, insured for a year, delivered to your door.',
   'https://seed.comp-pulse.test/win-electric-car', 21, 'cars', 'one-off', 32000,
   'One electric hatchback plus one year of insurance.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000003', 'Ultimate Family Holiday to Spain', '10000000-0000-4000-8000-000000000002',
   'Seven nights all-inclusive for a family of four on the Costa del Sol.',
   'https://seed.comp-pulse.test/spain-family-holiday', 14, 'holidays', 'one-off', 4500,
   'Seven nights all-inclusive for four people.', 'How many nights is the holiday?', '7', 'live'),

  ('20000000-0000-4000-8000-000000000004', 'Nintendo Switch 2 Bundle', '10000000-0000-4000-8000-000000000004',
   'A console, two controllers and three games. Enter daily for extra chances.',
   'https://seed.comp-pulse.test/switch-2-bundle', 3, 'gaming', 'daily', 429.99,
   'Nintendo Switch 2 with controllers and three games.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000005', '£250 Amazon Voucher', '10000000-0000-4000-8000-000000000001',
   'A quarter of a thousand pounds to spend on whatever you like.',
   'https://seed.comp-pulse.test/amazon-250', 5, 'vouchers', 'one-off', 250,
   '£250 Amazon gift card.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000006', '65" OLED TV', '10000000-0000-4000-8000-000000000004',
   'The centrepiece of your living room, just in time for the new season.',
   'https://seed.comp-pulse.test/oled-tv', 10, 'tech', 'one-off', 1899,
   'One 65-inch OLED television.', 'What size is the TV?', '65 inch', 'live'),

  ('20000000-0000-4000-8000-000000000007', 'Weekend for Two in Paris', '10000000-0000-4000-8000-000000000003',
   'Eurostar tickets, two nights in a boutique hotel and dinner for two.',
   'https://seed.comp-pulse.test/paris-weekend', 30, 'holidays', 'one-off', 1200,
   'Two nights in Paris for two people.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000008', 'Coffee for a Year', '10000000-0000-4000-8000-000000000005',
   'A monthly coffee subscription delivered straight to your kitchen.',
   'https://seed.comp-pulse.test/coffee-year', 2, 'food-drink', 'one-off', 480,
   'Twelve months of coffee beans.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000009', 'Garden Makeover Bundle', '10000000-0000-4000-8000-000000000005',
   'Everything you need to transform an unloved patch of grass into a garden.',
   'https://seed.comp-pulse.test/garden-makeover', 45, 'home-garden', 'one-off', 2500,
   'Furniture, plants and tools worth £2,500.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000010', 'Family Ticket to Alton Towers', '10000000-0000-4000-8000-000000000002',
   'A day out for four at the UK''s biggest theme park.',
   'https://seed.comp-pulse.test/alton-towers', 9, 'tickets', 'one-off', 180,
   'Four day tickets to Alton Towers.', NULL, NULL, 'live'),

  ('20000000-0000-4000-8000-000000000011', 'Win a £1,000 John Lewis Gift Card', '10000000-0000-4000-8000-000000000002',
   'A four-figure gift card for the home department.',
   'https://seed.comp-pulse.test/john-lewis-1000', 18, 'vouchers', 'one-off', 1000,
   '£1,000 John Lewis gift card.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000012', 'Dyson Airwrap Styling Set', '10000000-0000-4000-8000-000000000004',
   'The complete Airwrap set with all attachments.',
   'https://seed.comp-pulse.test/dyson-airwrap', 12, 'tech', 'one-off', 479,
   'Dyson Airwrap complete set.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000013', 'Two Tickets to Glastonbury 2027', '10000000-0000-4000-8000-000000000003',
   'Two general admission tickets for the festival.',
   'https://seed.comp-pulse.test/glastonbury-2027', 60, 'tickets', 'one-off', 700,
   'Two Glastonbury tickets.', 'Which festival is this for?', 'Glastonbury', 'pending'),

  ('20000000-0000-4000-8000-000000000014', '£10,000 Dream Kitchen', '10000000-0000-4000-8000-000000000001',
   'A complete kitchen refit worth ten thousand pounds.',
   'https://seed.comp-pulse.test/dream-kitchen', 40, 'home-garden', 'one-off', 10000,
   'Kitchen refit to the value of £10,000.', NULL, NULL, 'pending'),

  ('20000000-0000-4000-8000-000000000015', 'Free iPhone 17 Giveaway', '10000000-0000-4000-8000-000000000004',
   'A prize that never existed, from a promoter that never answered.',
   'https://seed.comp-pulse.test/suspicious-iphone', 25, 'tech', 'one-off', 999,
   'iPhone 17 Pro.', NULL, NULL, 'rejected'),

  ('20000000-0000-4000-8000-000000000016', 'Christmas Hamper', '10000000-0000-4000-8000-000000000005',
   'A festive hamper from last season.',
   'https://seed.comp-pulse.test/christmas-hamper', -30, 'food-drink', 'one-off', 150,
   'Festive hamper.', NULL, NULL, 'archived')
) AS v(id, title, promoter_id, description, url, offset_days, category, frequency,
       prize_value, prize_description, question, answer, status)
ON CONFLICT (id) DO NOTHING;

-- Every listing starts life with its primary entry channel.
INSERT INTO competition_channels (competition_id, url, canonical_url, url_hash, source)
SELECT c.id, c.url, c.canonical_url, c.url_hash, c.source
FROM competitions c
WHERE c.id::text LIKE '20000000-0000-4000-8000-%'
ON CONFLICT (url_hash) DO NOTHING;

-- A mirror that the Tier 1 funnel folded onto the Nintendo listing.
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

INSERT INTO competition_tracking (user_id, competition_id, state) VALUES
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 'entered'),
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000005', 'ignored'),
  ('00000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000007', 'entered')
ON CONFLICT (user_id, competition_id) DO NOTHING;

-- Email-entry competitions (for example a crossword whose answers are emailed) have no
-- web entry page. Their entry link is a mailto: URL with the required subject, so each
-- week's competition is a distinct listing:
--   mailto:crossword@radiotimes.com?subject=CROSSWORD%20WEEK%2049
-- canonicalize_url now accepts mailto:. Canonical form: lower-case address, subject kept
-- (percent-decoded, whitespace collapsed, re-encoded with only A-Z a-z 0-9 - _ . ~ left
-- bare), every other mailto field dropped. Mirrors libs/ingest-core/canonicalize.ts.
-- The web branch is unchanged from 20250101000100_functions.sql.

CREATE OR REPLACE FUNCTION canonicalize_mailto(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  rest text := regexp_replace(btrim(raw), '^mailto:', '', 'i');
  address text;
  query_part text := '';
  q_pos int := position('?' IN rest);
  param text;
  eq_pos int;
  raw_subject text := NULL;
  bytes bytea := '\x'::bytea;
  subject text;
  encoded text := '';
  i int;
  b int;
  ch text;
BEGIN
  IF q_pos > 0 THEN
    query_part := substr(rest, q_pos + 1);
    rest := substr(rest, 1, q_pos - 1);
  END IF;
  address := btrim(rest);
  IF address !~ '^[^[:space:]@<>,;?:%"()\[\]\\]+@[^[:space:]@<>,;?:%"()\[\]\\]+\.[^[:space:]@<>,;?:%"()\[\]\\]+$' THEN
    RAISE EXCEPTION 'Invalid URL: %', raw USING ERRCODE = '22023';
  END IF;
  FOREACH param IN ARRAY string_to_array(query_part, '&') LOOP
    eq_pos := position('=' IN param);
    IF eq_pos > 0 AND lower(substr(param, 1, eq_pos - 1)) = 'subject' THEN
      raw_subject := substr(param, eq_pos + 1);
      EXIT;
    END IF;
  END LOOP;
  IF raw_subject IS NULL THEN
    RETURN 'mailto:' || lower(address);
  END IF;
  raw_subject := replace(raw_subject, '+', ' ');
  i := 1;
  WHILE i <= length(raw_subject) LOOP
    IF substr(raw_subject, i, 1) = '%' THEN
      IF substr(raw_subject, i + 1, 2) !~ '^[0-9A-Fa-f]{2}$' THEN
        RAISE EXCEPTION 'Invalid URL: %', raw USING ERRCODE = '22023';
      END IF;
      bytes := bytes || decode(substr(raw_subject, i + 1, 2), 'hex');
      i := i + 3;
    ELSE
      bytes := bytes || convert_to(substr(raw_subject, i, 1), 'UTF8');
      i := i + 1;
    END IF;
  END LOOP;
  BEGIN
    subject := convert_from(bytes, 'UTF8');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Invalid URL: %', raw USING ERRCODE = '22023';
  END;
  subject := regexp_replace(subject, '[ \t\r\n]+', ' ', 'g');
  subject := regexp_replace(subject, '^ | $', '', 'g');
  IF subject = '' THEN
    RETURN 'mailto:' || lower(address);
  END IF;
  bytes := convert_to(subject, 'UTF8');
  FOR i IN 0 .. length(bytes) - 1 LOOP
    b := get_byte(bytes, i);
    ch := chr(b);
    IF b < 128 AND ch ~ '^[A-Za-z0-9_.~-]$' THEN
      encoded := encoded || ch;
    ELSE
      encoded := encoded || '%' || upper(lpad(to_hex(b), 2, '0'));
    END IF;
  END LOOP;
  RETURN 'mailto:' || lower(address) || '?subject=' || encoded;
END;
$$;

CREATE OR REPLACE FUNCTION canonicalize_url(raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  work text := btrim(coalesce(raw, ''));
  scheme text;
  rest text;
  authority text;
  path_part text;
  query_part text := '';
  host text;
  port text := '';
  out_path text;
  kept text[] := '{}';
  param text;
  key text;
  value text;
  slash_pos int;
  q_pos int;
  hash_pos int;
BEGIN
  IF work = '' THEN
    RAISE EXCEPTION 'Cannot canonicalize an empty URL' USING ERRCODE = '22023';
  END IF;

  hash_pos := position('#' IN work);
  IF hash_pos > 0 THEN
    work := substr(work, 1, hash_pos - 1);
  END IF;
  IF work ~* '^mailto:' THEN
    RETURN canonicalize_mailto(work);
  END IF;

  -- Mirrors the TypeScript guard: only http(s) and mailto: can identify a listing, so any
  -- other scheme is rejected rather than silently rewritten to https.
  IF work ~* '^[A-Za-z][A-Za-z0-9+.-]*:' THEN
    scheme := lower(split_part(work, ':', 1));
    IF scheme NOT IN ('http', 'https') THEN
      RAISE EXCEPTION 'Unsupported URL protocol: %', scheme USING ERRCODE = '22023';
    END IF;
    rest := substr(work, position(':' IN work) + 1);
    IF left(rest, 2) = '//' THEN
      rest := substr(rest, 3);
    END IF;
  ELSE
    scheme := 'https';
    rest := work;
  END IF;

  q_pos := position('?' IN rest);
  IF q_pos > 0 THEN
    query_part := substr(rest, q_pos + 1);
    rest := substr(rest, 1, q_pos - 1);
  END IF;

  slash_pos := position('/' IN rest);
  IF slash_pos > 0 THEN
    authority := substr(rest, 1, slash_pos - 1);
    path_part := substr(rest, slash_pos);
  ELSE
    authority := rest;
    path_part := '/';
  END IF;

  IF position(':' IN authority) > 0 THEN
    host := lower(substr(authority, 1, position(':' IN authority) - 1));
    port := substr(authority, position(':' IN authority) + 1);
    IF (scheme = 'http' AND port = '80') OR (scheme = 'https' AND port = '443') THEN
      port := '';
    END IF;
  ELSE
    host := lower(authority);
  END IF;

  IF host LIKE 'www.%' THEN
    host := substr(host, 5);
  END IF;

  IF host = '' THEN
    RAISE EXCEPTION 'URL has an empty host: %', raw USING ERRCODE = '22023';
  END IF;

  out_path := regexp_replace(path_part, '/+', '/', 'g');
  IF length(out_path) > 1 AND out_path LIKE '%/' THEN
    out_path := substr(out_path, 1, length(out_path) - 1);
  END IF;

  IF query_part <> '' THEN
    FOREACH param IN ARRAY string_to_array(query_part, '&') LOOP
      IF param <> '' THEN
        IF position('=' IN param) > 0 THEN
          key := substr(param, 1, position('=' IN param) - 1);
          value := substr(param, position('=' IN param) + 1);
        ELSE
          key := param;
          value := '';
        END IF;

        IF NOT (
          lower(key) = ANY(tracking_query_params())
          OR lower(key) LIKE 'utm_%'
        ) THEN
          IF value <> '' THEN
            kept := array_append(kept, key || '=' || value);
          ELSE
            kept := array_append(kept, key);
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF array_length(kept, 1) > 0 THEN
    SELECT array_agg(elem ORDER BY elem) INTO kept FROM unnest(kept) AS elem;
  END IF;

  RETURN scheme || '://' || host
    || CASE WHEN port <> '' THEN ':' || port ELSE '' END
    || out_path
    || CASE WHEN array_length(kept, 1) > 0 THEN '?' || array_to_string(kept, '&') ELSE '' END;
END;
$$;

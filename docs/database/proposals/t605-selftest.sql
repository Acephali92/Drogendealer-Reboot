-- Selbsttest für proposals/t605.sql (DB-Reviewer)
-- Voraussetzung: leere DB mit allen Migrationen von main, danach t605.sql.
-- Aufruf (aus docs/database/proposals/): psql "$URL" -v ON_ERROR_STOP=1 -f t605-selftest.sql
-- Simuliert die Zeit über den Parameter p_now; ROLLBACK am Ende.

-- Abbruch-Schutz: ein Fehler beendet das Skript sofort, auch ohne "-v ON_ERROR_STOP=1" beim Aufruf.
-- Sonst stünde am Ende trotz Fehler die Erfolgsmeldung da.
\set ON_ERROR_STOP on
\set QUIET on
\set VERBOSITY terse
\o /dev/null
BEGIN;

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF;
  RAISE NOTICE 'ok  %', p_msg;
END $$;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM !~ p_pattern THEN RAISE EXCEPTION 'FAIL: expected /%/ got %', p_pattern, SQLERRM; END IF;
    RAISE NOTICE 'ok  rejected: %', left(SQLERRM, 100); RETURN;
  END;
  RAISE EXCEPTION 'FAIL: accepted: %', p_sql;
END $$;

-- Hash-Hilfe nur für den Test (im Backend: HMAC mit Schlüssel aus der ENV)
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;

INSERT INTO "User" ("id","email","username","passwordHash","updatedAt","ageConfirmedAt") VALUES
  ('u_a','a@example.test','anna','x',now(),now()), ('u_b','b@example.test','bert','x',now(),now());

-- Zeitachse: T0 = 2027-01-01 12:00 UTC
INSERT INTO "RefreshToken" ("id","userId","tokenHash","expiresAt","ip","userAgent","ipHash","userAgentHash","createdAt") VALUES
  ('r_old',  'u_a','t1','2027-01-31 12:00','203.0.113.7','Firefox',pg_temp.h('ip:203.0.113.7'),pg_temp.h('ua:Firefox'),'2027-01-01 12:00'),
  ('r_mid',  'u_a','t2','2027-02-07 12:00','203.0.113.7','Firefox',pg_temp.h('ip:203.0.113.7'),pg_temp.h('ua:Firefox'),'2027-01-08 12:00'),
  ('r_new',  'u_b','t3','2027-02-14 12:00','203.0.113.7','Chrome', pg_temp.h('ip:203.0.113.7'),pg_temp.h('ua:Chrome'), '2027-01-15 12:00');

SELECT pg_temp.expect_error($$INSERT INTO "RefreshToken" ("id","userId","tokenHash","expiresAt","ip") VALUES ('r_x','u_a','tx',now(),'1.2.3.4')$$,
                            'RefreshToken_plain_needs_hash');
SELECT pg_temp.expect_error($$INSERT INTO "RefreshToken" ("id","userId","tokenHash","expiresAt","ipHash") VALUES ('r_y','u_a','ty',now(),'ABC')$$,
                            'RefreshToken_ipHash_format');

SELECT pg_temp.ok((SELECT "accounts" FROM "SharedIpCandidate") = 2, 'shared IP of two accounts is visible via the hash only');

-- Stand 2027-01-16: r_old ist 15 Tage alt → Klartext überfällig
SELECT pg_temp.ok((SELECT count(*) FROM network_retention_violations('2027-01-16 12:00')) = 2,
                  'before the job: plaintext older than 7 days is reported (r_old, r_mid)');
SELECT pg_temp.ok((SELECT "plainCleared" = 2 AND "hashesCleared" = 0 AND "tokensDeleted" = 0
                   FROM purge_network_data('2027-01-16 12:00')), 'job clears plaintext after 7 days, keeps hashes');
SELECT pg_temp.ok((SELECT "ip" IS NULL AND "ipHash" IS NOT NULL FROM "RefreshToken" WHERE "id"='r_old'), 'r_old: IP gone, hash kept');
SELECT pg_temp.ok((SELECT "ip" IS NOT NULL FROM "RefreshToken" WHERE "id"='r_new'), 'r_new (1 day old): IP kept');
SELECT pg_temp.ok((SELECT count(*) FROM network_retention_violations('2027-01-16 12:00')) = 0, 'after the job: no violations');

-- Stand 2027-02-05: r_old 35 Tage alt → Hash überfällig
SELECT pg_temp.ok((SELECT "hashesCleared" = 1 FROM purge_network_data('2027-02-05 12:00')), 'job clears hashes after 30 days');
SELECT pg_temp.ok((SELECT "accounts" FROM "SharedIpCandidate") = 2, 'link still visible via r_mid and r_new');

-- Stand 2027-03-05: r_old seit > 30 Tagen abgelaufen → Zeile weg (r_mid erst ab 2027-03-09)
SELECT pg_temp.ok((SELECT "tokensDeleted" = 1 FROM purge_network_data('2027-03-05 12:00')), 'long-expired token rows are deleted');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM "SharedIpCandidate"), 'after 30 days no link remains');
SELECT pg_temp.ok((SELECT count(*) FROM network_retention_violations('2027-03-05 12:00')) = 0, 'no violations at the end');

-- Kontolöschung: alles sofort weg (Cascade User → RefreshToken)
DELETE FROM "User" WHERE "id"='u_b';
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM "RefreshToken" WHERE "userId"='u_b'), 'account deletion removes plaintext and hashes at once');

ROLLBACK;
\o
\echo 't605 selftest passed'

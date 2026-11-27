-- S3: duplicate detection helpers (phonetic matching and E.164 phone normalisation).

create extension if not exists fuzzystrmatch;

-- Normalises a phone number to E.164. Default region: Nigeria (+234).
-- Mirrors normalizePhone() in apps/api/src/modules/dedup/normalise.ts; keep both in sync.
create function kasuwa_norm_phone(p text) returns text language plpgsql immutable as
$$
declare
  raw text := btrim(coalesce(p, ''));
  digits text := regexp_replace(raw, '\D', '', 'g');
begin
  if digits = '' then return null; end if;
  if left(raw, 1) = '+' then return '+' || digits; end if;
  if left(digits, 2) = '00' then return '+' || substr(digits, 3); end if;
  if left(digits, 1) = '0' and length(digits) = 11 then return '+234' || substr(digits, 2); end if;
  if length(digits) = 10 then return '+234' || digits; end if;
  if left(digits, 3) = '234' and length(digits) = 13 then return '+' || digits; end if;
  return '+' || digits;
end
$$;

create function kasuwa_norm_email(e text) returns text language sql immutable as
$$ select nullif(lower(btrim(coalesce(e, ''))), '') $$;

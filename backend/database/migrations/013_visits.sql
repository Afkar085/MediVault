-- 013_visits.sql
--
-- A visit becomes a real thing. Safe to run more than once: nothing existing is
-- changed or removed, records only gain a link. Undo with 013_rollback.sql.
--
-- Until now a visit was "same doctor, same day", worked out in the browser from
-- each document. So a pharmacy bill dated the next day, or with no doctor's
-- name on it, could never sit with the prescription it was for unless its own
-- date was overwritten. Now a document keeps its own date and points at the
-- visit it came from.

CREATE TABLE IF NOT EXISTS public.visits (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id    UUID         NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    doctor_name   VARCHAR(200) NOT NULL,
    -- The name as compared: lower case, no "Dr.", nothing in brackets.
    doctor_key    VARCHAR(200) NOT NULL,
    visit_date    DATE         NOT NULL,
    hospital_name VARCHAR(200),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (profile_id, doctor_key, visit_date)
);

ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                   AND tablename = 'visits' AND policyname = 'visits_deny_all') THEN
        CREATE POLICY visits_deny_all ON public.visits FOR ALL TO public USING (false) WITH CHECK (false);
    END IF;
END $$;
REVOKE ALL ON public.visits FROM anon, authenticated;

-- Deleting a visit never deletes a document.
ALTER TABLE public.records
    ADD COLUMN IF NOT EXISTS visit_id UUID REFERENCES public.visits(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_records_visit_id ON public.records(visit_id);

-- Existing records: exactly the grouping the app showed until now, one visit
-- per doctor per day, so nobody's timeline moves.
WITH named AS (
    SELECT id, profile_id, doctor_name, hospital_name, document_category, created_at,
           COALESCE(document_date, created_at::date) AS day,
           trim(regexp_replace(regexp_replace(regexp_replace(lower(doctor_name),
                '^dr\.?\s*', ''), '\s*\([^)]*\)\s*', ' ', 'g'), '\s+', ' ', 'g')) AS key
      FROM public.records
     WHERE visit_id IS NULL AND status = 'done' AND COALESCE(trim(doctor_name), '') NOT IN ('', 'null')
), made AS (
    INSERT INTO public.visits (profile_id, doctor_name, doctor_key, visit_date, hospital_name)
    SELECT DISTINCT ON (profile_id, key, day) profile_id, doctor_name, key, day,
           CASE WHEN document_category = 'bill' THEN NULL ELSE hospital_name END
      FROM named WHERE key <> ''
     ORDER BY profile_id, key, day, (document_category = 'bill'), (hospital_name IS NULL), created_at
    ON CONFLICT (profile_id, doctor_key, visit_date) DO NOTHING
    RETURNING id
)
SELECT count(*) AS visits_made FROM made;

UPDATE public.records r
   SET visit_id = v.id
  FROM public.visits v
 WHERE r.visit_id IS NULL AND r.status = 'done' AND v.profile_id = r.profile_id
   AND v.visit_date = COALESCE(r.document_date, r.created_at::date)
   AND v.doctor_key = trim(regexp_replace(regexp_replace(regexp_replace(lower(r.doctor_name),
                '^dr\.?\s*', ''), '\s*\([^)]*\)\s*', ' ', 'g'), '\s+', ' ', 'g'));

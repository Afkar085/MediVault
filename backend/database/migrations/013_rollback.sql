-- 013_rollback.sql
-- Undo 013_visits.sql. Documents are untouched; the app goes back to working
-- out visits as one doctor on one day.

ALTER TABLE public.records DROP COLUMN IF EXISTS visit_id;
DROP TABLE IF EXISTS public.visits;

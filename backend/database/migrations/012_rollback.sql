-- 012_rollback.sql
-- Undo 012_lab_results.sql. The values can be read again from the scanned text.

ALTER TABLE public.records DROP COLUMN IF EXISTS lab_results;

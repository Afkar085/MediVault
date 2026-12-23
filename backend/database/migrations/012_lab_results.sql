-- 012_lab_results.sql
--
-- The values on a lab report, so they can be compared over time. Safe to run
-- more than once. Undo with 012_rollback.sql.
--
-- One JSON list per report, in the order printed:
--   [{"name": "Haemoglobin", "value": 13.4, "text": "13.4",
--     "unit": "g/dL", "low": 12.0, "high": 15.5}]
-- value is null when the result is words ("Negative"); low and high are the
-- normal range printed on that report, null when none was printed. The app
-- never fills in a range that is not on the page.
--
-- NULL means the values were never read (every report before this existed).

ALTER TABLE public.records
    ADD COLUMN IF NOT EXISTS lab_results JSONB;

COMMENT ON COLUMN public.records.lab_results IS
    'Test results read from a lab report: [{name, value, text, unit, low, high}]. NULL: not read.';

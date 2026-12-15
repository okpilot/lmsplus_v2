-- #1397: a live internal exam hides the questions table from the student, explanation columns included.
-- RESTRICTIVE: ANDs with tenant_isolation and the other policies. `(select ...)` evaluates the helper once per statement.
-- A live mock or VFR RT exam leaves it open. Exam RPCs are SECURITY DEFINER and bypass RLS.

CREATE POLICY "questions_select_not_live_internal_exam"
  ON public.questions AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

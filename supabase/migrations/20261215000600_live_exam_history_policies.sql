-- #1397: a live internal exam hides the student's own history tables from the student.
-- RESTRICTIVE policies AND with the permissive ones. `(select ...)` evaluates the helper once per statement.

CREATE POLICY "quiz_session_answers_select_not_live_internal_exam"
  ON public.quiz_session_answers AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

CREATE POLICY "fsrs_cards_select_not_live_internal_exam"
  ON public.fsrs_cards AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

CREATE POLICY "quiz_drafts_select_not_live_internal_exam"
  ON public.quiz_drafts AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

CREATE POLICY "question_comments_select_not_live_internal_exam"
  ON public.question_comments AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

-- Admins read students' rows through instructors_read_students: only the caller's own rows are closed.
CREATE POLICY "student_responses_select_not_live_internal_exam"
  ON public.student_responses AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    student_id <> (select auth.uid())
    OR (select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam'
  );

-- quiz_session_progress holds the saved answers of every session, ended or saved included.
CREATE POLICY "quiz_session_progress_select_not_live_internal_exam"
  ON public.quiz_session_progress AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam');

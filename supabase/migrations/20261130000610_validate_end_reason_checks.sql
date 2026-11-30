-- Validate end_reason checks. #1778
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_end_reason_chk;
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_end_reason_text_chk;
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_end_reason_voided_chk;

-- Validate extra_seconds checks. #1778
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_extra_seconds_range;
ALTER TABLE public.quiz_sessions VALIDATE CONSTRAINT quiz_sessions_extra_seconds_internal_chk;

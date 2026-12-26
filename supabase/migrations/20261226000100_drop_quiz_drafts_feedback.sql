-- No code reads or writes this column. Resume grades the saved answers again from the question bank.
ALTER TABLE public.quiz_drafts DROP COLUMN feedback;

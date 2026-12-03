-- #1925: org-wide direct reads of quiz_sessions and student_responses are admin-only.
ALTER POLICY "instructors_read_sessions" ON quiz_sessions
  USING (
    deleted_at IS NULL
    AND organization_id = (SELECT users.organization_id FROM users WHERE users.id = (SELECT auth.uid()))
    AND (SELECT is_admin())
  );

ALTER POLICY "instructors_read_students" ON student_responses
  USING (
    organization_id = (SELECT users.organization_id FROM users WHERE users.id = (SELECT auth.uid()))
    AND (SELECT is_admin())
  );

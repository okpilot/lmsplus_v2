-- The row rules allow an admin only a normal upload of a question picture.
-- storage.operation() is the name the storage service gives to the kind of the request.
-- https://supabase.com/docs/guides/storage/schema/helper-functions

DROP POLICY IF EXISTS question_images_admin_insert ON storage.objects;

CREATE POLICY question_images_admin_insert
  ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'question-images'
    AND (SELECT private.sign_in_is_live())
    AND (SELECT public.is_admin())
    AND (storage.foldername(name))[1] = (
      SELECT users.organization_id::text FROM public.users WHERE users.id = (SELECT auth.uid()))
    AND (SELECT storage.operation()) = 'storage.object.upload'
  );

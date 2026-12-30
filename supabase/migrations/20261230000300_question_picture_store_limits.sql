-- The question picture store accepts PNG, JPEG and WebP files up to 2 MB (2097152 bytes).
-- The limits apply to each key, the privileged key too.
-- https://supabase.com/docs/guides/storage/buckets/creating-buckets

UPDATE storage.buckets
SET file_size_limit = 2097152,
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE id = 'question-images';

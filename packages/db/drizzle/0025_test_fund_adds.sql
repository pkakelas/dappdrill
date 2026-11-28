-- A test's own funds now go on top of what the app sends every new account, where they used to replace it.
-- So every test that listed funds keeps exactly what it was sent: each token the app sends and the test
-- didn't name is added to the test's list at 0, which leaves it out.
UPDATE "tests" t
SET "fund" = t."fund" || (
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('chainId', a -> 'chainId', 'token', a -> 'token', 'amount', '0'))), '[]'::jsonb)
  FROM "apps" p, jsonb_array_elements(coalesce(p."settings" -> 'fund', '[]'::jsonb)) a
  WHERE p."id" = t."app_id"
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(t."fund") o
      WHERE o -> 'chainId' = a -> 'chainId' AND lower(coalesce(o ->> 'token', '')) = lower(coalesce(a ->> 'token', ''))
    )
)
WHERE jsonb_typeof(t."fund") = 'array' AND jsonb_array_length(t."fund") > 0;

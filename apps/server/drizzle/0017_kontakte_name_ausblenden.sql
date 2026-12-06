-- Kontakte: Name (aus Vor-/Nachname gebildet) in der Standardansicht ausblenden.
UPDATE "db_view" v
SET "config" = jsonb_set(v."config", '{hidden}', coalesce(v."config"->'hidden', '[]'::jsonb) || jsonb_build_array(f."id"))
FROM "page" p, "db_field" f
WHERE p."id" = v."database_id"
  AND p."module" = 'kontakte'
  AND v."name" = 'Alle Kontakte'
  AND f."database_id" = v."database_id"
  AND f."type" = 'title'
  AND NOT coalesce(v."config"->'hidden', '[]'::jsonb) @> jsonb_build_array(f."id");

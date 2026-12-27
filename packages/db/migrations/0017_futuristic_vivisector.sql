CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
--> statement-breakpoint
-- Tout est qualifié : pg_restore vide search_path et recalcule les index.
CREATE FUNCTION search_text(text) RETURNS text AS $$
	SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1))
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
-- Markdown sans les adresses des liens et images (deux niveaux de parenthèses au plus). D'abord les
-- étiquettes sans crochets, puis celles qui en contiennent, comme une image dans un lien. Un caractère
-- échappé est recopié : `\[` n'ouvre pas d'étiquette.
CREATE FUNCTION without_link_targets(text) RETURNS text AS $$
	SELECT regexp_replace(regexp_replace($1,
		'(\\.)|(\[(?:[^\[\]\\]|\\.)*\])\(\s*(?:<[^<>\n]*>|(?:[^()\s\\]|\\\S|\((?:[^()\s\\]|\\\S|\((?:[^()\s\\]|\\\S)*\))*\))*)(?:\s+(?:"[^"]*"|''[^'']*''))?\s*\)', '\1\2', 'g'),
		'(\\.)|(\[(?:[^\[\]\\]|\\.|\[(?:[^\[\]\\]|\\.)*\])*\])\(\s*(?:<[^<>\n]*>|(?:[^()\s\\]|\\\S|\((?:[^()\s\\]|\\\S|\((?:[^()\s\\]|\\\S)*\))*\))*)(?:\s+(?:"[^"]*"|''[^'']*''))?\s*\)', '\1\2', 'g')
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION search_words(text) RETURNS text[] AS $$
	SELECT coalesce(array_agg(DISTINCT w), '{}')
	FROM regexp_split_to_table(public.search_text($1), '[^a-z0-9]+') w
	WHERE length(w) BETWEEN 4 AND 40
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
CREATE TABLE "search_word" (
	"word" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX "search_word_trgm_idx" ON "search_word" USING gin ("word" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "task_assignee_idx" ON "task" USING btree ("assignee_id");--> statement-breakpoint
CREATE INDEX "task_search_text_idx" ON "task" USING gin (search_text("title" || ' ' || without_link_targets(coalesce("description", ''))) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "task_search_words_idx" ON "task" USING gin (search_words("title" || ' ' || without_link_targets(coalesce("description", ''))));
--> statement-breakpoint
INSERT INTO search_word (word)
SELECT DISTINCT unnest(search_words(title || ' ' || without_link_targets(coalesce(description, '')))) FROM task;
--> statement-breakpoint
-- Mots triés : deux écritures qui apportent les mêmes s'attendent sans interblocage.
CREATE FUNCTION task_to_search_word() RETURNS trigger AS $$
BEGIN
	INSERT INTO public.search_word (word)
	SELECT w FROM unnest(public.search_words(NEW.title || ' ' || public.without_link_targets(coalesce(NEW.description, '')))) w
	WHERE NOT EXISTS (SELECT 1 FROM public.search_word s WHERE s.word = w)
	ORDER BY w
	ON CONFLICT DO NOTHING;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Différé jusqu'à la validation : les verrous du lexique sont les derniers pris.
CREATE CONSTRAINT TRIGGER task_to_search_word AFTER INSERT OR UPDATE OF title, description ON task
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION task_to_search_word();

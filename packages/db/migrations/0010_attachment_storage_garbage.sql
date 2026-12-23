CREATE FUNCTION attachment_to_garbage() RETURNS trigger AS $$
BEGIN
	INSERT INTO storage_garbage (storage_key) VALUES (OLD.storage_key) ON CONFLICT DO NOTHING;
	RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attachment_to_garbage AFTER DELETE ON attachment FOR EACH ROW EXECUTE FUNCTION attachment_to_garbage();

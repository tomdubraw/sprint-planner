CREATE TABLE "api_key" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"start" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_used_at" timestamp,
	CONSTRAINT "api_key_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_key_user_idx" ON "api_key" USING btree ("user_id");--> statement-breakpoint
CREATE FUNCTION revoke_access_on_new_password() RETURNS trigger AS $$
BEGIN
	DELETE FROM session WHERE user_id = NEW.user_id;
	DELETE FROM api_key WHERE user_id = NEW.user_id;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER revoke_access_on_new_password AFTER UPDATE OF password ON account FOR EACH ROW
WHEN (OLD.provider_id = 'credential' AND OLD.password IS DISTINCT FROM NEW.password)
EXECUTE FUNCTION revoke_access_on_new_password();

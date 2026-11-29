ALTER TABLE "tests" ADD COLUMN "wallet" text;--> statement-breakpoint
ALTER TABLE "tests" ADD COLUMN "variant_of" text;--> statement-breakpoint
ALTER TABLE "tests" ADD CONSTRAINT "tests_variant_of_tests_id_fk" FOREIGN KEY ("variant_of") REFERENCES "public"."tests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tests_variant_wallet_idx" ON "tests" USING btree ("variant_of","wallet");
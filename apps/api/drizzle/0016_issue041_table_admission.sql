ALTER TABLE "tables" ADD COLUMN "admission" varchar(16);--> statement-breakpoint
UPDATE "tables" SET "admission" = CASE WHEN "visibility" = 'PRIVATE' THEN 'GRANT_REQUIRED' ELSE 'OPEN' END;--> statement-breakpoint
ALTER TABLE "tables" ALTER COLUMN "admission" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tables" ADD CONSTRAINT "tables_admission_chk" CHECK ("tables"."admission" IN ('OPEN','GRANT_REQUIRED'));--> statement-breakpoint
ALTER TABLE "tables" ADD CONSTRAINT "tables_private_admission_chk" CHECK ("tables"."visibility" <> 'PRIVATE' OR "tables"."admission" = 'GRANT_REQUIRED');

ALTER TABLE "contracts" ADD COLUMN "exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "no_alert_until" date;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "late_notice" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "auto_block" boolean;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "no_block_until" date;
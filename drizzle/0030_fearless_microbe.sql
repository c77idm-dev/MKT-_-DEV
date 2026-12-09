CREATE TABLE "passes_bitbrain_usados" (
	"jti" text PRIMARY KEY NOT NULL,
	"expira_em" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessoes" ADD COLUMN "origem" text DEFAULT 'senha' NOT NULL;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "bitbrain_id" text;--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "ultima_entrada_bitbrain_em" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "usuarios_bitbrain_id_uq" ON "usuarios" USING btree ("bitbrain_id") WHERE "bitbrain_id" is not null;--> statement-breakpoint
ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_origem" CHECK ("origem" in ('senha','bitbrain'));
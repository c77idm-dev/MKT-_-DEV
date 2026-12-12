ALTER TABLE "empresas" ADD COLUMN "codigo_sacola" text;--> statement-breakpoint
CREATE UNIQUE INDEX "empresas_codigo_sacola_uq" ON "empresas" USING btree ("codigo_sacola") WHERE "codigo_sacola" is not null;--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_codigo_sacola_formato" CHECK ("codigo_sacola" is null or "codigo_sacola" ~ '^[A-Z0-9]{1,12}$');
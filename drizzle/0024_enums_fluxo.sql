ALTER TYPE "public"."status_devolucao" ADD VALUE IF NOT EXISTS 'AGUARDANDO_ANALISE';
--> statement-breakpoint
ALTER TYPE "public"."status_devolucao" ADD VALUE IF NOT EXISTS 'AGUARDANDO_GUARDAR';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_FRENTE';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_VERSO';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_LADO_E';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_LADO_D';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_TOPO';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_BASE';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_EMBALAGEM';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'PROD_DEFEITO';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'ETIQ_1';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'ETIQ_2';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'ETIQ_3';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'CODIGO_BARRAS';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'CHAT';
--> statement-breakpoint
ALTER TYPE "public"."tipo_evidencia" ADD VALUE IF NOT EXISTS 'GUARDADO';

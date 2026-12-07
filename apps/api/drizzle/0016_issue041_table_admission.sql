-- ISSUE-041: la admisión de la sala se guarda en la mesa y una mesa privada nunca es `OPEN`.
-- La columna nace sin `NOT NULL` para completar las filas existentes con el mismo valor con el
-- que la API las aprovisionó (`roomAdmissionForVisibility`): `GRANT_REQUIRED` si la mesa es
-- privada y `OPEN` si no. Ese relleno no puede dejar una fila privada en `OPEN`. Después se
-- exige el valor y se agregan los dos `CHECK`. Sin valor por omisión: quien crea la mesa decide.
ALTER TABLE "tables" ADD COLUMN "admission" varchar(16);--> statement-breakpoint
UPDATE "tables" SET "admission" = CASE WHEN "visibility" = 'PRIVATE' THEN 'GRANT_REQUIRED' ELSE 'OPEN' END;--> statement-breakpoint
ALTER TABLE "tables" ALTER COLUMN "admission" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tables" ADD CONSTRAINT "tables_admission_chk" CHECK ("tables"."admission" IN ('OPEN','GRANT_REQUIRED'));--> statement-breakpoint
ALTER TABLE "tables" ADD CONSTRAINT "tables_private_admission_chk" CHECK ("tables"."visibility" <> 'PRIVATE' OR "tables"."admission" = 'GRANT_REQUIRED');

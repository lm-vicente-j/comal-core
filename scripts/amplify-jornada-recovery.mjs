export const JORNADA_ENUM_MIGRATION = "20260720154500_remove_auto_closed_jornada_status";

/** Resume the initial Amplify deploy even if the legacy COMMIT persisted the enum.
 * Only the known before/after states are accepted; unexpected state fails closed.
 * @param {string} body
 */
export function recoverJornadaEnum(body) {
  return `-- Amplify retry: the enum may already be rebuilt by a previous COMMIT.
DO $comal_jornada_recovery$
DECLARE labels text[];
BEGIN
  SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) INTO labels
  FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
  JOIN pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public' AND t.typname = 'JornadaStatus';

  IF to_regtype('public."JornadaStatus_new"') IS NOT NULL
    OR to_regtype('public."JornadaStatus_old"') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected JornadaStatus temporary types; inspect the database before retrying';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.jornada'::regclass AND attname = 'status'
      AND atttypid = 'public."JornadaStatus"'::regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'Unexpected jornada status column type; inspect the database before retrying';
  END IF;

  IF labels = ARRAY['OPEN', 'CLOSED', 'AUTO_CLOSED']::text[] THEN
${body}
  ELSIF labels <> ARRAY['OPEN', 'CLOSED']::text[] OR labels IS NULL THEN
    RAISE EXCEPTION 'Unexpected JornadaStatus labels; inspect the database before retrying';
  END IF;
END $comal_jornada_recovery$;
`;
}

CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on % is not allowed: table is insert-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER events_insert_only BEFORE UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER events_no_truncate BEFORE TRUNCATE ON events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER checkpoints_insert_only BEFORE UPDATE OR DELETE ON checkpoints
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER checkpoints_no_truncate BEFORE TRUNCATE ON checkpoints
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
--> statement-breakpoint
CREATE FUNCTION forbid_ended_attempt_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'attempt % has ended and is immutable', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER attempts_ended_immutable BEFORE UPDATE ON attempts
  FOR EACH ROW EXECUTE FUNCTION forbid_ended_attempt_update();
--> statement-breakpoint
CREATE FUNCTION forbid_seeded_run_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.seeded THEN
    RAISE EXCEPTION 'run % is seeded and cannot be deleted', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER runs_seeded_no_delete BEFORE DELETE ON runs
  FOR EACH ROW EXECUTE FUNCTION forbid_seeded_run_delete();
--> statement-breakpoint
CREATE FUNCTION forbid_seeded_child_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM runs WHERE id = OLD.run_id AND seeded) THEN
    RAISE EXCEPTION '% of a seeded run cannot be deleted', TG_TABLE_NAME
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER tasks_seeded_no_delete BEFORE DELETE ON tasks
  FOR EACH ROW EXECUTE FUNCTION forbid_seeded_child_delete();
--> statement-breakpoint
CREATE TRIGGER attempts_seeded_no_delete BEFORE DELETE ON attempts
  FOR EACH ROW EXECUTE FUNCTION forbid_seeded_child_delete();
--> statement-breakpoint
CREATE FUNCTION forbid_unseeding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.seeded AND NOT NEW.seeded THEN
    RAISE EXCEPTION 'run % is seeded and cannot be unseeded', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER runs_no_unseed BEFORE UPDATE OF seeded ON runs
  FOR EACH ROW EXECUTE FUNCTION forbid_unseeding();

-- Журнал только дополняется: проведённую операцию нельзя изменить.
-- Удаление остаётся возможным для кнопки «Сбросить всё».
CREATE FUNCTION forbid_journal_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Journal table % is append-only', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER operations_append_only BEFORE UPDATE ON "operations"
  FOR EACH ROW EXECUTE FUNCTION forbid_journal_update();
--> statement-breakpoint
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION forbid_journal_update();
--> statement-breakpoint
CREATE TRIGGER cash_entries_append_only BEFORE UPDATE ON "cash_entries"
  FOR EACH ROW EXECUTE FUNCTION forbid_journal_update();

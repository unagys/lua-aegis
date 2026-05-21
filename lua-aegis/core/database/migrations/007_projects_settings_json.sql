-- lua-aegis — migrate project settings into projects.settings JSONB column
-- run this in: supabase dashboard → sql editor → new query

-- !!! add settings column with sane defaults !!! \\

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT
    '{"instance_limit":10,"rbx_account_limit":10,"hwid_reset_cd_h":24,"allow_hwid_reset":true,"allow_hwid_cloned_keys":false,"hwidless":false,"exec_logs_wh":null,"alert_logs_wh":null,"deploy_logs_wh":null}';

-- !!! backfill from project_settings rows (if table exists) !!! \\

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'project_settings'
  ) THEN
    UPDATE projects p
    SET settings = jsonb_build_object(
      'instance_limit',         ps.instance_limit,
      'rbx_account_limit',      ps.rbx_account_limit,
      'hwid_reset_cd_h',        ps.hwid_reset_cd_h,
      'allow_hwid_reset',       ps.allow_hwid_reset,
      'allow_hwid_cloned_keys', ps.allow_hwid_cloned_keys,
      'hwidless',               ps.hwidless,
      'exec_logs_wh',           ps.exec_logs_wh,
      'alert_logs_wh',          ps.alert_logs_wh,
      'deploy_logs_wh',         ps.deploy_logs_wh
    )
    FROM project_settings ps
    WHERE ps.project_id = p.id;

    DROP TABLE project_settings;
  END IF;
END $$;

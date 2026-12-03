-- Per-group command switch. TRUE by default; groups are only disabled
-- explicitly by an owner using !disablegroupcommands.
ALTER TABLE group_settings
  ADD COLUMN IF NOT EXISTS commands_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- Anti-left: per-group switch that automatically re-adds members who leave.
ALTER TABLE group_settings
  ADD COLUMN IF NOT EXISTS antileft_enabled BOOLEAN NOT NULL DEFAULT FALSE;

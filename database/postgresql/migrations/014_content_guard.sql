-- Content guard: per-group switch that enables blocked-word enforcement on text messages.
ALTER TABLE group_settings
  ADD COLUMN IF NOT EXISTS content_guard_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Explicit Cluster control database migration. The fixed local bootstrap stays unchanged.
CREATE TABLE IF NOT EXISTS castlink_control.studio_activity (
  studio_id text PRIMARY KEY REFERENCES castlink_control.studios(studio_id) ON DELETE CASCADE,
  assignment_revision bigint NOT NULL DEFAULT 0 CHECK (assignment_revision >= 0),
  activity_revision bigint NOT NULL DEFAULT 0 CHECK (activity_revision >= 0),
  grant_generation bigint NOT NULL DEFAULT 0 CHECK (grant_generation >= 0),
  state text NOT NULL DEFAULT 'unknown' CHECK (state IN ('unknown','idle','starting','live','stopping')),
  observed_at timestamptz
);

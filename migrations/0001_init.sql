CREATE TABLE badges (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  icon text NOT NULL,
  colour text NOT NULL,
  -- Members get it by themselves when they have this many. Null: only by hand.
  rule text CHECK (rule IN ('topics', 'posts', 'days')),
  amount integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE awards (
  badge_id bigint NOT NULL REFERENCES badges ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES public.users ON DELETE CASCADE,
  by_hand boolean NOT NULL DEFAULT false,
  awarded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (badge_id, user_id)
);
CREATE INDEX awards_user ON awards (user_id, awarded_at DESC);
CREATE INDEX awards_newest ON awards (awarded_at DESC);

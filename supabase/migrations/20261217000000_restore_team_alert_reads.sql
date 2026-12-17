-- Some installations recorded 20250718000000 without its alert tables.
-- Restore only the two relations queried by getAlerts/getAlert. Leave existing
-- alert installations and their policies intact. Partial installs need review.
DO $restore$
BEGIN
  IF to_regclass('public.alerts') IS NOT NULL AND to_regclass('public.alert_rules') IS NOT NULL THEN
    RETURN;
  END IF;
  IF to_regclass('public.alerts') IS NOT NULL OR to_regclass('public.alert_rules') IS NOT NULL THEN
    RAISE EXCEPTION 'Partial alert schema: inspect alerts and alert_rules before migrating';
  END IF;

  IF to_regtype('public.alert_severity') IS NULL THEN
    CREATE TYPE "public"."alert_severity" AS ENUM ('critical', 'high', 'medium', 'low', 'info');
  END IF;
  IF to_regtype('public.alert_status') IS NULL THEN
    CREATE TYPE "public"."alert_status" AS ENUM ('active', 'acknowledged', 'resolved', 'suppressed', 'expired');
  END IF;
  IF to_regtype('public.alert_condition_type') IS NULL THEN
    CREATE TYPE "public"."alert_condition_type" AS ENUM ('threshold', 'percentage', 'rate', 'count', 'duration', 'custom');
  END IF;

  CREATE TABLE public.alert_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    description TEXT,
    metric_name VARCHAR(100) NOT NULL,
    metric_source VARCHAR(100) NOT NULL,
    condition_type public.alert_condition_type NOT NULL,
    threshold_value DECIMAL(15,4) NOT NULL,
    threshold_operator VARCHAR(10) NOT NULL CHECK (threshold_operator IN ('>', '<', '>=', '<=', '=', '!=')),
    threshold_unit VARCHAR(20),
    evaluation_window_minutes INTEGER DEFAULT 5,
    evaluation_frequency_minutes INTEGER DEFAULT 1,
    consecutive_failures_required INTEGER DEFAULT 1,
    severity public.alert_severity NOT NULL DEFAULT 'medium',
    enabled BOOLEAN DEFAULT true,
    cooldown_minutes INTEGER DEFAULT 15,
    max_alerts_per_hour INTEGER DEFAULT 10,
    auto_resolve_minutes INTEGER,
    tags JSONB DEFAULT '{}',
    custom_conditions JSONB DEFAULT '{}',
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    team_id UUID REFERENCES public.teams(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    last_evaluated_at TIMESTAMP WITH TIME ZONE,
    UNIQUE(name, team_id)
  );

  CREATE TABLE public.alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    alert_rule_id UUID REFERENCES public.alert_rules(id) ON DELETE CASCADE NOT NULL,
    title VARCHAR(500) NOT NULL,
    description TEXT,
    severity public.alert_severity NOT NULL,
    status public.alert_status NOT NULL DEFAULT 'active',
    metric_name VARCHAR(100) NOT NULL,
    metric_value DECIMAL(15,4),
    threshold_value DECIMAL(15,4),
    threshold_operator VARCHAR(10),
    context JSONB DEFAULT '{}',
    tags JSONB DEFAULT '{}',
    acknowledged_at TIMESTAMP WITH TIME ZONE,
    acknowledged_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMP WITH TIME ZONE,
    resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    suppressed_until TIMESTAMP WITH TIME ZONE,
    escalation_level INTEGER DEFAULT 0,
    last_escalated_at TIMESTAMP WITH TIME ZONE,
    next_escalation_at TIMESTAMP WITH TIME ZONE,
    team_id UUID REFERENCES public.teams(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE
  );

  CREATE INDEX alerts_team_created_idx ON public.alerts (team_id, created_at DESC);
  CREATE INDEX alert_rules_team_idx ON public.alert_rules (team_id);

  ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.alert_rules ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.alerts, public.alert_rules FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON public.alerts, public.alert_rules TO authenticated;

  CREATE POLICY alerts_active_team_read ON public.alerts
    FOR SELECT TO authenticated USING (
      public.is_team_member(team_id, (SELECT auth.uid()), 'viewer'::public.team_member_role)
      AND EXISTS (
        SELECT 1 FROM public.team_members tm
        WHERE tm.team_id = alerts.team_id
          AND tm.user_id = (SELECT auth.uid())
          AND tm.removal_scheduled_at IS NULL
      )
    );

  CREATE POLICY alert_rules_active_team_read ON public.alert_rules
    FOR SELECT TO authenticated USING (
      public.is_team_member(team_id, (SELECT auth.uid()), 'viewer'::public.team_member_role)
      AND EXISTS (
        SELECT 1 FROM public.team_members tm
        WHERE tm.team_id = alert_rules.team_id
          AND tm.user_id = (SELECT auth.uid())
          AND tm.removal_scheduled_at IS NULL
      )
    );
END;
$restore$;

NOTIFY pgrst, 'reload schema';

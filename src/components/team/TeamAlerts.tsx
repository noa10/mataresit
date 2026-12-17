import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronDown, ChevronRight, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ledger/Panel";
import { useDashboardTranslation } from "@/contexts/LanguageContext";
import { alertingService } from "@/services/alertingService";
import type { Alert } from "@/types/alerting";

interface TeamAlertsProps {
  teamId?: string | null;
  userId?: string | null;
  className?: string;
}

type AlertUser = NonNullable<Alert["acknowledged_by_user"]>;

const alertUserName = (user?: AlertUser | null): string | null => {
  const fullName = user?.full_name?.trim();
  if (fullName) return fullName;
  const email = user?.email?.trim();
  return email || null;
};

export function TeamAlerts({ teamId, userId, className }: TeamAlertsProps) {
  if (!teamId || !userId) return null;
  return <TeamAlertList key={`${teamId}:${userId}`} teamId={teamId} userId={userId} className={className} />;
}

function TeamAlertList({ teamId, userId, className }: { teamId: string; userId: string; className?: string }) {
  const { t, language } = useDashboardTranslation();
  const [isOpen, setOpen] = useState(false);
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["workspace", "team-alerts", teamId, userId],
    queryFn: () => alertingService.getAlerts({ team_id: teamId }),
    enabled: isOpen,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });


  const alerts = (data ?? []).filter((alert) => alert.team_id === teamId);

  const toggle = () => {
    setOpen(open => !open);
  };

  const formatTimestamp = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    try {
      return new Intl.DateTimeFormat(language === "ms" ? "ms-MY" : "en-MY", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
    } catch {
      return "—";
    }
  };

  return (
    <Panel
      className={className}
      title={t("workspace.teams.alerts.title")}
      action={
        <Button
          type="button"
          variant="accent-outline"
          size="sm"
          className="h-7 rounded-full px-2.5 font-data text-[0.5625rem] uppercase tracking-[0.1em]"
          onClick={toggle}
          aria-expanded={isOpen}
        >
          {isOpen ? (
            <ChevronDown className="mr-1 h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="mr-1 h-3 w-3" aria-hidden="true" />
          )}
          {isOpen ? t("workspace.teams.alerts.hide") : t("workspace.teams.alerts.show")}
        </Button>
      }
      bodyClassName={isOpen ? undefined : "hidden"}
    >
      {isOpen &&
        (isLoading ? (
          <div className="flex items-center gap-2 py-3 text-sm text-ledger-muted" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>{t("workspace.teams.alerts.loading")}</span>
          </div>
        ) : isError ? (
          <div className="py-3 text-center">
            <p role="alert" className="text-sm text-ledger-muted">
              {t("workspace.teams.alerts.loadError")}
            </p>
            <Button
              type="button"
              variant="accent-outline"
              size="sm"
              className="mt-2"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              {isFetching ? (
                <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCw className="mr-1.5 h-3 w-3" aria-hidden="true" />
              )}
              {t("workspace.teams.alerts.retry")}
            </Button>
          </div>
        ) : alerts.length === 0 ? (
          <div className="py-4 text-center">
            <Bell className="mx-auto h-5 w-5 text-ledger-muted" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ledger-ink">
              {t("workspace.teams.alerts.emptyTitle")}
            </p>
            <p className="mt-1 text-xs text-ledger-muted">
              {t("workspace.teams.alerts.emptyLede")}
            </p>
          </div>
        ) : (
          <ol className="grid gap-2.5">
            {alerts.map((alert) => {
              const acknowledgedName = alertUserName(alert.acknowledged_by_user);
              const resolvedName = alertUserName(alert.resolved_by_user);
              return (
                <li
                  key={alert.id}
                  className="rounded-[8px] border border-ledger-line bg-ledger-surface-2/40 px-3 py-2.5"
                >
                  <p className="text-sm font-semibold leading-snug text-ledger-ink">
                    {alert.title || "—"}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-data text-[0.625rem] text-ledger-muted">
                    <time dateTime={alert.created_at}>{formatTimestamp(alert.created_at)}</time>
                    {acknowledgedName && (
                      <span>
                        {t("workspace.teams.alerts.acknowledgedBy")}{" "}
                        <b className="font-semibold text-ledger-ink-2">{acknowledgedName}</b>
                      </span>
                    )}
                    {resolvedName && (
                      <span>
                        {t("workspace.teams.alerts.resolvedBy")}{" "}
                        <b className="font-semibold text-ledger-ink-2">{resolvedName}</b>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        ))}
    </Panel>
  );
}

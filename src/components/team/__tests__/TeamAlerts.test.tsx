import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TeamAlerts } from "@/components/team/TeamAlerts";
import { alertingService } from "@/services/alertingService";
import type { Alert } from "@/types/alerting";

vi.mock("@/contexts/LanguageContext", () => ({
  useDashboardTranslation: () => ({
    t: (key: string) => key,
    language: "en",
  }),
}));

vi.mock("@/services/alertingService", () => ({
  alertingService: { getAlerts: vi.fn() },
}));

const makeAlert = (overrides: Partial<Alert> = {}): Alert => ({
  id: "alert-1",
  alert_rule_id: "rule-1",
  title: "Budget threshold exceeded",
  severity: "high",
  status: "acknowledged",
  metric_name: "monthly_spend",
  context: {},
  tags: {},
  escalation_level: 0,
  team_id: "team-1",
  created_at: "2026-02-03T04:05:06.000Z",
  updated_at: "2026-02-03T04:05:06.000Z",
  acknowledged_by: "user-a",
  acknowledged_by_user: { id: "user-a", email: "a@example.com", full_name: "Nur Ali" },
  resolved_by: "user-b",
  resolved_by_user: { id: "user-b", email: "two@example.com" },
  ...overrides,
});

const getAlerts = vi.mocked(alertingService.getAlerts);

function renderAlerts(teamId: string | null = "team-1", userId: string | null = "user-1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
  return render(
    <QueryClientProvider client={client}>
      <TeamAlerts teamId={teamId} userId={userId} />
    </QueryClientProvider>,
  );
}

describe("TeamAlerts", () => {
  beforeEach(() => {
    getAlerts.mockReset();
  });

  it("fetches only when opened and renders alert details with user fallbacks", async () => {
    getAlerts.mockResolvedValueOnce([makeAlert()]);
    renderAlerts();

    expect(getAlerts).not.toHaveBeenCalled();
    const toggle = screen.getByRole("button", { name: "workspace.teams.alerts.show" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);

    expect(await screen.findByText("Budget threshold exceeded")).toBeInTheDocument();
    expect(getAlerts).toHaveBeenCalledWith({ team_id: "team-1" });
    expect(screen.getByText("Nur Ali")).toBeInTheDocument();
    expect(screen.getByText("two@example.com")).toBeInTheDocument();
    expect(screen.getByText(/workspace\.teams\.alerts\.acknowledgedBy/)).toBeInTheDocument();
    expect(screen.getByText(/workspace\.teams\.alerts\.resolvedBy/)).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const timestamp = document.querySelector("time");
    expect(timestamp).toHaveAttribute("datetime", "2026-02-03T04:05:06.000Z");
    expect(timestamp).not.toBeEmptyDOMElement();
  });

  it("refreshes a previously empty list on reopen within the app cache window", async () => {
    getAlerts.mockResolvedValueOnce([]).mockResolvedValueOnce([makeAlert()]);
    renderAlerts();
    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));
    await screen.findByText("workspace.teams.alerts.emptyTitle");
    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.hide" }));
    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));
    expect(await screen.findByText("Nur Ali")).toBeInTheDocument();
    expect(getAlerts).toHaveBeenCalledTimes(2);
  });

  it("shows a distinct loading state while the request is pending", async () => {
    let resolveAlerts!: (value: Alert[]) => void;
    getAlerts.mockReturnValueOnce(
      new Promise<Alert[]>((resolve) => {
        resolveAlerts = resolve;
      }),
    );
    renderAlerts();

    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));

    expect(await screen.findByText("workspace.teams.alerts.loading")).toBeInTheDocument();
    expect(screen.queryByText("workspace.teams.alerts.emptyTitle")).not.toBeInTheDocument();

    await act(async () => {
      resolveAlerts([]);
    });

    expect(await screen.findByText("workspace.teams.alerts.emptyTitle")).toBeInTheDocument();
    expect(screen.queryByText("workspace.teams.alerts.loading")).not.toBeInTheDocument();
  });

  it("shows an error and retries into the empty state", async () => {
    getAlerts.mockRejectedValueOnce(new Error("Fixture unavailable")).mockResolvedValueOnce([]);
    renderAlerts();

    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("workspace.teams.alerts.loadError");
    expect(screen.queryByText("workspace.teams.alerts.emptyTitle")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.retry" }));

    expect(await screen.findByText("workspace.teams.alerts.emptyTitle")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getAlerts).toHaveBeenCalledTimes(2);
  });

  it("clears stale alerts on team change and isolates fetches by team", async () => {
    getAlerts
      .mockResolvedValueOnce([makeAlert()])
      .mockResolvedValueOnce([
        makeAlert({ id: "alert-2", title: "Second team alert", team_id: "team-2" }),
      ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
    const view = render(
      <QueryClientProvider client={client}>
        <TeamAlerts teamId="team-1" userId="user-1" />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));
    expect(await screen.findByText("Budget threshold exceeded")).toBeInTheDocument();

    view.rerender(
      <QueryClientProvider client={client}>
        <TeamAlerts teamId="team-2" userId="user-1" />
      </QueryClientProvider>,
    );

    expect(screen.queryByText("Budget threshold exceeded")).not.toBeInTheDocument();
    expect(getAlerts).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "workspace.teams.alerts.show" }));

    expect(await screen.findByText("Second team alert")).toBeInTheDocument();
    expect(getAlerts).toHaveBeenLastCalledWith({ team_id: "team-2" });
    expect(getAlerts).toHaveBeenCalledTimes(2);
  });

  it("does not render or fetch without a signed-in user", () => {
    const { container } = renderAlerts("team-1", null);
    expect(container).toBeEmptyDOMElement();
    expect(getAlerts).not.toHaveBeenCalled();
  });
});

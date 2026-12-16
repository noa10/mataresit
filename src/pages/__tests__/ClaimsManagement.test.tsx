import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ClaimsManagement from "../ClaimsManagement";
import { claimService } from "@/services/claimService";

vi.mock("@/contexts/TeamContext", () => ({
  useTeam: () => ({ currentTeam: { id: "fixture-team" }, teamMembers: [] }),
}));
vi.mock("@/contexts/LanguageContext", () => ({
  useDashboardTranslation: () => ({ t: (key: string) => key }),
  useLanguage: () => ({ language: "en" }),
}));
vi.mock("@/services/claimService", () => ({
  claimService: { getTeamClaims: vi.fn() },
}));
vi.mock("@/components/claims/ClaimApprovalDialog", () => ({ ClaimApprovalDialog: () => null }));
vi.mock("@/components/claims/ClaimDetailsDialog", () => ({ ClaimDetailsDialog: () => null }));
vi.mock("@/components/claims/ClaimRejectionDialog", () => ({ ClaimRejectionDialog: () => null }));
vi.mock("@/components/claims/ClaimSubmissionDialog", () => ({ ClaimSubmissionDialog: () => null }));
vi.mock("@/components/claims/CreateClaimDialog", () => ({ CreateClaimDialog: () => null }));
vi.mock("@/components/claims/EditClaimDialog", () => ({ EditClaimDialog: () => null }));

describe("ClaimsManagement", () => {
  it("announces a load failure and lets the user retry into the empty state", async () => {
    const getTeamClaims = vi.mocked(claimService.getTeamClaims);
    getTeamClaims.mockRejectedValueOnce(new Error("Fixture unavailable")).mockResolvedValueOnce([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ClaimsManagement />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("workspace.claims.loadError");
    expect(screen.queryByText("workspace.claims.noMatchLede")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "workspace.claims.retry" }));
    expect(await screen.findByText("workspace.claims.emptyTitle")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getTeamClaims).toHaveBeenCalledTimes(2);
  });
});

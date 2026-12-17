import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fetchReceiptsByIds } from '@/services/receiptService';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import ClaimDetailsPage from '@/pages/ClaimDetailsPage';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user' } }) }));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({ currentTeam: { id: 'team' }, hasPermission: () => false }),
}));
vi.mock('@/contexts/LanguageContext', () => ({
  useClaimsTranslation: () => ({ t: (key: string) => key, language: 'en' }),
}));
vi.mock('@/services/claimService', () => ({
  claimService: {
    getClaim: async () => ({
      id: 'claim', team_id: 'team', claimant_name: 'Nur Ali', title: 'Travel claim',
      status: 'approved', priority: 'medium', created_at: '2026-12-01',
      currency: 'MYR', amount: 12, attachments: [JSON.stringify({ type: 'receipt', receiptId: 'r1' })],
    }),
    canUserPerformAction: async () => true,
    getClaimAuditTrail: async () => [],
  },
}));
vi.mock('@/services/receiptService', () => ({
  fetchReceiptsByIds: vi.fn(async () => [
    { id: 'r1', merchant: 'Test cafe', date: '2026-12-01', total: 12, currency: 'MYR', status: 'reviewed' },
  ]),
}));
vi.mock('@/components/claims/ClaimApprovalDialog', () => ({ ClaimApprovalDialog: () => null }));
vi.mock('@/components/claims/ClaimRejectionDialog', () => ({ ClaimRejectionDialog: () => null }));
vi.mock('@/components/claims/EditClaimDialog', () => ({ EditClaimDialog: () => null }));
vi.mock('@/components/claims/ClaimSubmissionDialog', () => ({ ClaimSubmissionDialog: () => null }));

function renderClaim() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/claims/claim']}>
        <Routes>
          <Route path="/claims/:claimId" element={<ClaimDetailsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('renders the claimant and linked receipt on a direct claim URL', async () => {
  renderClaim();
  expect(await screen.findByText('Test cafe')).toBeInTheDocument();
  expect(screen.getByText('Nur Ali')).toBeInTheDocument();
});

it('reports failed receipt reads without hiding the claim', async () => {
  vi.mocked(fetchReceiptsByIds).mockRejectedValueOnce(new Error('offline'));
  renderClaim();
  expect(await screen.findByRole('alert')).toHaveTextContent('errors.loadReceiptsFailed');
  expect(screen.getByText('Nur Ali')).toBeInTheDocument();
});

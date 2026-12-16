import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptHistoryModal } from '../ReceiptHistoryModal';

const mock = vi.hoisted(() => ({
  user: { id: 'fixture-viewer' } as { id: string } | null,
  activeTeam: 'fixture-team',
  canView: true,
  fetchCorrections: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({
    currentTeam: { id: mock.activeTeam },
    hasPermission: (permission: string) => permission === 'view_receipts' && mock.canView,
  }),
}));
vi.mock('@/services/receiptService', () => ({ fetchCorrections: mock.fetchCorrections }));
vi.mock('../ReceiptEditHistory', () => ({ ReceiptEditHistory: () => <div>Team history fixture</div> }));

describe('ReceiptHistoryModal', () => {
  beforeEach(() => {
    mock.activeTeam = 'fixture-team';
    mock.user = { id: 'fixture-viewer' };
    mock.canView = true;
    mock.fetchCorrections.mockResolvedValue([{
      created_at: '2026-12-16T00:00:00Z', field_name: 'Merchant',
      original_value: 'Old fixture', corrected_value: 'New fixture',
    }]);
  });

  const open = (receiptTeamId?: string) => render(<ReceiptHistoryModal
    receiptId="fixture-receipt" receiptTeamId={receiptTeamId}
    processingLogs={[]} open onOpenChange={() => undefined}
  />);

  it('shows team history for a permitted active-team viewer and preserves corrections', async () => {
    open('fixture-team');
    expect(screen.getByText('Team history fixture')).toBeInTheDocument();
    expect(await screen.findByText('Manual Correction')).toBeInTheDocument();
  });

  it.each(['personal', 'wrong team', 'no view permission', 'signed out'])(
    'does not mount team history for %s', async (scenario) => {
      if (scenario === 'wrong team') mock.activeTeam = 'different-team';
      if (scenario === 'no view permission') mock.canView = false;
      if (scenario === 'signed out') mock.user = null;
      open(scenario === 'personal' ? undefined : 'fixture-team');
      if (mock.user) await screen.findByText('Manual Correction');
      expect(screen.queryByText('Team history fixture')).not.toBeInTheDocument();
    },
  );
});

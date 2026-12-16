import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptEditHistory } from '../ReceiptEditHistory';

const mock = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: mock.from } }));

describe('ReceiptEditHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const chain of [mock.from, mock.select, mock.eq, mock.order]) chain.mockReturnValue(mock);
    mock.limit.mockReset();
  });

  it('renders scoped edits with an actor, timestamp, and changed fields', async () => {
    mock.limit.mockResolvedValue({ data: [{
      id: 1, actor_id: 'fixture-actor', recorded_at: '2026-12-16T00:00:00Z',
      changes: { merchant: { before: 'Old shop', after: 'New shop' }, line_items: { before: [], after: [{ description: 'Coffee', amount: 4 }] } },
    }], error: null });
    render(<ReceiptEditHistory receiptId="fixture-receipt" teamId="fixture-team" />);
    const actor = await screen.findByText('fixture-actor');
    expect(actor.parentElement?.querySelector('time')).toHaveAttribute('datetime', '2026-12-16T00:00:00Z');
    expect(screen.getByText('Before: Old shop')).toBeInTheDocument();
    expect(screen.getByText('After: New shop')).toBeInTheDocument();
    expect(screen.getByText('After: Coffee (4)')).toBeInTheDocument();
    expect(mock.from).toHaveBeenCalledWith('receipt_edit_history');
    expect(mock.eq.mock.calls).toEqual([['team_id', 'fixture-team'], ['receipt_id', 'fixture-receipt']]);
    expect(mock.order.mock.calls).toEqual([['recorded_at', { ascending: false }], ['id', { ascending: false }]]);
  });

  it('lets users retry an error and distinguishes an empty result', async () => {
    mock.limit.mockResolvedValueOnce({ data: null, error: { code: 'NETWORK', message: 'Private fixture' } })
      .mockResolvedValueOnce({ data: [], error: null });
    render(<ReceiptEditHistory receiptId="fixture-receipt" teamId="fixture-team" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load team edit history.');
    expect(screen.queryByText('Private fixture')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry team edit history' }));
    expect(await screen.findByText('No visible team edits.')).toBeInTheDocument();
  });

  it('shows a generic permission error without offering a retry', async () => {
    mock.limit.mockResolvedValue({ data: null, error: { code: '42501', message: 'Private fixture' } });
    render(<ReceiptEditHistory receiptId="fixture-receipt" teamId="fixture-team" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('You don’t have access to team edit history.');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

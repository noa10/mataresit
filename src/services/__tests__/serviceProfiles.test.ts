import { expect, it, vi } from 'vitest';
import { supabase } from '@/integrations/supabase/client';
import { AlertingService } from '@/services/alertingService';
import { getClaimsForReceipt } from '@/services/receiptClaimService';
import { memberActivityNotificationService } from '@/services/memberActivityNotificationService';

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: vi.fn() } }));
vi.mock('@/services/notificationService', () => ({ notificationService: {} }));

function mockQuery(data: unknown) {
  const result = { data, error: null };
  const chain = Object.assign(Promise.resolve(result), {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
  });
  vi.mocked(supabase.from).mockReturnValueOnce(chain as unknown as ReturnType<typeof supabase.from>);
  return chain;
}

const profiles = [
  { id: 'one', first_name: 'Nur', last_name: 'Ali' },
  { id: 'two', email: 'two@example.com' },
];

it.each(['list', 'detail'])('loads alert users by ID for %s', async mode => {
  const alert = { acknowledged_by: 'one', resolved_by: 'two' };
  const query = mockQuery(mode === 'list' ? [alert] : alert);
  const lookup = mockQuery(profiles);
  const service = new AlertingService();
  const result = mode === 'list' ? (await service.getAlerts())[0] : await service.getAlert('id');
  expect(query.select.mock.calls[0][0]).not.toMatch(/profiles|full_name/);
  expect(lookup.select).toHaveBeenCalledWith('id, first_name, last_name, email');
  expect(result.acknowledged_by_user.full_name).toBe('Nur Ali');
  expect(result.resolved_by_user.full_name).toBe('two@example.com');
});

it('looks up only matching claim users and tolerates missing profiles', async () => {
  mockQuery([
    { claimant_id: 'other', attachments: ['invalid'] },
    { claimant_id: 'one', reviewed_by: 'one', approved_by: 'hidden',
      attachments: [JSON.stringify({ type: 'receipt', receiptId: 'receipt' })] },
  ]);
  const lookup = mockQuery(profiles);
  const claims = await getClaimsForReceipt('receipt');
  expect(lookup.in).toHaveBeenCalledWith('id', ['one', 'hidden']);
  expect(claims).toMatchObject([{ claimant_name: 'Nur Ali', reviewer_name: 'Nur Ali', approver_name: undefined }]);
});

it.each(['getTeamMembers', 'getTeamAdmins', 'getTeamMember'] as const)(
  '%s fetches recipients without requiring profile visibility', async method => {
    const query = mockQuery([]);
    await memberActivityNotificationService[method]('team', 'user');
    expect(query.select).toHaveBeenCalledWith('user_id, role');
    expect(query.is).toHaveBeenCalledWith('removal_scheduled_at', null);
  },
);

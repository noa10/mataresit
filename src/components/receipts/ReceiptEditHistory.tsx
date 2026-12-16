import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import type { Database, Json } from '@/types/supabase';

type Row = Pick<Database['public']['Tables']['receipt_edit_history']['Row'], 'id' | 'actor_id' | 'recorded_at' | 'changes'>;
type State = { status: 'loading' | 'error' | 'denied' } | { status: 'ready'; rows: Row[]; more: boolean };
const LIMIT = 50;

const isObject = (value: Json | undefined): value is { [key: string]: Json | undefined } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const valueText = (value: Json | undefined): string =>
  value == null ? 'Not set' : typeof value === 'object' ? JSON.stringify(value) : String(value);

const editText = (field: string, value: Json | undefined) =>
  field === 'line_items' && Array.isArray(value)
    ? value.length === 0 ? 'None' : value.map(item => isObject(item)
        ? `${valueText(item.description)} (${valueText(item.amount)})` : valueText(item)).join('\n')
    : valueText(value);

export function ReceiptEditHistory({ receiptId, teamId }: { receiptId: string; teamId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;

    void (async () => {
      try {
        const { data, error } = await supabase.from('receipt_edit_history')
          .select('id, actor_id, recorded_at, changes')
          .eq('team_id', teamId).eq('receipt_id', receiptId)
          .order('recorded_at', { ascending: false }).order('id', { ascending: false })
          .limit(LIMIT + 1);

        if (!current) return;
        if (error) {
          setState({ status: ['42501', 'PGRST301'].includes(error.code) ? 'denied' : 'error' });
          return;
        }
        const rows = data ?? [];
        setState({ status: 'ready', rows: rows.slice(0, LIMIT), more: rows.length > LIMIT });
      } catch {
        if (current) setState({ status: 'error' });
      }
    })();

    return () => { current = false; };
  }, [receiptId, teamId, retry]);

  return (
    <section aria-label="Team edit history" className="space-y-3 border-b pb-4">
      <h3 className="font-semibold">Team edit history</h3>
      {state.status === 'loading' && <p role="status">Loading team edit history…</p>}
      {state.status === 'denied' && <p role="alert">You don’t have access to team edit history.</p>}
      {state.status === 'error' && (
        <div>
          <p role="alert">Couldn’t load team edit history.</p>
          <Button type="button" variant="outline" onClick={() => {
            setState({ status: 'loading' });
            setRetry(n => n + 1);
          }}>Retry team edit history</Button>
        </div>
      )}
      {state.status === 'ready' && (state.rows.length === 0 ? <p>No visible team edits.</p> : (
        <>
          {state.more && <p>Showing the 50 most recent team edits.</p>}
          <ol className="space-y-3">
            {state.rows.map(row => (
              <li key={row.id} className="space-y-1 border-l-2 pl-3">
                <p>Edited by <span className="break-all">{row.actor_id}</span> · <time dateTime={row.recorded_at}>{new Date(row.recorded_at).toLocaleString()}</time></p>
                <dl>
                  {isObject(row.changes) && Object.entries(row.changes).map(([field, change]) => isObject(change) && (
                    <div key={field} className="mb-2">
                      <dt className="font-medium capitalize">{field.replace(/_/g, ' ')}</dt>
                      <dd className="whitespace-pre-wrap break-words">Before: {editText(field, change.before)}</dd>
                      <dd className="whitespace-pre-wrap break-words">After: {editText(field, change.after)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ol>
        </>
      ))}
    </section>
  );
}

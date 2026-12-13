'use client';

import { use, useEffect, useState } from 'react';
import { AppRuntime } from '@/Function/widget/generated/AppRuntime';
import { parseAppSource, type AppSource } from '@/Function/widget/generated/model';
import { supabase } from '@/lib/supabase';

/** A shared static Sustainment, for whoever holds the link. The token is
 *  the whole key; what comes back is the copy that was shared, run in the
 *  same sandbox as inside, with nothing to save to. */
export default function SharedApp({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [app, setApp] = useState<{ name: string; source: AppSource } | null | undefined>(undefined);
  useEffect(() => {
    void (supabase.rpc as (fn: string, args: Record<string, string>) => PromiseLike<{ data: unknown }>)('shared_sustainment_app', { p_token: token }).then(({ data }) => {
      const row = data as { name?: string; source?: unknown } | null;
      let source: AppSource | null = null;
      try { source = row?.source ? parseAppSource(row.source) : null; } catch { source = null; }
      setApp(source ? { name: row?.name ?? '', source } : null);
    });
  }, [token]);
  if (app === undefined) return null;
  if (!app) return <p className="px-8 py-16 text-center text-[14px] text-muted-foreground">This link is no longer shared.</p>;
  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <AppRuntime source={app.source} state={{}} objectId="shared" objectName={app.name}
        viewer={null} preview={false} readOnly hideStatus onSave={async () => ({})} onReady={() => {}} />
    </main>
  );
}

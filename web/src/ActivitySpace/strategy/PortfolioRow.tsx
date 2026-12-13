'use client';

import { useMemo } from 'react';
import { useWorkers } from '@/hooks/teamData';
import type { Worker } from '@/types/database';

/** Workers by the person they are, to draw who owns or added a thing. */
export function useWorkersByUser(): Map<string, Worker> {
  const { data: workers } = useWorkers();
  return useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.user_id as string, w])), [workers]);
}

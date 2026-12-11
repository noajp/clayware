import { useMemo } from 'react';
import { isBefore, addDays, startOfDay } from 'date-fns';
import { STATUS, STATUS_ORDER, statusColor } from '@/shared/designTokens';
import type { ElementWithDetails } from '@/types/database';
import { completionOf } from '@/Function/shared/completion';
import { parseDateOnly } from '@/Function/shared/dateUtils';

interface StatusCount {
  status: string;
  label: string;
  count: number;
  color: string;
}


interface ChartDatum {
  name: string;
  value: number;
  fill: string;
}

export interface DashboardData {
  total: number;
  completedCount: number;
  completionRate: number;

  statusCounts: StatusCount[];

  totalEstimated: number;
  totalActual: number;

  overdueElements: ElementWithDetails[];
  upcomingElements: ElementWithDetails[];

  statusChartData: ChartDatum[];
}

export function useDashboardData(elements: ElementWithDetails[]): DashboardData {
  return useMemo(() => {
    const today = startOfDay(new Date());
    const sevenDaysLater = addDays(today, 7);

    const total = elements.length;

    // --- Status counts ---
    const statusMap = new Map<string, number>();
    for (const el of elements) {
      const key = el.status ?? 'backlog';
      statusMap.set(key, (statusMap.get(key) ?? 0) + 1);
    }

    const statusCounts: StatusCount[] = STATUS_ORDER.map((key) => ({
      status: key,
      label: STATUS[key].label,
      count: statusMap.get(key) ?? 0,
      color: statusColor(key),
    }));

    const completedCount = statusMap.get('done') ?? 0;
    // The same denominator every progress bar uses — cancelled work is not pending.
    const completionRate = completionOf(elements).pct;

    // --- Hours ---
    let totalEstimated = 0;
    let totalActual = 0;
    for (const el of elements) {
      totalEstimated += el.estimated_hours ?? 0;
      totalActual += el.actual_hours ?? 0;
    }

    // --- Overdue & upcoming ---
    const overdueElements: ElementWithDetails[] = [];
    const upcomingElements: ElementWithDetails[] = [];

    for (const el of elements) {
      if (!el.due_date || el.status === 'done' || (el.status as string) === 'cancelled') continue;

      const due = parseDateOnly(el.due_date);
      if (!due) continue;

      if (isBefore(due, today)) {
        overdueElements.push(el);
      } else if (isBefore(due, sevenDaysLater) || due.getTime() === sevenDaysLater.getTime()) {
        upcomingElements.push(el);
      }
    }

    // Sort overdue by due_date ascending (most overdue first)
    overdueElements.sort((a, b) =>
      new Date(a.due_date!).getTime() - new Date(b.due_date!).getTime()
    );

    // Sort upcoming by due_date ascending (soonest first)
    upcomingElements.sort((a, b) =>
      new Date(a.due_date!).getTime() - new Date(b.due_date!).getTime()
    );

    // --- Chart data ---
    const statusChartData: ChartDatum[] = statusCounts
      .filter((s) => s.count > 0)
      .map((s) => ({ name: s.label, value: s.count, fill: s.color }));

    return {
      total,
      completedCount,
      completionRate,
      statusCounts,
      totalEstimated,
      totalActual,
      overdueElements,
      upcomingElements,
      statusChartData,
    };
  }, [elements]);
}

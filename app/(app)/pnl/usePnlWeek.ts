"use client";

// The Weekly P&L for one week, kept live. The working out is in
// lib/pnl/weekResult.ts, shared with P&L Trends, so both always agree.
// A closed week (stage C) shows the P&L saved when it was closed instead.

import { useCallback } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useWeekData } from "@/components/data/useWeekData";
import { loadLambCostSetup } from "@/lib/db/lambCost";
import { loadPnlSetup, loadWeekStatus } from "@/lib/db/pnl";
import { LAMB_COST_TABLES, PNL_SETUP_TABLES, PNL_STATUS_TABLES, PNL_WEEK_TABLES, loadPnlWeekInputs, pnlWeekResult } from "@/lib/pnl/weekResult";

export function usePnlWeek(week: string) {
  const load = useCallback((d: SupabaseClient) => loadPnlWeekInputs(d, week), [week]);
  const { data, error, refresh } = useLive(`pnl:${week}`, load, PNL_WEEK_TABLES);
  const loadSetup = useCallback((d: SupabaseClient) => loadPnlSetup(d), []);
  const { data: setup } = useLive("pnl-setup", loadSetup, PNL_SETUP_TABLES);
  const loadProducers = useCallback((d: SupabaseClient) => loadLambCostSetup(d), []);
  const { data: lc } = useLive("lamb-cost-setup", loadProducers, LAMB_COST_TABLES);
  const loadStatus = useCallback((d: SupabaseClient) => loadWeekStatus(d, week), [week]);
  const { data: status, error: statusError, refresh: refreshStatus } = useLive(`pnl-status:${week}`, loadStatus, PNL_STATUS_TABLES);
  const { customers, catalog } = useStaffData();
  // This week's lamb count (the number This week shows), for the checks.
  const { data: weekData } = useWeekData(week);

  if (error || statusError) return { ready: false, error: error ?? statusError, refresh } as const;
  if (!data || !setup || !lc || !customers || !catalog || !status) return { ready: false, error: null, refresh } as const;
  const refreshAll = () => {
    refresh();
    refreshStatus();
  };
  const r = pnlWeekResult({ week, data, setup, lc, customers, catalog, status, weekData: weekData ?? null });
  return { ready: true, ...r, refresh: refreshAll, status } as const;
}

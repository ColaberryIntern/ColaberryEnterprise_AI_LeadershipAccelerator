import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAssignmentsApi, setAssignmentChecksApi, startAssignmentApi, type Assignment } from './assignmentApi';

/**
 * Career Prep job simulations, Release 1: the student's assignments, loaded once when the room opens. `list` is null
 * while loading and [] when no simulation fits the student (the room then shows no Assignment tab). A failed load is
 * treated as "no assignments" for the tab (the rest of the room must not break), with `problem` set for the panel.
 * Every action replaces that one assignment with the server's answer; nothing is computed here.
 */
export interface AssignmentsApi {
  list: Assignment[] | null; busy: boolean; problem: string | null;
  start: (id: string) => Promise<void>;
  setChecks: (id: string, checked: number[]) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useAssignments(load = fetchAssignmentsApi): AssignmentsApi {
  const [list, setList] = useState<Assignment[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const refresh = useCallback(async () => {
    try {
      const l = await load();
      if (alive.current) { setList(l); setProblem(null); }
    } catch {
      if (alive.current) { setList((cur) => cur ?? []); setProblem('Could not load your assignment. Try again in a moment.'); }
    }
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);

  const replace = (a: Assignment) => setList((cur) => (cur ?? []).map((x) => (x.id === a.id ? a : x)));
  const act = async (fn: () => Promise<Assignment>, failText: string) => {
    setBusy(true); setProblem(null);
    try { const a = await fn(); if (alive.current) replace(a); } catch { if (alive.current) setProblem(failText); } finally { if (alive.current) setBusy(false); }
  };

  return {
    list, busy, problem, refresh,
    start: (id) => act(() => startAssignmentApi(id), 'Could not start the assignment. Try again in a moment.'),
    setChecks: (id, checked) => act(() => setAssignmentChecksApi(id, checked), 'Could not save your ticks. Try again in a moment.'),
  };
}

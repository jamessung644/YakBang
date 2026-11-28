import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './auth';
import { authorizedRequest } from './api';
import type { MyMedicine } from '../../server/my-medicines-service';
import type { MedicationPlan } from './medication-plan';
export type { MyMedicine } from '../../server/my-medicines-service';

type MedicineContext = { items: MyMedicine[]; loading: boolean; error: string; refresh: () => Promise<void>; add: (itemSeq: string) => Promise<void>; remove: (itemSeq: string) => Promise<void>; markLearned: (itemSeq: string) => Promise<void>; savePlan: (itemSeq: string, plan: MedicationPlan | null) => Promise<void> };
const Context = createContext<MedicineContext | null>(null);

export function MyMedicinesProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;
  const currentUser = useRef(userId); currentUser.current = userId;
  const revision = useRef(0);
  const [snapshot, setSnapshot] = useState<{ owner?: string; items: MyMedicine[]; error: string; loading: boolean }>({ items: [], error: '', loading: false });
  const refresh = useCallback(async () => {
    const request = ++revision.current;
    if (!userId) { setSnapshot({ items: [], error: '', loading: false }); return; }
    setSnapshot(previous => ({ owner: userId, items: previous.owner === userId ? previous.items : [], error: '', loading: true }));
    try {
      const items = await authorizedRequest<MyMedicine[]>('/api/my-medicines');
      if (request === revision.current && currentUser.current === userId) setSnapshot({ owner: userId, items, error: '', loading: false });
    } catch (cause) {
      if (request === revision.current && currentUser.current === userId) setSnapshot({ owner: userId, items: [], error: cause instanceof Error ? cause.message : '내 약 목록을 불러오지 못했어요.', loading: false });
    }
  }, [userId]);
  useEffect(() => { void refresh(); return () => { revision.current += 1; }; }, [refresh]);
  const mutate = useCallback(async (path: string, itemSeq: string, extra?: { plan: MedicationPlan | null }) => {
    if (!userId || currentUser.current !== userId) throw new Error('구글 계정으로 먼저 로그인해 주세요.');
    await authorizedRequest(path, { itemSeq, ...extra });
    if (currentUser.current === userId) await refresh();
  }, [userId, refresh]);
  const add = useCallback((itemSeq: string) => mutate('/api/my-medicines', itemSeq), [mutate]);
  const remove = useCallback((itemSeq: string) => mutate('/api/my-medicines/remove', itemSeq), [mutate]);
  const markLearned = useCallback((itemSeq: string) => mutate('/api/my-medicines/learned', itemSeq), [mutate]);
  const savePlan = useCallback((itemSeq: string, plan: MedicationPlan | null) => mutate('/api/my-medicines/plan', itemSeq, { plan }), [mutate]);
  const owned = snapshot.owner === userId && Boolean(userId);
  return <Context.Provider value={{ items: owned ? snapshot.items : [], loading: authLoading || (Boolean(userId) && (!owned || snapshot.loading)), error: owned ? snapshot.error : '', refresh, add, remove, markLearned, savePlan }}>{children}</Context.Provider>;
}

export function useMyMedicines() {
  const value = useContext(Context);
  if (!value) throw new Error('MyMedicinesProvider is required');
  return value;
}

import { useEffect, useState } from 'react';
import type { Supplier } from '@mice/shared';
import { mergeApi } from '../../api/mergeClient';

let cache: Promise<Supplier[]> | null = null;

/** Supplier directory (cached per session) for showing names next to offers / evaluations. v0.6 kayıt birleştirme: `byId` also
 *  knows merged suppliers (old offers / contracts keep pointing at them), `suppliers` (pickers) lists only active records. */
export function useSuppliers(): { suppliers: Supplier[]; byId: Map<string, Supplier>; refresh: () => void } {
  const [list, setList] = useState<Supplier[]>([]);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!cache || n > 0) cache = mergeApi.suppliers({ includeMerged: true }).catch(() => []);
    let alive = true;
    void cache.then((s) => alive && setList(s));
    return () => {
      alive = false;
    };
  }, [n]);
  return { suppliers: list.filter((s) => !s.mergedInto), byId: new Map(list.map((s) => [s.id, s])), refresh: () => setN((x) => x + 1) };
}

export function supplierName(byId: Map<string, Supplier>, id: string | null | undefined): string {
  if (!id) return '—';
  return byId.get(id)?.name ?? `#${id.slice(0, 6)}`;
}

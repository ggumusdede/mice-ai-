// Parses the Turkish staleness reason the DB triggers write into `documents.stale_reason` (migrations 003, 019, 025, 031, 032)
// into a structured form the web can translate. Formats (all of them):
//   `<entity> değişti: f1, f2`                      propagate_staleness()      (f = 'yeni kayıt' for an INSERT)
//   `customer değişti`                              propagate_customer_staleness()
//   `program değişti (oturum|konuşmacı)`            program_staleness()
//   `supplier_offer opsiyonu uzatıldı: A → B`       supplier_option_staleness()
import type { StaleReasonInfo } from '@mice/shared';

export function parseStaleReason(reason: string | null | undefined): StaleReasonInfo | null {
  if (!reason) return null;
  const r = reason.trim();
  let m = /^(\w+) değişti: (.+)$/.exec(r);
  if (m) {
    const fields = m[2].split(/,\s*/).filter(Boolean);
    if (fields.length === 1 && fields[0] === 'yeni kayıt') return { kind: 'new', entity: m[1], fields: [] };
    return { kind: 'changed', entity: m[1], fields };
  }
  m = /^program değişti \((oturum|konuşmacı)\)$/.exec(r);
  if (m) return { kind: 'program', entity: 'program', fields: [], part: m[1] === 'oturum' ? 'session' : 'person' };
  m = /^(\w+) değişti$/.exec(r);
  if (m) return { kind: 'changed', entity: m[1], fields: [] };
  m = /^(\w+) opsiyonu uzatıldı: (.*?) → (.*)$/.exec(r);
  if (m) return { kind: 'option_extended', entity: m[1], fields: ['option_until'], from: m[2], to: m[3] };
  return null;
}

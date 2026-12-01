// Loading the agreements list in the browser (Agreements page and Fine calculator).
import { agrStatus } from './agreements-core.js';

const API = '/agreements/api/agreements';
const KEY = 'agr.list';

/** { list, state: 'ok' | 'locked' | 'nodb' | 'down' }. Falls back to the last copy on this device. */
export async function fetchAgreements() {
  const cached = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
  try {
    const r = await fetch(API, { credentials: 'same-origin' });
    if (r.status === 401) { try { localStorage.removeItem(KEY); } catch { /* ignore */ } return { list: [], state: 'locked' }; }
    if (r.status === 503) { const j = await r.json().catch(() => ({})); return { list: cached(), state: j.error === 'no-db' ? 'nodb' : 'down' }; }
    if (!r.ok) return { list: cached(), state: 'down' };
    const list = (await r.json()).agreements || [];
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ }
    return { list, state: 'ok' };
  } catch { return { list: cached(), state: 'down' }; }
}

export function statusChip(end) {
  const st = agrStatus(end);
  if (!st) return '';
  const txt = st.state === 'ended' ? 'Ended' : st.state === 'ending' ? 'Ending soon' : 'Active';
  return `<span class="ag-chip ${st.state}">${txt}</span>`;
}

export function periodLabel(p) {
  if (!p) return '—';
  if (p.n && p.unit) return `${p.n} ${+p.n === 1 ? p.unit.replace(/s$/, '') : p.unit}`;
  return p.text || '—';
}

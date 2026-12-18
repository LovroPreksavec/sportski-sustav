/**
 * Offline unos rezultata.
 *  1. Unos ide u trajni red (AsyncStorage) s jedinstvenim opId – preživi gašenje aplikacije.
 *  2. Čim ima mreže, red se šalje na /sync/results. Poslužitelj je idempotentan (opId) pa je
 *     ponovno slanje nakon prekida sigurno, a last-write-wins po `recordedAt` rješava preklapanja.
 *  3. UI odmah prikazuje lokalni rezultat (optimistično) dok ne stigne potvrda.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { api, ApiError, NetworkError } from './api';

export interface ResultOp {
  opId: string; matchId: string; homeScore: number; awayScore: number;
  status: 'live' | 'finished'; recordedAt: string;
}
const QUEUE_KEY = 'result_queue_v1';
type Listener = (pending: ResultOp[]) => void;
const listeners = new Set<Listener>();
let flushing = false;

export const newOpId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

async function readQueue(): Promise<ResultOp[]> {
  try { return JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) ?? '[]'); } catch { return []; }
}
async function writeQueue(q: ResultOp[]) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  listeners.forEach((l) => l(q));
}

export const getPending = readQueue;
export function subscribePending(l: Listener) {
  listeners.add(l);
  readQueue().then(l);
  return () => { listeners.delete(l); };
}

/** Dodaje unos u red. Stariji "live" unos iste utakmice se zamjenjuje (nema smisla slati svaki međurezultat). */
export async function enqueueResult(op: Omit<ResultOp, 'opId' | 'recordedAt'>) {
  const q = (await readQueue()).filter((x) => !(x.matchId === op.matchId && x.status === 'live'));
  q.push({ ...op, opId: newOpId(), recordedAt: new Date().toISOString() });
  await writeQueue(q);
  void flushQueue();
}

export interface FlushReport { sent: number; rejected: string[] }

export async function flushQueue(): Promise<FlushReport> {
  const report: FlushReport = { sent: 0, rejected: [] };
  if (flushing) return report;
  flushing = true;
  try {
    const q = await readQueue();
    if (!q.length) return report;
    const state = await NetInfo.fetch();
    if (state.isConnected === false) return report;
    const res = await api<{ results: { opId?: string; outcome: string; error?: string }[] }>('POST', '/sync/results', { ops: q });
    const done = new Set<string>();
    res.results.forEach((r, i) => {
      // applied/duplicate/stale = poslužitelj je obradio; error = trajno odbijeno (npr. nema ovlasti) -> ne ponavljamo.
      done.add(q[i].opId);
      if (r.outcome === 'error') report.rejected.push(r.error ?? 'Unos odbijen.'); else report.sent++;
    });
    // Ukloni obrađeno, ali zadrži unose dodane tijekom slanja.
    await writeQueue((await readQueue()).filter((x) => !done.has(x.opId)));
  } catch (e) {
    if (!(e instanceof NetworkError) && !(e instanceof ApiError && e.status >= 500)) throw e;
    // mreža/poslužitelj nedostupni: red ostaje, pokušat ćemo kasnije
  } finally {
    flushing = false;
  }
  return report;
}

let started = false;
/** Pokreni automatsku sinkronizaciju pri povratku mreže i periodično. */
export function startSync(onReport?: (r: FlushReport) => void) {
  if (started) return () => {};
  started = true;
  const run = () => flushQueue().then((r) => (r.sent || r.rejected.length) && onReport?.(r)).catch(() => undefined);
  const unsub = NetInfo.addEventListener((s) => { if (s.isConnected) run(); });
  const timer = setInterval(run, 30_000);
  run();
  return () => { unsub(); clearInterval(timer); started = false; };
}

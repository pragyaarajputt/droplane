import { usePoll } from '../hooks';

interface Report {
  ranAt: string;
  target: string;
  buyers: number;
  stock: number;
  requests: number;
  seconds: number;
  requestsPerSecond: number;
  latencyMs: { p50: number; p95: number; p99: number };
  outcomes: Record<string, number>;
  sold: number;
  checks: Record<string, boolean>;
  passed: boolean;
}

const CHECKS: Record<string, string> = {
  neverOversold: 'No size sold more pairs than it had',
  soldOutCompletely: 'Every pair was sold',
  onePairPerBuyer: 'Nobody got more than one pair',
  holdsMatchStock: 'Pairs sold match the holds handed out',
  retriesIdempotent: 'A retried request got the same answer',
};

/** The last `npm run loadtest` result, shipped with the site as a static file. */
export function LoadTestReport() {
  const { data } = usePoll(() => fetch('/loadtest/latest.json').then((r) => (r.ok ? (r.json() as Promise<Report>) : null)), 60_000, []);
  if (!data) return null;
  return (
    <section className="report" aria-labelledby="report-title">
      <h2 id="report-title">Last load test</h2>
      <p>
        {data.buyers.toLocaleString('en-IN')} buyers went after {data.stock} pairs at once, sending {data.requests.toLocaleString('en-IN')} requests,
        including network retries and double-clicks. Exactly {data.sold} pairs sold. Run on {new Date(data.ranAt).toLocaleDateString()} against the {data.target}.
      </p>
      <ul className="checks">
        {Object.entries(data.checks).map(([k, ok]) => (
          <li key={k} className={ok ? 'is-ok' : 'is-bad'}>
            <span aria-hidden="true">{ok ? '✓' : '✗'}</span> {CHECKS[k] ?? k}
          </li>
        ))}
      </ul>
      <p className="report__note">
        Throughput here ({data.requestsPerSecond} requests a second) is limited by the in-memory database emulator on one laptop, not by the
        design; on DynamoDB the same writes take single-digit milliseconds.
      </p>
    </section>
  );
}

import { Link, useParams } from 'react-router';
import { api, styleCode, timeOf, type Drop, type Stats } from '../api';
import { Shelf } from '../components/Shelf';
import { usePoll } from '../hooks';
import { LoadTestReport } from './LoadTestReport';

export function LivePage() {
  const { id = '' } = useParams();
  const drop = usePoll(() => api<Drop>('GET', `/drops/${id}`), 10_000, [id]);
  const stats = usePoll(() => api<Stats>('GET', `/drops/${id}/stats`), 1000, [id]);
  const d = drop.data;
  const s = stats.data;
  if (!d || !s) return <p className="loading">{drop.error?.message ?? stats.error?.message ?? 'Loading live stock…'}</p>;

  const c = s.counters;
  const live = Math.max(0, c.reserved + c.promoted - c.paid - c.expired);
  const raffle = d.mode === 'raffle';
  const figures: [string, number, string][] = [
    ['Pairs sold or on hold', s.totals.sold, `of ${s.totals.initial}`],
    ['Paid orders', c.paid, ''],
    ['Holds waiting for payment', live, `${Math.round(d.checkoutWindowSec / 60)} min to pay`],
    ['Holds that ran out', c.expired, raffle ? `${c.promoted} passed to the waitlist` : 'pairs went back on sale'],
    raffle ? ['Draw entries', c.entries, ''] : ['Turned away, sold out', c.soldOut, 'sampled 1 in 10'],
    ['Second attempts blocked', c.duplicate, 'one pair per person'],
  ];

  return (
    <div className="live">
      <div className="section-head">
        <div>
          <h1>{d.name}: live stock</h1>
          <p className="live__sub">
            {styleCode(d.id)}. Updated every second, last at {timeOf(s.at)}.{' '}
            {s.sizes.some((z) => z.remaining < 0) ? <strong className="is-out">Oversold!</strong> : 'No size has ever gone below zero.'}
          </p>
        </div>
        <Link to={`/drops/${d.id}`}>Back to the release</Link>
      </div>
      <Shelf stats={s} colorway={d.colorway} />
      <dl className="figures">
        {figures.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value.toLocaleString('en-IN')}
              {note && <small>{note}</small>}
            </dd>
          </div>
        ))}
      </dl>
      <details className="shards">
        <summary>How stock is stored</summary>
        <p>
          Each size is split into stock shards so thousands of buyers don&rsquo;t all write to one database row. A buyer starts at a random
          shard and moves on if it&rsquo;s empty; every take is conditional, so no shard can drop below zero.
        </p>
        <table>
          <thead>
            <tr>
              <th scope="col">Size</th>
              <th scope="col">Pairs left in each shard</th>
            </tr>
          </thead>
          <tbody>
            {s.sizes.map((z) => (
              <tr key={z.size}>
                <th scope="row">{z.size}</th>
                <td>{z.shards.join('  ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <LoadTestReport />
    </div>
  );
}

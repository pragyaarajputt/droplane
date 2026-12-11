import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { api, dayOf, inr, styleCode, timeOf, type Drop } from '../api';
import { learnServerTime, useNow, usePoll } from '../hooks';

function status(d: Drop, now: number) {
  if (d.status === 'drawn') return 'Draw complete';
  if (now < d.opensAt) return d.mode === 'raffle' ? `Entries open ${dayOf(d.opensAt)}, ${timeOf(d.opensAt)}` : `Opens ${dayOf(d.opensAt)}, ${timeOf(d.opensAt)}`;
  if (now < d.closesAt) return d.mode === 'raffle' ? `Entries open until ${timeOf(d.closesAt)}` : 'On sale now';
  return d.mode === 'raffle' ? 'Entries closed, draw pending' : 'Ended';
}

export function Home() {
  const now = useNow(1000);
  const drops = usePoll(async () => {
    const list = await api<Drop[]>('GET', '/drops', { retries: 2 });
    if (list[0]) learnServerTime(list[0].serverTime);
    return list;
  }, 5000, []);

  return (
    <div className="home">
      <header className="home__intro">
        <h1>Limited releases, sold fairly.</h1>
        <p>
          First-come drops that can&rsquo;t sell the same pair twice, and draws anyone can check. Pick a release, choose your size, and be
          ready when it opens.
        </p>
      </header>
      {drops.error && !drops.data && <p className="panel__error">Releases could not be loaded: {drops.error.message} Is the API running?</p>}
      {drops.data?.length === 0 && <p>No releases yet. Create one from the admin page.</p>}
      <ol className="calendar">
        {drops.data
          ?.slice()
          .sort((a, b) => a.opensAt - b.opensAt)
          .map((d) => {
            const live = now >= d.opensAt && now < d.closesAt && d.status !== 'drawn';
            return (
              <li key={d.id} className={`boxend${live ? ' boxend--live' : ''}`} style={{ '--colorway': d.colorway } as CSSProperties}>
                <Link to={`/drops/${d.id}`} className="boxend__link">
                  <span className="boxend__label">
                    <span className="boxend__name">{d.name}</span>
                    <span className="boxend__tagline">{d.tagline}</span>
                    <span className="boxend__meta">
                      <span>{styleCode(d.id)}</span>
                      <span>{d.mode === 'raffle' ? 'Draw' : 'First come'}</span>
                      <span>{inr(d.priceInr)}</span>
                    </span>
                  </span>
                  <span className="boxend__status">{status(d, now)}</span>
                  <span className="boxend__sizes">
                    {d.sizes.map((s) => s.size.replace('UK ', '')).join('  ')}
                    <small> UK</small>
                  </span>
                </Link>
              </li>
            );
          })}
      </ol>
    </div>
  );
}

import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, timeOf, type Fairness } from '../api';
import { usePoll } from '../hooks';
import { verifyDraw } from '../verify';

export function FairnessPage() {
  const { id = '' } = useParams();
  const { data: f, error } = usePoll(() => api<Fairness>('GET', `/drops/${id}/fairness`), 15_000, [id]);
  const [result, setResult] = useState<Awaited<ReturnType<typeof verifyDraw>> | null>(null);
  const [checking, setChecking] = useState(false);
  if (!f) return <p className="loading">{error?.message ?? 'Loading the draw…'}</p>;

  return (
    <article className="fair">
      <h1>Check the draw</h1>
      <p className="fair__lead">
        Before entries opened, DropLane published a fingerprint of a secret random seed. After entries close, the seed is revealed and
        decides the winners. Because the fingerprint came first, the seed can&rsquo;t be swapped for one that favours anyone.
      </p>
      <dl className="fair__facts">
        <div>
          <dt>Seed fingerprint (SHA-256), published at launch</dt>
          <dd>
            <code>{f.seedHash}</code>
          </dd>
        </div>
        <div>
          <dt>Seed</dt>
          <dd>{f.drawn ? <code>{f.seed}</code> : 'Kept secret until the draw.'}</dd>
        </div>
        <div>
          <dt>How winners are picked</dt>
          <dd>Every entrant gets a ticket: the SHA-256 of the seed, a colon, and their entrant ID. Lowest tickets win, one per pair; everyone after joins the waitlist in the same order.</dd>
        </div>
      </dl>
      {f.drawn ? (
        <>
          <p>Drawn at {timeOf(f.drawnAt)}. Your browser can redo the whole draw from the published data:</p>
          <button
            className="btn"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              setResult(await verifyDraw(f));
              setChecking(false);
            }}
          >
            {checking ? 'Recomputing…' : 'Recompute the draw in my browser'}
          </button>
          {result && (
            <div className={`verdict ${result.allMatch ? 'is-ok' : 'is-bad'}`} role="status">
              <p>{result.allMatch ? 'Everything matches. The draw used the committed seed and picked exactly these winners.' : 'Something does not match. The published results differ from the recomputed draw.'}</p>
              <ul>
                <li>{result.seedMatches ? '✓' : '✗'} The revealed seed matches the fingerprint published at launch</li>
                {result.sizes.map((s) => (
                  <li key={s.size}>
                    {s.matches ? '✓' : '✗'} Size {s.size}: {s.entrants} entrants, {s.winners} winners
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p>The draw hasn&rsquo;t run yet. Come back after entries close to check it.</p>
      )}
      <p>
        <Link to={`/drops/${id}`}>Back to the release</Link>
      </p>
    </article>
  );
}

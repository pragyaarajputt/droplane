import { useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, api, clock, dayOf, inr, timeOf, type Drop, type MyStatus, type Session, type Stats } from '../api';
import { Countdown } from '../components/Countdown';
import { Shelf } from '../components/Shelf';
import { SizeGrid } from '../components/SizeGrid';
import { Tag } from '../components/Tag';
import { learnServerTime, useNow, usePoll, useSession } from '../hooks';

export function DropPage() {
  const { id = '' } = useParams();
  const [session, setSession] = useSession();
  const drop = usePoll(async () => {
    const d = await api<Drop>('GET', `/drops/${id}`, { retries: 2 });
    learnServerTime(d.serverTime);
    return d;
  }, 10_000, [id]);
  const stats = usePoll(() => api<Stats>('GET', `/drops/${id}/stats`), 1500, [id]);
  const me = usePoll(() => (session ? api<MyStatus>('GET', `/drops/${id}/me`, { token: session.token }) : Promise.resolve(null)), 3000, [id, session?.token]);
  const [size, setSize] = useState<string | null>(null);

  if (drop.error && !drop.data) return <PageMessage title="This release could not be loaded" body={drop.error.message} />;
  if (!drop.data) return <p className="loading">Loading the release…</p>;
  const d = drop.data;
  const chosen = me.data?.claim?.size ?? me.data?.entry?.size ?? size;

  return (
    <div className="drop">
      <div className="drop__main">
        <Tag drop={d}>
          <SizeGrid sizes={d.sizes.map((s) => s.size)} stats={stats.data} selected={chosen} onSelect={setSize} disabled={Boolean(me.data?.claim || me.data?.entry)} />
        </Tag>
        <ActionPanel
          drop={d}
          session={session}
          setSession={setSession}
          me={me.data}
          size={chosen}
          refresh={() => {
            me.reload();
            stats.reload();
            drop.reload();
          }}
        />
      </div>
      {stats.data && (
        <section className="drop__stock" aria-label="Live stock">
          <div className="section-head">
            <h2>Stockroom</h2>
            <Link to={`/drops/${d.id}/live`}>Open the live dashboard</Link>
          </div>
          <Shelf stats={stats.data} colorway={d.colorway} compact />
        </section>
      )}
    </div>
  );
}

function ActionPanel({ drop, session, setSession, me, size, refresh }: { drop: Drop; session: Session | null; setSession: (s: Session | null) => void; me: MyStatus | null; size: string | null; refresh: () => void }) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idemKey = useRef<string | null>(null);
  const phase = now < drop.opensAt ? 'upcoming' : now < drop.closesAt && drop.status !== 'drawn' ? 'open' : drop.status === 'drawn' ? 'drawn' : 'closed';

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
      refresh();
    }
  }

  if (!session) return <GuestForm onSession={setSession} />;
  const claim = me?.claim;
  const entry = me?.entry;
  const who = (
    <p className="panel__who">
      Signed in as {session.name}.{' '}
      <button type="button" className="linkish" onClick={() => setSession(null)}>
        Switch
      </button>
    </p>
  );

  let body: React.ReactNode;
  if (claim?.status === 'paid') {
    body = (
      <div className="result result--won" role="status">
        <h2>It&rsquo;s yours.</h2>
        <p>
          Order {claim.orderId} for {drop.name}, size {claim.size}. Payment in this demo is simulated, so no money moved.
        </p>
      </div>
    );
  } else if (claim?.status === 'held' && claim.expiresAt && claim.expiresAt > now) {
    const urgent = claim.expiresAt - now < 60_000;
    body = (
      <div className="hold" role="status">
        <h2>{claim.via === 'raffle' ? 'You won the draw.' : 'Your pair is on hold.'}</h2>
        <p>
          Size {claim.size} is set aside for you. Pay before the timer runs out or it goes {claim.via === 'raffle' ? 'to the next person on the waitlist' : 'back on sale'}.
        </p>
        <p className={`hold__timer${urgent ? ' is-urgent' : ''}`} role="timer">
          {clock(claim.expiresAt - now)}
        </p>
        <button className="btn" disabled={busy} onClick={() => run(() => api('POST', `/drops/${drop.id}/checkout`, { token: session.token, retries: 2 }))}>
          {busy ? 'Paying…' : `Pay ${inr(drop.priceInr)}`}
        </button>
      </div>
    );
  } else if (claim && (claim.status === 'expired' || (claim.status === 'held' && claim.expiresAt && claim.expiresAt <= now))) {
    body = (
      <div className="result" role="status">
        <h2>Your hold ran out.</h2>
        <p>{claim.via === 'raffle' ? 'The pair moved to the next person on the waitlist.' : 'The pair went back on sale.'}</p>
        {drop.mode === 'fcfs' && phase === 'open' && reserveButton()}
      </div>
    );
  } else if (drop.mode === 'raffle') {
    body = raffleBody();
  } else {
    body = fcfsBody();
  }

  function reserveButton() {
    return (
      <button
        className="btn"
        disabled={busy || !size}
        onClick={() =>
          run(async () => {
            // One key per click. Automatic retries reuse it, so a flaky connection can't buy twice.
            idemKey.current = crypto.randomUUID();
            await api('POST', `/drops/${drop.id}/reserve`, { token: session!.token, body: { size, idempotencyKey: idemKey.current }, retries: 3 });
          })
        }
      >
        {busy ? 'Reserving…' : size ? `Reserve size ${size}` : 'Pick a size to reserve'}
      </button>
    );
  }

  function fcfsBody() {
    if (phase === 'upcoming')
      return (
        <>
          <Countdown to={drop.opensAt} now={now} label={`Opens ${dayOf(drop.opensAt)}, ${timeOf(drop.opensAt)}`} />
          <button className="btn" disabled>
            {size ? `Reserve size ${size}` : 'Pick your size now'}
          </button>
          <p className="panel__note">Pick a size before the clock hits zero. The button unlocks the moment the release opens.</p>
        </>
      );
    if (phase === 'open')
      return (
        <>
          <p className="panel__lead">On sale now, while stock lasts. One pair per person.</p>
          {reserveButton()}
          <p className="panel__note">You get {Math.round(drop.checkoutWindowSec / 60)} minutes to pay once your pair is on hold.</p>
        </>
      );
    return <PanelMessage title="This release has ended." body="Every unsold or unpaid pair went back into stock until the window closed." />;
  }

  function raffleBody() {
    const seedLine = (
      <p className="panel__note">
        The draw seed was locked in before entries opened: <code title={drop.seedHash}>{drop.seedHash?.slice(0, 16)}…</code>{' '}
        <Link to={`/drops/${drop.id}/fairness`}>Check the draw yourself</Link>
      </p>
    );
    if (entry?.result === 'waitlist')
      return (
        <>
          <PanelMessage title={`You're number ${entry.rank} for size ${entry.size}.`} body="You weren't drawn this time. If a winner doesn't pay in time, their pair moves down the list, and you'll see it here." />
          {seedLine}
        </>
      );
    if (phase === 'upcoming')
      return (
        <>
          <Countdown to={drop.opensAt} now={now} label={`Entries open ${dayOf(drop.opensAt)}, ${timeOf(drop.opensAt)}`} />
          <button className="btn" disabled>
            Enter the draw
          </button>
          {seedLine}
        </>
      );
    if (phase === 'open' && entry)
      return (
        <>
          <PanelMessage title={`You're in the draw for size ${entry.size}.`} body={`Winners are drawn after entries close at ${timeOf(drop.closesAt)}. Entering early doesn't help: every entry has the same chance.`} />
          <Countdown to={drop.closesAt} now={now} label="Entries close in" />
          {seedLine}
        </>
      );
    if (phase === 'open')
      return (
        <>
          <p className="panel__lead">Enter once for one size. Winners are picked at random when entries close.</p>
          <button className="btn" disabled={busy || !size} onClick={() => run(() => api('POST', `/drops/${drop.id}/enter`, { token: session!.token, body: { size }, retries: 3 }))}>
            {busy ? 'Entering…' : size ? `Enter the draw for size ${size}` : 'Pick a size to enter'}
          </button>
          <Countdown to={drop.closesAt} now={now} label="Entries close in" />
          {seedLine}
        </>
      );
    if (phase === 'closed')
      return (
        <>
          <PanelMessage title="Entries are closed." body={entry ? `You're in for size ${entry.size}. Results appear here as soon as the draw runs.` : 'The draw runs shortly.'} />
          {seedLine}
        </>
      );
    return (
      <>
        <PanelMessage title="The draw is done." body={entry ? 'Results are below.' : "You didn't enter this one."} />
        {seedLine}
      </>
    );
  }

  return (
    <aside className="panel" aria-live="polite">
      {body}
      {error && (
        <p className="panel__error" role="alert">
          {error}
        </p>
      )}
      {who}
    </aside>
  );
}

function GuestForm({ onSession }: { onSession: (s: Session) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSession(await api<Session>('POST', '/session', { body: { name } }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not sign you in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside className="panel">
      <form onSubmit={submit} className="guest">
        <h2>Join the release</h2>
        <p>Pick a display name to continue as a guest. No account or card needed in this demo.</p>
        <label htmlFor="guest-name">Display name</label>
        <input id="guest-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" minLength={2} maxLength={24} required />
        <button className="btn" disabled={busy}>
          {busy ? 'Joining…' : 'Continue as guest'}
        </button>
        {error && (
          <p className="panel__error" role="alert">
            {error}
          </p>
        )}
      </form>
    </aside>
  );
}

function PanelMessage({ title, body }: { title: string; body: string }) {
  return (
    <div className="result">
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  );
}

export function PageMessage({ title, body }: { title: string; body: string }) {
  return (
    <div className="page-message">
      <h1>{title}</h1>
      <p>{body}</p>
      <Link to="/">See all releases</Link>
    </div>
  );
}

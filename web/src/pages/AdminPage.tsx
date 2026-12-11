import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError, api, timeOf, type Drop } from '../api';
import { usePoll } from '../hooks';

const TOKEN_KEY = 'droplane.admin';

export function AdminPage() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) ?? '');
  const drops = usePoll(() => api<Drop[]>('GET', '/drops'), 5000, []);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function act(label: string, fn: () => Promise<unknown>) {
    setMessage(null);
    try {
      await fn();
      setMessage({ ok: true, text: label });
      drops.reload();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError ? e.message : 'That did not work.' });
    }
  }

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const opensAt = Date.now() + Number(f.get('opensIn')) * 60_000;
    const sizes = String(f.get('sizes'))
      .split(',')
      .map((p) => p.split(':').map((x) => x.trim()))
      .map(([size, stock]) => ({ size: size ?? '', stock: Number(stock) }));
    await act('Release created.', () =>
      api('POST', '/drops', {
        admin: token,
        body: {
          name: f.get('name'),
          tagline: f.get('tagline'),
          colorway: f.get('colorway'),
          priceInr: Number(f.get('price')),
          mode: f.get('mode'),
          sizes,
          opensAt,
          closesAt: opensAt + Number(f.get('duration')) * 60_000,
          checkoutWindowSec: Number(f.get('window')) * 60,
        },
      }),
    );
  }

  return (
    <div className="admin">
      <h1>Run releases</h1>
      <label className="admin__token">
        Admin token
        <input
          type="password"
          value={token}
          autoComplete="off"
          onChange={(e) => {
            setToken(e.target.value);
            sessionStorage.setItem(TOKEN_KEY, e.target.value);
          }}
        />
        <small>Kept only for this browser tab. The dev server prints it on start.</small>
      </label>
      {message && (
        <p className={message.ok ? 'admin__ok' : 'panel__error'} role="status">
          {message.text}
        </p>
      )}
      <div className="admin__cols">
        <form className="admin__form" onSubmit={create}>
          <h2>New release</h2>
          <label>
            Name <input name="name" required defaultValue="Aero Runner 01" />
          </label>
          <label>
            Tagline <input name="tagline" defaultValue="Volt. Limited run." />
          </label>
          <div className="row">
            <label>
              Price (₹) <input name="price" type="number" min={1} required defaultValue={12995} />
            </label>
            <label>
              Colourway <input name="colorway" type="color" defaultValue="#d6ff3d" />
            </label>
          </div>
          <label>
            How it sells
            <select name="mode" defaultValue="fcfs">
              <option value="fcfs">First come, first served</option>
              <option value="raffle">Draw</option>
            </select>
          </label>
          <label>
            Sizes and stock <input name="sizes" required defaultValue="UK 7:20, UK 8:30, UK 9:30, UK 10:20" />
            <small>Size, colon, number of pairs. Separate sizes with commas.</small>
          </label>
          <div className="row">
            <label>
              Opens in (min) <input name="opensIn" type="number" min={0} defaultValue={1} />
            </label>
            <label>
              Open for (min) <input name="duration" type="number" min={1} defaultValue={30} />
            </label>
            <label>
              Time to pay (min) <input name="window" type="number" min={1} max={60} defaultValue={5} />
            </label>
          </div>
          <button className="btn">Create release</button>
        </form>
        <section>
          <h2>Releases</h2>
          <button type="button" className="btn btn--quiet" onClick={() => act('Unpaid holds that ran out were released.', () => api('POST', '/admin/sweep', { admin: token }))}>
            Release expired holds now
          </button>
          <ul className="admin__list">
            {drops.data?.map((d) => (
              <li key={d.id}>
                <Link to={`/drops/${d.id}/live`}>{d.name}</Link>
                <span>
                  {d.mode === 'raffle' ? 'Draw' : 'First come'}, closes {timeOf(d.closesAt)}
                </span>
                {d.mode === 'raffle' && d.status !== 'drawn' && (
                  <button type="button" className="btn btn--quiet" disabled={Date.now() < d.closesAt} onClick={() => act(`Draw complete for ${d.name}.`, () => api('POST', `/drops/${d.id}/draw`, { admin: token }))}>
                    Run the draw
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

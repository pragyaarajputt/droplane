import type { CSSProperties } from 'react';
import type { Stats } from '../api';

const MAX_BOXES = 10;

/**
 * The stockroom: one stack of shoeboxes per size. Each box stands for a fixed number of pairs,
 * and boxes leave the shelf as pairs sell, so a glance shows which sizes are going first.
 */
export function Shelf({ stats, colorway, compact = false }: { stats: Stats; colorway: string; compact?: boolean }) {
  const biggest = Math.max(1, ...stats.sizes.map((s) => s.initial));
  const perBox = Math.max(1, Math.ceil(biggest / MAX_BOXES));
  return (
    <figure className={`shelf${compact ? ' shelf--compact' : ''}`} style={{ '--colorway': colorway } as CSSProperties}>
      <div className="shelf__bays">
        {stats.sizes.map((s) => {
          const total = Math.ceil(s.initial / perBox);
          const left = Math.ceil(s.remaining / perBox);
          const soldOut = s.remaining === 0;
          return (
            <div key={s.size} className={`bay${soldOut ? ' bay--empty' : ''}`}>
              <div className="bay__stack" aria-hidden="true">
                {Array.from({ length: total }, (_, i) => (
                  <span key={i} className={`box${i >= left ? ' box--gone' : ''}`} style={{ '--i': i } as CSSProperties}>
                    <span className="box__label">{s.size}</span>
                  </span>
                ))}
              </div>
              <div className="bay__plank" />
              <p className="bay__size">{s.size}</p>
              <p className={`bay__count${soldOut ? ' is-out' : ''}`}>{soldOut ? 'Sold out' : `${s.remaining} left`}</p>
            </div>
          );
        })}
      </div>
      <figcaption className="shelf__key">
        One box is {perBox === 1 ? 'one pair' : `${perBox} pairs`}. {stats.totals.sold} of {stats.totals.initial} pairs sold.
      </figcaption>
    </figure>
  );
}

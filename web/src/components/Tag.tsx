import type { CSSProperties, ReactNode } from 'react';
import { inr, styleCode, type Drop } from '../api';

/** The product label, modelled on the size tag stitched inside a shoe's tongue. */
export function Tag({ drop, children }: { drop: Drop; children?: ReactNode }) {
  return (
    <section className="tag" style={{ '--colorway': drop.colorway } as CSSProperties} aria-label={`${drop.name} product details`}>
      <div className="tag__top">
        <span className="tag__swatch" aria-hidden="true" />
        <span className="tag__code">{styleCode(drop.id)}</span>
        <span className="tag__mode">{drop.mode === 'raffle' ? 'Release by draw' : 'First come, first served'}</span>
      </div>
      <h1 className="tag__name">{drop.name}</h1>
      {drop.tagline && <p className="tag__tagline">{drop.tagline}</p>}
      <p className="tag__price">{inr(drop.priceInr)}</p>
      {children}
    </section>
  );
}

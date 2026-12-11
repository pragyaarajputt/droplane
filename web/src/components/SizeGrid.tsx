import type { Stats } from '../api';

export function SizeGrid({
  sizes,
  stats,
  selected,
  onSelect,
  disabled,
}: {
  sizes: string[];
  stats: Stats | null;
  selected: string | null;
  onSelect: (size: string) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="sizes" disabled={disabled}>
      <legend>Pick your size</legend>
      <div className="sizes__grid">
        {sizes.map((size) => {
          const s = stats?.sizes.find((x) => x.size === size);
          const out = s ? s.remaining === 0 && stats?.phase !== 'upcoming' : false;
          const low = s ? s.remaining > 0 && s.remaining <= Math.max(2, s.initial * 0.1) : false;
          const [system, value] = size.includes(' ') ? size.split(' ') : ['', size];
          return (
            <label key={size} className={`size${out ? ' size--out' : ''}${low ? ' size--low' : ''}`}>
              <input type="radio" name="size" value={size} checked={selected === size} onChange={() => onSelect(size)} />
              <span className="size__system">{system}</span>
              <span className="size__value">{value}</span>
              <span className="size__state">{out ? 'Gone' : low ? 'Last few' : ''}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

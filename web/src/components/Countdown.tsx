import { clock } from '../api';

export function Countdown({ to, now, label }: { to: number; now: number; label: string }) {
  return (
    <div className="countdown" role="timer" aria-live="off">
      <p className="countdown__label">{label}</p>
      <p className="countdown__digits">{clock(to - now)}</p>
    </div>
  );
}

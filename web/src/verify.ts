/** Recomputes a raffle in the browser from the published seed, using only Web Crypto. */
async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyDraw(f: { seed: string; seedHash: string; sizes: { size: string; stock: number; entrants: string[]; winners: string[] }[] }) {
  const seedMatches = (await sha256Hex(f.seed)) === f.seedHash;
  const sizes = await Promise.all(
    f.sizes.map(async (s) => {
      const tickets = await Promise.all(s.entrants.map(async (u) => ({ u, t: await sha256Hex(`${f.seed}:${u}`) })));
      tickets.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
      const expected = tickets.slice(0, s.stock).map((x) => x.u);
      const matches = expected.length === s.winners.length && expected.every((u, i) => u === s.winners[i]);
      return { size: s.size, entrants: s.entrants.length, winners: s.winners.length, matches };
    }),
  );
  return { seedMatches, sizes, allMatch: seedMatches && sizes.every((s) => s.matches) };
}

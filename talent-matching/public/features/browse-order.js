// Only for browsing before the visitor enters matching preferences.
// Alternate companies so a single hiring campaign cannot fill the first page.
export function browseOrder(rows) {
  const priority = ({ job }) => (job.years[0] === null ? 0 : 4) + Math.min(job.skills.length, 3);
  const ordered = [...rows].sort((a, b) => priority(b) - priority(a)
    || (a.job.years[0] ?? Infinity) - (b.job.years[0] ?? Infinity));
  const counts = new Map();
  const rounds = [];
  for (const row of ordered) {
    const key = row.job.company;
    const index = counts.get(key) ?? 0;
    (rounds[index] ??= []).push(row);
    counts.set(key, index + 1);
  }
  return rounds.flat();
}

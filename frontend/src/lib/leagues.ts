// One comma-separated league list, with a league added once and only once.
export function addLeague(current: string, league: string): string {
  const cur = current.split(',').map((s) => s.trim()).filter(Boolean)
  const v = league.toLowerCase()
  if (!cur.includes(v)) cur.push(v)
  return cur.join(', ')
}

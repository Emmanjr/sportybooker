import { pct, sgn, signed, tone } from '../lib/format'
import type { PerfRow } from '../lib/types'

export function PerfTable({ title, rows, col = '', sub }: { title: string; rows: PerfRow[]; col?: string; sub?: string }) {
  if (!rows.length) return null
  return (
    <div className="panel">
      <div className="card-h"><h3>{title}</h3>{sub && <span className="sub">{sub}</span>}</div>
      <div className="tablewrap"><table>
        <thead><tr><th>{col}</th><th className="num">Picks</th><th className="num">Won</th><th className="num">Model expected</th>
          <th className="num">Gap</th><th className="num wide">Avg odds</th><th className="num">Profit (units)</th><th className="num">Per pick</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.key}>
            <td className="fx">{r.key}</td><td className="num">{r.n}</td><td className="num">{pct(r.hitRate, 0)}</td>
            <td className="num">{pct(r.expected, 0)}</td>
            <td className={`num ${tone(r.diff)}`}>
              {r.diff == null ? '–' : (r.diff >= 0 ? '+' : '') + (r.diff * 100).toFixed(0) + ' pts'}
              {r.significant && <> <span className="sig" title="Bigger than normal luck explains">*</span></>}
            </td>
            <td className="num wide">{r.avgOdds != null ? r.avgOdds.toFixed(2) : '–'}</td>
            <td className={`num ${tone(r.units)}`}>{signed(r.units)}</td>
            <td className={`num ${tone(r.roi)}`}>{sgn(r.roi)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  )
}

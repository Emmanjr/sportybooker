// The Results section: booker's public record, the closing-price test behind it, and how the picks you
// actually took have done. Your saved betslips moved to My bets, where they belong.
import { Link } from 'react-router-dom'
import { Closing, Results, YourPicks } from '../ui/pages/RecordView'

export default function Record({ tab }: { tab?: string }) {
  const t = tab === 'closing' ? 'closing' : tab === 'yours' || tab === 'tickets' ? 'yours' : 'results'
  return (
    <div data-bk className="flex flex-col gap-5">
      {t === 'results' && <Results />}
      {t === 'closing' && <Closing />}
      {t === 'yours' && <YourPicks />}
      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

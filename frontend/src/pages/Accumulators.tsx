// The Accumulators section: tickets booker cuts from the latest scan, and the builder for the ones it
// doesn't. Rollover and Check a code have their own addresses under the same section.
import { Link } from 'react-router-dom'
import BuildYourOwn from '../ui/pages/BuildYourOwn'
import { ReadyMade } from '../ui/pages/ReadyMade'

export { foldName } from '../ui/pages/AccaView'
export { marketName } from './Predictions'

export default function Accumulators({ tab }: { tab?: string }) {
  // "tickets" was the old second builder; it is the "Several" mode of Build your own now.
  const custom = tab === 'custom' || tab === 'tickets'
  return (
    <div data-bk className="flex flex-col gap-5">
      {custom ? <BuildYourOwn /> : <ReadyMade />}
      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

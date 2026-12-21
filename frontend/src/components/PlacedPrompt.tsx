// After a booking code comes back without a stake: ask once what was actually staked. A code reserves a
// betslip and nothing more, so booker can't know — and your Play safe limit only means something if what
// you place is recorded. Saying "didn't place it" is a first-class answer.
import { useState } from 'react'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useToast } from '../lib/toast'
import type { Booking } from '../lib/types'
import { StakeField } from './StakeField'

export function PlacedPrompt({ booking, totalOdds, suggestion }: {
  booking: Booking; totalOdds: number | null; suggestion?: number
}) {
  const { usage, refresh } = useAccount()
  const toast = useToast()
  const [stake, setStake] = useState('')
  const [state, setState] = useState<'ask' | 'saved' | 'skipped'>('ask')
  const [busy, setBusy] = useState(false)
  const amount = Number(stake) || 0
  const daily = usage?.limits.daily_stake

  if (state === 'skipped') return null
  if (state === 'saved') {
    return (
      <div className="placed-ask done">
        Added to My bets.
        {daily != null && <> Today: <b>{naira(usage?.stakedToday)}</b> of {naira(daily)}.</>}
      </div>
    )
  }

  async function record() {
    setBusy(true)
    try {
      await api('/api/bets', {
        slipId: booking.historyId ?? null, code: booking.shareCode, stake: amount, odds: totalOdds,
      })
      setState('saved')
      void refresh()
      toast('Added to My bets', 'ok')
    } catch (e) { toast(errorText(e), 'err') } finally { setBusy(false) }
  }

  return (
    <div className="placed-ask">
      <b>Did you place this on SportyBet?</b>
      <span className="t3">Only what you record counts toward your limits and your record.</span>
      <div className="placed-row">
        <StakeField value={stake} onChange={setStake} suggestion={suggestion} />
        <button type="button" className="btn pri sm" disabled={busy || amount <= 0} onClick={record}>
          {busy ? 'Saving…' : 'Record stake'}
        </button>
        <button type="button" className="btn ghost sm" onClick={() => setState('skipped')}>Didn’t place it</button>
      </div>
    </div>
  )
}

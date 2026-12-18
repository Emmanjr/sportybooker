// League tables with each team's motivation (what's at stake), from the live standings.
import { PageHead } from '../components/bk'
import Tables from './Tables'

export default function Leagues() {
  return (
    <>
      <PageHead title="League tables"
        sub="Live standings with what each team is playing for: title, Europe, promotion or survival. The model reads these as context for every match." />
      <Tables />
    </>
  )
}

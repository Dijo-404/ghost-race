import { lastCommit, type Panels } from '@/lib/dashboard'
import { RaceHome, type RaceHomeProps } from '@/components/race/RaceHome'
import { GhostSummary, LedgerSummary, SystemStatus } from './Panels'
import { MyPicks } from './MyPicks'
import { RecentRounds } from './RecentRounds'

export type DashboardProps = RaceHomeProps & {
  account: string | null
  panels: Panels | null
}

// Each cell is a wrapper so one CSS order serves the phone (round, picks, ghost, recent, ledger, system)
// and the desktop grid places the round and recent rounds on the left, the rest on the right.
export function Dashboard({ account, panels, ...race }: DashboardProps) {
  const recent = panels?.recent ?? null
  return (
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-12 lg:items-start">
      <div className="order-1 min-w-0 lg:col-span-8 lg:row-start-1">
        <RaceHome {...race} />
      </div>
      <div className="order-2 min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-1">
        <MyPicks account={account} />
      </div>
      <div className="order-3 min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-2">
        <GhostSummary stats={panels?.stats ?? null} />
      </div>
      <div className="order-4 min-w-0 lg:col-span-8 lg:col-start-1 lg:row-start-2">
        <RecentRounds rounds={recent} />
      </div>
      <div className="order-5 min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-3">
        <LedgerSummary ledger={panels?.ledger ?? null} />
      </div>
      <div className="order-6 min-w-0 lg:col-span-4 lg:col-start-9 lg:row-start-4">
        <SystemStatus
          api={panels?.api ?? null}
          ghost={panels?.ghost ?? null}
          settlement={panels?.settlement ?? null}
          commit={lastCommit(recent)}
          nowMs={race.nowMs}
        />
      </div>
    </div>
  )
}

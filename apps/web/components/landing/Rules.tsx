import { Split } from './Split'

const RULES = [
  'One commit per round. Two commits void the round as a ghost loss.',
  'The commit landed on Hedera before the round opened, so the move was fixed in advance.',
  'The revealed plan and salt hash to exactly the committed value.',
  'The reveal landed after the round closed. A reveal still missing after the grace period is a ghost loss.',
  'The two Uniswap quotes reproduce the move and the result that is shown.',
  'Race rounds only: if a swap happened, its direction matches the plan and its size is within the slippage cap. A skipped swap is shown as skipped, and the round still scores.',
]

export function Rules() {
  return (
    <Split
      id="rules"
      eyebrow="Six rules"
      title={
        <>
          Checked in your browser. <span className="text-paper">Not on our server.</span>
        </>
      }
      description="Verify has no clock of its own. A round shows as waiting until the grace period has passed on your clock."
    >
      <ol>
        {RULES.map((rule, i) => (
          <li key={rule} className="grid grid-cols-[3rem_1fr] gap-4 border-t border-line py-6 last:border-b md:grid-cols-[4rem_1fr]">
            <span className="font-mono text-[15px] text-muted">{String(i + 1).padStart(2, '0')}</span>
            <p className="text-[15px] leading-6 text-paper">{rule}</p>
          </li>
        ))}
      </ol>
    </Split>
  )
}

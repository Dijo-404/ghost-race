import { EYEBROW, H2, MUTED, MONO, SECTION } from './style'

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
    <section id="rules" aria-labelledby="rules-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>Six rules</p>
          <h2 id="rules-title" className={`mt-4 ${H2}`}>
            Checked in your browser. <span className="text-[#f7f8f8]">Not on our server.</span>
          </h2>
          <p className={`mt-6 text-[15px] leading-6 ${MUTED}`}>
            Verify has no clock of its own. A round shows as waiting until the grace period has passed on your clock.
          </p>
        </div>
        <ol className="lg:col-span-8">
          {RULES.map((rule, i) => (
            <li key={rule} className="grid grid-cols-[3rem_1fr] gap-4 border-t border-[#23252a] py-6 last:border-b md:grid-cols-[4rem_1fr]">
              <span className={`text-[15px] ${MONO}`}>{String(i + 1).padStart(2, '0')}</span>
              <p className="text-[15px] leading-6 text-[#f7f8f8]">{rule}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

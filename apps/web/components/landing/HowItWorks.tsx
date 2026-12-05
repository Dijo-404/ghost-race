import { EYEBROW, H2, MUTED, SECTION } from './style'

const STEPS = [
  {
    num: '01',
    title: 'Seal',
    text: 'Before the round opens, the ghost posts a hash of its move and a secret salt to a Hedera topic. The consensus timestamp shows the move was fixed in advance.',
  },
  {
    num: '02',
    title: 'Race',
    text: 'You pick UP or DOWN in the entry window and pay 0.5 HBAR through x402. Your pick and the ghost are both scored on two Uniswap quotes, never on swap profit.',
  },
  {
    num: '03',
    title: 'Verify',
    text: 'Your browser re-checks six rules against the Mirror Node. Nothing rests on our server saying so.',
  },
]

export function HowItWorks() {
  return (
    <section id="how" aria-labelledby="how-title" className={SECTION}>
      <p className={EYEBROW}>How it works</p>
      <h2 id="how-title" className={`mt-4 max-w-3xl ${H2}`}>
        A round has three steps. <span className="text-[#f7f8f8]">Each one leaves a public record.</span>
      </h2>
      <ol className="mt-12 grid gap-px overflow-hidden rounded-xl border border-white/8 bg-[#23252a] md:grid-cols-3">
        {STEPS.map((step) => (
          <li key={step.num} className="bg-[#0f1011] p-6 md:p-8">
            <span aria-hidden="true" className="font-mono text-[48px] leading-none text-[#8a8f98] md:text-[64px]">
              {step.num}
            </span>
            <h3 className="mt-8 text-[20px] font-semibold text-[#f7f8f8]">
              <span className="sr-only">Step {step.num}: </span>
              {step.title}
            </h3>
            <p className={`mt-3 text-[15px] leading-6 ${MUTED}`}>{step.text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

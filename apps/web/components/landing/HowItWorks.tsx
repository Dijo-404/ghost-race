import { Card } from '../ui/Card'
import { Split } from './Split'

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
    <Split
      id="how"
      eyebrow="How it works"
      title={
        <>
          A round has three steps. <span className="text-paper">Each one leaves a public record.</span>
        </>
      }
    >
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map((step) => (
          <li key={step.num}>
            <Card className="h-full">
              <span aria-hidden="true" className="font-mono text-display-md text-muted">
                {step.num}
              </span>
              <h3 className="mt-8 text-headline text-paper">
                <span className="sr-only">Step {step.num}: </span>
                {step.title}
              </h3>
              <p className="mt-3 text-[15px] leading-6 text-muted">{step.text}</p>
            </Card>
          </li>
        ))}
      </ol>
    </Split>
  )
}

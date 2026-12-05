import { OnboardFlow } from '@/components/onboard/OnboardFlow'

export default function OnboardingPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Get started</h1>
      <OnboardFlow />
    </div>
  )
}

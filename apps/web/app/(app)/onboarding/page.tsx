import { OnboardFlow } from '@/components/onboard/OnboardFlow'
import { PageHeader } from '@/components/ui/PageHeader'

export const metadata = { title: 'Setup' }

export default function OnboardingPage() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Setup" description="Three steps to your first pick. You can skip any time." />
      <OnboardFlow />
    </div>
  )
}

import { notFound } from 'next/navigation'
import { PriceChartDemo } from '@/components/chart/PriceChartDemo'

export default function ChartDevPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <PriceChartDemo />
}

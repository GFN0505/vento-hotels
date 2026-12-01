// Checks the report in the URL before the viewer opens it: an unknown name is a not-found page.

import { Link } from '@tanstack/react-router'
import { REPORT_KEYS, type ReportKey } from '@vento/shared'
import { FileQuestion } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { type OnReportSearch, ReportPage, type ReportSearch } from './report-page'

const isReport = (value: string): value is ReportKey =>
  (REPORT_KEYS as readonly string[]).includes(value)

export function ReportRoute({
  report,
  search,
  onSearch,
}: {
  report: string
  search: ReportSearch
  onSearch: OnReportSearch
}) {
  if (!isReport(report)) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="We couldn't find that report" scope="none" />
        <EmptyState
          icon={FileQuestion}
          action={
            <Link
              to="/reports"
              className="inline-flex h-11 items-center rounded-sm border border-border-strong bg-surface px-4 font-medium text-text hover:bg-surface-2 lg:h-9"
            >
              See every report
            </Link>
          }
        >
          It may have been renamed. Every report is on the Reports page.
        </EmptyState>
      </div>
    )
  }
  return <ReportPage report={report} search={search} onSearch={onSearch} />
}

// Settings › Data import (design #23, spec: docs/specs/stage-1-data-import.md): bring rooms,
// guests, companies, future reservations and opening balances from the old system or spreadsheets
// at the selected hotel. All hotels asks for a hotel first (hotel switch rule).
import { useQueryClient } from '@tanstack/react-query'
import { DATA_IMPORT_KIND_INFO, DATA_IMPORT_KINDS, type DataImportJob } from '@vento/shared'
import { Building2 } from 'lucide-react'
import { useState } from 'react'
import { RowsSkeleton } from '@/components/settings/load-states'
import { SettingsOffline } from '@/components/settings/offline-note'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { useMe } from '@/lib/me'
import { IMPORTS_OFFLINE } from './format'
import { RecentImports } from './recent'
import { Review } from './review'
import { StartImport } from './start'

export function DataImportPage() {
  useScopedTitle('Data import')
  const me = useMe()
  const { current, allHotels, scope, ready } = useProperty()
  if (me.isPending || (!scope && !ready)) return <RowsSkeleton rows={4} label="Loading imports" />
  const kinds = DATA_IMPORT_KINDS.filter(
    (kind) =>
      me.has(DATA_IMPORT_KIND_INFO[kind].feature) &&
      me.can('data.import') &&
      me.can(DATA_IMPORT_KIND_INFO[kind].permission) &&
      (DATA_IMPORT_KIND_INFO[kind].alsoNeeds === undefined ||
        me.can(DATA_IMPORT_KIND_INFO[kind].alsoNeeds)),
  )
  if (kinds.length === 0) {
    return (
      <NoAccess
        what="data import"
        ask="The owner, GMs and finance bring data in from the old system. Ask your GM if you need to."
      />
    )
  }
  if (allHotels) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          scope="pick"
          title="Data import"
          description="Bring records from your old system or spreadsheets."
        />
        <PickHotel title="Imports go into one hotel at a time. Pick a hotel." />
      </div>
    )
  }
  if (!current) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Data import" />
        <EmptyState icon={Building2} tone="brand">
          You're not on a hotel yet. An owner can give you access from Settings.
        </EmptyState>
      </div>
    )
  }
  return (
    <HotelImport key={current.id} propertyId={current.id} hotelName={current.name} kinds={kinds} />
  )
}

function HotelImport({
  propertyId,
  hotelName,
  kinds,
}: {
  propertyId: string
  hotelName: string
  kinds: (typeof DATA_IMPORT_KINDS)[number][]
}) {
  const [job, setJob] = useState<DataImportJob>()
  const client = useQueryClient()
  // Applied or undone: Recent imports (and the pages the rows went to) read afresh.
  const changed = (next: DataImportJob) => {
    setJob(next)
    if (next.status !== 'previewed') void client.invalidateQueries()
  }
  return (
    <div className="flex flex-col gap-5">
      <SettingsOffline note={IMPORTS_OFFLINE} />
      <PageHeader
        title={
          job ? `Import ${DATA_IMPORT_KIND_INFO[job.kind].label.toLowerCase()}` : 'Data import'
        }
        description={
          job ? (
            <span className="num">
              {job.fileName} · {job.counts.rows.toLocaleString('en-NG')}{' '}
              {job.counts.rows === 1 ? 'row' : 'rows'}
            </span>
          ) : (
            `${hotelName} · bring records from your old system or spreadsheets`
          )
        }
      />
      {job ? (
        <Review
          job={job}
          hotelName={hotelName}
          onChange={changed}
          onDone={() => setJob(undefined)}
        />
      ) : (
        <>
          <StartImport propertyId={propertyId} kinds={kinds} onUploaded={setJob} />
          <RecentImports propertyId={propertyId} onOpen={setJob} />
        </>
      )}
    </div>
  )
}

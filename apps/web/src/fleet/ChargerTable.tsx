import {
  type SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { useMemo, useState } from 'react'

import { card } from '../ui/styles.js'
import { fleetColumns } from './columns.js'
import type { FleetRow } from './rows.js'

export interface ChargerTableProps {
  readonly rows: readonly FleetRow[]
  /** Fixed by the caller so every row's "last seen" is the same instant. */
  readonly now: Date
}

const SORT_MARK = { asc: ' ▲', desc: ' ▼' } as const

/**
 * The fleet, as a table that can be sorted.
 *
 * Identity ascending by default, matching the order the server returns, so the
 * first paint does not reorder itself. Sorting is client-side: the whole fleet
 * is already in the browser, and a round trip to re-order a hundred rows we
 * hold would be slower and could disagree with what is on screen.
 */
export const ChargerTable = ({ rows, now }: ChargerTableProps) => {
  const [sorting, setSorting] = useState<SortingState>([{ id: 'identity', desc: false }])
  const columns = useMemo(() => fleetColumns(now), [now])

  const table = useReactTable({
    data: rows as FleetRow[],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: row => String(row.charger.id),
  })

  return (
    <div className={`overflow-hidden ${card}`}>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-neutral-200 bg-neutral-50">
          {table.getHeaderGroups().map(group => (
            <tr key={group.id}>
              {group.headers.map(header => (
                <th key={header.id} scope="col" className="px-4 py-2 font-medium text-neutral-600">
                  {header.column.getCanSort() ? (
                    <button
                      type="button"
                      className="hover:text-neutral-900"
                      onClick={header.column.getToggleSortingHandler()}
                      aria-label={`Sort by ${String(header.column.columnDef.header)}`}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {SORT_MARK[header.column.getIsSorted() as 'asc' | 'desc'] ?? ''}
                    </button>
                  ) : (
                    flexRender(header.column.columnDef.header, header.getContext())
                  )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map(row => (
            <tr key={row.id} className="border-b border-neutral-100 last:border-0">
              {row.getVisibleCells().map(cell => (
                <td key={cell.id} className="px-4 py-2">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

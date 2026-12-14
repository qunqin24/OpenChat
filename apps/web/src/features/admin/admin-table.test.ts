import {
  functionalUpdate,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type RowSelectionState,
  type VisibilityState,
} from '@tanstack/react-table'
import { expect, it } from 'vitest'

import { createAdminTable } from './admin-table'

const rows = [{ id: 2, name: 'two' }, { id: 1, name: 'one' }]
const columns: ColumnDef<(typeof rows)[number]>[] = [{ accessorKey: 'id' }, { accessorKey: 'name' }]

it('keeps row ids and selections across new results without mutating the previous render', () => {
  let rowSelection: RowSelectionState = {}
  const render = (data: typeof rows) =>
    createAdminTable({
      data,
      columns,
      state: { rowSelection },
      onRowSelectionChange: (update) => {
        rowSelection = functionalUpdate(update, rowSelection)
      },
    })
  const first = render(rows)
  first.getRow('2').toggleSelected()
  const next = render([...rows].reverse())
  expect(first.getSelectedRowModel().rows).toHaveLength(0)
  expect(next.getFilteredSelectedRowModel().rows.map((row) => row.id)).toEqual(['2'])
  next.resetRowSelection()
  expect(render(rows).getSelectedRowModel().rows).toHaveLength(0)
})

it('renders only the supplied page, with controlled pagination, filters and visibility', () => {
  let pagination: PaginationState = { pageIndex: 1, pageSize: 2 }
  let columnVisibility: VisibilityState = {}
  let columnFilters: ColumnFiltersState = []
  const render = () =>
    createAdminTable({
      data: rows,
      columns,
      pageCount: 4,
      state: { pagination, columnVisibility, columnFilters },
      onColumnFiltersChange: (update) => {
        columnFilters = functionalUpdate(update, columnFilters)
      },
      onPaginationChange: (update) => {
        pagination = functionalUpdate(update, pagination)
      },
      onColumnVisibilityChange: (update) => {
        columnVisibility = functionalUpdate(update, columnVisibility)
      },
    })
  const first = render()
  first.nextPage()
  first.getColumn('name')?.setFilterValue('server filter')
  first.getColumn('name')?.toggleVisibility(false)
  const next = render()
  expect(next.getState().pagination.pageIndex).toBe(2)
  expect(next.getColumn('name')?.getFilterValue()).toBe('server filter')
  expect(next.getRowModel().rows).toHaveLength(2)
  expect(next.getVisibleLeafColumns().map((col) => col.id)).toEqual(['id'])
  expect(first.getVisibleLeafColumns()).toHaveLength(2)
})

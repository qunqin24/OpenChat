import { createTable, getCoreRowModel, type TableOptions } from '@tanstack/react-table'

type AdminTableOptions<T> = Pick<
  TableOptions<T>,
  | 'data'
  | 'columns'
  | 'state'
  | 'onRowSelectionChange'
  | 'onColumnVisibilityChange'
  | 'onColumnFiltersChange'
  | 'onPaginationChange'
  | 'pageCount'
>

/**
 * A snapshot for one server result and its controlled UI state. TanStack's
 * React adapter mutates the same table across renders, which can leave a
 * memoized toolbar with stale selection state. Only initialize a new
 * instance here. The owner memoizes it on the data, columns and state.
 */
export function createAdminTable<T extends { id: string | number }>(options: AdminTableOptions<T>) {
  const table = createTable<T>({
    ...options,
    getRowId: (row) => String(row.id),
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualFiltering: true,
    renderFallbackValue: null,
    onStateChange: () => {},
    state: {},
  })
  // Supply defaults for the features this particular screen doesn't control.
  table.setOptions((initial) => ({ ...initial, state: { ...table.initialState, ...options.state } }))
  return table
}

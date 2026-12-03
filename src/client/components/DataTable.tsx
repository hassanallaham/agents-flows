import React from 'react';
import { Search } from 'lucide-react';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
}

interface DataTableProps<T> {
  rows: T[];
  columns: ColumnDef<T>[];
  loading?: boolean;
  error?: string | null;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: React.ReactNode;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: React.ReactNode;
  getRowKey: (row: T) => string | number;
  onRowClick?: (row: T) => void;
}

export function DataTable<T>({
  rows,
  columns,
  loading,
  error,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search...',
  filters,
  emptyTitle,
  emptyDescription,
  emptyAction,
  getRowKey,
  onRowClick,
}: DataTableProps<T>) {
  return (
    <div className="space-y-4">
      {(onSearchChange || filters) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {onSearchChange ? (
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchValue ?? ''}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-9 pr-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--text-primary)]"
              />
            </div>
          ) : (
            <div />
          )}
          {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
        </div>
      )}

      {error && (
        <div className="p-4 rounded-md border border-red-700/60 bg-red-950/20 text-red-400 text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-12 px-4 flex items-center justify-between animate-pulse">
              <div className="h-3.5 w-44 rounded bg-[var(--bg-subtle)]" />
              <div className="h-3.5 w-24 rounded bg-[var(--bg-subtle)]" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] p-10 text-center space-y-3">
          <div className="text-lg font-semibold text-[var(--text-primary)]">{emptyTitle}</div>
          <p className="text-sm text-[var(--text-muted)] max-w-md mx-auto">{emptyDescription}</p>
          {emptyAction && <div className="pt-2">{emptyAction}</div>}
        </div>
      ) : (
        <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-muted)] bg-[var(--bg-subtle)]/60">
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-4 py-2.5 font-semibold whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {col.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] text-sm">
              {rows.map((row) => (
                <tr
                  key={getRowKey(row)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`transition-colors ${
                    onRowClick ? 'cursor-pointer hover:bg-[var(--bg-subtle)]/60' : 'hover:bg-[var(--bg-subtle)]/30'
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 align-middle ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

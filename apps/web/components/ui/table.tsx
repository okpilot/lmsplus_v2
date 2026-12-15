'use client'

import type * as React from 'react'

import { cn } from '@/lib/utils'

type TableProps = React.ComponentProps<'table'> & {
  /** False for a read-only table: rows do not highlight on hover. */
  interactive?: boolean
}

function Table({ className, interactive = true, ...props }: Readonly<TableProps>) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto rounded-card border border-border bg-card"
    >
      <table
        data-slot="table"
        data-static={interactive ? undefined : ''}
        className={cn('w-full caption-bottom text-body', className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: Readonly<React.ComponentProps<'thead'>>) {
  return (
    <thead
      data-slot="table-header"
      className={cn('bg-muted [&_tr]:border-b [&_tr]:hover:bg-transparent', className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: Readonly<React.ComponentProps<'tbody'>>) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: Readonly<React.ComponentProps<'tfoot'>>) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn('border-t bg-muted font-medium [&>tr]:last:border-b-0', className)}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: Readonly<React.ComponentProps<'tr'>>) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        'border-b transition-colors hover:bg-muted in-data-static:hover:bg-transparent data-[state=selected]:bg-muted',
        className,
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: Readonly<React.ComponentProps<'th'>>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'px-cell-x py-cell-y text-left align-middle text-caption-strong whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: Readonly<React.ComponentProps<'td'>>) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        'px-cell-x py-cell-y align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0',
        className,
      )}
      {...props}
    />
  )
}

function TableCaption({ className, ...props }: Readonly<React.ComponentProps<'caption'>>) {
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-4 text-caption text-muted-foreground', className)}
      {...props}
    />
  )
}

export { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow }

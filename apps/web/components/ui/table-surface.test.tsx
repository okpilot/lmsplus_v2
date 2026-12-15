import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Table, TableCell, TableHead, TableHeader, TableRow } from './table'

describe('Table surface', () => {
  it('container is a bordered card surface that scrolls horizontally', () => {
    const { container } = render(
      <Table>
        <TableHeader>
          <TableRow />
        </TableHeader>
      </Table>,
    )
    const box = container.querySelector('[data-slot="table-container"]') as HTMLElement
    for (const c of ['rounded-card', 'border', 'border-border', 'bg-card', 'overflow-x-auto']) {
      expect(box.className.split(/\s+/)).toContain(c)
    }
    expect(container.querySelector('[data-slot="table-scroller"]')).toBeNull()
  })

  it('is interactive by default: the table carries no static marker', () => {
    const { container } = render(<Table />)
    expect(container.querySelector('table')).not.toHaveAttribute('data-static')
  })

  it('marks a non-interactive table static', () => {
    const { container } = render(<Table interactive={false} />)
    expect(container.querySelector('table')).toHaveAttribute('data-static')
  })

  it('row hover is switched off inside a static table', () => {
    const { container } = render(
      <table>
        <tbody>
          <TableRow />
        </tbody>
      </table>,
    )
    expect((container.querySelector('tr') as HTMLElement).className).toContain(
      'in-data-static:hover:bg-transparent',
    )
  })

  it('header has bg-muted and neutralises row hover', () => {
    const { container } = render(
      <table>
        <TableHeader />
      </table>,
    )
    const head = container.querySelector('[data-slot="table-header"]') as HTMLElement
    expect(head.className.split(/\s+/)).toContain('bg-muted')
    expect(head.className).toContain('[&_tr]:hover:bg-transparent')
  })

  it('head and cell take the cell padding tokens', () => {
    const { container } = render(
      <table>
        <tbody>
          <tr>
            <TableHead>h</TableHead>
            <TableCell>c</TableCell>
          </tr>
        </tbody>
      </table>,
    )
    for (const sel of ['th', 'td']) {
      const cls = (container.querySelector(sel) as HTMLElement).className.split(/\s+/)
      expect(cls).toContain('px-cell-x')
      expect(cls).toContain('py-cell-y')
    }
  })
})

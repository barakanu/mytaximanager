import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** One column of figures. */
export interface FigureColumn<T> {
  readonly key: string;
  readonly header: ReactNode;
  readonly cell: (row: T) => ReactNode;
  /** Left out on a phone, where a row has room for three or four figures. */
  readonly wide?: boolean;
  /** Words, aligned at the start; figures are aligned at the end. */
  readonly text?: boolean;
}

/**
 * Several things compared figure by figure: one row each, one column per
 * figure, a hairline between rows so a row is read across, and the totals
 * under a stronger line.
 *
 * A table at every width. On a phone the stacked card the old data table
 * drew for each row — its name, then every figure under its own label — made
 * six motorcycles a screen and a half that could not be read against each
 * other: the rate of the third was a scroll away from the rate of the first.
 * Here a phone keeps the figures that rank the rows and leaves out the ones
 * marked `wide`, which a desk shows. The first cell is the row's name, its
 * header for a reader's software.
 *
 * A row's note — where a motorcycle stands on paying back its launch — is a
 * line of its own under the row, across the table's width. Under the name, in
 * the narrow column a phone leaves it, "Remboursée dans ~23 semaines" broke on
 * three lines and pushed the row's figures down to the middle of them.
 */
export function FigureTable<T>({
  caption,
  rowHeader,
  rowHeaderLabel,
  columns,
  rows,
  rowKey,
  rowTestId,
  rowNote,
  total,
  testId,
  className,
}: {
  caption: ReactNode;
  /** What names a row: a motorcycle's plate, a driver's name. */
  rowHeader: (row: T) => ReactNode;
  /** The head of the names' column, for a reader's software. */
  rowHeaderLabel: ReactNode;
  columns: readonly FigureColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  /** A row's own test id; `data-row` otherwise. */
  rowTestId?: (row: T) => string;
  /** A few words on the row, drawn under it across every column. */
  rowNote?: (row: T) => ReactNode;
  /** The line the rows add up to, by column key. */
  total?: { readonly label: ReactNode; readonly cells: Readonly<Record<string, ReactNode>> };
  testId?: string;
  className?: string;
}) {
  const cellClass = (column: FigureColumn<T>) =>
    cn(
      "px-2 py-3 first:pl-0 last:pr-0",
      column.text ? "text-left" : "text-right whitespace-nowrap tabular-nums",
      column.wide && "hidden md:table-cell",
    );
  return (
    <table
      className={cn("w-full border-collapse text-left text-sm", className)}
      data-testid={testId}
    >
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-ink-faint text-xs">
          <th scope="col" className="pr-2 pb-2 font-normal">
            <span className="sr-only">{rowHeaderLabel}</span>
          </th>
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className={cn(cellClass(column), "pt-0 pb-2 font-normal")}
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const note = rowNote?.(row);
          const headerId = `${testId ?? "figures"}-${rowKey(row)}`;
          return (
            <Fragment key={rowKey(row)}>
              <tr
                className="border-line border-t align-middle"
                data-testid={rowTestId ? rowTestId(row) : "data-row"}
              >
                <th
                  scope="row"
                  id={headerId}
                  className={cn("py-3 pr-2 font-normal", note && "pb-0")}
                >
                  {rowHeader(row)}
                </th>
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(cellClass(column), "text-ink", note && "pb-0")}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
              {note ? (
                <tr data-row-note>
                  <td headers={headerId} colSpan={columns.length + 1} className="pt-1 pb-3">
                    {note}
                  </td>
                </tr>
              ) : null}
            </Fragment>
          );
        })}
      </tbody>
      {total ? (
        <tfoot>
          <tr className="border-line-strong border-t align-middle">
            <th scope="row" className="text-ink py-3 pr-2 font-semibold">
              {total.label}
            </th>
            {columns.map((column) => (
              <td key={column.key} className={cn(cellClass(column), "text-ink font-semibold")}>
                {total.cells[column.key] ?? null}
              </td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from "../table/dataTable.js";
import { FILTERS, asTable, captionFrom, chooseRows, readRows } from "../../../shared/tableRows.mjs";

const SAMPLE_ROWS = 5;
const count = (number, one, many = `${one}s`) =>
  `${number.toLocaleString("en-US")} ${number === 1 ? one : many}`;
const shown = (cell) => {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "boolean") return cell ? "Yes" : "No";
  return String(cell);
};

// What the table editor shows in place of its grid once a file has been picked: what the file
// holds, and the choices that turn it into a table. Which columns (a table holds twelve), which
// rows (conditions that must all hold), and how many of those, from the start or the end. The
// first few rows that would come in are shown as the choices change. Escape, or Back, returns
// to the grid as it was.
export default function TableImport({ file, onImport, onCancel }) {
  // the grid's field that had the keyboard is gone: the choices take it, so Escape and Tab
  // start from here
  const panelRef = useRef(null);
  useEffect(() => panelRef.current?.focus(), []);
  const [headed, setHeaded] = useState(true);
  const read = useMemo(() => {
    try {
      return readRows(file.text, { name: file.name, headed });
    } catch (error) {
      return { error: error.message };
    }
  }, [file, headed]);
  // the columns to bring in: every one, or the first twelve of a wider file
  const [dropped, setDropped] = useState(null);
  const [filters, setFilters] = useState([]);
  const [take, setTake] = useState("");
  const [from, setFrom] = useState("first");

  const columns = read.columns ?? [];
  const kept = columns
    .map((_, index) => index)
    .filter((index) => (dropped ? !dropped.has(index) : index < MAX_TABLE_COLUMNS));
  const full = kept.length >= MAX_TABLE_COLUMNS;
  const toggleColumn = (index) => {
    const next = new Set(dropped ?? columns.map((_, at) => at).filter((at) => !kept.includes(at)));
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setDropped(next);
  };

  const chosen = read.error ? null : chooseRows(read, { filters, keep: kept, count: take, from });
  const most = chosen ? Math.min(MAX_TABLE_ROWS, chosen.matched) : 0;
  let table = null;
  let problem = read.error ?? null;
  if (chosen) {
    try {
      table = asTable(chosen, { title: captionFrom(file.name) });
    } catch (error) {
      problem = error.message;
    }
  }

  const setFilter = (at, change) =>
    setFilters(filters.map((filter, index) => (index === at ? { ...filter, ...change } : filter)));

  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    // back to the grid, not out of the editor
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };

  return (
    <div className="table-import" ref={panelRef} tabIndex={-1} onKeyDown={onKeyDown}>
      <p className="table-import-file">
        <strong>{file.name}</strong>
        {!read.error && (
          <span>
            {" "}
            · {count(read.rows.length, "row")} · {count(columns.length, "column")}
          </span>
        )}
      </p>
      {(read.error || read.headed !== null) && (
        <label className="table-import-choice">
          <input
            type="checkbox"
            checked={headed}
            onChange={(event) => setHeaded(event.target.checked)}
          />
          The first row names the columns
        </label>
      )}
      {!read.error && (
        <>
          <fieldset>
            <legend>
              Columns to bring in
              {columns.length > MAX_TABLE_COLUMNS &&
                ` (a table holds ${MAX_TABLE_COLUMNS}; ${kept.length} chosen)`}
            </legend>
            <div className="table-import-columns">
              {columns.map((name, index) => (
                <label key={index} className="table-import-choice">
                  <input
                    type="checkbox"
                    checked={kept.includes(index)}
                    disabled={full && !kept.includes(index)}
                    onChange={() => toggleColumn(index)}
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Only the rows where</legend>
            {filters.map((filter, at) => (
              <div key={at} className="table-import-filter">
                <select
                  aria-label={`Condition ${at + 1} column`}
                  value={filter.column}
                  onChange={(event) => setFilter(at, { column: Number(event.target.value) })}
                >
                  {columns.map((name, index) => (
                    <option key={index} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Condition ${at + 1} test`}
                  value={filter.how}
                  onChange={(event) => setFilter(at, { how: event.target.value })}
                >
                  {Object.entries(FILTERS).map(([key, { label }]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                {!FILTERS[filter.how].alone && (
                  <input
                    aria-label={`Condition ${at + 1} value`}
                    placeholder="a value"
                    value={filter.value}
                    onChange={(event) => setFilter(at, { value: event.target.value })}
                  />
                )}
                <button
                  type="button"
                  aria-label={`Remove condition ${at + 1}`}
                  onClick={() => setFilters(filters.filter((_, index) => index !== at))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setFilters([...filters, { column: 0, how: "contains", value: "" }])}
            >
              {filters.length ? "Add another condition" : "Add a condition"}
            </button>
          </fieldset>
          <div className="table-import-take">
            Take the
            <select
              aria-label="Which end"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            >
              <option value="first">first</option>
              <option value="last">last</option>
            </select>
            <input
              type="number"
              aria-label="How many rows"
              min={1}
              max={Math.max(most, 1)}
              placeholder={String(most)}
              value={take}
              onChange={(event) => setTake(event.target.value)}
            />
            of {count(chosen.matched, "row")}
            {filters.length > 0 && " that match"}
            {chosen.matched > MAX_TABLE_ROWS && ` (a table holds ${MAX_TABLE_ROWS})`}
          </div>
        </>
      )}
      {problem ? (
        <p role="alert" className="table-dialog-problem">
          {problem}
        </p>
      ) : (
        <div className="table-import-sample">
          <table>
            <thead>
              <tr>
                {chosen.columns.map((name, index) => (
                  <th key={index}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chosen.rows.slice(0, SAMPLE_ROWS).map((row, at) => (
                <tr key={at}>
                  {row.map((cell, index) => (
                    <td key={index}>{shown(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {chosen.rows.length > SAMPLE_ROWS && (
            <p className="formula-dialog-hint">
              and {count(chosen.rows.length - SAMPLE_ROWS, "more row")}
            </p>
          )}
        </div>
      )}
      <div className="table-import-buttons">
        <span className="formula-dialog-hint">
          This replaces the table's columns and rows. ⌘Z brings them back.
        </span>
        <button type="button" onClick={onCancel}>
          Back
        </button>
        <button type="button" className="primary" disabled={!table} onClick={() => onImport(table)}>
          {table ? `Bring in ${count(table.rows.length, "row")}` : "Bring in"}
        </button>
      </div>
    </div>
  );
}

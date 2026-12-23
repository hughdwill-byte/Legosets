/** Small CSV reader (quotes, commas and line breaks inside quotes) that yields one object per row. */
export function* parseCsv(text: string): Generator<Record<string, string>> {
  let header: string[] | null = null, row: string[] = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted && ch !== undefined) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === undefined) {
      row.push(cell.replace(/\r$/, '')); cell = '';
      if (row.length > 1 || row[0]) {
        if (!header) header = row;
        else { const h = header, r = row; yield Object.fromEntries(h.map((k, j) => [k, r[j] ?? ''])); }
      }
      row = [];
    } else cell += ch;
  }
}

/** A parts list exported from Rebrickable. Spares are left out. */
export function readPartsCsv(text: string): [string, number, number][] {
  const out: [string, number, number][] = [];
  for (const raw of parseCsv(text)) {
    const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase().replace(/[\s_]/g, ''), v.trim()]));
    const part = r.part ?? r.partnum, color = Number(r.color ?? r.colorid), qty = Number(r.quantity ?? r.qty);
    if (part && Number.isInteger(color) && Number.isInteger(qty) && qty > 0 && qty < 100_000 && !/^(true|t|1|yes)$/i.test(r.isspare ?? '')) out.push([part, color, qty]);
  }
  if (!out.length) throw new Error('That file has no Part, Color and Quantity columns, or no rows.');
  return out;
}
export const writePartsCsv = (rows: [string, number, number][]) => 'Part,Color,Quantity\n' + rows.map(r => r.join(',')).join('\n') + '\n';

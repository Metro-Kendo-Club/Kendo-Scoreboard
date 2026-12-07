/** The paper score sheet's look, shared by the blank sheets and the division report. */
export const SHEET_CSS = `
  .write { display: inline-block; min-width: 30mm; border-bottom: .3mm solid #555; height: 1.1em; vertical-align: bottom; }
  .sheet { break-inside: avoid; border: .4mm solid #111; border-radius: 1.5mm; padding: 2mm 3mm 2.5mm; margin-bottom: 5mm; }
  .sheet.new-page { break-before: page; }
  .sheet-head { display: flex; align-items: baseline; gap: 4mm; margin-bottom: 1.5mm; }
  .sheet-head .no { font-size: 16pt; font-weight: 800; }
  .sheet-head .stage { flex: 1; font-size: 11pt; font-weight: 600; }
  .sheet-head .court { font-size: 12pt; }
  .sheet-head .court b { font-size: 16pt; }
  .live { font-size: 8pt; font-weight: 700; border: .3mm solid #111; border-radius: 1mm; padding: 0 1.5mm; margin-left: 2mm; vertical-align: middle; }
  table.grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .c-fouls { width: 14mm; } .c-points { width: 44mm; } .c-mid { width: 30mm; }
  .grid th, .grid td { border: .3mm solid #888; padding: .8mm 1.5mm; }
  .grid .sides th { font-size: 11pt; text-align: left; padding: 1.2mm 2mm; }
  .grid .sides th:nth-child(2) { border: none; }
  .grid .sides .aka { border-left: 3mm solid #c8102e; }
  .grid .sides .shiro { text-align: right; border-right: 3mm solid #bbb; }
  .grid .cols th { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: #555; text-align: center; }
  .grid tbody td { height: 16mm; }
  .grid.single tbody td { height: 22mm; }
  .grid .player { font-size: 11pt; }
  .grid .player.red { text-align: right; }
  .grid .mid { text-align: center; vertical-align: top; background: #f4f4f4; }
  .grid .pos { font-size: 7.5pt; text-transform: uppercase; letter-spacing: .04em; color: #444; }
  .result { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1.5mm 6mm; margin-top: 2mm; font-size: 9.5pt; }
  .result .k { font-size: 7.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: #555; margin-right: 1mm; }
  .check { white-space: nowrap; margin-right: 3mm; }
  .check::before { content: ""; display: inline-block; width: 3.2mm; height: 3.2mm; border: .3mm solid #111; margin-right: 1mm; vertical-align: -.4mm; }
  .num-box { display: inline-block; width: 8mm; height: 5.5mm; border: .3mm solid #111; vertical-align: middle; margin: 0 .8mm; }
`;

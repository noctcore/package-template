/**
 * Compares TRAPS.md with the files beside it.
 *
 * The trap: a check that only looks at the lines it can parse passes over a
 * row with a typo, and the trap behind it quietly loses its test. So the
 * header and the line under it are fixed, no row may stand above them, and every
 * line after them and every file has to match the strict form.
 */
const ROW =
  /^\| T(\d+) \| (.+) \| (.+) \| \[(T\d{2,}-[a-z0-9-]+)\]\(\4\.test\.ts\) \|(?: .+)? \|$/u;

const FILE = /^T(\d{2,})-[a-z0-9-]+\.test\.ts$/u;
const TABLE_HEAD = '| ID | Trap | Stopped by | Test | Also covered by |';
const TABLE_RULE = '|---|---|---|---|---|';

/** The docs page of the trap, or TRAPS.md in a repository without a docs site. */
const LEARN = /^https:\/\/\S+(?:\/learn\/traps\/#t(\d+)|\/tests\/traps\/TRAPS\.md)$/u;

/** What is wrong, one line each. `files` maps each test file's name to its text. */
export function trapTableProblems(table: string, files: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  const listed: string[] = [];

  const lines = table
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  const head = lines.indexOf(TABLE_HEAD);

  if (head === -1) return [`no table with the header ${TABLE_HEAD}`];

  for (const line of lines.slice(0, head)) {
    if (line.includes('|')) problems.push(`row above the table's header: ${line}`);
  }

  const ruled = lines[head + 1] === TABLE_RULE;

  if (!ruled) problems.push(`the line under the header is not ${TABLE_RULE}`);

  // The table ends the file.
  for (const [index, line] of lines.slice(head + (ruled ? 2 : 1)).entries()) {
    const [, id = '', trap = '', stoppedBy = '', name = ''] = ROW.exec(line) ?? [];

    if (id === '') {
      problems.push(`row is not in the table's form: ${line}`);
      continue;
    }

    const file = `${name}.test.ts`;
    const text = files.get(file);

    listed.push(file);

    if (Number(id) !== index + 1) problems.push(`T${id}: expected T${index + 1} here`);

    if (Number(FILE.exec(file)?.[1]) !== Number(id))
      problems.push(`T${id}: ${file} has another number`);

    if (text === undefined) {
      problems.push(`T${id}: no file ${file}`);
      continue;
    }

    const [first = '', second = '', third = ''] = text.split(/\r?\n/u);
    const learn = third.startsWith('// Learn: ') ? LEARN.exec(third.slice(10)) : null;

    if (first !== `// T${id}: ${trap}`)
      problems.push(`${file}: line 1 is not "// T${id}: ${trap}"`);

    if (second !== `// Stopped by: ${stoppedBy}`)
      problems.push(`${file}: line 2 is not "// Stopped by: ${stoppedBy}"`);

    if (!learn || (learn[1] !== undefined && learn[1] !== id))
      problems.push(`${file}: line 3 is not "// Learn: " and the page of T${id}`);
  }

  for (const file of files.keys()) {
    if (!FILE.test(file)) problems.push(`${file}: not named like T01-short-name.test.ts`);

    const rows = listed.filter((name) => name === file).length;

    if (rows !== 1) problems.push(`${file}: ${rows} rows in TRAPS.md, expected 1`);
  }

  return problems;
}

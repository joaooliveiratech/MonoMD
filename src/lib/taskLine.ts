const TASK_LINE_RE = /^(\s*[-*+]\s+\[[ xX]\]\s+)(.+)$/;
const DUE_DATE_RE = /(📅\s*|due:\s*|@due\(\s*)\d{4}-\d{2}-\d{2}/;
const DOING_TAG_RE = /(^|\s)#(?:doing|fazendo)(?=\s|$)/gi;

export function isTaskInProgress(text: string): boolean {
  return new RegExp(DOING_TAG_RE.source, "i").test(text);
}

export function withDueDate(text: string, ymd: string): string {
  return DUE_DATE_RE.test(text)
    ? text.replace(DUE_DATE_RE, (_match, marker: string) => `${marker}${ymd}`)
    : `${text.trimEnd()} 📅 ${ymd}`;
}

export function withProgressTag(text: string, inProgress: boolean, tag: string): string {
  const clean = text.replace(DOING_TAG_RE, "").trimEnd();
  return inProgress ? `${clean} #${tag}` : clean;
}

export function editTaskLine(
  content: string,
  lineNumber: number,
  expectedText: string,
  edit: (text: string) => string
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const match = TASK_LINE_RE.exec(lines[lineNumber - 1] ?? "");
  if (!match || match[2].trim() !== expectedText.trim()) {
    throw new Error("The task changed since the list was loaded");
  }
  lines[lineNumber - 1] = `${match[1]}${edit(match[2])}`;
  return lines.join(eol);
}

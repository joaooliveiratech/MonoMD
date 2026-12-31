import { describe, expect, it } from "vitest";
import { editTaskLine, isTaskInProgress, withDueDate, withProgressTag } from "./taskLine";

describe("task line edits", () => {
  it("replaces the due date keeping its marker or appends one", () => {
    expect(withDueDate("Pagar 📅 2026-01-01 #casa", "2026-01-05")).toBe(
      "Pagar 📅 2026-01-05 #casa"
    );
    expect(withDueDate("Pagar @due(2026-01-01)", "2026-01-05")).toBe("Pagar @due(2026-01-05)");
    expect(withDueDate("Pagar", "2026-01-05")).toBe("Pagar 📅 2026-01-05");
  });

  it("adds and removes the progress tag without touching other tags", () => {
    const doing = withProgressTag("Escrever #doingit 📅 2026-01-01", true, "fazendo");
    expect(doing).toBe("Escrever #doingit 📅 2026-01-01 #fazendo");
    expect(isTaskInProgress(doing)).toBe(true);
    expect(withProgressTag("Escrever #doing já", false, "doing")).toBe("Escrever já");
    expect(isTaskInProgress("Escrever #doingit")).toBe(false);
  });

  it("edits only the expected line and keeps line endings", () => {
    const content = "# T\r\n- [ ] um\r\n- [ ] dois\r\n";
    expect(editTaskLine(content, 3, "dois", (text) => `${text}!`)).toBe(
      "# T\r\n- [ ] um\r\n- [ ] dois!\r\n"
    );
    expect(() => editTaskLine(content, 2, "dois", (text) => text)).toThrow();
    expect(() => editTaskLine(content, 9, "dois", (text) => text)).toThrow();
  });
});

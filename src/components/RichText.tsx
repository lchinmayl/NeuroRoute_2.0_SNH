"use client";

import React from "react";

interface RichTextProps {
  text: string;
  theme?: "light" | "dark";
}

function renderInline(line: string, isLight: boolean): React.ReactNode[] {
  const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong
          key={i}
          className={`font-semibold ${isLight ? "text-slate-950" : "text-white"}`}
        >
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      return (
        <em key={i} className="italic">
          {tok.slice(1, -1)}
        </em>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={i}
          className={`rounded px-1.5 py-0.5 font-mono text-[11px] border ${
            isLight
              ? "bg-slate-100 text-blue-700 border-slate-200"
              : "bg-slate-800/90 text-cyan-300 border-slate-700/70"
          }`}
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function isTableLine(raw: string): boolean {
  const t = raw.trim();
  if (!t.includes("|")) return false;
  const cells = parseTableCells(t);
  return cells.length >= 2;
}

function isSeparatorLine(raw: string): boolean {
  const t = raw.trim();
  if (!t.includes("-") || !t.includes("|")) return false;
  const stripped = t.replace(/^\|/, "").replace(/\|$/, "");
  const parts = stripped.split("|").map((p) => p.trim());
  return parts.length >= 2 && parts.every((p) => /^:?-{2,}:?$/.test(p));
}

function parseTableCells(raw: string): string[] {
  const t = raw.trim().replace(/^\|/, "").replace(/\|$/, "");
  return t.split("|").map((c) => c.trim());
}

function parseAlignments(sepLine: string): Array<"left" | "center" | "right"> {
  return parseTableCells(sepLine).map((cell) => {
    const c = cell.trim();
    if (c.startsWith(":") && c.endsWith(":")) return "center";
    if (c.endsWith(":")) return "right";
    return "left";
  });
}

export function RichText({ text, theme = "dark" }: RichTextProps) {
  const isLight = theme === "light";
  const lines = text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      i++;
      continue;
    }

    // 1. Fenced code block
    if (line.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className={`my-2 overflow-x-auto rounded-lg border p-2.5 font-mono text-[11px] ${
            isLight
              ? "border-slate-200 bg-slate-100 text-slate-800"
              : "border-slate-700/80 bg-slate-950 text-cyan-200"
          }`}
        >
          {codeLines.join("\n")}
        </pre>
      );
      continue;
    }

    // 2. Markdown table (tolerates accidental blank lines between header, separator, and rows)
    if (isTableLine(line) && !isSeparatorLine(line)) {
      let sepIdx = i + 1;
      while (sepIdx < lines.length && !lines[sepIdx].trim()) {
        sepIdx++;
      }
      if (sepIdx < lines.length && isSeparatorLine(lines[sepIdx])) {
        const headers = parseTableCells(line);
        const aligns = parseAlignments(lines[sepIdx]);
        const rows: string[][] = [];
        let cursor = sepIdx + 1;

        while (cursor < lines.length) {
          let probe = cursor;
          while (probe < lines.length && !lines[probe].trim()) {
            probe++;
          }
          if (probe < lines.length && isTableLine(lines[probe]) && !isSeparatorLine(lines[probe])) {
            rows.push(parseTableCells(lines[probe]));
            cursor = probe + 1;
          } else {
            break;
          }
        }

        blocks.push(
          <div
            key={`tbl-${i}`}
            className={`my-2 overflow-x-auto rounded-xl border ${
              isLight ? "border-slate-200 bg-white" : "border-slate-700/80 bg-slate-900/80"
            }`}
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead
                className={
                  isLight
                    ? "bg-slate-100 text-slate-800 border-b border-slate-200"
                    : "bg-slate-800/90 text-slate-200 border-b border-slate-700"
                }
              >
                <tr>
                  {headers.map((h, colIdx) => (
                    <th
                      key={colIdx}
                      className={`px-3 py-2 font-semibold whitespace-nowrap ${
                        aligns[colIdx] === "right"
                          ? "text-right"
                          : aligns[colIdx] === "center"
                            ? "text-center"
                            : "text-left"
                      }`}
                    >
                      {renderInline(h, isLight)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={isLight ? "divide-y divide-slate-200" : "divide-y divide-slate-800"}>
                {rows.map((row, rowIdx) => (
                  <tr
                    key={rowIdx}
                    className={
                      isLight
                        ? rowIdx % 2 === 1
                          ? "bg-slate-50/70"
                          : "bg-white"
                        : rowIdx % 2 === 1
                          ? "bg-slate-900/40"
                          : "bg-transparent"
                    }
                  >
                    {headers.map((_, colIdx) => (
                      <td
                        key={colIdx}
                        className={`px-3 py-2 align-top ${
                          aligns[colIdx] === "right"
                            ? "text-right"
                            : aligns[colIdx] === "center"
                              ? "text-center"
                              : "text-left"
                        } ${isLight ? "text-slate-700" : "text-slate-300"}`}
                      >
                        {renderInline(row[colIdx] ?? "", isLight)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

        i = cursor;
        continue;
      }
    }

    // 3. Horizontal rule
    if (/^-{3,}$/.test(line)) {
      blocks.push(
        <hr
          key={`hr-${i}`}
          className={isLight ? "my-2 border-slate-200" : "my-2 border-slate-800"}
        />
      );
      i++;
      continue;
    }

    // 4. Headings
    if (line.startsWith("#### ") || line.startsWith("### ")) {
      const content = line.replace(/^#{3,4}\s+/, "");
      blocks.push(
        <h4
          key={`h4-${i}`}
          className={`text-xs font-semibold uppercase tracking-wide pt-1 ${
            isLight ? "text-blue-700" : "text-cyan-300"
          }`}
        >
          {renderInline(content, isLight)}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith("## ") || line.startsWith("# ")) {
      const content = line.replace(/^#{1,2}\s+/, "");
      blocks.push(
        <h3
          key={`h2-${i}`}
          className={`text-sm font-semibold pt-1 ${isLight ? "text-slate-900" : "text-white"}`}
        >
          {renderInline(content, isLight)}
        </h3>
      );
      i++;
      continue;
    }

    // 5. Bullet lists
    if (line.startsWith("- ") || line.startsWith("* ")) {
      blocks.push(
        <div key={`ul-${i}`} className="flex items-start gap-2 pl-1">
          <span
            className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${
              isLight ? "bg-amber-500" : "bg-cyan-400"
            }`}
          />
          <span>{renderInline(line.slice(2), isLight)}</span>
        </div>
      );
      i++;
      continue;
    }

    // 6. Ordered lists
    const ordMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (ordMatch) {
      blocks.push(
        <div key={`ol-${i}`} className="flex items-start gap-2 pl-1">
          <span
            className={`text-xs font-semibold shrink-0 mt-0.5 ${
              isLight ? "text-blue-700" : "text-cyan-300"
            }`}
          >
            {ordMatch[1]}.
          </span>
          <span>{renderInline(ordMatch[2], isLight)}</span>
        </div>
      );
      i++;
      continue;
    }

    // 7. Standard paragraph
    blocks.push(<p key={`p-${i}`}>{renderInline(line, isLight)}</p>);
    i++;
  }

  return <div className="space-y-1.5 text-sm leading-relaxed">{blocks}</div>;
}

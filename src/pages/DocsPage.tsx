import React, { useEffect, useId, useState } from 'react';
import { ArrowLeft, BookOpen } from 'lucide-react';
import mermaid from 'mermaid';
import { Link } from 'react-router-dom';
import readmeContent from '../../README.md?raw';
import { useAppStore } from '@/src/store/useAppStore';

let mermaidInitialized = false;

function MermaidBlock({ chart }: { chart: string }) {
  const rawId = useId();
  const safeId = `mermaid_${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const themeMode = useAppStore((s) => s.themeMode);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!mermaidInitialized) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: themeMode === 'dark' ? 'dark' : 'neutral',
      });
      mermaidInitialized = true;
    } else {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: themeMode === 'dark' ? 'dark' : 'neutral',
      });
    }

    mermaid
      .render(`${safeId}_${themeMode}`, chart)
      .then(({ svg: renderedSvg }) => {
        if (active) {
          setSvg(renderedSvg);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to render diagram');
        }
      });

    return () => {
      active = false;
    };
  }, [chart, safeId, themeMode]);

  if (error) {
    return (
      <pre className="p-4 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono overflow-x-auto">
        {chart}
      </pre>
    );
  }

  return (
    <div
      className="my-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 overflow-x-auto flex justify-center"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      tokens.push(
        <code
          key={match.index}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**')) {
      tokens.push(
        <strong key={match.index} className="font-semibold text-slate-900 dark:text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function MarkdownDocument({ source }: { source: string }) {
  const lines = source.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    if (line.trim() === '---') {
      blocks.push(<hr key={i} className="my-6 border-slate-200 dark:border-slate-800" />);
      i++;
      continue;
    }

    // Fenced code / mermaid block
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      const code = codeLines.join('\n');
      if (lang === 'mermaid') {
        blocks.push(<MermaidBlock key={`m-${i}`} chart={code} />);
      } else {
        blocks.push(
          <pre
            key={`c-${i}`}
            className="my-4 p-4 rounded-xl bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto"
          >
            <code>{code}</code>
          </pre>
        );
      }
      continue;
    }

    // Headings
    if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={i} className="text-2xl sm:text-3xl font-display font-bold tracking-tight mt-2 mb-4">
          {renderInline(line.slice(2))}
        </h1>
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h2
          key={i}
          className="text-xl font-display font-bold tracking-tight mt-8 mb-3 pb-2 border-b border-slate-200 dark:border-slate-800"
        >
          {renderInline(line.slice(3))}
        </h2>
      );
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={i} className="text-base font-display font-semibold mt-5 mb-2">
          {renderInline(line.slice(4))}
        </h3>
      );
      i++;
      continue;
    }

    // Markdown Table
    if (line.trim().startsWith('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const parseCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(line);
      i += 2; // skip header and separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseCells(lines[i]));
        i++;
      }

      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-4 overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl"
        >
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {headers.map((h, idx) => (
                  <th key={idx} className="py-2.5 px-3.5 whitespace-nowrap">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Bullet / Checklist list
    if (line.trim().startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-3 space-y-1.5 list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-3 space-y-1.5 list-decimal pl-5 text-sm text-slate-700 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('#') &&
      !lines[i].startsWith('```') &&
      !lines[i].trim().startsWith('- ') &&
      !lines[i].trim().startsWith('|') &&
      lines[i].trim() !== '---'
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    blocks.push(
      <p key={`p-${i}`} className="my-3 text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
        {renderInline(paraLines.join(' '))}
      </p>
    );
  }

  return <div>{blocks}</div>;
}

export function DocsPage() {
  const currentUser = useAppStore((s) => s.currentUser);

  return (
    <div className={currentUser ? 'space-y-4' : 'min-h-screen bg-slate-50 dark:bg-slate-950 p-4 sm:p-8'}>
      <div className="max-w-4xl mx-auto space-y-4">
        {!currentUser && (
          <div className="flex items-center justify-between">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-sm font-medium brand-text hover:underline"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Sign In
            </Link>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <BookOpen className="w-4 h-4" />
              README.md
            </div>
          </div>
        )}

        <article className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-10">
          <MarkdownDocument source={readmeContent} />
        </article>
      </div>
    </div>
  );
}

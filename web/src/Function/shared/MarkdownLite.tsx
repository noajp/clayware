'use client';

import { createContext, Fragment, useContext, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { parseMarkdown, type Block, type Inline, type ListBlock } from './markdownParse';
import { MermaidDiagram } from './MermaidDiagram';

// Renders agent-written Markdown (reports, deliverables) as React elements.
// The parser never produces HTML, so nothing in the text can inject markup.

/** True while the text is still arriving: each word resolves out of blur as
 *  it lands (the `.word-in` rule). Off for settled text, which renders plain. */
const RevealContext = createContext(false);

/** How the text is set. `ui` sits among other UI at 13px (comments, reports
 *  in a panel). `reading` is for prose read top to bottom — Clay's answers:
 *  15px, a wider line, room between blocks, and headings a step above the
 *  body. Its weight is 450 so Japanese takes Hiragino W4: at the body's 400
 *  it takes W3, whose thin strokes read grey beside Inter on a light page. */
export type MarkdownSize = 'ui' | 'reading';

const SETS = {
  ui: {
    root: 'space-y-2 text-[13px] leading-relaxed',
    h: ['text-[15px]', 'text-[13px]', 'text-[13px]'],
    hGap: 'mt-3',
    list: 'space-y-0.5',
  },
  reading: {
    root: 'space-y-3 text-[15px] leading-[1.7] font-[450]',
    h: ['text-[18px] leading-[1.45]', 'text-[16px] leading-[1.5]', 'text-[15px] leading-[1.5]'],
    hGap: 'mt-5',
    list: 'space-y-1',
  },
} as const;

const SizeContext = createContext<MarkdownSize>('ui');

/** Words and the gaps between them, in order. Languages written without
 *  spaces are split by the platform's word segmenter. */
function wordsOf(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text), (s) => s.segment);
  }
  return text.split(/(\s+)/);
}

/** Text whose words fade in as they are added. A word keeps its place in the
 *  list while the text grows, so only the new ones animate. */
function RevealedText({ text }: { text: string }) {
  const words = useMemo(() => wordsOf(text), [text]);
  return <>{words.map((w, i) => (w.trim() ? <span key={i} className="word-in">{w}</span> : <Fragment key={i}>{w}</Fragment>))}</>;
}

function InlineNodes({ nodes }: { nodes: Inline[] }) {
  const reveal = useContext(RevealContext);
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.t) {
          case 'text': return reveal ? <RevealedText key={i} text={n.v} /> : <Fragment key={i}>{n.v}</Fragment>;
          case 'strong': return <strong key={i} className="font-semibold text-foreground"><InlineNodes nodes={n.c} /></strong>;
          case 'em': return <em key={i}><InlineNodes nodes={n.c} /></em>;
          case 'del': return <s key={i}><InlineNodes nodes={n.c} /></s>;
          case 'code': return <code key={i} className="rounded bg-muted/60 px-1 py-px text-[12px] font-mono">{n.v}</code>;
          case 'link': return <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-default)] underline underline-offset-2"><InlineNodes nodes={n.c} /></a>;
        }
      })}
    </>
  );
}

function ListNode({ b }: { b: ListBlock }) {
  const gap = SETS[useContext(SizeContext)].list;
  const items = b.items.map((it, i) => (
    <li key={i}>
      {b.task && <span aria-hidden className="mr-1.5 font-mono text-muted-foreground">{it.checked ? '☑' : '☐'}</span>}
      <InlineNodes nodes={it.c} />
      {it.sub && <ListNode b={it.sub} />}
    </li>
  ));
  if (b.task) return <ul className={`list-none pl-1 ${gap}`}>{items}</ul>;
  return b.t === 'ol' ? <ol className={`list-decimal pl-5 ${gap}`}>{items}</ol> : <ul className={`list-disc pl-5 ${gap}`}>{items}</ul>;
}

function BlockNode({ b }: { b: Block }) {
  const set = SETS[useContext(SizeContext)];
  switch (b.t) {
    case 'h': {
      const size = set.h[b.level - 1];
      return <div className={`${size} font-semibold text-foreground ${set.hGap} first:mt-0`}><InlineNodes nodes={b.c} /></div>;
    }
    case 'p': return <p className="whitespace-pre-wrap"><InlineNodes nodes={b.c} /></p>;
    case 'ul': case 'ol': return <ListNode b={b} />;
    case 'code': return b.lang === 'mermaid' ? <MermaidDiagram code={b.v} />
      : <pre className="overflow-x-auto rounded-md bg-muted/50 p-2 text-[12px] font-mono leading-relaxed">{b.v}</pre>;
    case 'quote': return <blockquote className="border-l-2 border-border pl-3 text-muted-foreground whitespace-pre-wrap"><InlineNodes nodes={b.c} /></blockquote>;
    // A break in the text, not a frame: a faint rule with room around it.
    case 'hr': return <hr className="my-5 border-0 border-t border-border/50" />;
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr>{b.head.map((c, i) => <th key={i} className="border-b border-border px-2 py-1 text-left font-medium text-muted-foreground"><InlineNodes nodes={c} /></th>)}</tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri}>{r.map((c, ci) => <td key={ci} className="border-b border-border/60 px-2 py-1 align-top"><InlineNodes nodes={c} /></td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function MarkdownLite({ text, className, reveal = false, size = 'ui' }: {
  text: string;
  className?: string;
  /** The text is still arriving: new words resolve out of blur. */
  reveal?: boolean;
  size?: MarkdownSize;
}) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <SizeContext.Provider value={size}>
      <RevealContext.Provider value={reveal}>
        <div className={cn(SETS[size].root, 'text-foreground', className)}>
          {blocks.map((b, i) => <BlockNode key={i} b={b} />)}
        </div>
      </RevealContext.Provider>
    </SizeContext.Provider>
  );
}

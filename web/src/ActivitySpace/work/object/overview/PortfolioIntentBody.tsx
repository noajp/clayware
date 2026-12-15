'use client';

import { useMemo } from 'react';
import { ChevronRight } from '@/ui/icons';
import type { PortfolioWithObjects } from '@/types/database';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { extractPortfolioIntent } from './portfolioIntent';
import { useI18n } from '@/Function/i18n/I18nProvider';

/**
 * "Portfolio intent" — the Portfolio half of the round trip, seen from Execution.
 *
 * Body only: the card around it is the widget frame (`Function/widget`), so this
 * renders rows and nothing else.
 *
 * The Properties rail already names the Portfolio(s) this Object contributes to,
 * which answers *where* it belongs but not *why it exists*. That "why" is
 * written in the Portfolio's description — the win condition and the success
 * criteria — and until now it lived only on the Portfolio surface. An Object
 * could be opened, worked and closed without its intent ever being in view.
 *
 * So the card carries the intent down to the Execution side, excerpted by
 * {@link extractPortfolioIntent}, and keeps the one-click trip back up: the
 * Portfolio name is the same navigation target the Properties row offers.
 *
 * A Portfolio that has stated no intent says so rather than being hidden. Three
 * of the four Portfolios in the database have an empty description, and an
 * Object silently showing nothing would read as "there is no strategy here"
 * instead of "nobody has written it down" — which is the fact worth acting on.
 */
export function PortfolioIntentBody({
  portfolios,
  onOpenPortfolio,
}: {
  /** The Portfolios this Object contributes to, in the order the rail lists them. */
  portfolios: PortfolioWithObjects[];
  /** Open a Portfolio on the Portfolio surface. */
  onOpenPortfolio: (portfolioId: string) => void;
}) {
  const { t } = useI18n();
  const entries = useMemo(
    () => portfolios.map((s) => ({ portfolio: s, sections: extractPortfolioIntent(s.description) })),
    [portfolios],
  );

  return (
    <>
      {entries.map(({ portfolio, sections }, idx) => (
        <div key={portfolio.id}>
          {/* An Object can contribute to more than one Portfolio; spacing
              separates them, not a rule or a heading per Portfolio. */}
          {idx > 0 && <div className="h-3" />}

          <button
            type="button"
            onClick={() => onOpenPortfolio(portfolio.id)}
            className="group w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left hover:bg-muted/40 focus-visible:bg-muted/40 transition-colors"
          >
            <span className="shrink-0 flex items-center justify-center min-w-4 opacity-90">
              <NavPortfolioIcon size={12} className="text-muted-foreground" />
            </span>
            <span className="flex-1 min-w-0 truncate text-[11px] font-semibold text-foreground/90">
              {portfolio.name}
            </span>
            <ChevronRight
              size={12}
              className="shrink-0 text-muted-foreground/40 group-hover:text-foreground transition-colors"
            />
          </button>

          {sections.length === 0 ? (
            <p className="px-2 pb-1.5 text-[11px] leading-5 text-muted-foreground">
              {t('No stated intent yet.')}
            </p>
          ) : (
            <div className="px-2 pb-1.5 space-y-1.5">
              {sections.map((section, i) => (
                <div key={section.heading ?? `lead-${i}`}>
                  {/* The lead paragraph has no heading of its own — it is the
                      Portfolio's own opening sentence, so it stands unlabelled. */}
                  {section.heading && (
                    <div className="text-[11px] font-semibold text-muted-foreground truncate">
                      {section.heading}
                    </div>
                  )}
                  {/* One item is a paragraph; several are the bullets the
                      author wrote, kept as a list so `Ends` reads as two
                      distinct aims rather than one run-on sentence. Each is
                      clamped rather than truncated in the excerpt itself, so a
                      cut lands on a line boundary and the full text stays one
                      click away on the Portfolio. */}
                  {section.items.length === 1 ? (
                    <p className="text-[11px] leading-5 text-foreground/80 line-clamp-3 break-words">
                      {section.items[0]}
                    </p>
                  ) : (
                    <ul className="space-y-0.5">
                      {section.items.map((item, j) => (
                        <li
                          key={j}
                          className="flex gap-1.5 text-[11px] leading-5 text-foreground/80"
                        >
                          <span aria-hidden className="shrink-0 text-muted-foreground/70">
                            •
                          </span>
                          <span className="min-w-0 line-clamp-2 break-words">{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

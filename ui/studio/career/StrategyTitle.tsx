import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { MatchReview } from '@engine/review';
import type { Match } from './model';
import { isRandomStrategy, strategySteps, type StrategyStep } from './review-model';
import { plainName, Strategy } from './Visuals';

/** 顶栏最左侧的策略。换过策略或逐回合抽指令时，点开能看到经过。 */
export function StrategyTitle({ match: m, review }: { match: Match; review?: MatchReview }) {
  const steps = useMemo(() => strategySteps(m, review), [m, review]);
  const random = isRandomStrategy(m, review),
    changes = steps.reduce((n, s) => n + s.names.length - 1, 0);
  const first = random ? m.strategy : (steps[0]?.names[0] ?? m.strategy);
  if (steps.length && (random || changes)) return <History first={first} steps={steps} random={random} changes={changes} />;
  return (
    <>
      <Strategy name={first} size={38} />
      <h1 class="mb-title">{plainName(first)}</h1>
    </>
  );
}

function History({ first, steps, random, changes }: { first: string; steps: StrategyStep[]; random: boolean; changes: number }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    panel = useRef<HTMLElement>(null),
    outside = useRef(false);
  const label = random ? '逐回合指令' : '策略变化';
  function place() {
    const el = panel.current!,
      at = button.current!.getBoundingClientRect(),
      top = Math.round(button.current!.closest('.match-bar')!.getBoundingClientRect().bottom + 8);
    el.style.top = top + 'px';
    el.style.maxHeight = Math.max(110, innerHeight - top - 14) + 'px';
    el.style.left = Math.max(10, Math.min(Math.round(at.left), innerWidth - el.offsetWidth - 10)) + 'px';
  }
  function show() {
    if (dialog.current!.open) return;
    dialog.current!.showModal();
    place();
    const list = panel.current!.querySelector<HTMLElement>('.history-list')!;
    list.scrollTop = 0;
    list.focus({ preventScroll: true });
    setOpen(true);
  }
  useLayoutEffect(() => {
    if (!open) return;
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);
  return (
    <>
      <h1 class="mb-title has-history">
        <button ref={button} type="button" class="history-open" aria-expanded={open} aria-haspopup="dialog" onClick={show}>
          <Strategy name={first} size={38} />
          <span>{plainName(first)}</span>
          {!random && changes > 0 && (
            <>
              <span class="history-short">{changes === 1 ? '→' : '··· →'}</span>
              <span>{plainName(steps.at(-1)!.names.at(-1)!)}</span>
            </>
          )}
          <svg class="history-caret" viewBox="0 0 20 20" aria-hidden="true">
            <path d="m4 7 6 6 6-6" />
          </svg>
        </button>
      </h1>
      <dialog
        ref={dialog}
        class="history-modal"
        aria-label={label}
        // 按下和松开都在面板外面才关，拖选文字时不会误关。
        onPointerDown={(e) => (outside.current = e.target === e.currentTarget)}
        onClick={(e) => outside.current && e.target === e.currentTarget && e.currentTarget.close()}
        onKeyDown={(e) => e.stopPropagation()}
        onClose={() => {
          setOpen(false);
          button.current?.focus({ preventScroll: true });
        }}
      >
        <section ref={panel} class={'history-panel' + (random ? ' is-random' : '')} data-longest={Math.max(...steps.map((s) => s.names.length))}>
          <header class="history-head">
            <h2>{label}</h2>
            <span>{[random && steps.length + ' 回合', changes > 0 && '切换 ' + changes + ' 次'].filter(Boolean).join(' · ')}</span>
          </header>
          <ol class="history-list" tabIndex={0} aria-label={label}>
            {steps.map((s) => (
              <li key={s.round} class={'history-row' + (s.names.length > 1 ? ' is-changed' : '')}>
                <span class="history-round">R{s.round}</span>
                <div class="history-chain">
                  {s.names.map((name, i) => (
                    <span class="history-node">
                      {i > 0 && (
                        <svg class="history-link" viewBox="0 0 20 20" role="img" aria-label="换成">
                          <path d="M2 10h15m-5-5 5 5-5 5" />
                        </svg>
                      )}
                      <Strategy name={name} size={random ? 24 : 30} />
                      <span>{plainName(name)}</span>
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </dialog>
    </>
  );
}

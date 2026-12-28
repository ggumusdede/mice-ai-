import { WORKFLOW_STEPS, type WorkflowStep } from '@mice/shared';
import { v6 } from '../i18n/v06ui';

/** 0–8 workflow progress bar (§15 masaüstü proje ekranı). */
export function StepProgress({ step, compact = false }: { step: WorkflowStep; compact?: boolean }) {
  const current = WORKFLOW_STEPS.find((s) => s.step === step);
  return (
    <div className={`steps ${compact ? 'steps--compact' : ''}`}>
      <ol className="steps__list" aria-label={v6.stepAria(step, current ? v6.workflow[current.step] : '')}>
        {WORKFLOW_STEPS.map((s) => {
          const state = s.step < step ? 'done' : s.step === step ? 'current' : 'todo';
          return (
            <li key={s.step} className={`steps__item steps__item--${state}`} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="steps__dot">{s.step}</span>
              {!compact ? <span className="steps__label">{v6.workflow[s.step]}</span> : null}
            </li>
          );
        })}
      </ol>
      {compact && current ? <span className="steps__current">{current.step} · {v6.workflow[current.step]}</span> : null}
    </div>
  );
}

export function stepLabel(step: number): string {
  return v6.workflow[step] ?? String(step);
}

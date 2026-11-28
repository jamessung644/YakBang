import { BookOpen, Check, Flag, Lightbulb, PencilLine } from 'lucide-react';
import '../learning-path.css';

type LearningStage = 'read' | 'preparing' | 'quiz' | 'done';

/** A small, non-interactive map: only explicit reading/answer actions fill the gauge. */
export function LearningPath({ phase, cardIndex, completed, total, reviewing = false }: {
  phase: LearningStage; cardIndex: number; completed: number; total: number; reviewing?: boolean;
}) {
  const current = phase === 'done' ? 2 : cardIndex;
  const count = Math.max(0, Math.min(total, completed));
  const currentIcon = reviewing ? Lightbulb : phase === 'quiz' ? PencilLine : BookOpen;
  const steps = [
    { label: '첫 번째', icon: current === 0 ? currentIcon : BookOpen },
    { label: '두 번째', icon: current === 1 ? currentIcon : BookOpen },
    { label: '완료', icon: Flag },
  ];
  return <section className={`learning-path${phase === 'quiz' ? ' during-quiz' : ''}${reviewing ? ' is-reviewing' : ''}${phase === 'done' ? ' is-complete' : ''}`} aria-label="배우는 순서">
    <ol className="learning-stones">
      {steps.map(({ label, icon: Icon }, index) => {
        const done = index < current || phase === 'done';
        return <li className={`learning-step${done ? ' is-done' : ''}${index === current ? ' is-current' : ''}`} key={index} aria-current={index === current ? 'step' : undefined}>
          <span className="learning-stone" aria-hidden="true">{done ? <Check className="stone-check" size={26} strokeWidth={2.7} /> : <Icon size={26} strokeWidth={2} />}</span>
          <span className="learning-step-label">{label}</span>
          <span className="sr-only">{done ? ' 마침' : index === current ? ' 진행 중' : ' 다음 단계'}</span>
        </li>;
      })}
    </ol>
    <div className="learning-gauge-row">
      <div className="learning-gauge" role="progressbar" aria-label="확인한 학습 단계" aria-valuemin={0} aria-valuemax={total} aria-valuenow={count} aria-valuetext={`${total}개 중 ${count}개 확인`}>
        <span style={{ width: `${total ? count / total * 100 : 0}%` }} />
      </div>
      <span className="learning-gauge-count" aria-hidden="true">{count}<span> / {total}</span></span>
    </div>
  </section>;
}

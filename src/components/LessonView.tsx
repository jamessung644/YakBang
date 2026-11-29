import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCheck, ChevronRight, CircleHelp, Lightbulb, LoaderCircle, RotateCcw, Trophy, X } from 'lucide-react';
import { lessons } from '../data/content';
import { beginQuiz, completeLesson, recordAnswer, saveQuiz, saveResume } from '../lib/progress';
import { QuizRequestError, requestQuiz } from '../lib/quiz';
import type { GeneratedQuiz, Lesson, Progress, QuizSession } from '../types';
import { Sources } from './Sources';
import { ReadAloud } from './ReadAloud';
import { LearningPath } from './LearningPath';

const navigate = (path: string) => { window.location.hash = path; };

export function LessonView({ lesson, progress, onProgress, loadQuiz = requestQuiz, personal = false }: {
  lesson: Lesson; progress: Progress; onProgress: (fn: (p: Progress) => Progress) => void;
  loadQuiz?: (lesson: Lesson, signal: AbortSignal) => Promise<GeneratedQuiz>; personal?: boolean;
}) {
  const session = progress.quizSessions[lesson.id];
  const reading = progress.resume?.lessonId === lesson.id ? progress.resume : null;
  const cardIndex = session?.questionIndex ?? 0;
  const awaitingFirstQuestion = reading?.cardIndex === 0 && reading.readCount === 1;
  const revisitingExplanation = reading?.cardIndex === cardIndex && reading.readCount === cardIndex;
  const [phase, setPhase] = useState<'read' | 'preparing' | 'quiz' | 'done'>(
    session ? (session.readingCard || revisitingExplanation ? 'read' : 'preparing') : awaitingFirstQuestion ? 'preparing' : 'read'
  );
  const [quiz, setQuiz] = useState<GeneratedQuiz | null>(null);
  const [quizError, setQuizError] = useState('');
  const [previewCardIndex, setPreviewCardIndex] = useState<number | null>(null);
  const [canRetry, setCanRetry] = useState(true);
  const [requestAttempt, setRequestAttempt] = useState(0);
  const selection = session?.selection ?? null;
  const checked = session?.checked ?? false;
  const showSource = session?.showSource ?? false;
  const [retry, setRetry] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const previousSourceView = useRef(false);
  const readingContent = phase === 'read' || previewCardIndex !== null;
  const card = lesson.cards[previewCardIndex ?? cardIndex];
  const question = quiz?.questions.find(item => item.evidenceCardIndex === cardIndex);
  const sourceCard = question && lesson.cards[question.evidenceCardIndex];
  const correct = selection === question?.answerIndex;
  const correctAnswer = question?.options[question.answerIndex];
  const correction = question && question.misconception !== correctAnswer ? question.misconception : '';
  const totalSteps = lesson.cards.length * 2;
  const step = phase === 'done' ? totalSteps : cardIndex * 2 + Number(phase !== 'read') + Number(phase === 'quiz' && checked && correct);
  const next = lessons[(lessons.findIndex(l => l.id === lesson.id) + 1) % lessons.length];

  useEffect(() => {
    const controller = new AbortController();
    setQuizError('');
    setCanRetry(true);
    loadQuiz(lesson, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      onProgress(p => saveQuiz(p, result));
      setQuiz(result);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setQuizError(error instanceof Error ? error.message : '문제를 준비하지 못했어요. 다시 눌러주세요.');
        setCanRetry(!(error instanceof QuizRequestError) || error.retryable);
      }
    });
    return () => controller.abort();
  }, [lesson, onProgress, requestAttempt, loadQuiz]);
  useEffect(() => {
    if (phase === 'preparing' && previewCardIndex === null && quiz) {
      onProgress(p => beginQuiz(p, quiz));
      setPhase('quiz');
    }
  }, [phase, previewCardIndex, quiz, onProgress]);
  useEffect(() => { titleRef.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }, [phase, cardIndex, previewCardIndex]);
  useEffect(() => {
    if (previousSourceView.current === showSource) return;
    previousSourceView.current = showSource;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.scrollIntoView({ block: 'start' });
  }, [showSource]);
  useEffect(() => {
    if (retry && !checked) optionsRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    if (checked) { feedbackRef.current?.focus({ preventScroll: true }); feedbackRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' }); }
  }, [retry, checked, phase]);

  const updateSession = (change: Partial<Pick<QuizSession, 'selection' | 'checked' | 'showSource' | 'questionIndex' | 'readingCard'>>, answerCorrect?: boolean) => {
    onProgress(previous => {
      const current = previous.quizSessions[lesson.id];
      if (!quiz || !question || current?.quizId !== quiz.id || current.questionIndex !== cardIndex) return previous;
      if (answerCorrect !== undefined && current.checked) return previous;
      const p = answerCorrect === undefined ? previous : recordAnswer(previous, question.id, answerCorrect);
      return { ...p, quizSessions: { ...p.quizSessions, [lesson.id]: { ...current, ...change } } };
    });
  };
  const setSelection = (value: number) => updateSession({ selection: value });
  const setShowSource = (value: boolean) => updateSession({ showSource: value });
  const advanceReading = () => {
    onProgress(p => {
      const saved = saveResume(p, lesson.id, cardIndex, cardIndex + 1);
      const current = saved.quizSessions[lesson.id];
      if (!current?.readingCard) return saved;
      const { readingCard: _, ...answering } = current;
      return { ...saved, quizSessions: { ...saved.quizSessions, [lesson.id]: answering } };
    });
    setPhase('preparing');
  };
  const returnToReading = () => {
    onProgress(p => saveResume(p, lesson.id, cardIndex, cardIndex));
    setPhase('read');
  };
  const submit = () => {
    if (question && selection !== null) updateSession({ checked: true }, selection === question.answerIndex);
  };
  const nextQuestion = () => {
    if (!quiz || !checked || !correct) return;
    if (cardIndex + 1 >= lesson.cards.length) {
      onProgress(p => completeLesson(p, lesson.id));
      setPhase('done');
    } else {
      updateSession({ questionIndex: cardIndex + 1, readingCard: true, selection: null, checked: false, showSource: false });
      setRetry(false);
      setPhase('read');
    }
  };
  const retryQuestion = () => { updateSession({ checked: false, selection: null }); setRetry(true); };

  return <div className="lesson-page">
    <div className="lesson-topbar">
      <button className="text-link" onClick={() => navigate(personal ? 'home' : 'library')}><ArrowLeft size={20} />{personal ? '내 약 목록' : '학습 목록'}</button>
      <span>{lesson.category}</span>
      <button className="text-link lesson-close" onClick={() => navigate('home')}><X size={20} />닫기</button>
    </div>
    <LearningPath phase={phase} cardIndex={cardIndex} completed={step} total={totalSteps} reviewing={phase === 'quiz' && (showSource || (checked && !correct))} />
    {phase === 'done' ? <section className="lesson-complete">
      <div className="completion-trophy"><Trophy size={48} strokeWidth={1.7} /><i /><b /></div>
      <h1 ref={titleRef} tabIndex={-1}>학습 완료</h1>
      <p><strong>{lesson.title}</strong></p>
      <button className="button primary wide" onClick={() => navigate('home')}>홈으로<ArrowRight size={20} /></button>
      {!personal && <button className="text-link" onClick={() => navigate(`lesson/${next.id}`)}>다음 내용 배우기<ChevronRight size={20} /></button>}
    </section> : phase === 'preparing' && previewCardIndex === null ? <section className="lesson-content quiz-preparing">
      <div className="question-symbol">{quizError ? <CircleHelp size={32} /> : <LoaderCircle size={32} className="loading-spinner" />}</div>
      <h1 ref={titleRef} tabIndex={-1}>{quizError ? '문제를 준비하지 못했어요' : '읽은 내용으로 문제를 준비해요'}</h1>
      {quizError && <p className="reading-body" role="alert">{quizError}</p>}
      {quizError && canRetry && <button className="button primary wide" onClick={() => setRequestAttempt(v => v + 1)}>문제 다시 준비하기<RotateCcw size={19} /></button>}
      <button className="button secondary wide" onClick={returnToReading}><ArrowLeft size={19} />설명으로 돌아가기</button>
      <button className="button secondary wide" onClick={() => setPreviewCardIndex(cardIndex === 0 ? 1 : 0)}><BookOpen size={19} />{cardIndex === 0 ? '두 번째 설명 읽기' : '첫 번째 설명 읽기'}</button>
    </section> : <section className="lesson-content lesson-enter" key={`${phase}-${previewCardIndex ?? cardIndex}`}>
      <div className="lesson-stage-label lesson-position"><span>{readingContent ? '설명' : '문제'} {(previewCardIndex ?? cardIndex) + 1} / {lesson.cards.length}</span>
        {question && phase === 'quiz' && !showSource && !checked && <ReadAloud label="문제 듣기" text={[question.prompt, ...question.options.map((option, index) => `${index + 1}번. ${option}`)].join('. ')} />}
      </div>
      {readingContent ? <>
        {!personal && <span className="lesson-category">{lesson.title}</span>}
        <h1 ref={titleRef} tabIndex={-1}>{card.title}</h1>
        <p className="reading-body">{card.body}</p>
        <ReadAloud key={card.title} text={[card.title, card.body, !personal && card.takeaway].filter(Boolean).join('. ')} label="설명 소리로 듣기" />
        {!personal && <div className="takeaway"><Lightbulb size={24} /><div><strong>기억할 내용</strong><p>{card.takeaway}</p></div></div>}
        <div className="lesson-actions">{previewCardIndex !== null
          ? <button className="button primary" onClick={() => setPreviewCardIndex(null)}>문제로 돌아가기<ArrowRight size={20} /></button>
          : <button className="button primary" onClick={advanceReading}>문제 풀어보기<ArrowRight size={20} /></button>}</div>
        <Sources sources={lesson.sources} />
      </> : showSource && sourceCard && question ? <>
        <span className="lesson-category">설명 다시 보기</span>
        <h1 ref={titleRef} tabIndex={-1}>{sourceCard.title}</h1>
        <p className="reading-body">{sourceCard.body}</p>
        <ReadAloud text={sourceCard.body} label="설명 소리로 듣기" />
        <div className="lesson-actions"><button className="button primary wide" onClick={() => setShowSource(false)}>문제로 돌아가기<ArrowRight size={20} /></button></div>
        <Sources sources={lesson.sources} />
      </> : question && <>
        <h1 className="quiz-prompt" ref={titleRef} tabIndex={-1}>{question.prompt}</h1>
        {!checked && <button className="button secondary wide source-help" onClick={() => setShowSource(true)}><BookOpen size={20} aria-hidden="true" />잘 모르겠어요</button>}
        {!checked && <div className="quiz-options" ref={optionsRef} role="radiogroup" aria-label="답 고르기">
          {question.options.map((option, i) => <label key={option} className={`quiz-option ${selection === i ? 'selected' : ''}`}>
            <input type="radio" name={question.id} checked={selection === i} value={i} onChange={() => setSelection(i)} />
            <span className="option-number" aria-hidden="true">{i + 1}</span><span>{option}</span>
          </label>)}
        </div>}
        {checked && <div className={`answer-feedback ${correct ? 'correct' : 'incorrect'}`} ref={feedbackRef} tabIndex={-1} role="status">
          <div className="feedback-heading">{correct ? <CheckCheck size={24} /> : <Lightbulb size={24} />}<h2>{correct ? '설명을 잘 확인했어요' : '이 부분을 다시 살펴볼까요?'}</h2></div>
          {correct ? <p>{question.explanation}</p> : <>
            {/* Older learners benefit from retrieval practice when the right answer is given (Tse et al., 2010). */}
            <p className="correct-answer"><strong>맞는 답</strong> {correctAnswer}</p>
            {correction && <p>{correction}</p>}
            {sourceCard && <button className="button secondary wide source-help" onClick={() => setShowSource(true)}><BookOpen size={20} aria-hidden="true" />설명 다시 보기</button>}
          </>}
        </div>}
        {checked && <ReadAloud label="해설 듣기" text={correct ? question.explanation : `맞는 답. ${correctAnswer}. ${correction}`} />}
        <div className="lesson-actions">{!checked ? <button className="button primary wide" disabled={selection === null} onClick={submit}>답 확인하기<Check size={20} /></button> : correct ? <button className="button primary wide" onClick={nextQuestion}>{cardIndex + 1 < lesson.cards.length ? '다음 설명 읽기' : '학습 마치기'}<ArrowRight size={20} /></button> : <button className="button primary wide" onClick={retryQuestion}>다시 답해볼게요<RotateCcw size={20} /></button>}</div>
        <p className="ai-origin">자료 기반 AI 문제</p>
        <Sources sources={lesson.sources} />
      </>}
    </section>}
  </div>;
}

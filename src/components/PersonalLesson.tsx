import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, RotateCcw } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useMyMedicines } from '../lib/my-medicines';
import { ApiRequestError, authorizedRequest } from '../lib/api';
import { parseGeneratedQuiz, QuizRequestError } from '../lib/quiz';
import { createProgress } from '../lib/progress';
import { personalResumeKey, readPersonalResume, writePersonalResume } from '../lib/personal-quiz-resume';
import { LessonView } from './LessonView';
import type { Lesson } from '../types';
import type { PersonalLearningResult } from '../../server/personal-learning-service';

export function PersonalLesson({ itemSeq }: { itemSeq: string }) {
  const { user, loading: authLoading } = useAuth();
  const { items, loading, error: listError, markLearned } = useMyMedicines();
  const medicine = items.find(item => item.itemSeq === itemSeq);
  const [material, setMaterial] = useState<PersonalLearningResult | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState(createProgress);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const completionStarted = useRef(false);
  const checkpointKey = useRef<string | null>(null);
  const registered = Boolean(medicine);
  useEffect(() => {
    const controller = new AbortController();
    setMaterial(null); setError('');
    if (!user || !registered) return () => controller.abort();
    Promise.all([
      authorizedRequest<PersonalLearningResult>(`/api/my-learning?itemSeq=${encodeURIComponent(itemSeq)}`, undefined, controller.signal),
      personalResumeKey(user.id, itemSeq),
    ])
      .then(([data, key]) => {
        if (controller.signal.aborted) return;
        checkpointKey.current = key;
        if (data.status === 'ready') setProgress(readPersonalResume(key, data.lesson));
        setMaterial(data);
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '내 약의 학습을 준비하지 못했어요.'); });
    return () => controller.abort();
  }, [user?.id, registered, itemSeq, attempt]);
  useEffect(() => {
    if (material?.status === 'ready') writePersonalResume(checkpointKey.current, material.lesson.id, progress);
  }, [progress, material]);
  const fetchQuiz = useCallback(async (lesson: Lesson, signal: AbortSignal) => {
    try {
      const result = await authorizedRequest<unknown>('/api/my-learning/quiz', { itemSeq }, signal);
      const parsed = parseGeneratedQuiz(result, lesson);
      if (!parsed) throw new QuizRequestError('읽은 설명과 문제의 근거를 대조하지 못했어요. 다시 준비해 주세요.');
      return parsed;
    } catch (cause) {
      if (cause instanceof ApiRequestError) throw new QuizRequestError(cause.message, cause.retryable);
      throw cause;
    }
  }, [itemSeq]);
  const saveCompletion = useCallback(async () => {
    setSaving(true); setSaveError('');
    try { await markLearned(itemSeq); setSaved(true); }
    catch (cause) { setSaveError(cause instanceof Error ? cause.message : '배운 기록을 저장하지 못했어요.'); }
    finally { setSaving(false); }
  }, [itemSeq, markLearned]);
  useEffect(() => {
    if (material && progress.completed.includes(material.lesson.id) && !completionStarted.current) {
      completionStarted.current = true; void saveCompletion();
    }
  }, [material, progress.completed, saveCompletion]);
  if (authLoading || loading && !material) return <p className="medicine-loading" role="status">내 약 목록을 확인하고 있어요.</p>;
  if (!user) return <section className="mobile-card"><a className="button primary wide" href="#account">로그인하고 시작</a></section>;
  if (listError || !medicine) return <section className="personal-fallback"><h1>등록한 내 약에서 시작해요</h1><p>{listError || '이 약은 지금 내 약 목록에 없어요. 복용 중인 약을 먼저 등록해 주세요.'}</p><a className="button primary" href="#home">내 약 목록으로<ArrowLeft size={20} /></a></section>;
  if (error) return <section className="personal-fallback"><h1>내 약의 설명을 준비하지 못했어요</h1><p role="alert">{error}</p><button className="button primary" onClick={() => setAttempt(value => value + 1)}>다시 불러오기<RotateCcw size={20} /></button><a className="text-link" href="#home">내 약 목록으로</a></section>;
  if (!material) return <p className="medicine-loading" role="status">{medicine.itemName}의 공식 설명을 찾고 있어요.</p>;
  if (material.status === 'insufficient') return <section className="personal-fallback"><BookOpen size={44} /><span className="eyebrow">내 약에 맞는 자료를 확인했어요</span><h1>이 약은 아직 짧은 학습을 준비하지 못했어요</h1><p>{material.reason}</p><p>약에 주의할 점이 없다는 뜻은 아니에요. 공식 설명에서 먼저 알아볼 수 있어요.</p><a className="button primary" href={`https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${itemSeq}`} target="_blank" rel="noreferrer">이 약의 공식 설명 보기<ArrowRight size={20} /></a><a className="text-link" href="#library">공통 약 상식 둘러보기</a></section>;
  return <>
    <div className="personal-learning-context"><strong>{medicine.itemName}</strong></div>
    <LessonView key={material.lesson.id} lesson={material.lesson} progress={progress} onProgress={setProgress} loadQuiz={fetchQuiz} personal />
    {saving && <p className="medicine-loading" role="status">내 계정에 배운 기록을 남기고 있어요.</p>}
    {saved && <p className="personal-saved" role="status">학습 완료</p>}
    {saveError && <div className="medicine-error" role="alert"><p>학습은 마쳤지만 기록을 저장하지 못했어요. {saveError}</p><button className="button secondary" disabled={saving} onClick={() => void saveCompletion()}>기록 다시 저장</button></div>}
  </>;
}

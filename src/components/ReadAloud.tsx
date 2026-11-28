import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, Volume2 } from 'lucide-react';

export type ReadingState = 'idle' | 'speaking' | 'paused' | 'restart';
type SpeechPort = Pick<SpeechSynthesis, 'speak' | 'cancel' | 'pause' | 'resume' | 'speaking'>;
type Reader = ReturnType<typeof createReadAloudController>;
let activeReader: Reader | null = null;

export function localKoreanVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const local = voices.filter(voice => voice.localService === true && /^ko(?:[-_]|$)/i.test(voice.lang));
  return local.find(voice => voice.default) ?? local[0] ?? null;
}

/** Explicit-click speech only. Never fall back to a remote or non-Korean voice. */
export function createReadAloudController(options: {
  synthesis: SpeechPort;
  Utterance: typeof SpeechSynthesisUtterance;
  onState: (state: ReadingState) => void;
  onError: (message: string) => void;
}) {
  let state: ReadingState = 'idle';
  let disposed = false;
  let utterance: SpeechSynthesisUtterance | null = null;
  let last: { text: string; voice: SpeechSynthesisVoice } | null = null;
  const publish = (next: ReadingState) => { state = next; if (!disposed) options.onState(next); };
  const release = () => { utterance = null; if (activeReader === reader) activeReader = null; };
  const stop = () => {
    const owned = activeReader === reader;
    release();
    last = null;
    // A component unmounting must not stop another component's current speech.
    if (owned) options.synthesis.cancel();
    publish('idle');
  };
  const failed = () => {
    stop();
    if (!disposed) options.onError('소리를 재생하지 못했어요. 화면의 글로 계속 읽을 수 있어요.');
  };
  const reader = {
    play(text: string, voice: SpeechSynthesisVoice) {
      if (disposed) return;
      if (!text.trim() || voice.localService !== true || !/^ko(?:[-_]|$)/i.test(voice.lang)) { stop(); return; }
      activeReader?.stop();
      // Clear this page's queue only after an explicit user request to read.
      options.synthesis.cancel();
      activeReader = reader;
      last = { text, voice };
      const current = new options.Utterance(text);
      current.voice = voice;
      current.lang = 'ko-KR';
      current.rate = 0.9;
      utterance = current;
      current.onstart = () => { if (utterance === current && state !== 'paused') publish('speaking'); };
      current.onend = () => {
        if (utterance !== current) return;
        utterance = null;
        if (state === 'paused') publish('restart');
        else { release(); last = null; publish('idle'); }
      };
      current.onerror = event => {
        if (utterance !== current) return;
        // Some Android engines end/cancel speech on pause instead of suspending it.
        // Offer a clearly labeled restart, never pretend that playback will resume.
        if (state === 'paused' && ['canceled', 'interrupted'].includes(event.error)) { utterance = null; publish('restart'); return; }
        failed();
      };
      current.onpause = () => { if (utterance === current) publish('paused'); };
      current.onresume = () => { if (utterance === current) publish('speaking'); };
      publish('speaking');
      try { options.synthesis.resume(); options.synthesis.speak(current); } catch { failed(); }
    },
    pause() {
      if (disposed || activeReader !== reader || state !== 'speaking') return;
      publish('paused');
      try {
        options.synthesis.pause();
        if (!options.synthesis.speaking && (state as ReadingState) === 'paused') { utterance = null; publish('restart'); }
      } catch { failed(); }
    },
    resume() {
      if (disposed || activeReader !== reader || !last) return;
      if (state === 'restart') { const previous = last; reader.play(previous.text, previous.voice); return; }
      if (state !== 'paused') return;
      if (!options.synthesis.speaking) { utterance = null; publish('restart'); return; }
      try { options.synthesis.resume(); publish('speaking'); } catch { failed(); }
    },
    stop,
    dispose() { disposed = true; stop(); },
  };
  return reader;
}

export function ReadAloud({ text, label = '소리로 듣기' }: { text: string; label?: string }) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  const [state, setState] = useState<ReadingState>('idle');
  const [error, setError] = useState('');
  const controller = useRef<Reader | null>(null);
  useEffect(() => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return;
    const synthesis = window.speechSynthesis;
    if (!synthesis || typeof window.SpeechSynthesisUtterance !== 'function'
      || ['speak', 'cancel', 'pause', 'resume', 'getVoices', 'addEventListener', 'removeEventListener'].some(key => typeof synthesis[key as keyof SpeechSynthesis] !== 'function')) return;
    const reader = createReadAloudController({ synthesis, Utterance: window.SpeechSynthesisUtterance, onState: setState, onError: setError });
    controller.current = reader;
    const updateVoices = () => {
      try {
        const available = localKoreanVoice(synthesis.getVoices());
        setVoice(available);
        if (!available) reader.stop();
      } catch { setVoice(null); reader.stop(); }
    };
    updateVoices();
    synthesis.addEventListener('voiceschanged', updateVoices);
    return () => { synthesis.removeEventListener('voiceschanged', updateVoices); reader.dispose(); controller.current = null; };
  }, []);
  useEffect(() => { controller.current?.stop(); setError(''); }, [text]);
  if (!voice || !text.trim()) return null;
  const start = () => { setError(''); controller.current?.play(text, voice); };
  return <div className="read-aloud">
    <div className="read-aloud-controls">
      {state === 'idle' ? <button type="button" className="button secondary read-aloud-button" onClick={start}><Volume2 size={21} aria-hidden="true" />{label}</button>
        : state === 'speaking' ? <button type="button" className="button secondary read-aloud-button" onClick={() => controller.current?.pause()}><Pause size={21} aria-hidden="true" />잠깐 멈추기</button>
          : <button type="button" className="button secondary read-aloud-button" onClick={() => controller.current?.resume()}><Play size={21} aria-hidden="true" />{state === 'restart' ? '처음부터 다시 듣기' : '계속 듣기'}</button>}
      {state !== 'idle' && <button type="button" className="button secondary read-aloud-button" onClick={() => controller.current?.stop()}><Square size={19} aria-hidden="true" />그만 듣기</button>}
    </div>
    <span className="read-aloud-status" role="status">{error || (state === 'speaking' ? '읽고 있어요. 화면의 글도 함께 볼 수 있어요.' : state === 'paused' ? '잠깐 멈췄어요.' : state === 'restart' ? '소리를 멈췄어요. 이 기기에서는 처음부터 다시 들을 수 있어요.' : '')}</span>
  </div>;
}

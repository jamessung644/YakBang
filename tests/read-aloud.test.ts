import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReadAloudController, localKoreanVoice, type ReadingState } from '../src/components/ReadAloud';

const korean = { voiceURI: 'local-ko', name: 'Local Korean', lang: 'ko-KR', localService: true, default: true } as SpeechSynthesisVoice;
class MockUtterance {
  voice: SpeechSynthesisVoice | null = null; lang = ''; rate = 1;
  onstart: (() => void) | null = null; onend: (() => void) | null = null;
  onpause: (() => void) | null = null; onresume: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}
function fixture() {
  const states: ReadingState[] = []; const errors: string[] = []; const spoken: MockUtterance[] = [];
  let cancelCount = 0; let pauseEnds = false;
  const synthesis = {
    speaking: false,
    speak(utterance: SpeechSynthesisUtterance) { this.speaking = true; spoken.push(utterance as unknown as MockUtterance); spoken.at(-1)!.onstart?.(); },
    cancel() { this.speaking = false; cancelCount++; },
    pause() { if (pauseEnds) { this.speaking = false; spoken.at(-1)!.onend?.(); } else spoken.at(-1)!.onpause?.(); },
    resume() { spoken.at(-1)?.onresume?.(); },
  };
  const create = () => createReadAloudController({ synthesis, Utterance: MockUtterance as unknown as typeof SpeechSynthesisUtterance, onState: state => states.push(state), onError: error => errors.push(error) });
  return { reader: create(), create, states, errors, spoken, synthesis, cancellations: () => cancelCount, androidPause: () => { pauseEnds = true; } };
}

test('no voice, remote Korean and local non-Korean voices are never a speech fallback', () => {
  assert.equal(localKoreanVoice([]), null);
  assert.equal(localKoreanVoice([{ ...korean, localService: false }]), null);
  assert.equal(localKoreanVoice([{ ...korean, lang: 'en-US' }]), null);
  assert.equal(localKoreanVoice([{ ...korean, localService: false }, korean]), korean);
  const f = fixture();
  f.reader.play('공식 설명', { ...korean, localService: false });
  assert.equal(f.spoken.length, 0);
  f.reader.dispose();
});

test('speech waits for explicit play, retains complete text, and supports pause, resume and stop', () => {
  const f = fixture();
  assert.equal(f.spoken.length, 0);
  const text = '실온에서 보관하십시오.\n어린이의 손이 닿지 않는 곳에 보관하십시오.';
  f.reader.play(text, korean);
  assert.equal(f.spoken[0].text, text);
  assert.equal(f.spoken[0].voice, korean);
  assert.equal(f.spoken[0].lang, 'ko-KR');
  f.reader.pause(); assert.equal(f.states.at(-1), 'paused');
  f.reader.resume(); assert.equal(f.states.at(-1), 'speaking');
  f.reader.stop(); assert.equal(f.states.at(-1), 'idle'); assert.equal(f.synthesis.speaking, false);
  f.reader.dispose();
});

test('Android pause-ending behavior offers an explicit restart instead of claiming a successful resume', () => {
  const f = fixture(); f.androidPause();
  f.reader.play('전체 안내를 읽습니다.', korean);
  f.reader.pause(); assert.equal(f.states.at(-1), 'restart');
  f.reader.resume(); assert.equal(f.spoken.length, 2); assert.equal(f.states.at(-1), 'speaking');
  assert.equal(f.spoken[1].text, '전체 안내를 읽습니다.');
  f.reader.dispose();
});

test('switching readers stops the old one and later unmounting it does not interrupt the active reader', () => {
  const f = fixture(); const second = f.create();
  f.reader.play('첫 설명', korean);
  const first = f.spoken[0];
  second.play('다음 설명', korean);
  const cancels = f.cancellations();
  f.reader.dispose();
  assert.equal(f.cancellations(), cancels);
  assert.equal(f.synthesis.speaking, true);
  first.onend?.(); assert.equal(f.synthesis.speaking, true);
  second.dispose(); assert.equal(f.synthesis.speaking, false);
});

test('engine errors leave text available and the disposed controller cannot restart speech', () => {
  const f = fixture();
  f.reader.play('읽을 설명', korean);
  f.spoken[0].onerror?.({ error: 'synthesis-failed' });
  assert.equal(f.states.at(-1), 'idle'); assert.match(f.errors[0], /화면의 글/);
  f.reader.dispose(); f.reader.play('다시 읽을 설명', korean);
  assert.equal(f.spoken.length, 1);
});

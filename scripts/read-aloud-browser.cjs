/** UI contract test with simulated browser voices. It does not establish actual audio availability or pronunciation. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = process.env.VERIFICATION_DIR || 'verification/cognitive-learning-2026-11-19/audio';
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const html = `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">
import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
const React=(await import('/node_modules/.vite/deps/react.js')).default;
const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
const {ReadAloud}=await import('/src/components/ReadAloud.tsx');
function Harness(){const[text,setText]=React.useState('실온에서 보관하십시오.');window.__setText=setText;return React.createElement('div',null,React.createElement('p',{id:'source'},text),React.createElement(ReadAloud,{text}));}
const {LessonView}=await import('/src/components/LessonView.tsx');
const {createProgress}=await import('/src/lib/progress.ts');
function LessonHarness(){const[progress,setProgress]=React.useState(createProgress);const update=React.useCallback(fn=>setProgress(fn),[]);const load=React.useCallback(async()=>window.__lessonFixture.quiz,[]);return React.createElement(LessonView,{lesson:window.__lessonFixture.material.lesson,progress,onProgress:update,loadQuiz:load,personal:true});}
const root=createRoot(document.getElementById('root'));window.__unmount=()=>root.unmount();root.render(React.createElement(window.__lessonFixture?LessonHarness:Harness));
</script></body></html>`;
(async () => {
  const report={scope:'Isolated ReadAloud UI with mocked speech engine/voices. No real audio or external speech service. This does not prove Korean voice availability, pronunciation or older-adult usability.',checks:[],errors:[]};
  const browser=await chromium.launch({headless:true,executablePath});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin?route.continue():route.abort());
  await context.route('**/read-aloud-test',route=>route.fulfill({contentType:'text/html',body:html}));
  await context.addInitScript(() => {
    const callbacks=new Set();let voices=[];
    const synth={speaking:false,current:null,spoken:[],cancels:0,android:false,
      getVoices(){return voices},addEventListener(name,fn){if(name==='voiceschanged')callbacks.add(fn)},removeEventListener(name,fn){if(name==='voiceschanged')callbacks.delete(fn)},
      speak(value){this.current=value;this.spoken.push({text:value.text,voice:value.voice,lang:value.lang});this.speaking=true;value.onstart?.()},
      cancel(){this.cancels++;this.speaking=false;this.current=null},
      pause(){if(this.android){this.speaking=false;this.current?.onend?.()}else this.current?.onpause?.()},resume(){this.current?.onresume?.()}};
    Object.defineProperty(window,'speechSynthesis',{value:synth,configurable:true});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}},configurable:true});
    window.__speech=synth;window.__voices=list=>{voices=list;callbacks.forEach(fn=>fn())};
  });
  try {
    const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>report.errors.push(e.message));
    await page.goto(base+'/read-aloud-test');await page.locator('#source').waitFor();
    assert.equal(await page.getByRole('button').count(),0);
    assert.equal(await page.evaluate(()=>window.__speech.spoken.length),0);
    report.checks.push('Empty initial voice list hides control without autoplay; visible source text remains.');
    await page.evaluate(()=>window.__voices([{lang:'ko-KR',localService:false,default:true},{lang:'en-US',localService:true,default:false}]));
    assert.equal(await page.getByRole('button').count(),0);
    report.checks.push('Remote Korean and local English voices do not enable reading.');
    await page.evaluate(()=>window.__voices([{lang:'ko-KR',name:'Mock local Korean',voiceURI:'local-ko',localService:true,default:true}]));
    await page.getByRole('button',{name:'소리로 듣기',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__speech.spoken[0].text),'실온에서 보관하십시오.');
    await page.getByRole('button',{name:'잠깐 멈추기',exact:true}).click();
    await page.getByRole('button',{name:'계속 듣기',exact:true}).click();
    await page.getByRole('button',{name:'그만 듣기',exact:true}).click();
    report.checks.push('Late local Korean voice enables explicit play, pause, resume and stop.');
    await page.getByRole('button',{name:'소리로 듣기',exact:true}).click();
    await page.evaluate(()=>window.__setText('다음 설명을 읽습니다.'));
    await page.getByRole('button',{name:'소리로 듣기',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.__speech.speaking),false);
    report.checks.push('Changing card text stops the old utterance.');
    await page.evaluate(()=>window.__speech.android=true);
    await page.getByRole('button',{name:'소리로 듣기',exact:true}).click();
    await page.getByRole('button',{name:'잠깐 멈추기',exact:true}).click();
    await page.getByRole('button',{name:'처음부터 다시 듣기',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__speech.spoken.at(-1).text),'다음 설명을 읽습니다.');
    report.checks.push('Android pause-ending behavior labels the full restart accurately.');
    await page.evaluate(()=>window.__unmount());
    assert.equal(await page.evaluate(()=>window.__speech.speaking),false);
    report.checks.push('Unmount cancels its active speech.');
    const unsupported=await context.newPage();unsupported.on('pageerror',e=>report.errors.push(e.message));
    await unsupported.addInitScript(()=>{Object.defineProperty(window,'speechSynthesis',{value:undefined,configurable:true})});
    await unsupported.goto(base+'/read-aloud-test');await unsupported.locator('#source').waitFor();
    assert.equal(await unsupported.getByRole('button').count(),0);
    assert.equal(await unsupported.locator('#source').innerText(),'실온에서 보관하십시오.');
    report.checks.push('An unavailable speech API hides controls and leaves the source text readable.');
    const fixture=JSON.parse(await fs.readFile('verification/yakbang/personal-learning-live.json','utf8'));
    const feedback=await context.newPage();feedback.setDefaultTimeout(10000);feedback.on('pageerror',e=>report.errors.push(e.message));
    await feedback.addInitScript(value=>{window.__lessonFixture=value},fixture);
    await feedback.goto(base+'/read-aloud-test');
    await feedback.getByRole('heading',{name:fixture.material.lesson.cards[0].title,exact:true}).waitFor();
    assert.equal(await feedback.locator('.reading-body').innerText(),fixture.material.lesson.cards[0].body);
    await feedback.getByRole('button',{name:'문제 풀어보기',exact:true}).click();
    let sawNoAnswer=false;
    for(let index=0;index<fixture.quiz.questions.length;index++){
      const q=fixture.quiz.questions[index];
      await feedback.getByRole('radio').nth(q.answerIndex).check();
      await feedback.getByRole('button',{name:'답 확인하기',exact:true}).click();
      await feedback.getByRole('heading',{name:'설명을 잘 확인했어요',exact:true}).waitFor();
      assert.equal(await feedback.getByRole('heading',{name:'맞아요, 잘 이해했어요',exact:true}).count(),0);
      assert.equal(await feedback.locator('.answer-feedback > p').innerText(),q.explanation);
      if(q.options[q.answerIndex]==='아니에요')sawNoAnswer=true;
      if(index+1<fixture.quiz.questions.length){
        await feedback.getByRole('button',{name:'다음 설명 읽기',exact:true}).click();
        await feedback.getByRole('heading',{name:fixture.material.lesson.cards[index+1].title,exact:true}).waitFor();
        await feedback.getByRole('button',{name:'문제 풀어보기',exact:true}).click();
      }
    }
    assert.equal(sawNoAnswer,true);
    report.checks.push('Older stored question sets remain readable. The correct options for both true and false receive the source-grounded explanation in the interleaved flow.');
    assert.deepEqual(report.errors,[]);report.status='passed';
  } catch(error){report.status='failed';report.failure=String(error);process.exitCode=1}
  finally {await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'read-aloud-browser.json'),JSON.stringify(report,null,2)+'\n');await browser.close();console.log(JSON.stringify(report,null,2))}
})();

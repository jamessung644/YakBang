// Public education fixture; don't contact an account or synthesize remotely.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const { publicQuiz: quiz } = require('./learning-fixture.cjs');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const out = process.env.VERIFICATION_DIR;
const executablePath = process.env.CHROMIUM_PATH || '/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell';
(async () => {
  const browser = await chromium.launch({ executablePath });
  const errors = [];
  try {
    const ctx = await browser.newContext({ isMobile:true, hasTouch:true, viewport:{width:320,height:640}, reducedMotion:'reduce', serviceWorkers:'block' });
    await ctx.addInitScript(() => {
      window.spoken = [];
      Object.defineProperty(window,'speechSynthesis',{value:{
        speaking:false, cancel(){this.speaking=false}, pause(){}, resume(){}, addEventListener(){}, removeEventListener(){},
        getVoices:()=>[{lang:'ko-KR',localService:true,default:true}], speak(u){window.spoken.push(u.text); this.speaking=true; u.onstart?.();}
      }});
      Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class{constructor(text){this.text=text}}});
    });
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===new URL(base).origin){
        if(url.pathname==='/api/config')return route.fulfill({json:{supabaseUrl:'https://example.invalid',supabaseAnonKey:'test'}});
        if(url.pathname==='/api/quiz')return route.fulfill({json:quiz});
        if(!url.pathname.startsWith('/api/'))return route.continue();
      }
      errors.push(url.pathname); return route.abort();
    });
    const p=await ctx.newPage(); p.setDefaultTimeout(4000);
    p.on('pageerror',error=>errors.push(error.message));
    const btn=name=>p.getByRole('button',{name,exact:true});
    const snapshot=async name=>{if(out){await fs.mkdir(out,{recursive:true});await p.screenshot({path:path.join(out,name+'.png')})}};
    await p.goto(base);
    assert.equal(await p.getByRole('navigation',{name:'주요 기능'}).getByRole('link').count(),3);
    const size = btn('큰 글씨');
    assert.equal(await size.count(),1,'Large text must be discoverable without entering Account');
    await size.click();
    assert.equal(await size.getAttribute('aria-pressed'),'true');
    await p.reload(); await size.waitFor();
    assert.equal(await size.getAttribute('aria-pressed'),'true');
    await snapshot('home-320');
    await p.getByRole('link',{name:'문제 풀기',exact:true}).click();
    const heading=p.getByRole('heading',{name:'문제 풀기',exact:true});
    await heading.waitFor();
    assert.ok(await heading.evaluate(el=>document.activeElement===el),'Navigation must focus the new page heading, not the document body');
    await p.getByRole('link',{name:'로그인 없이 예시 풀기'}).click();
    const body=p.locator('.reading-body'); await body.waitFor();
    await btn('설명 소리로 듣기').waitFor();
    await p.evaluate(()=>document.fonts.ready);
    const y=(await body.boundingBox()).y;
    const font=await body.evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
    assert.ok(font>=26 && y+font*2*1.85<=640,'First screen must show at least two large-text lines of the actual explanation');
    await snapshot('reading-320');
    await btn('문제 풀어보기').click();
    const help=btn('잘 모르겠어요'); await help.waitFor();
    await btn('문제 듣기').waitFor();
    assert.ok(await p.locator('.quiz-prompt').evaluate(el=>document.activeElement===el));
    const helpBox=await help.boundingBox();
    assert.ok(helpBox.y>=0 && helpBox.y+helpBox.height<=640,'Help must be visible without looking below both options');
    assert.ok(await p.locator('.quiz-prompt').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=26));
    await snapshot('quiz-320');
    await btn('문제 듣기').click();
    const spoken=await p.evaluate(()=>window.spoken.at(-1));
    for(const text of [quiz.questions[0].prompt,...quiz.questions[0].options]) assert.ok(spoken.includes(text));
    await btn('그만 듣기').click();
    await p.getByRole('radio').nth(1-quiz.questions[0].answerIndex).check();
    await btn('답 확인하기').click();
    assert.ok(await p.locator('.answer-feedback').evaluate(el=>document.activeElement===el));
    await btn('해설 듣기').click();
    const correction=await p.evaluate(()=>window.spoken.at(-1));
    assert.ok(correction.includes(quiz.questions[0].options[quiz.questions[0].answerIndex]));
    assert.ok(correction.includes(quiz.questions[0].misconception));
    assert.ok(!correction.includes(quiz.questions[0].options[1-quiz.questions[0].answerIndex]));
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({pass:true,width:320,height:640,bodyY:y,bodyFont:font,helpBottom:helpBox.y+helpBox.height}));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

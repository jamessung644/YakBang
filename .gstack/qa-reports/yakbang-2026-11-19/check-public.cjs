// Read-only local guest journey. Own browser storage only; no account or personal information.
const { chromium } = require('/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const path = require('node:path');
const fs = require('node:fs');
const origin = 'http://127.0.0.1:4317/';
const shot = (p, name) => p.screenshot({path: path.join(__dirname, 'screenshots', name + '.png')});
(async () => {
 const b=await chromium.launch({executablePath:'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
 const results = {examples: [], quiz: [], errors: []};
 try {
  for(let run=1;run<=2;run++){
   const c=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const p=await c.newPage();p.setDefaultTimeout(12000);
   p.on('pageerror', e=>results.errors.push(e.message));
   p.on('response', async r=>{if(new URL(r.url()).pathname==='/api/quiz') results.quiz.push(r.status())});
   await p.goto(origin);
   const home=p.getByRole('navigation',{name:'주요 기능'});
   await home.waitFor();
   if(run===1)await shot(p,'home');
   const alarm=p.getByRole('link',{name:/복용 알람/}); await alarm.click();
   await p.getByRole('button',{name:/Google로 계속/}).waitFor();const guestAlarm={hash:new URL(p.url()).hash,text:await p.locator('main').innerText()};
   if(run===1)await shot(p,'guest-alarm');
   await p.getByRole('link',{name:'홈으로'}).click();
   await home.getByRole('link',{name:'문제 풀기'}).click();
   await p.getByRole('link',{name:/로그인 없이 예시 풀기/}).click();
   await p.getByRole('button',{name:'다음 설명 읽기'}).click();await p.getByRole('button',{name:'문제 풀어보기'}).click();
   await p.locator('.quiz-options,.quiz-preparing:not([aria-busy="true"])').first().waitFor({timeout:150000});
   if(!await p.getByRole('radio').count()){results.examples.push({run,guestAlarm,unavailable:await p.locator('main').innerText()});await shot(p,'public-unavailable');await c.close();continue;}
   await p.getByRole('button',{name:'잘 모르겠어요'}).click(); await p.getByRole('button',{name:'문제로 돌아가기'}).click();
   await p.getByRole('radio').first().check(); await p.getByRole('button',{name:'답 확인하기'}).click();
   if(await p.getByRole('button',{name:'다시 답해볼게요'}).count()){
    await p.getByRole('button',{name:'다시 답해볼게요'}).click();await p.getByRole('radio').nth(1).check();await p.getByRole('button',{name:'답 확인하기'}).click();
   }
   await p.getByRole('button',{name:'다음 문제'}).click();
   const before=await p.locator('.lesson-position').innerText(); const gaugeBefore=await p.getByRole('progressbar').getAttribute('aria-valuenow');
   if(run===1)await shot(p,'second-question');
   await p.reload(); await p.locator('.lesson-position').waitFor();
   const after=await p.locator('.lesson-position').innerText();const gaugeAfter=await p.getByRole('progressbar').getAttribute('aria-valuenow');
   if(run===1)await shot(p,'after-reload');
   results.examples.push({run,guestAlarm,before,gaugeBefore,after,gaugeAfter});
   await c.close();
  }
 }finally{await b.close();fs.writeFileSync(path.join(__dirname,'public-result.json'),JSON.stringify(results,null,2));console.log(results)}
})().catch(e=>{console.error(e.message);process.exitCode=1});

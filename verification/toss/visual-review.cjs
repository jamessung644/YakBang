/** Isolated visual review: no real account, medicine, upload, or database mutation. */
const { chromium } = require('/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const out = __dirname;
(async () => {
 const fixture = JSON.parse(await fs.readFile(path.resolve(out, '../yakbang/personal-learning-live.json'), 'utf8'));
 const plan = { startDate:'2026-11-07',daysSupply:7,dosesPerDay:2,unitsPerDose:1.5,unitLabel:'정',timezone:'Asia/Seoul',reminderTimes:['08:00','20:00'],reminderEnabled:true };
 let records = [{ itemSeq:fixture.itemSeq,itemName:fixture.material.lesson.subtitle,manufacturer:'공개 설명서 기반 UI 검증',ingredientLabel:null,createdAt:'2026-11-07T00:00:00Z',learnedAt:null,plan },{itemSeq:'999000002',itemName:'검증용 가상약 B',manufacturer:null,ingredientLabel:null,createdAt:'2026-11-07T00:00:00Z',learnedAt:null,plan:{...plan,reminderEnabled:false}}];
 const report={scope:'Fake session and intercepted API replay. Public medicine name is a layout fixture, not a real patient record. No real account/database mutation.',errors:[],states:[],requests:[]};
 const browser = await chromium.launch({headless:true,executablePath:'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
 const context = await browser.newContext({viewport:{width:320,height:740},timezoneId:'Asia/Seoul',isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const fulfill=(route,body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 await context.route('**/auth/v1/**',route=>fulfill(route,{}));
 await context.route('**/api/**',route=>{
  const r=route.request(), u=new URL(r.url()); report.requests.push(r.method()+' '+u.pathname);
  if(u.pathname==='/api/config')return fulfill(route,{supabaseUrl:'https://yakbang-fixture.example.invalid',supabaseAnonKey:'public-ui-test-placeholder'});
  if(u.pathname==='/api/my-medicines'&&r.method()==='GET')return fulfill(route,records);
  if(u.pathname==='/api/my-learning')return fulfill(route,fixture.material);
  if(u.pathname==='/api/my-learning/quiz')return fulfill(route,fixture.quiz);
  if(u.pathname==='/api/my-medicines/plan'){const b=r.postDataJSON(); records=records.map(m=>m.itemSeq===b.itemSeq?{...m,plan:b.plan}:m); return fulfill(route,records.find(m=>m.itemSeq===b.itemSeq));}
  report.errors.push('Unexpected blocked API '+r.method()+' '+u.pathname);return fulfill(route,{error:'Blocked during visual review'},500);
 });
 await context.addInitScript(()=>{
  const encode=x=>btoa(JSON.stringify(x)),exp=Math.floor(Date.now()/1000)+90*86400;
  const user={id:'00000000-0000-4000-a000-000000000001',aud:'authenticated',email:'review@example.invalid',app_metadata:{provider:'google',providers:['google']},user_metadata:{},role:'authenticated',created_at:'2026-11-07T00:00:00Z'};
  localStorage.setItem('yakbang.auth',JSON.stringify({access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:user.id,exp})}.test-only-signature`,refresh_token:'not-real-refresh',expires_at:exp,expires_in:90*86400,token_type:'bearer',user}));
  localStorage.setItem('pillosuffer.learn.largeText','true');
 });
 const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>report.errors.push(e.message));
 await page.clock.setFixedTime(new Date('2026-11-07T03:00:00Z'));
 const go=async h=>{await page.evaluate(hash=>location.hash=hash,h);await page.waitForTimeout(150)};
 const snap=async name=>{
  await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(80);
  const metrics=await page.evaluate(()=>{
   const selectors=['.home-action','.wallet-name','.wallet-name strong','.wallet-balance','.wallet-medicine','.scan-kind button','.scan-button','.reminder-toggle','.reminder-toggle input','.reminder-times input','.button','.quiz-option'];
   return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,largeText:document.documentElement.dataset.textSize,elements:selectors.flatMap(s=>[...document.querySelectorAll(s)].map(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e),b=getComputedStyle(e,'::before');return {selector:s,text:e.textContent?.trim().slice(0,100),x:r.x,y:r.y,width:r.width,height:r.height,fontSize:c.fontSize,lineHeight:c.lineHeight,color:c.color,background:c.backgroundColor,checked:e.checked,pseudo:{width:b.width,height:b.height,transform:b.transform,background:b.backgroundColor}}}))};
  });
  report.states.push({name,...metrics});await page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
 };
 try {
  await page.goto('http://127.0.0.1:4317/#home');await page.locator('.wallet-medicine').first().waitFor();
  await snap('review-home-large-320');
  await page.setViewportSize({width:390,height:844});await snap('review-home-large-390');
  await go('account');await page.getByRole('button',{name:'큰 글씨',exact:true}).click();await go('home');await snap('review-home-normal-390');
  await go('account');await page.getByRole('button',{name:'큰 글씨',exact:true}).click();await page.setViewportSize({width:320,height:740});
  await go('scan');await page.getByRole('heading',{name:'무엇을 찍을까요?',exact:true}).waitFor();await snap('review-scan-large-320');
  await page.getByLabel('약 사진 앨범',{exact:true}).setInputFiles(path.resolve(out,'../yakbang/photo-synthetic.png'));await page.getByRole('button',{name:'사진 읽기',exact:true}).waitFor();await snap('review-photo-large-320');
  await go('reminders');await page.locator('.reminder-toggle').first().waitFor();await snap('review-reminders-on-large-320');
  await page.locator('.reminder-toggle input').first().uncheck();await snap('review-reminders-off-large-320');
  await go('questions');await snap('review-questions-large-320');
  await go('my-lesson/'+fixture.itemSeq);await page.locator('.reading-body').waitFor();await snap('review-lesson-large-320');
  await page.getByRole('button',{name:'다음 설명 읽기',exact:true}).click();await page.getByRole('button',{name:'문제 풀어보기',exact:true}).click();await page.getByRole('radio').first().waitFor();
  await snap('review-quiz-large-320');
  await page.getByRole('radio').nth(1-fixture.quiz.questions[0].answerIndex).check();await snap('review-quiz-selected-large-320');
  await page.getByRole('button',{name:'답 확인하기',exact:true}).click();await page.locator('.answer-feedback').waitFor();await snap('review-feedback-large-320');
  report.passed=report.errors.length===0&&report.states.every(s=>s.scrollWidth<=s.viewport+1);
 } catch(e){report.errors.push(String(e));report.passed=false;await page.screenshot({path:path.join(out,'review-failure.png'),fullPage:true}).catch(()=>{});}
 await fs.writeFile(path.join(out,'visual-review.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({passed:report.passed,errors:report.errors,states:report.states.map(({name,viewport,scrollWidth})=>({name,viewport,scrollWidth}))},null,2));
})();

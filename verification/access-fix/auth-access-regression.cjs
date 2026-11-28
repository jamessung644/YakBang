const { chromium } = require('/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises'); const assert = require('node:assert/strict');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const user = { id: '00000000-0000-4000-a000-000000000001', aud: 'authenticated', email: 'fixture@example.invalid', app_metadata: {provider:'google'}, user_metadata: {}, role:'authenticated', created_at: new Date().toISOString() };
function session(expired=false, second=false){const owner=second?{...user,id:'00000000-0000-4000-a000-000000000002'}:user; const exp=Math.floor(Date.now()/1000)+(expired?-3600:86400);return {access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:owner.id,exp})}.fixture`,refresh_token:second?'fixture-second':'fixture-only',expires_at:exp,expires_in:86400,token_type:'bearer',user:owner};}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
 const report={scope:'Isolated fake auth and intercepted APIs. No real account/database writes.',checks:[],errors:[]};
 for(const scenario of ['config-stall','refresh-stall','api-stall','old-session-401']){
  console.log('Checking',scenario);
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}); let recover=false, held=[];const requests=[];const original=session(scenario==='refresh-stall');
  await context.addInitScript(data=>localStorage.setItem('yakbang.auth',JSON.stringify(data)),original);
  const json=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  await context.route('**/api/**',route=>{
   const path=new URL(route.request().url()).pathname;requests.push(path);
   if(path==='/api/config'){
    if(scenario==='config-stall'&&!recover){held.push(route);return;}
    return json(route,{supabaseUrl:'https://yakbang-auth-fixture.example.invalid',supabaseAnonKey:'fixture-not-real'});
   }
   if(path==='/api/medicines/search' && !recover){held.push(route);return;}
   return json(route,[]);
  });
  await context.route('**/auth/v1/**',route=>{
   requests.push(new URL(route.request().url()).pathname);
   if(scenario==='refresh-stall'&&!recover){held.push(route);return;}
   return json(route,session());
  });
  const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));await page.clock.install();await page.goto('http://127.0.0.1:4317/#interactions');
  if(scenario==='config-stall'||scenario==='refresh-stall'){
   await page.getByText('잠시만 기다려 주세요.',{exact:true}).waitFor();
   if(scenario==='refresh-stall' && !requests.includes('/auth/v1/token')) await page.waitForRequest('**/auth/v1/token?grant_type=refresh_token');
   await page.clock.runFor(13000);
   await page.getByRole('button',{name:'다시 연결',exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('yakbang.auth'))),'temporary error preserves stored session');
   await page.screenshot({path:`verification/access-fix/${scenario}-retry.png`,fullPage:true});
   recover=true;
   await page.getByRole('button',{name:'다시 연결',exact:true}).evaluate(button=>{button.click();button.click();});
   for(const route of held){await json(route,new URL(route.request().url()).pathname==='/api/config'?{supabaseUrl:'https://yakbang-auth-fixture.example.invalid',supabaseAnonKey:'fixture-not-real'}:session()).catch(()=>{});}held=[];
   await page.clock.runFor(10000);
   await page.getByLabel('음식',{exact:true}).waitFor();
   assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('yakbang.auth'))));
   await page.screenshot({path:`verification/access-fix/${scenario}-recovered.png`,fullPage:true});
   report.checks.push(`${scenario}: bounded error, stored session preserved, repeated retry clicks recover to interaction form`);
  }else{
   await page.getByLabel('음식',{exact:true}).waitFor();
   if(!await page.getByRole('button',{name:'이름으로 찾기',exact:true}).isVisible())await page.getByRole('button',{name:'약 약 선택',exact:true}).click();
   await page.getByRole('button',{name:'이름으로 찾기',exact:true}).click();await page.getByLabel('약 이름',{exact:true}).fill('가상약');await page.getByRole('button',{name:'약 찾기',exact:true}).click();
   if(scenario==='api-stall'){
    await page.clock.runFor(41000);await page.getByRole('alert').filter({hasText:'연결이 지연'}).waitFor();
    assert.ok(await page.evaluate(()=>Boolean(localStorage.getItem('yakbang.auth'))));
    recover=true;await page.getByRole('button',{name:'약 찾기',exact:true}).click();await page.getByText('일치하는 약을 찾지 못했어요.',{exact:true}).waitFor();
    report.checks.push('api-stall: busy state clears after deadline, session retained, same form can retry');
   }else{
    const second=session(false,true);await page.evaluate(data=>localStorage.setItem('yakbang.auth',JSON.stringify(data)),second);
    for(const route of held)await json(route,{message:'expired old test session'},401);held=[];
    await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('yakbang.auth')).user.id),second.user.id);
    report.checks.push('old-session-401: stale request rejection does not clear a later stored login');
   }
  }
  for(const route of held)await route.abort().catch(()=>{});await context.close();
 }
 await browser.close();assert.deepEqual(report.errors,[]);report.passed=true;await fs.writeFile('verification/access-fix/auth-access-regression.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1;});

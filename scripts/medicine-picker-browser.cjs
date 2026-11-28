/** Isolated UI fixture: intercepted APIs/auth, no real account or DB writes. */
const { chromium } = require('/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const out = path.resolve(process.env.VERIFICATION_DIR || 'verification/medicine-picker');
const report = { checkedAt: new Date().toISOString(), scope: 'UI fixture only: synthetic session, intercepted APIs, no real writes or medical advice.', scenarios: [], errors: [] };
(async () => {
 await fs.mkdir(out, {recursive:true});
 const previous = JSON.parse(await fs.readFile('verification/yakbang/photo-medicine-live.json','utf8'));
 const tylenol = {...previous.detail,itemSeq:'900000001',itemName:'타이레놀정500밀리그람(아세트아미노펜)',manufacturer:'UI 검증 자료',ingredientLabel:'UI 검증용 성분',ingredientEng:['fixture'],sections:{},sourceUrl:null};
 const medium = {...tylenol,itemSeq:'900000002',itemName:'가나다라마바사아정500mg'};
 const long = {...tylenol,itemSeq:'900000003',itemName:'매우긴제품명의잘림여부를검증하는가상의서방정500mg'};
 const last = {...tylenol,itemSeq:'900000099',itemName:'마지막검증정250mg'};
 const items = [tylenol,medium,long,...Array.from({length:7},(_,i)=>({...tylenol,itemSeq:`90000002${i}`,itemName:`검증용${i+1}번정100mg`})),last];
 const browser = await chromium.launch({headless:true,executablePath:'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
 try {
 for (const width of [320,390]) for (const textSize of ['normal','large']) {
  const result = {width,textSize,measurements:[],selectedIds:[]}; report.scenarios.push(result);
  const context = await browser.newContext({viewport:{width,height:width===320?740:844},serviceWorkers:'block'});
  const fulfill=(route,data)=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  await context.route('**/auth/v1/**',route=>fulfill(route,{}));
  await context.route('**/api/**',route=>{
   const req=route.request(), url=new URL(req.url()); assert.equal(req.method(),'GET','No writes');
   if(url.pathname==='/api/config') return fulfill(route,{supabaseUrl:'https://ui-test.supabase.co',supabaseAnonKey:'ui-only-placeholder'});
   if(url.pathname==='/api/my-medicines') return fulfill(route,items.map(item=>({...item,createdAt:new Date().toISOString(),learnedAt:null,plan:null})));
   if(url.pathname==='/api/medicines/search') return fulfill(route,items);
   if(url.pathname==='/api/medicines/detail') {const id=url.searchParams.get('id');result.selectedIds.push(id);const item=items.find(item=>item.itemSeq===id);assert.ok(item);return fulfill(route,item);}
   throw new Error(`Unexpected ${url.pathname}`);
  });
  await context.addInitScript(()=>{
   const enc=v=>btoa(JSON.stringify(v)), user={id:'00000000-0000-4000-a000-000000000001',aud:'authenticated',email:'ui-test@example.invalid',app_metadata:{provider:'google',providers:['google']},user_metadata:{},role:'authenticated',created_at:new Date().toISOString()};
   localStorage.setItem('yakbang.auth',JSON.stringify({access_token:`${enc({alg:'HS256',typ:'JWT'})}.${enc({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})}.ui-test-signature`,refresh_token:'fake',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:'bearer',user}));
  });
  const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>report.errors.push(error.message));
  await page.goto('http://127.0.0.1:4317/#interactions');
  await page.locator('.interaction-options .scan-product').first().waitFor();
  await page.evaluate(size=>{document.documentElement.dataset.textSize=size},textSize);
  const shot=async name=>{await page.evaluate(()=>window.scrollTo(0,0));await page.waitForTimeout(100);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No document overflow');await page.screenshot({path:path.join(out,`${name}-${width}-${textSize}.png`),fullPage:true});};
  const select=async item=>{
   if(!await page.locator('.interaction-options').count()) await page.locator('.interaction-drug-select').click();
   await page.locator('.interaction-options').getByRole('button',{name:`${item.itemName}, ${item.manufacturer}`,exact:true}).click();
   await page.waitForFunction(name=>document.querySelector('.interaction-drug-select')?.getAttribute('aria-label')===`약 선택, ${name}`,item.itemName);await page.waitForTimeout(150);
  };
  const metrics=()=>page.evaluate(()=>{
   const line=document.querySelector('.interaction-drug-select .medicine-label-name'),span=line.firstElementChild,strength=document.querySelector('.interaction-drug-select .medicine-label-strength');
   const r=span.getBoundingClientRect(),sr=strength?.getBoundingClientRect();
   return {name:span.textContent,strength:strength?.textContent,nameFont:parseFloat(getComputedStyle(span).fontSize),nameLineHeight:parseFloat(getComputedStyle(span).lineHeight),nameHeight:r.height,nameWidth:r.width,available:line.clientWidth,lineTop:r.top,strengthTop:sr?.top,strengthFont:strength?parseFloat(getComputedStyle(strength.firstElementChild).fontSize):null,headerFont:getComputedStyle(document.querySelector('.phone-header h1')).fontSize,foodFont:getComputedStyle(document.querySelector('#interaction-food')).fontSize,overflow:line.dataset.overflow,fields:[...document.querySelectorAll('.interaction-field')].map(el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,height:r.height}})};
  });
  const scrollList=async source=>{
   const list=page.locator('.interaction-options');
   const before=await list.evaluate(el=>({height:el.clientHeight,scrollHeight:el.scrollHeight,top:el.scrollTop,overflow:getComputedStyle(el).overflowY}));
   assert.equal(before.overflow,'auto');assert.ok(before.height<=360&&before.scrollHeight>before.height);
   await list.focus();await list.press('End');await page.waitForTimeout(250);
   const after=await list.evaluate(el=>el.scrollTop);assert.ok(after>before.top,`${source} keyboard scroll`);
   await list.getByRole('button',{name:`${last.itemName}, ${last.manufacturer}`,exact:true}).click();
   await page.waitForFunction(name=>document.querySelector('.interaction-drug-select')?.getAttribute('aria-label')===`약 선택, ${name}`,last.itemName);
   result[`${source}Scroll`]={...before,after,bottomSelected:true};
  };
  await shot('picker');await scrollList('saved');
  await select(tylenol);const short=await metrics();result.measurements.push(short);
  assert.equal(short.name,'타이레놀정');assert.equal(short.strength,'500mg');assert.ok(short.nameHeight<=short.nameLineHeight+1);assert.ok(short.strengthTop>=short.lineTop+short.nameHeight);assert.ok(short.nameWidth<=short.available+1);assert.equal(short.fields[0].y,short.fields[1].y);assert.equal(short.fields[0].height,short.fields[1].height);
  await shot('tylenol');
  await select(medium);const fit=await metrics();result.measurements.push(fit);
  assert.ok(fit.nameFont<short.nameFont,'Longer name shrinks');assert.equal(fit.headerFont,short.headerFont);assert.equal(fit.foodFont,short.foodFont);assert.equal(fit.strengthFont,short.strengthFont);assert.ok(fit.nameFont>=(textSize==='large'?18:16));await shot('fitted-name');
  await select(long);const lengthy=await metrics();result.measurements.push(lengthy);assert.ok(lengthy.nameFont>=(textSize==='large'?18:16));assert.equal(lengthy.overflow,'true');
  const horizontal=await page.locator('.interaction-drug-select .medicine-label-name').evaluate(el=>{el.scrollLeft=el.scrollWidth;return el.scrollLeft});assert.ok(horizontal>0,'Very long name horizontally accessible');await shot('long-name');
  await page.locator('.interaction-drug-select').click();await page.getByRole('button',{name:'이름으로 찾기',exact:true}).click();await page.getByLabel('약 이름',{exact:true}).fill('검증');await page.getByRole('button',{name:'약 찾기',exact:true}).click();await page.locator('.interaction-options .scan-product').last().waitFor();await scrollList('search');assert.equal(result.selectedIds.at(-1),last.itemSeq);
  await context.close();
 }
 assert.deepEqual(report.errors,[]);report.passed=true;
 }catch(error){report.passed=false;report.failure=error.stack;throw error}
 finally{await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));await browser.close()}
 console.log(JSON.stringify(report,null,2));
})().catch(error=>{console.error(error);process.exitCode=1});

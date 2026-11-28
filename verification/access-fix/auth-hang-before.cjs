const { chromium } = require('/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const fs = require('node:fs/promises');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
  const report={scope:'Isolated fake expired session; no real user, auth server or database requests',cases:[]};
  for(const scenario of ['config-never-responds','refresh-never-responds']){
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    let refreshRequests=0; const blocked=[];
    await context.route('**/api/**',route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/api/config'){
        if(scenario==='config-never-responds'){blocked.push(route);return;}
        return route.fulfill({contentType:'application/json',body:JSON.stringify({supabaseUrl:'https://yakbang-auth-fixture.example.invalid',supabaseAnonKey:'fixture-not-real'})});
      }
      return route.fulfill({contentType:'application/json',body:'[]'});
    });
    await context.route('**/auth/v1/**',route=>{refreshRequests++;blocked.push(route);});
    if(scenario==='refresh-never-responds')await context.addInitScript(()=>{
      const user={id:'00000000-0000-4000-a000-000000000001',aud:'authenticated',email:'fixture@example.invalid',app_metadata:{provider:'google'},user_metadata:{},created_at:new Date().toISOString()};
      const encode=v=>btoa(JSON.stringify(v));const exp=Math.floor(Date.now()/1000)-3600;
      localStorage.setItem('yakbang.auth',JSON.stringify({access_token:`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:user.id,exp})}.fixture`,refresh_token:'fixture-only',expires_at:exp,expires_in:3600,token_type:'bearer',user}));
    });
    const page=await context.newPage();await page.clock.install();
    await page.goto('http://127.0.0.1:4317/#interactions');
    await page.getByText('잠시만 기다려 주세요.',{exact:true}).waitFor();
    await page.clock.fastForward(120000);
    const body=await page.locator('main').innerText();
    const row={scenario,simulatedElapsedMs:120000,refreshRequests,body,stuck:body==='잠시만 기다려 주세요.'};
    report.cases.push(row); await page.screenshot({path:`verification/access-fix/${scenario}-before.png`});
    for(const route of blocked)await route.abort().catch(()=>{});await context.close();
  }
  await browser.close();await fs.writeFile('verification/access-fix/auth-hang-before.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
})();

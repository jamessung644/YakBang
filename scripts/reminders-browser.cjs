/** Isolated reminder lifecycle with mock native and notification ports, no OS alarm or account write. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/Users/sungsuhan/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const base = process.env.APP_URL || 'http://127.0.0.1:4317';
const html = `<!doctype html><html lang="ko"><meta charset="UTF-8"><div id="root"></div><script type="module">
import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;
const React=(await import('/node_modules/.vite/deps/react.js')).default;
const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
const {ReminderMonitor}=await import('/src/components/ReminderSettings.tsx');
function Harness(){const[props,setProps]=React.useState({medicines:[],userId:undefined,loading:true});window.__render=setProps;return React.createElement(ReminderMonitor,props)}
createRoot(document.getElementById('root')).render(React.createElement(Harness));
</script></html>`;
const nativeStub = `export const reminderRuntime=()=>window.__runtime;
export const syncNativeReminders=async(items,now,current)=>{if(current&&!current())return{status:'cancelled',count:0};window.__native.sync++;return{status:'scheduled',count:items.length,scheduledThrough:null,hasMore:false}};
export const clearNativeReminders=async()=>{window.__native.clear++};
export const requestNativeReminderPermission=async()=>({display:'granted'});
export const requestExactReminderPermission=async()=>({exact_alarm:'granted'});`;

(async()=>{
  const report={scope:'Isolated React ReminderMonitor with mocked native/Notification ports. It verifies lifecycle and visible state, not real iOS/Android delivery.',checks:[],errors:[]};
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/Users/sungsuhan/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  await context.route('**/reminders-test',route=>route.fulfill({contentType:'text/html',body:html}));
  await context.route('**/src/lib/native-reminders.ts*',route=>route.fulfill({contentType:'text/javascript',body:nativeStub}));
  await context.addInitScript(()=>{
    window.__runtime='ios';window.__native={sync:0,clear:0};window.__now=Date.parse('2026-11-07T00:00:00Z');
    const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[window.__now]))}static now(){return window.__now}};
    window.__notifications=[];window.__permissionRequests=0;
    Object.defineProperty(window,'Notification',{configurable:true,value:{permission:'granted',requestPermission:async()=>{window.__permissionRequests++;return'granted'}}});
    const worker={showNotification:async(title,options)=>window.__notifications.push({title,...options}),getNotifications:async()=>[]};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{register:async()=>worker,ready:Promise.resolve(worker),getRegistration:async()=>worker}});
  });
  const item={itemSeq:'202106092',plan:{startDate:'2026-11-07',daysSupply:3,reminderTimes:['08:00'],timezone:'Asia/Taipei',reminderEnabled:true}};
  try{
    const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
    await page.goto(base+'/reminders-test');await page.waitForFunction(()=>typeof window.__render==='function');
    assert.deepEqual(await page.evaluate(()=>window.__native),{sync:0,clear:0});
    report.checks.push('Initial unknown authentication/loading does not cancel existing OS alarms.');
    await page.evaluate(med=>window.__render({userId:'A',medicines:[med],loading:false}),item);
    await page.waitForFunction(()=>window.__native.sync===1);
    await page.evaluate(()=>window.__render({userId:'A',medicines:[],loading:true}));
    await page.waitForTimeout(30);
    assert.deepEqual(await page.evaluate(()=>window.__native),{sync:1,clear:0});
    report.checks.push('Loading or failed medicine reads preserve alarms instead of reconciling an empty list.');
    await page.evaluate(()=>window.__render({userId:'B',medicines:[],loading:true}));
    await page.waitForFunction(()=>window.__native.clear===1);
    await page.evaluate(med=>window.__render({userId:'B',medicines:[med],loading:false}),item);
    await page.waitForFunction(()=>window.__native.sync===2);
    await page.evaluate(()=>window.__render({userId:undefined,medicines:[],loading:false}));
    await page.waitForFunction(()=>window.__native.clear===2);
    report.checks.push('Known account switch cancels old alarms; explicit logout cancels and removes session deduplication.');
    const web=await context.newPage();web.on('pageerror',e=>report.errors.push(e.message));await web.addInitScript(()=>window.__runtime='web');
    await web.goto(base+'/reminders-test');await web.waitForFunction(()=>typeof window.__render==='function');
    await web.evaluate(med=>window.__render({userId:'A',medicines:[med],loading:false}),item);
    await web.getByRole('alert').waitFor();await web.waitForFunction(()=>window.__notifications.length===1);
    await web.getByRole('button',{name:'알람 안내 닫기'}).click();
    await web.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await web.waitForTimeout(30);
    assert.equal(await web.evaluate(()=>window.__notifications.length),1);
    assert.equal(await web.getByRole('alert').count(),0);
    assert.equal(await web.evaluate(()=>window.__permissionRequests),0);
    assert.equal(await web.evaluate(()=>window.__notifications[0].title),'약 복용 시간');
    assert.doesNotMatch(JSON.stringify(await web.evaluate(()=>window.__notifications)),/202106092|itemSeq|Taipei|userId/);
    report.checks.push('Current-minute foreground alarm shows once with generic text, no automatic permission request or drug data.');
    await web.evaluate(()=>{window.__now=Date.parse('2026-11-07T00:20:00Z');document.dispatchEvent(new Event('visibilitychange'))});await web.waitForTimeout(30);
    assert.equal(await web.evaluate(()=>window.__notifications.length),1);
    report.checks.push('Returning after a missed time does not replay old alarms.');
    await web.evaluate(()=>window.__render({userId:undefined,medicines:[],loading:false}));await web.waitForTimeout(30);
    assert.equal(await web.evaluate(()=>localStorage.getItem('yakbang.reminders.delivered-minute')),null);
    assert.deepEqual(report.errors,[]);report.passed=true;
  }catch(error){report.passed=false;report.failure=String(error);process.exitCode=1}
  finally{await fs.mkdir('verification/yakbang',{recursive:true});await fs.writeFile('verification/yakbang/reminders-browser.json',JSON.stringify(report,null,2)+'\n');await browser.close();console.log(JSON.stringify(report,null,2))}
})();

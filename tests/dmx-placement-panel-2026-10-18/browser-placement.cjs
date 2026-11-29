const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{launch,delay}=require('../dmx-ui-round3-2026-10-18/browser-driver.cjs')
const out=path.resolve(process.env.LIGHTING_QA_OUT||path.join(__dirname,'evidence/placement'));fs.mkdirSync(out,{recursive:true})
async function run(){const b=await launch(),results=[];const ev=s=>b.evaluate(s),dispatch=(m,d={},v={})=>ev(`window.__dispatch(${JSON.stringify(m)},${JSON.stringify(d)},${JSON.stringify(v)})`)
async function swipe(reverse){const r=await ev(`(()=>{const r=document.querySelector('.placement-preview-strip').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`),y=r.y+r.height/2,start=reverse?r.x+24:r.x+r.width-24,end=reverse?r.x+r.width-24:r.x+24,p=x=>({id:1,x,y,radiusX:2,radiusY:2,force:1})
 await b.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});await b.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p(start)]});for(let i=1;i<=10;i++){await b.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p(start+(end-start)*i/10)]});await delay(16)}await b.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await delay(220)}
 async function readCue(){return ev(`(()=>{
  const p=window.__lightingQa.page
  const caption=document.querySelector('.overview-selected-caption')
  return {
   id:p.data.selectedFixtureId,
   address:p.data.currentRodSelectedAddress||'',
   previewAddress:(p.data.previewItems||[]).find(item=>item.id===p.data.selectedFixtureId)?.addressText||'',
   caption:caption?caption.textContent.trim():'',
   captions:document.querySelectorAll('.overview-selected-caption').length,
   ticks:document.querySelectorAll('.overview-tick-selected').length,
  }
 })()`)}
try{for(const profile of [{width:390,height:844,theme:'light'},{width:320,height:568,theme:'dark'},{width:568,height:320,theme:'dark'}]){
 await b.viewport(profile.width,profile.height,profile.theme);await b.navigate({page:'layout',theme:profile.theme,fixture:'export-dense'});await delay(100)
 await ev(`(()=>{const p=window.__lightingQa.page,l=JSON.parse(JSON.stringify(p._layout));l.positionsById={};p._fixtures.slice(0,60).forEach((f,i)=>l.positionsById[f.stableId]={rodId:l.internalRods[0].id,t:(i+1)/61});l.positionsById[p._fixtures[60].stableId]={rodId:l.frontRods[0].id,t:.4};p._layout=l;p.saveLayoutOnly(l);p._activeRodId=l.internalRods[0].id;p.setData({selectedFixtureId:''});p.updateLayoutData()})()`)
 await dispatch('openPlacementPanel');await delay(260)
 const center=await ev(`(()=>{const n=document.querySelector('.context-selector'),a=[...n.children].map(c=>c.getBoundingClientRect());return(Math.min(...a.map(r=>r.left))+Math.max(...a.map(r=>r.right)))/2})()`);assert(Math.abs(center-profile.width/2)<1,'project name and arrow centered independently from share button')
 await ev(`(()=>{const p=window.__lightingQa.page;window.__previewPatches=[];window.__scrollSamples=[];const sd=p.setData.bind(p);p.setData=(patch,cb)=>{window.__previewPatches.push(JSON.parse(JSON.stringify(patch)));sd(patch,cb)};const n=document.querySelector('.placement-preview-strip');n.addEventListener('scroll',()=>window.__scrollSamples.push({time:performance.now(),left:n.scrollLeft}));window.__beforePreview={positions:JSON.stringify(p._layout.positionsById),checks:JSON.stringify(p._scheme.checksById),writes:window.__lightingQa.events.writes.length,selected:p.data.selectedFixtureId}})()`)
 await swipe(false)
 const forward=await ev('({samples:window.__scrollSamples.slice(),patches:window.__previewPatches.slice(),left:document.querySelector(".placement-preview-strip").scrollLeft,selected:window.__lightingQa.page.data.selectedFixtureId})');assert(forward.left>60,'real touch scroll moves dense strip');assert.equal(forward.selected,'','swiping cannot select a fixture');assert(forward.samples.every((s,i,a)=>i===0||s.left>=a[i-1].left-2),'forward motion does not jump backwards')
 assert(forward.patches.every(p=>!Object.hasOwn(p,'previewScrollLeft')),'native scroll cannot feed back scroll-left commands')
 await ev('window.__scrollSamples=[]');await swipe(true)
 const backward=await ev('({samples:window.__scrollSamples.slice(),left:document.querySelector(".placement-preview-strip").scrollLeft})');assert(backward.left<forward.left-20,'reverse touch moves the strip back');assert(backward.samples.every((s,i,a)=>i===0||s.left<=a[i-1].left+2),'reverse motion does not jump forwards')
 const chosen=await ev(`(()=>{const strip=document.querySelector('.placement-preview-strip'),r=strip.getBoundingClientRect(),n=[...strip.querySelectorAll('.preview-light-column')].find(n=>{const q=n.getBoundingClientRect();return q.left>=r.left+8&&q.right<=r.right-8});if(!n)throw Error('No visible selectable fixture');const id=n.dataset.fixtureId;n.click();return id})()`);await delay(100);assert(chosen,'preview uses a stable fixture id')
 const selected=await ev(`(()=>{const p=window.__lightingQa.page,n=document.querySelector('.overview-tick-selected');return{id:p.data.selectedFixtureId,tickLeft:n?parseFloat(n.style.left):null,expectedT:p.data.previewItems.find(i=>i.id===p.data.selectedFixtureId)?.t,preview:document.querySelectorAll('.preview-light-selected').length,chip:document.querySelectorAll('.fixture-address-selected').length,positions:JSON.stringify(p._layout.positionsById),checks:JSON.stringify(p._scheme.checksById),writes:window.__lightingQa.events.writes.length,before:window.__beforePreview,errors:window.__facts().runtimeErrors}})()`)
 assert.equal(selected.id,chosen);assert(selected.tickLeft!==null&&Math.abs(selected.tickLeft-selected.expectedT*100)<.001);assert.equal(selected.preview,1);assert.equal(selected.chip,1);assert.equal(selected.positions,selected.before.positions);assert.equal(selected.checks,selected.before.checks);assert.equal(selected.writes,selected.before.writes);assert.deepEqual(selected.errors,[])
 const cue=await readCue()
 assert.equal(cue.id,chosen)
 assert.equal(cue.address,cue.previewAddress)
 assert.equal(cue.caption,'已选 '+cue.address)
 assert.equal(cue.captions,1)
 assert.equal(cue.ticks,1)
 const file=path.join(out,'selected-'+profile.width+'.png');await b.screenshot(file);results.push({profile,center,forward,backward,chosen,selected,file});console.log('PASS actual bidirectional dense scroll and synchronized selection '+profile.width)
 const next=await ev('(()=>{const s=document.querySelector(".placement-preview-strip"),r=s.getBoundingClientRect(),n=[...s.querySelectorAll(".preview-light-column")].find(n=>n.dataset.fixtureId!=='+JSON.stringify(chosen)+'&&(()=>{const q=n.getBoundingClientRect();return q.left>=r.left+8&&q.right<=r.right-8})());if(!n)throw Error("No second visible fixture");n.click();return n.dataset.fixtureId})()');await delay(80)
 const changed=await readCue()
 assert.equal(changed.id,next)
 assert.notEqual(changed.id,chosen)
 assert.equal(changed.address,changed.previewAddress)
 assert.equal(changed.caption,'已选 '+changed.address)
 assert.equal(changed.captions,1)
 assert.equal(changed.ticks,1)
 await dispatch('onSelectRod',{rodId:await ev('String(window.__lightingQa.page._layout.frontRods[0].id)')})
 const cleared=await readCue()
 assert.equal(cleared.id,next)
 assert.equal(cleared.address,'')
 assert.equal(cleared.captions,0)
 assert.equal(cleared.ticks,0)
 }}finally{fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify({runAt:new Date().toISOString(),nativeRuntime:false,physicalDevice:false,results},null,2));await b.close()}}
run().catch(e=>{console.error(e);process.exitCode=1})

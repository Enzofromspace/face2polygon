import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
try {
 const page=await browser.newPage({viewport:{width:1280,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('console',msg=>{if(msg.type()==='error')console.log('browser console:',msg.text().slice(0,300));});
 await page.goto(process.env.APP_URL||'http://127.0.0.1:5173/?backend=wasm');
 await page.screenshot({path:'/tmp/face2polygon-initial.png',fullPage:true});
 for(const name of ['Fox','Metal','Fawkes','Dalí','Solid face','Your face']) {
   const button=page.getByRole('button',{name,exact:true}); await button.click();
   assert.equal(await button.getAttribute('aria-pressed'),'true');
   assert.equal(await page.locator('.mask-option[aria-pressed=true]').count(),1);
 }
 const detail = page.getByRole('slider');
 assert.equal(await detail.getAttribute('max'), '100');
 await detail.fill('80');
 assert.equal(await detail.getAttribute('aria-valuetext'), '80% detail');
 await page.getByRole('button',{name:'Fox',exact:true}).click();
 assert.equal(await detail.getAttribute('max'), '2');
 await detail.fill('2');
 await page.getByRole('button',{name:'Your face',exact:true}).click();
 assert.equal(await detail.inputValue(), '80');
 await detail.focus(); await page.keyboard.press('ArrowRight');
 assert.equal(await detail.inputValue(), '81');
 await page.getByRole('button',{name:'Solid face',exact:true}).click();
 assert.equal(await page.getByRole('slider').count(),0);
 assert.equal(await page.getByRole('button',{name:'Camera colors',exact:true}).getAttribute('aria-pressed'),'true');
 await page.getByRole('button',{name:'Custom color',exact:true}).click();
 const hex=page.getByRole('textbox',{name:'Hex',exact:true});
 await hex.fill('#AbC'); await hex.blur(); assert.equal(await hex.inputValue(),'#aabbcc');
 const picker=page.getByLabel('Face color picker'); assert.equal(await picker.inputValue(),'#aabbcc');
 await hex.fill('#1'); assert.equal(await hex.getAttribute('aria-invalid'),'true');
 assert.equal(await picker.inputValue(),'#aabbcc');
 await picker.fill('#336699'); assert.equal(await hex.inputValue(),'#336699');
 await page.getByRole('button',{name:'Your face',exact:true}).click();
 await page.getByRole('button',{name:'Solid face',exact:true}).click();
 assert.equal(await hex.inputValue(),'#336699');
 await page.getByRole('button',{name:'Your face',exact:true}).click();
 await page.getByRole('button',{name:'Enable camera'}).click();
 const monitor=setInterval(async()=>{console.log('Status:',await page.getByRole('status').textContent().catch(()=>''),await page.getByRole('alert').allTextContents().catch(()=>[]));},10000);
 monitor.unref();
 await page.getByRole('button',{name:'Stop camera'}).waitFor({timeout:120000}).catch(async e=>{console.log(await page.locator('body').innerText());throw e;});
 await page.getByRole('status').filter({hasText:/Looking for a head|Tracking primary head/}).waitFor({timeout:120000});
 console.log('Real model warmup and fake-webcam inference passed:',await page.getByRole('status').textContent());
 await page.getByRole('button',{name:'Transparent',exact:true}).click();
 await page.waitForTimeout(1500);
 const alpha=await page.locator('canvas').evaluate(c=>c.getContext('2d').getImageData(0,0,1,1).data[3]);
 assert.equal(alpha,0);
 await page.getByRole('button',{name:'Stop camera'}).click();
 assert.equal(await page.locator('video').evaluate(v=>v.srcObject),null);
 assert.deepEqual(errors,[]);
 console.log('Transparent background and stream cleanup passed.');
 // Exercise polygon rendering in the browser with controlled landmark geometry.
 if(!process.env.APP_URL) {
 const meshResult=await page.evaluate(async()=>{
   const {PolygonMesh}=await import('/src/mesh.ts');
   const {PolygonMask}=await import('/src/masks.ts');
   const points=new Float32Array(136);
   for(let i=0;i<68;i++){points[i*2]=320+100*Math.cos(i*2.4);points[i*2+1]=260+100*Math.sin(i*2.4);}
   points.set([260,220],72);points.set([380,220],90);points.set([320,380],16);
   const mesh=new PolygonMesh();mesh.update({box:{x1:200,y1:80,x2:440,y2:400,score:1},points,visibility:new Uint8Array(68).fill(2)},0,33);
   const frame=new ImageData(640,480);for(let i=0;i<frame.data.length;i+=4){frame.data.set([160,120,90,255],i);}
   const c=document.querySelector('canvas');const ctx=c.getContext('2d');ctx.clearRect(0,0,640,480);mesh.draw(ctx,frame,false);
   const data=ctx.getImageData(0,0,640,480).data;let opaque=0;for(let i=3;i<data.length;i+=4)if(data[i])opaque++;
   const overlay = new PolygonMask();
   overlay.update({box:{x1:200,y1:80,x2:440,y2:400,score:1},points,visibility:new Uint8Array(68).fill(2)},33);
   const masks=[];
   for(const id of ['fox','metal','fawkes','dali']) {
     ctx.clearRect(0,0,640,480); const facets=overlay.draw(ctx,id,0,false);
     const pixels=ctx.getImageData(0,0,640,480).data;
     let covered=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i])covered++;
     masks.push({id,facets,covered,corner:pixels[3],image:c.toDataURL()});
   }
   overlay.reset();ctx.clearRect(0,0,640,480);
   const resetFacets=overlay.draw(ctx,'fox',0,false);
   return {opaque,corner:data[3],facets:mesh.triangles.length/3,masks,resetFacets};
 });
 assert.ok(meshResult.opaque>10000);assert.equal(meshResult.corner,0);console.log('Polygon rendering passed.');
 assert.equal(meshResult.resetFacets,0);
 assert.equal(new Set(meshResult.masks.map(m=>m.image)).size,4);
 for(const mask of meshResult.masks){assert.ok(mask.covered>10000);assert.equal(mask.corner,0);assert.ok(mask.facets>30);}
 console.log('Four distinct mask overlays and tracking reset passed.');
 }
}finally{await browser.close();}

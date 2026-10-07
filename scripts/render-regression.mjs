import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
    const page = await browser.newPage();
    await page.goto(process.env.APP_URL || 'http://127.0.0.1:5173/');
    const report = await page.evaluate(async () => {
        const { PolygonPreview } = await import('/src/runtime/preview.ts');
        const canvas = document.createElement('canvas');
        canvas.width = 640; canvas.height = 480;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const points = new Float32Array(136);
        for (let i = 0; i < 68; i++) {
            points[i * 2] = 240 + 70 * Math.cos(i * 2.4);
            points[i * 2 + 1] = 240 + 90 * Math.sin(i * 2.4);
        }
        points.set([180, 200], 72); points.set([300, 200], 90); points.set([240, 350], 16);
        const head = { points, box: { x1: 140, y1: 80, x2: 340, y2: 370, score: 1 }, visibility: new Uint8Array(68).fill(2) };
        const move = dx => ({ ...head,
            box: { ...head.box, x1: head.box.x1 + dx, x2: head.box.x2 + dx },
            points: points.map((v, i) => v + (i % 2 === 0 ? dx : 0)) });
        const frame = color => {
            const image = new ImageData(640, 480);
            for (let i = 0; i < image.data.length; i += 4) image.data.set([...color, 255], i);
            return image;
        };
        const first = frame([160, 120, 90]), second = frame([20, 190, 230]);
        const pixels = () => ctx.getImageData(0, 0, 640, 480).data;
        const check = (ok, message) => { if (!ok) throw new Error(message); };
        const equal = (a, b) => a.every((v, i) => v === b[i]);
        let sequences = 0;
        const times = [];
        for (const mask of ['default', 'fox', 'metal', 'fawkes', 'dali']) {
            for (const transparent of [false, true]) {
                for (const detail of [0, 1, 2]) {
                    const preview = new PolygonPreview();
                    const settings = { mask, transparent, detail, faceDetail: detail * 50, debug: false };
                    const render = (h, image, now, switched = false) => preview.render(ctx, image, { head: h, switched, ms: 33 }, now, settings);
                    check(render(head, first, 100).facets > 0, `${mask}: initial render empty`);
                    const initial = pixels();
                    render(null, second, 133);
                    check(equal(initial, pixels()), `${mask}: dropout mixed image/geometry or changed smoothing`);
                    render(move(210), second, 166, true);
                    check(equal(initial, pixels()), `${mask}: isolated jump changed visible frame`);
                    const bad = { ...head, points: points.slice() }; bad.points[0] = 10000;
                    render(bad, second, 199);
                    check(equal(initial, pixels()), `${mask}: finite invalid landmark rendered`);
                    const recovered = render(move(8), second, 232);
                    check(recovered.status === 'Tracking primary head', `${mask}: failed to recover`);
                    check(!equal(initial, pixels()), `${mask}: valid movement never rendered`);
                    render(null, first, 733);
                    const cleared = pixels();
                    check(transparent ? cleared.every(v => v === 0) : equal(cleared, first.data), `${mask}: lost face did not clear`);
                    check(render(move(210), second, 766).facets > 0, `${mask}: reacquisition empty`);
                    for (let i = 0; i < 20; i++) {
                        const start = performance.now();
                        render(move(210 + Math.sin(i / 3) * 10), second, 800 + i * 33);
                        times.push(performance.now() - start);
                    }
                    sequences++;
                }
            }
        }
        // Settings remain usable during recovery, including switching renderers.
        const preview = new PolygonPreview();
        const settings = { mask: 'default', transparent: false, detail: 0, faceDetail: 25, debug: false };
        preview.render(ctx, first, { head, switched: false, ms: 33 }, 100, settings);
        const changed = preview.render(ctx, second, { head: null, switched: false, ms: 33 }, 133,
            { ...settings, mask: 'fox', transparent: true });
        check(changed.facets > 0 && pixels()[3] === 0, 'controls did not apply during recovery');
        const { solidHead, frontPose } = await import('/tests/solid-fixture.ts');
        const { SolidFace } = await import('/src/solid-face.ts');
        const solidTimes = [], poseTimes = [], drawTimes = [], defaultTimes = [];
        for (const transparent of [false,true]) for (const colorSource of ['camera','custom']) {
            const preview = new PolygonPreview();
            const settings = { mask:'solid',transparent,detail:0,faceDetail:25,debug:false,colorSource,customColor:'#cc8855' };
            const render = (head, image, now, switched=false, options=settings) => preview.render(ctx,image,{head,switched,ms:33},now,options);
            const head = solidHead();
            check(render(head,first,100).facets>50,'solid: initial shell empty');
            const initial=pixels();
            render(null,second,133);check(equal(initial,pixels()),'solid: dropout changed matched frame');
            const bad=solidHead();bad.visibility.fill(0);
            render(bad,second,166);check(equal(initial,pixels()),'solid: failed pose changed matched frame');
            render(bad,second,700);
            check(transparent ? pixels().every(v=>v===0) : equal(pixels(),second.data),'solid: failed pose did not expire');
            check(render(head,first,733).facets>0,'solid: pose did not recover');
            for (let i=0;i<30;i++) {
                const moved=solidHead({...frontPose,yaw:Math.sin(i/10)*.65,pitch:Math.sin(i/12)*.35,roll:Math.sin(i/8)*.2});
                const start=performance.now();
                const result=render(moved,first,766+i*33);
                solidTimes.push(performance.now()-start);
                check(result.facets>0,'solid: moderate turn lost shell');
            }
            const held=pixels();
            render(null,second,1756);check(equal(held,pixels()),'solid: hold resampled colors');
            const changed=render(null,second,1789,false,{...settings,colorSource:'custom',customColor:'#3355cc'});
            check(changed.facets>0 && !equal(held,pixels()),'solid: color control failed during hold');
            render(solidHead({...frontPose,x:500}),second,1822,true);
            const switched=render(solidHead({...frontPose,x:500}),second,1855,true);
            check(switched.status==='Tracking primary head','solid: subject switch did not reset');
            const reacquired=pixels();
            const clean=new PolygonPreview();clean.render(ctx,second,{head:solidHead({...frontPose,x:500}),switched:false,ms:33},1855,settings);
            check(equal(reacquired,pixels()),'solid: subject switch retained pose or color history');
            check(canvas.toDataURL('image/png').startsWith('data:image/png;base64,'),'solid: PNG export failed');
            if (transparent) check(pixels()[3]===0,'solid: PNG canvas lost transparency');
            render(null,first,2400);
            check(transparent ? pixels().every(v=>v===0) : equal(pixels(),first.data),'solid: prolonged dropout did not clear');
        }
        // Compare both face modes with the same landmarks, colors, and background.
        const defaultPreview=new PolygonPreview();
        for (let i=0;i<30;i++) {
            const head=solidHead({...frontPose,yaw:Math.sin(i/10)*.65,pitch:Math.sin(i/12)*.35,roll:Math.sin(i/8)*.2});
            const start=performance.now();
            defaultPreview.render(ctx,first,{head,switched:false,ms:33},100+i*33,{mask:'default',transparent:false,faceDetail:25,detail:0,debug:false});
            defaultTimes.push(performance.now()-start);
        }
        // Both halves of each eye remain visible in the frontal pose.
        ctx.clearRect(0,0,640,480);
        const front=new SolidFace();front.update(solidHead(),33);front.draw(ctx,first,false,'custom','#829477');
        const frontPixels=pixels();
        for (const cx of [frontPose.x-frontPose.scale*.485,frontPose.x+frontPose.scale*.485]) for (const offset of [-3,3]) {
            const at=(Math.round(frontPose.y+offset)*640+Math.round(cx))*4;
            check(frontPixels[at]<40 && frontPixels[at+3]===255,'solid: shell occluded eye marking');
        }
        const solid=new SolidFace();
        for (let i=0;i<60;i++) {
            const start=performance.now();solid.update(solidHead({...frontPose,yaw:Math.sin(i/20)*.6}),33);
            const fitted=performance.now();solid.draw(ctx,first,false,'camera','#829477');
            poseTimes.push(fitted-start);drawTimes.push(performance.now()-fitted);
        }
        const stats = values => { values.sort((a,b)=>a-b); return {medianMs:values[Math.floor(values.length/2)],p95Ms:values[Math.floor(values.length*.95)]}; };
        times.sort((a, b) => a - b);
        return { defaultFace:stats(defaultTimes), solid:stats(solidTimes), solidPose:stats(poseTimes), solidDraw:stats(drawTimes), sequences, frames: times.length, renderMedianMs: times[Math.floor(times.length / 2)], renderP95Ms: times[Math.floor(times.length * 0.95)] };
    });
    console.log('Matched-frame dropout, outlier, recovery, mask/detail/background regression checks passed:', report);
    // A repeatable contact sheet for inspecting depth, silhouette, and articulation.
    await page.evaluate(async () => {
        const { SolidFace } = await import('/src/solid-face.ts');
        const { solidHead, frontPose } = await import('/tests/solid-fixture.ts');
        document.body.innerHTML = '';
        document.body.style.cssText = 'margin:0;padding:20px;display:grid;grid-template-columns:repeat(3,320px);gap:16px;background:#111511;color:#eff2e6;font:14px Arial';
        for (const [label,yaw,pitch,open,blink] of [['Front',0,0,0,0],['Turn left',-.65,0,0,0],['Turn right',.65,0,0,0],['Speaking',0,0,1,0],['Nod + speech',.35,.4,.6,0],['Blink + brows',0,0,0,1]]) {
            const card=document.createElement('div'),canvas=document.createElement('canvas');
            canvas.width=640;canvas.height=480;canvas.style.cssText='width:320px;height:240px;transform:none;background:#20261d';
            card.textContent=label;card.append(canvas);document.body.append(card);
            const face=new SolidFace();face.update(solidHead({...frontPose,yaw,pitch}),33);
            Object.assign(face.expression,{open,jaw:open,blinkLeft:blink,blinkRight:blink,browLeft:blink,browRight:blink});
            face.draw(canvas.getContext('2d'),new ImageData(640,480),false,'custom','#829477');
        }
    });
    await page.setViewportSize({width:1040,height:580});
    await page.screenshot({path:'/tmp/face2polygon-solid-views.png',fullPage:true});

} finally {
    await browser.close();
}

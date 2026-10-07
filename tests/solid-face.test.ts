import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitPose, readExpression, neutralExpression, deformShell, shellVertices, normalizeHex, SolidFace, faceLandmarks, project } from '../src/solid-face';
import { frontPose, solidHead } from './solid-fixture';

test('weak-perspective fit recovers independent rotations, scale, and position', () => {
    for (const yaw of [-.69,0,.69]) for (const pitch of [-.43,0,.43]) for (const roll of [-.4,0,.4]) {
        const expected={...frontPose,yaw,pitch,roll,scale:85,x:260,y:170};
        const actual=fitPose(solidHead(expected));assert.ok(actual,JSON.stringify(expected));
        for (const key of ['yaw','pitch','roll','scale','x','y'] as const) assert.ok(Math.abs(actual[key]-expected[key])<.005,`${key}: ${actual[key]} vs ${expected[key]}`);
        const e=readExpression(solidHead(expected),actual);
        for (const key of ['open','smile','jaw','blinkLeft','blinkRight','browLeft','browRight'] as const) assert.ok(Math.abs(e[key])<.001,`${key}: ${e[key]}`);
        assert.ok(Math.abs(e.width-1)<.001);
    }
});

test('rigid planes stay identical while mouth, jaw, eyes, and brows respond', () => {
    const pose={...frontPose,yaw:.5,pitch:.25,roll:-.15};
    const head=solidHead(pose);
    const move=(id:number,x:number,y:number)=>head.points.set(project([faceLandmarks[id][0]+x,faceLandmarks[id][1]+y,faceLandmarks[id][2]],pose).slice(0,2),id*2);
    move(66,0,.3);move(48,-.06,-.04);move(54,.06,-.04);
    for (const id of [37,38]) move(id,0,.065);
    for (const id of [40,41]) move(id,0,-.065);
    for (const id of [17,18,19,20,21]) move(id,0,-.1);
    const fitted=fitPose(head)!;assert.ok(fitted);
    assert.ok(Math.abs(fitted.yaw-pose.yaw)<.001,'expressions must not drive head pose');
    const e=readExpression(head,fitted);
    assert.ok(e.open>.59 && e.open<.61);assert.ok(e.width>1.16);assert.ok(e.smile>0);
    assert.ok(e.blinkLeft>.9);assert.ok(e.blinkRight<.001);assert.ok(e.browLeft>.5);
    const vertices=deformShell(e);
    assert.deepEqual(vertices.slice(0,35),shellVertices.slice(0,35));
    assert.ok(vertices[45][1]>shellVertices[45][1]);
    const wide=deformShell({...neutralExpression(),open:1,jaw:1});
    assert.ok(wide[52][1]>wide[45][1],'lower chin must stay below open mouth');
    assert.equal(vertices.length,shellVertices.length);
});

test('unreliable anchors reject pose; occluded expressions hold their previous values', () => {
    const missing=solidHead();missing.visibility.fill(0);assert.equal(fitPose(missing),null);
    const corrupt=solidHead();corrupt.points[60]=NaN;assert.equal(fitPose(corrupt),null);
    const bad=solidHead();bad.points[60]+=200;assert.equal(fitPose(bad),null);
    const profile=solidHead({...frontPose,yaw:1.1});assert.equal(fitPose(profile),null);
    const hidden=solidHead();hidden.visibility[66]=1;
    const previous={...neutralExpression(),open:.7,jaw:.7};
    assert.equal(readExpression(hidden,frontPose,previous).open,.7);
});

test('updates smooth pose, reject bad fits without mutation, and reset all movement', () => {
    const face=new SolidFace();assert.equal(face.update(solidHead(),33),true);
    const old=face.pose!.x;assert.equal(face.update(solidHead({...frontPose,x:340}),16),true);
    assert.ok(face.pose!.x>old && face.pose!.x<340);
    const before=structuredClone(face.pose),bad=solidHead();bad.visibility.fill(0);
    assert.equal(face.update(bad,33),false);assert.deepEqual(face.pose,before);
    face.reset();assert.equal(face.pose,null);assert.deepEqual(face.expression,neutralExpression());
});

test('hex colors normalize without accepting incomplete or invalid input', () => {
    assert.equal(normalizeHex('#AbC'),'#aabbcc');assert.equal(normalizeHex(' 829477 '),'#829477');
    for (const value of ['','#12','#abcdefg','#12345g','red']) assert.equal(normalizeHex(value),null);
});

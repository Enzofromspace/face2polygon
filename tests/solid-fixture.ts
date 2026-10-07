import { faceLandmarks, project, type HeadPose } from '../src/solid-face';
import type { HeadResult } from '../src/hrffa/types';
export const frontPose: HeadPose = {yaw:0,pitch:0,roll:0,scale:105,x:320,y:195};
export function solidHead(pose: HeadPose = frontPose): HeadResult {
    const points=new Float32Array(faceLandmarks.flatMap(point=>project(point,pose).slice(0,2)));
    return {points,visibility:new Uint8Array(68).fill(2),box:{x1:pose.x-pose.scale*1.4,y1:pose.y-pose.scale*1.5,x2:pose.x+pose.scale*1.4,y2:pose.y+pose.scale*1.8,score:1}};
}

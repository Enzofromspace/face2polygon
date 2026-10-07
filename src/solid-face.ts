import type { HeadResult } from './hrffa/types';

export type Vec3 = [number, number, number];
export interface HeadPose { yaw: number; pitch: number; roll: number; scale: number; x: number; y: number }
export interface Expression {
    open: number; width: number; smile: number; jaw: number;
    blinkLeft: number; blinkRight: number; browLeft: number; browRight: number;
}
export type ColorSource = 'camera' | 'custom';
export const neutralExpression = (): Expression => ({ open: 0, width: 1, smile: 0, jaw: 0, blinkLeft: 0, blinkRight: 0, browLeft: 0, browRight: 0 });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const radians = (degrees: number) => degrees * Math.PI / 180;

export function normalizeHex(value: string): string | null {
    const hex = value.trim().replace(/^#/, '');
    if (/^[\da-f]{3}$/i.test(hex)) return `#${[...hex].map(c => c + c).join('').toLowerCase()}`;
    return /^[\da-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

// Right-handed model coordinates: x right, y down, z toward the camera.
export function rotate([x, y, z]: Vec3, pose: HeadPose): Vec3 {
    const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch);
    const cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
    const xx = cy * x + sy * z, zz = -sy * x + cy * z;
    const yy = cp * y - sp * zz;
    return [cr * xx - sr * yy, sr * xx + cr * yy, sp * y + cp * zz];
}
export function project(point: Vec3, pose: HeadPose): Vec3 {
    const [x, y, z] = rotate(point, pose);
    return [pose.x + pose.scale * x, pose.y + pose.scale * y, z];
}

// A generic 68-point reference, shared by pose fitting and expression measurements.
// These proportions are deliberately fixed, not calibrated from a moving subject.
export const faceLandmarks: Vec3[] = Array.from({ length: 68 }, () => [0, 0, 0]);
for (let i = 0; i <= 16; i++) {
    const angle = Math.PI * i / 16;
    faceLandmarks[i] = [-Math.cos(angle), .05 + 1.33 * Math.sin(angle), -.08];
}
for (const [start, sign] of [[17, -1], [22, 1]]) {
    for (let i = 0; i < 5; i++) faceLandmarks[start + i] = [sign * (.73 - i * .12), -.25 - Math.sin(i / 4 * Math.PI) * .07, .22];
}
[[0,-.12,.32],[0,.05,.44],[0,.22,.56],[0,.4,.67],[-.22,.49,.32],[-.12,.55,.4],[0,.57,.44],[.12,.55,.4],[.22,.49,.32]].forEach((p, i) => { faceLandmarks[27+i] = p as Vec3; });
for (const [start, cx] of [[36, -.485], [42, .485]]) {
    [[-.235,0],[-.12,-.07],[.12,-.07],[.235,0],[.12,.07],[-.12,.07]].forEach(([x,y], i) => { faceLandmarks[start+i] = [cx+x,y,.2]; });
}
const lips = [[-.36,.82],[-.22,.76],[-.1,.75],[0,.77],[.1,.75],[.22,.76],[.36,.82],[.22,.9],[.1,.93],[0,.94],[-.1,.93],[-.22,.9],[-.27,.82],[-.12,.805],[0,.805],[.12,.805],[.27,.82],[.12,.835],[0,.835],[-.12,.835]];
lips.forEach(([x,y], i) => { faceLandmarks[48+i] = [x,y,.23]; });
export const poseAnchorIds = [36,39,42,45,27,28,29,30,31,33,35];

// Solve a tiny damped normal equation; no general-purpose 3D or vision dependency.
function solve(matrix: number[][], rhs: number[]): number[] | null {
    const a = matrix.map((row, i) => [...row, rhs[i]]), n = rhs.length;
    for (let c = 0; c < n; c++) {
        let pivot = c;
        for (let r = c+1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
        if (Math.abs(a[pivot][c]) < 1e-10) return null;
        [a[c],a[pivot]] = [a[pivot],a[c]];
        const divisor = a[c][c];
        for (let j = c; j <= n; j++) a[c][j] /= divisor;
        for (let r = 0; r < n; r++) if (r !== c) {
            const factor = a[r][c];
            for (let j = c; j <= n; j++) a[r][j] -= factor * a[c][j];
        }
    }
    return a.map(row => row[n]);
}
const pack = (p: HeadPose) => [p.yaw,p.pitch,p.roll,Math.log(p.scale),p.x,p.y];
const unpack = (p: number[]): HeadPose => ({ yaw:p[0],pitch:p[1],roll:p[2],scale:Math.exp(p[3]),x:p[4],y:p[5] });

export function fitPose(head: HeadResult, previous?: HeadPose): HeadPose | null {
    if (head.points.length !== 136 || !head.points.every(Number.isFinite)) return null;
    const ids = poseAnchorIds.filter(id => head.visibility[id] > 0);
    if (ids.length < 6 || !ids.some(i => i === 36 || i === 39) || !ids.some(i => i === 42 || i === 45) || !ids.includes(30)) return null;
    const dx = head.points[90] - head.points[72], dy = head.points[91] - head.points[73];
    const span = Math.hypot(dx,dy);
    if (span < 5) return null;
    const initial = { yaw:0,pitch:0,roll:Math.atan2(dy,dx),scale:span/1.44,x:(head.points[72]+head.points[90])/2,y:(head.points[73]+head.points[91])/2 };
    const weights = ids.flatMap(id => [1,1].map(() => head.visibility[id] === 2 ? 1 : .2));
    const residual = (p: number[]) => ids.flatMap(id => {
        const v = project(faceLandmarks[id], unpack(p));
        return [(v[0]-head.points[id*2])/span,(v[1]-head.points[id*2+1])/span];
    });
    const cost = (r: number[]) => r.reduce((sum,v,i) => sum+weights[i]*v*v,0);
    let best: number[] | null = null, bestCost = Infinity;
    // A fresh eye-line seed also allows recovery from a bad previous local fit.
    for (const seed of previous ? [previous, initial] : [initial]) {
        let p = pack(seed), r = residual(p), score = cost(r), damping = .001;
        for (let iteration = 0; iteration < 16; iteration++) {
            const jacobian = p.map((_, j) => {
                const step = j < 4 ? .0001 : .01, q = [...p]; q[j] += step;
                return residual(q).map((v,i) => (v-r[i])/step);
            });
            const normal = p.map((_,j) => p.map((_,k) => r.reduce((sum,__,i) => sum+weights[i]*jacobian[j][i]*jacobian[k][i],0) + (j === k ? damping * (j < 4 ? 1 : 1/(span*span)) : 0)));
            const delta = solve(normal, p.map((_,j) => -r.reduce((sum,v,i) => sum+weights[i]*jacobian[j][i]*v,0)));
            if (!delta) break;
            const q = p.map((v,i) => v+delta[i]);
            q[0] = clamp(q[0], -radians(55), radians(55)); q[1] = clamp(q[1], -radians(40), radians(40));
            q[3] = clamp(q[3], Math.log(span/3), Math.log(span*2));
            const next = residual(q), nextCost = cost(next);
            if (nextCost < score) {
                p=q; r=next; damping=Math.max(1e-7,damping*.3);
                if (score-nextCost < 1e-10) { score=nextCost; break; }
                score=nextCost;
            } else damping *= 10;
        }
        if (score < bestCost) { best=p; bestCost=score; }
    }
    if (!best || !best.every(Number.isFinite) || Math.sqrt(bestCost/weights.reduce((a,b)=>a+b,0)) > .085) return null;
    const pose = unpack(best);
    if (Math.abs(pose.yaw) > radians(48) || Math.abs(pose.pitch) > radians(33)) return null;
    return pose;
}

export function readExpression(head: HeadResult, pose: HeadPose, previous = neutralExpression()): Expression {
    // Invert only the projected model x/y basis at each feature's reference depth.
    // This removes pose/scale before measuring expression, including during turns.
    const u = rotate([1,0,0],pose), v = rotate([0,1,0],pose), det = u[0]*v[1]-u[1]*v[0];
    if (Math.abs(det) < .3) return previous;
    const local = (id: number) => {
        const base = faceLandmarks[id], expected = project(base,pose);
        const dx=(head.points[id*2]-expected[0])/pose.scale, dy=(head.points[id*2+1]-expected[1])/pose.scale;
        return [base[0]+(dx*v[1]-dy*v[0])/det,base[1]+(dy*u[0]-dx*u[1])/det];
    };
    const visible = (ids: number[]) => ids.every(id => head.visibility[id] === 2);
    const result = { ...previous };
    if (visible([48,54,62,66])) {
        const l=local(48),r=local(54),top=local(62),bottom=local(66);
        result.open=clamp((bottom[1]-top[1]-.03)/.5,0,1);
        result.width=clamp((r[0]-l[0])/.72,.65,1.35);
        result.smile=clamp(((top[1]+bottom[1])/2-(l[1]+r[1])/2)/.16,-1,1);
        result.jaw=result.open;
    }
    for (const [start, blink, brow, browIds] of [[36,'blinkLeft','browLeft',[17,18,19,20,21]], [42,'blinkRight','browRight',[22,23,24,25,26]]] as const) {
        if (visible([start+1,start+2,start+4,start+5])) {
            const gap=(local(start+4)[1]+local(start+5)[1]-local(start+1)[1]-local(start+2)[1])/2;
            result[blink]=clamp(1-gap/.14,0,1);
        }
        if (visible([...browIds])) result[brow]=clamp(browIds.reduce((sum,id)=>sum+faceLandmarks[id][1]-local(id)[1],0)/5/.18,-.5,1);
    }
    return result;
}

type Facet = { indices: [number,number,number]; material: 'skin' | 'mouth' | 'eye' | 'brow' };
const xs = [-1,-.7,-.35,0,.35,.7,1];
const rows = [ // y, half-width, center depth
    [-1.05,.35,.02],[-.82,.75,.12],[-.4,.94,.22],[0,1,.27],[.4,.92,.67],
    [.79,.85,.24],[.86,.8,.22],[1.12,.6,.08],[1.38,.22,-.08],
];
export const shellVertices: Vec3[] = rows.flatMap(([y,w,z],row) => xs.map((x,col): Vec3 => {
    let depth = -.12 + (z+.12)*(1-Math.abs(x));
    if (row === 4 && col !== 3) depth = Math.min(depth,.24);
    return [x*w, y, depth];
}));
// Mouth corners share positions; the center separates during speech.
for (const row of [5,6]) for (const col of [2,4]) shellVertices[row*7+col] = [(col===2 ? -1 : 1)*.36,.82,.2];
shellVertices[5*7+3]=[0,.805,.25]; shellVertices[6*7+3]=[0,.835,.25];
const shellFacets: Facet[] = [];
for (let r=0;r<8;r++) for (let c=0;c<6;c++) {
    const a=r*7+c,b=a+1,d=a+7,e=d+1;
    const material = r===5 && (c===2 || c===3) ? 'mouth' : 'skin';
    shellFacets.push({indices:[a,b,e],material},{indices:[a,e,d],material});
}
export function deformShell(expression: Expression): Vec3[] {
    return shellVertices.map(([x,y,z],i) => {
        const row=Math.floor(i/7),col=i%7;
        if (row < 5) return [x,y,z];
        if ((row===5 || row===6) && col>=2 && col<=4) {
            const corner = col!==3;
            return [x*expression.width, y + (corner ? -expression.smile*.1 + expression.open*.08 : row===5 ? -expression.open*.035 : expression.open*.38), z - (row===6 && !corner ? expression.jaw*.04 : 0)];
        }
        const weight = row===5 ? .1 : row===6 ? .35 : row===7 ? .8 : 1;
        // A restrained hinge rotation around the rear of the jaw.
        const angle=expression.jaw*.4*weight, yy=y-.4, zz=z+.9;
        return [x,y+(Math.cos(angle)*yy+Math.sin(angle)*zz-yy),z+(-Math.sin(angle)*yy+Math.cos(angle)*zz-zz)];
    });
}
function surfaceDepth(x: number,y: number): number {
    for (const {indices} of shellFacets) {
        const [a,b,c]=indices.map(i=>shellVertices[i]);
        const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
        if (Math.abs(d)<1e-8) continue;
        const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d;
        const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
        if (u>=-1e-5 && v>=-1e-5 && u+v<=1.00001) return u*a[2]+v*b[2]+(1-u-v)*c[2]+.015;
    }
    return .25;
}
function geometry(expression: Expression) {
    const vertices=deformShell(expression), facets=[...shellFacets];
    const patch = (points: number[][], material: 'eye'|'brow') => {
        const start=vertices.length;
        points.forEach(([x,y])=>vertices.push([x,y,surfaceDepth(x,y)]));
        for (let i=1;i<points.length-1;i++) facets.push({indices:[start,start+i,start+i+1],material});
    };
    for (const [cx,blink,brow] of [[-.485,expression.blinkLeft,expression.browLeft],[.485,expression.blinkRight,expression.browRight]]) {
        const gap=.065*(1-blink)+.006, by=-.27-brow*.07;
        patch([[cx-.23,0],[cx,-gap],[cx+.23,0],[cx,gap]],'eye');
        patch([[cx-.23,by],[cx+.23,by-.015],[cx+.23,by+.02],[cx-.23,by+.035]],'brow');
    }
    return {vertices,facets};
}

export class SolidFace {
    pose: HeadPose | null = null;
    expression = neutralExpression();
    private colors = new Map<number,number[]>();
    reset() { this.pose=null; this.expression=neutralExpression(); this.colors.clear(); }
    update(head: HeadResult, elapsed: number): boolean {
        const next=fitPose(head,this.pose ?? undefined);
        if (!next) return false;
        const expression=readExpression(head,next,this.expression), dt=clamp(elapsed,0,250);
        const alpha=(ms:number)=>1-Math.exp(-dt/ms);
        if (!this.pose) { this.pose=next; this.expression=expression; return true; }
        const rollDelta=Math.atan2(Math.sin(next.roll-this.pose.roll),Math.cos(next.roll-this.pose.roll));
        next.roll=this.pose.roll+rollDelta;
        for (const key of Object.keys(next) as (keyof HeadPose)[]) this.pose[key]+=(next[key]-this.pose[key])*alpha(60);
        for (const key of Object.keys(expression) as (keyof Expression)[]) this.expression[key]+=(expression[key]-this.expression[key])*alpha(key.startsWith('brow') ? 80 : 25);
        return true;
    }
    draw(ctx: CanvasRenderingContext2D, frame: ImageData, debug: boolean, source: ColorSource, hex: string, updateColors=true): number {
        if (!this.pose) return 0;
        const {vertices,facets}=geometry(this.expression), points=vertices.map(p=>project(p,this.pose!));
        const custom=normalizeHex(hex) ?? '#829477';
        const base=[1,3,5].map(i=>parseInt(custom.slice(i,i+2),16));
        const visible=facets.map((facet,index)=> {
            const [a,b,c]=facet.indices.map(i=>points[i]);
            const ab=[(b[0]-a[0])/this.pose!.scale,(b[1]-a[1])/this.pose!.scale,b[2]-a[2]],ac=[(c[0]-a[0])/this.pose!.scale,(c[1]-a[1])/this.pose!.scale,c[2]-a[2]];
            const normal=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
            return {...facet,index,a,b,c,normal,depth:(a[2]+b[2]+c[2])/3};
        }).filter(f=>f.normal[2]>1e-7);
        const skin = visible.filter(f => f.material === 'skin');
        // Surface markings render after the shell, avoiding centroid-sort artifacts
        // where a large cheek triangle would cover half an eye. Check their centers
        // against the shell so a far-side feature cannot show through the nose.
        const ordered = visible.filter(f => {
            if (f.material !== 'eye' && f.material !== 'brow') return true;
            const x=(f.a[0]+f.b[0]+f.c[0])/3, y=(f.a[1]+f.b[1]+f.c[1])/3;
            return !skin.some(({a,b,c}) => {
                const d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);
                if (Math.abs(d)<1e-8) return false;
                const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/d;
                const v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/d;
                return u>=0 && v>=0 && u+v<=1 && u*a[2]+v*b[2]+(1-u-v)*c[2]>f.depth+.035;
            });
        }).sort((a,b)=>Number(a.material==='eye' || a.material==='brow')-Number(b.material==='eye' || b.material==='brow') || a.depth-b.depth);
        for (const f of ordered) {
            let color=base;
            if (f.material==='skin' && source==='camera') {
                if (updateColors || !this.colors.has(f.index)) {
                    const x=clamp(Math.round((f.a[0]+f.b[0]+f.c[0])/3),0,frame.width-1),y=clamp(Math.round((f.a[1]+f.b[1]+f.c[1])/3),0,frame.height-1);
                    const offset=(y*frame.width+x)*4,old=this.colors.get(f.index);
                    this.colors.set(f.index,[0,1,2].map(c=>old ? old[c]*.65+frame.data[offset+c]*.35 : frame.data[offset+c]));
                }
                color=this.colors.get(f.index)!;
            }
            const length=Math.hypot(...f.normal),light=clamp(.78+(-.3*f.normal[0]-.4*f.normal[1]+.6*f.normal[2])/length*.35,.52,1.08);
            const fill=f.material==='skin' ? `rgb(${color.map(c=>Math.round(clamp(c*light,0,255))).join(',')})` : f.material==='mouth' ? '#251b20' : '#18201c';
            ctx.beginPath();ctx.moveTo(f.a[0],f.a[1]);ctx.lineTo(f.b[0],f.b[1]);ctx.lineTo(f.c[0],f.c[1]);ctx.closePath();
            ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=debug ? (f.material==='skin' ? '#b8ff60' : '#70dbff') : fill;ctx.lineWidth=debug ? .7 : .45;ctx.stroke();
        }
        if (debug) {
            for (const id of poseAnchorIds) {
                const [x,y]=project(faceLandmarks[id],this.pose);ctx.fillStyle='#ff795b';ctx.beginPath();ctx.arc(x,y,2,0,Math.PI*2);ctx.fill();
            }
            points.slice(35,49).forEach(([x,y])=>{ctx.fillStyle='#70dbff';ctx.beginPath();ctx.arc(x,y,1.5,0,Math.PI*2);ctx.fill();});
        }
        return ordered.length;
    }
}

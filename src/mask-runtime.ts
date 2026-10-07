/** Shared by image2polygon and face2polygon. Keep dependency-free; sync with npm run sync:runtime. */
export type Vec3 = [number, number, number];
export type Triangle = [number, number, number];
export interface Pose { yaw: number; pitch: number; roll: number; scale: number; x: number; y: number }
export const expressionKeys = ['open', 'width', 'smile', 'jaw', 'blinkLeft', 'blinkRight', 'browLeft', 'browRight'] as const;
export type ExpressionKey = typeof expressionKeys[number];
export type Expression = Record<ExpressionKey, number>;
export const neutralExpression = (): Expression => ({ open: 0, width: 1, smile: 0, jaw: 0, blinkLeft: 0, blinkRight: 0, browLeft: 0, browRight: 0 });
export interface Mask {
  format: 'image2polygon.mask'; version: 1; name: string;
  vertices: Vec3[]; triangles: Triangle[]; colors: string[];
  anchors: Record<'leftEye' | 'rightEye' | 'nose' | 'chin', Vec3>;
  targets: Record<ExpressionKey, Vec3[]>;
}
export const MAX_MASK_BYTES = 2 * 1024 * 1024;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fail = (message: string): never => { throw new Error(message); };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const vector = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 20);
export function validateMask(value: unknown): Mask {
  if (!record(value) || value.format !== 'image2polygon.mask') return fail('Choose an exported mask JSON, not a project file.');
  if (value.version !== 1) return fail('Unsupported mask version. Export this mask with a compatible editor.');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) return fail('Mask name must contain 1–80 characters.');
  const { vertices, triangles, colors, anchors, targets } = value;
  if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 2048 || !vertices.every(vector)) return fail('Mask vertices must be finite 3D coordinates (maximum 2,048 vertices).');
  if (!Array.isArray(triangles) || triangles.length < 1 || triangles.length > 4096) return fail('Mask must contain 1–4,096 triangles.');
  for (const t of triangles) {
    if (!Array.isArray(t) || t.length !== 3 || !t.every(i => Number.isInteger(i) && i >= 0 && i < vertices.length) || new Set(t).size !== 3) return fail('A triangle references an invalid vertex.');
    const [a,b,c] = t.map(i => vertices[i]);
    const area = (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    if (area <= 1e-8) return fail('The mesh has a folded or collapsed triangle. Undo the last shape edit before exporting.');
  }
  if (!Array.isArray(colors) || colors.length !== triangles.length || !colors.every(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))) return fail('Each triangle needs a six-digit hex color.');
  if (!record(anchors) || !['leftEye','rightEye','nose','chin'].every(k => vector(anchors[k]))) return fail('Mask attachment anchors are missing or invalid.');
  const left=anchors.leftEye as Vec3,right=anchors.rightEye as Vec3;
  if (Math.hypot(right[0]-left[0],right[1]-left[1]) < .1) return fail('Eye attachment anchors must be separated.');
  if (!record(targets) || !expressionKeys.every(k => Array.isArray(targets[k]) && (targets[k] as unknown[]).length === vertices.length && (targets[k] as unknown[]).every(vector))) return fail('Expression targets must match the mask vertices.');
  // Rebuild the contract: unknown object properties never enter the renderer or persistence.
  return {format:'image2polygon.mask',version:1,name:value.name.trim(),vertices:vertices.map(v=>[...v]),triangles:triangles.map(t=>[...t] as Triangle),colors:[...colors],anchors:Object.fromEntries(['leftEye','rightEye','nose','chin'].map(k=>[k,[...(anchors[k] as Vec3)]])) as Mask['anchors'],targets:Object.fromEntries(expressionKeys.map(k=>[k,(targets[k] as Vec3[]).map(v=>[...v])])) as Mask['targets']};
}
export function parseMask(text: string): Mask {
  if (new TextEncoder().encode(text).length > MAX_MASK_BYTES) return fail('Mask exceeds the 2 MB limit.');
  let value: unknown;
  try { value=JSON.parse(text); } catch { return fail('This file is not valid JSON.'); }
  return validateMask(value);
}
export function deform(mask: Mask, expression: Partial<Expression> = {}): Vec3[] {
  const e={...neutralExpression(),...expression};
  return mask.vertices.map((v,i) => {
    const p: Vec3=[...v];
    for (const k of expressionKeys) {
      const raw=Number.isFinite(e[k]) ? e[k] : neutralExpression()[k];
      const weight=k==='width' ? clamp(raw,.65,1.35)-1 : k==='smile' ? clamp(raw,-1,1) : k.startsWith('brow') ? clamp(raw,-.5,1) : clamp(raw,0,1);
      for (let axis=0;axis<3;axis++) p[axis]+=mask.targets[k][i][axis]*weight;
    }
    return p;
  });
}
export function project([x,y,z]: Vec3, pose: Pose): Vec3 {
  const cy=Math.cos(pose.yaw),sy=Math.sin(pose.yaw),cp=Math.cos(pose.pitch),sp=Math.sin(pose.pitch),cr=Math.cos(pose.roll),sr=Math.sin(pose.roll);
  const xx=cy*x+sy*z,zz=-sy*x+cy*z,yy=cp*y-sp*zz;
  return [pose.x+pose.scale*(cr*xx-sr*yy),pose.y+pose.scale*(sr*xx+cr*yy),sp*y+cp*zz];
}
export function projectedFacets(mask: Mask, pose: Pose, expression: Partial<Expression> = {}) {
  const points=deform(mask,expression).map(p=>project(p,pose));
  return mask.triangles.map((triangle,index)=>{
    const [a,b,c]=triangle.map(i=>points[i]);
    const ab=[(b[0]-a[0])/pose.scale,(b[1]-a[1])/pose.scale,b[2]-a[2]],ac=[(c[0]-a[0])/pose.scale,(c[1]-a[1])/pose.scale,c[2]-a[2]];
    const normal=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    return {index,a,b,c,normal,depth:(a[2]+b[2]+c[2])/3};
  }).filter(f=>f.normal[2]>1e-8).sort((a,b)=>a.depth-b.depth);
}
export function drawMask(ctx: CanvasRenderingContext2D, mask: Mask, pose: Pose, expression: Partial<Expression> = {}, debug=false, selected=-1): number {
  const facets=projectedFacets(mask,pose,expression);
  ctx.save();
  for (const f of facets) {
    const base=[1,3,5].map(i=>parseInt(mask.colors[f.index].slice(i,i+2),16));
    const light=clamp(.83+(-.25*f.normal[0]-.35*f.normal[1]+.55*f.normal[2])/Math.hypot(...f.normal)*.3,.55,1.08);
    const fill=`rgb(${base.map(c=>Math.round(clamp(c*light,0,255))).join(',')})`;
    ctx.beginPath();ctx.moveTo(f.a[0],f.a[1]);ctx.lineTo(f.b[0],f.b[1]);ctx.lineTo(f.c[0],f.c[1]);ctx.closePath();
    ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=debug ? '#c4dc91' : fill;ctx.lineWidth=debug ? .8 : .45;ctx.stroke();
  }
  const highlighted=facets.find(f=>f.index===selected);
  if(highlighted){const {a,b,c}=highlighted;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(c[0],c[1]);ctx.closePath();ctx.strokeStyle='#f9bb68';ctx.lineWidth=2.5;ctx.stroke();}
  ctx.restore();return facets.length;
}
export function containsTriangle(x: number,y: number,a: number[],b: number[],c: number[]): boolean {
  const cross=(p:number[],q:number[]) => (q[0]-p[0])*(y-p[1])-(q[1]-p[1])*(x-p[0]);
  const signs=[cross(a,b),cross(b,c),cross(c,a)];return signs.every(v=>v>=-1e-8)||signs.every(v=>v<=1e-8);
}
